/*
 * BEAST2 v5 streaming writer + sequential segment reader — the public
 * bounded-memory APIs (east_beast2_writer_* / east_beast2_reader_*).
 * The Python bridge in east-py wraps these 1:1.
 */

#include "internal_v5.h"

#include <east/arena.h>
#include <east/compat.h>
#include <east/key_bound.h>

/* ================================================================== */
/*  Frame pool — deflate on worker threads, append in order (#763)     */
/* ================================================================== */

/* Frames are independent (v5/SPEC.md unit alignment: one segment per frame,
 * decoded standalone), so their deflates run in parallel with no format
 * change. What must NOT change is the order the frames reach the wire or
 * where each one lands: the writer submits jobs in segment order, workers
 * complete them in any order, and the consumer (the writer's own thread)
 * appends a job only once every earlier job has been appended — so offsets
 * are assigned at append time exactly as the inline path assigns them.
 *
 * Only BYTES cross threads: a job owns its logical buffer and produces a
 * frame buffer. No EastValue is ever touched off the writer's thread, which
 * is the runtime's per-thread collector rule. */

/* An upper bound on a frame's header: varint(codec) + varint(uncompressed
 * length) + varint(payload length). A frame's PAYLOAD never exceeds its
 * logical bytes (b2v5_write_frame stores codec `none` when deflate does not
 * shrink), so logical + this bounds a frame not yet written. */
#define B2V5_FRAME_HEADER_MAX 21

/* The most frame workers one writer starts. The ring holds two segments per
 * worker, so in-flight memory scales with the thread count, while deflate
 * throughput flattens well before this (#763 measured 254 MB/s at 32
 * threads): an uncapped writer on a 64-core host, with a few partition
 * runners writing at once, would hold hundreds of segments in flight for no
 * gain. The TypeScript pool (frame-pool.ts) caps its workers the same. */
#define B2V5_POOL_MAX_THREADS 32

typedef struct {
    ByteBuffer *logical; /* owned input; the worker frees it */
    ByteBuffer *frame;   /* owned output, NULL until done (or on OOM) */
    bool done;
} B2V5FrameJob;

typedef struct {
    EastThread *threads;
    int n_threads;
    EastMutex lock;
    EastCond work;     /* workers: a job was submitted, or shutdown */
    EastCond progress; /* consumer: a job completed */
    B2V5FrameJob *ring;
    size_t cap;       /* ring slots; bounds submitted - appended */
    size_t submitted; /* monotone job counters; slot = seq % cap */
    size_t claimed;
    size_t appended;
    int32_t codec;
    bool shutdown;
    bool failed; /* a worker could not allocate its frame */
} B2V5FramePool;

static EAST_THREAD_ENTRY b2v5_frame_worker(void *arg)
{
    B2V5FramePool *pool = arg;
    east_mutex_lock(&pool->lock);
    for (;;) {
        while (!pool->shutdown && pool->claimed == pool->submitted)
            east_cond_wait(&pool->work, &pool->lock);
        if (pool->shutdown) break;
        B2V5FrameJob *job = &pool->ring[pool->claimed % pool->cap];
        pool->claimed++;
        ByteBuffer *logical = job->logical;
        /* A place kept in the order with nothing to frame: it was done as it
         * was submitted (b2v5_element_writer_after). */
        if (!logical) continue;
        job->logical = NULL;
        int32_t codec = pool->codec;
        east_mutex_unlock(&pool->lock);

        /* The expensive part, outside the lock. */
        ByteBuffer *frame = byte_buffer_new(logical->len + B2V5_FRAME_HEADER_MAX);
        if (frame) b2v5_write_frame(frame, logical->data, logical->len, codec);
        if (frame && byte_buffer_failed(frame)) {
            byte_buffer_free(frame); /* a frame not made whole is none */
            frame = NULL;
        }
        byte_buffer_free(logical);

        east_mutex_lock(&pool->lock);
        job->frame = frame;
        job->done = true;
        if (!frame) pool->failed = true;
        east_cond_broadcast(&pool->progress);
    }
    east_mutex_unlock(&pool->lock);
    return EAST_THREAD_DONE;
}

/* Start `n_threads` workers. NULL when a thread or the ring cannot be made —
 * the writer then keeps framing inline, which produces the same bytes. */
static B2V5FramePool *b2v5_pool_new(int32_t codec, int n_threads)
{
    B2V5FramePool *pool = calloc(1, sizeof(*pool));
    if (!pool) return NULL;
    /* Two queued jobs per worker: enough that a worker is rarely idle, few
     * enough that memory stays O(threads x segment). */
    pool->cap = (size_t)n_threads * 2;
    pool->ring = calloc(pool->cap, sizeof(B2V5FrameJob));
    pool->threads = calloc((size_t)n_threads, sizeof(EastThread));
    if (!pool->ring || !pool->threads) {
        free(pool->ring);
        free(pool->threads);
        free(pool);
        return NULL;
    }
    pool->codec = codec;
    east_mutex_init(&pool->lock);
    east_cond_init(&pool->work);
    east_cond_init(&pool->progress);
    for (int i = 0; i < n_threads; i++) {
        if (!east_thread_start(&pool->threads[i], b2v5_frame_worker, pool)) break;
        pool->n_threads++;
    }
    if (pool->n_threads == 0) {
        east_cond_destroy(&pool->progress);
        east_cond_destroy(&pool->work);
        east_mutex_destroy(&pool->lock);
        free(pool->ring);
        free(pool->threads);
        free(pool);
        return NULL;
    }
    return pool;
}

/* Stop the workers and free every buffer a job still holds. */
static void b2v5_pool_free(B2V5FramePool *pool)
{
    if (!pool) return;
    east_mutex_lock(&pool->lock);
    pool->shutdown = true;
    east_cond_broadcast(&pool->work);
    east_mutex_unlock(&pool->lock);
    for (int i = 0; i < pool->n_threads; i++)
        east_thread_join(pool->threads[i]);
    for (size_t i = 0; i < pool->cap; i++) {
        byte_buffer_free(pool->ring[i].logical);
        byte_buffer_free(pool->ring[i].frame);
    }
    east_cond_destroy(&pool->progress);
    east_cond_destroy(&pool->work);
    east_mutex_destroy(&pool->lock);
    free(pool->ring);
    free(pool->threads);
    free(pool);
}

/* ================================================================== */
/*  Streaming writer                                                   */
/* ================================================================== */

struct Beast2StreamWriter {
    EastType *type;    /* retained root collection type */
    EastSourceMap *sm; /* one reference: the header's map, or NULL */
    int32_t codec;
    bool with_index;
    bool finished;
    bool failed;
    B2V5EncodeCtx ctx;
    ByteBuffer *pending;  /* bytes not yet drained by take() */
    size_t total_emitted; /* all bytes ever appended to pending */
    size_t *seg_offsets;
    size_t *seg_counts;
    size_t seg_count;
    size_t seg_cap;
    EastValue *last_key; /* retained; greatest Set element / Dict key written */
    /* Frame parallelism (#763). Off unless the caller opts in with
     * east_beast2_writer_set_parallel. */
    bool parallel;
    B2V5FramePool *pool;    /* created on the second segment */
    size_t seg_appended;    /* segments whose frames are in `pending` */
    size_t inflight_frames; /* frames submitted but not appended */
    size_t peak_inflight;   /* high-water mark of inflight_frames (gate) */
};

Beast2StreamWriter *east_beast2_writer_new(EastType *type, int32_t codec_id, bool self_contained,
                                           bool with_index)
{
    return b2v5_writer_new(type, codec_id, self_contained, with_index, NULL);
}

Beast2StreamWriter *b2v5_writer_new(EastType *type, int32_t codec_id, bool self_contained,
                                    bool with_index, EastSourceMap *sm)
{
    if (!type) return NULL;
    if (!b2v5_is_segmented_root(type)) {
        east_builtin_error("beast2 v5 streams hold Array, Set or Dict values");
        return NULL;
    }
    if (codec_id != EAST_BEAST2_CODEC_NONE && codec_id != EAST_BEAST2_CODEC_DEFLATE) {
        east_builtin_error("beast2 v5: unsupported codec id");
        return NULL;
    }
    if (!east_type_type) east_type_of_type_init();

    Beast2StreamWriter *w = calloc(1, sizeof(*w));
    if (!w) return NULL;
    w->type = type;
    east_type_retain(type);
    w->codec = codec_id;
    w->with_index = with_index;
    w->sm = sm;
    east_source_map_retain(sm);
    b2v5_enc_ctx_init(&w->ctx, sm, self_contained);
    w->pending = byte_buffer_new(256);
    if (!w->pending) goto unmade;

    /* Header: magic + type section + source map section — the map closures
     * in the stream are written against, or none — then the root tag as its
     * own frame so every segment frame is pure. The root container consumes
     * definition 0 (no root object exists on the encode side — batches are
     * independent values, so nothing can alias it). */
    byte_buffer_write_bytes(w->pending, BEAST2_MAGIC_V5, 8);
    if (!b2v5_write_type_section(w->pending, type)) goto unmade;
    b2v5_write_source_map_section(sm, w->pending);
    static const uint8_t tag_new = B2V5_TAG_NEW;
    b2v5_write_frame(w->pending, &tag_new, 1, EAST_BEAST2_CODEC_NONE);
    w->ctx.def_count = 1;
    w->ctx.segment_base_def = 1;
    w->total_emitted = w->pending->len;
    if (byte_buffer_failed(w->pending)) goto unmade;
    return w;

unmade:
    east_beast2_writer_free(w);
    east_builtin_error("beast2 v5: out of memory writing a header");
    return NULL;
}

/* Whether the writer still holds every byte written to it: a buffer that could
 * not grow dropped what came after, and the writer has then failed. Asked
 * wherever bytes were added, and before any are given out. */
static bool writer_whole(Beast2StreamWriter *w)
{
    if (!w->failed && w->pending && byte_buffer_failed(w->pending)) {
        east_builtin_error("beast2 v5: out of memory writing a segment");
        w->failed = true;
    }
    return !w->failed;
}

/* Move completed frames at the head of the pool's ring into `pending`, in
 * submission order, assigning each segment its offset as it lands.
 * wait_all: block until every submitted frame is appended; otherwise take
 * only what is already done, waiting for at most `min_appends` frames. */
static bool writer_pool_append(Beast2StreamWriter *w, bool wait_all, size_t min_appends)
{
    B2V5FramePool *pool = w->pool;
    if (!pool) return !w->failed;
    size_t appended_now = 0;
    east_mutex_lock(&pool->lock);
    while (pool->appended < pool->submitted) {
        B2V5FrameJob *job = &pool->ring[pool->appended % pool->cap];
        if (!job->done) {
            if (wait_all || appended_now < min_appends) {
                east_cond_wait(&pool->progress, &pool->lock);
                continue;
            }
            break;
        }
        ByteBuffer *frame = job->frame;
        job->frame = NULL;
        job->done = false;
        pool->appended++;
        east_mutex_unlock(&pool->lock);

        appended_now++;
        w->inflight_frames--;
        if (frame) {
            w->seg_offsets[w->seg_appended++] = w->total_emitted;
            byte_buffer_write_bytes(w->pending, frame->data, frame->len);
            w->total_emitted += frame->len;
            byte_buffer_free(frame);
        } else {
            east_builtin_error("beast2 v5: out of memory framing a segment");
            w->failed = true;
        }
        east_mutex_lock(&pool->lock);
    }
    bool failed = pool->failed;
    east_mutex_unlock(&pool->lock);
    if (failed) w->failed = true;
    return writer_whole(w);
}

/* Records segment `n` elements long and frames its logical bytes, taking
 * ownership of `logical`. Shared by the value and raw writes.
 *
 * Inline, the frame is written here and its offset is the current wire
 * position. On the pool, the logical bytes are submitted as the next job and
 * the offset is assigned when the frame is appended — in the same order, so
 * the index is identical. */
static bool writer_push_segment(Beast2StreamWriter *w, ByteBuffer *logical, size_t n)
{
    if (w->seg_count == w->seg_cap) {
        size_t new_cap = w->seg_cap ? w->seg_cap * 2 : 16;
        size_t *offsets = realloc(w->seg_offsets, new_cap * sizeof(size_t));
        if (offsets) w->seg_offsets = offsets;
        size_t *counts = realloc(w->seg_counts, new_cap * sizeof(size_t));
        if (counts) w->seg_counts = counts;
        if (!offsets || !counts) {
            byte_buffer_free(logical);
            w->failed = true;
            return false;
        }
        w->seg_cap = new_cap;
    }
    w->seg_counts[w->seg_count] = n;
    w->seg_count++;

    /* The pool starts on the SECOND segment: a writer that only ever writes
     * one (a probe, a small value) never starts a thread. One core keeps the
     * inline path — there is nothing to parallelize onto — and many cores
     * start at most B2V5_POOL_MAX_THREADS workers. A writer left inline (one
     * core, or a pool that could not start) stops asking: neither answer
     * changes on the next segment, and asking is not free — east_cpu_count
     * reads the affinity mask and walks the cgroup CPU quota files. */
    if (w->parallel && !w->pool && w->seg_count >= 2) {
        int cpus = east_cpu_count();
        if (cpus > B2V5_POOL_MAX_THREADS) cpus = B2V5_POOL_MAX_THREADS;
        if (cpus >= 2) w->pool = b2v5_pool_new(w->codec, cpus);
        if (!w->pool) w->parallel = false;
    }

    if (!w->pool) {
        w->seg_offsets[w->seg_appended++] = w->total_emitted;
        size_t before = w->pending->len;
        b2v5_write_frame(w->pending, logical->data, logical->len, w->codec);
        w->total_emitted += w->pending->len - before;
        byte_buffer_free(logical);
        return writer_whole(w);
    }

    B2V5FramePool *pool = w->pool;
    /* Back-pressure: with the ring full, the producer does consumer duty
     * until a slot frees, so memory stays O(threads x segment). */
    for (;;) {
        east_mutex_lock(&pool->lock);
        bool full = pool->submitted - pool->appended >= pool->cap;
        east_mutex_unlock(&pool->lock);
        if (!full) break;
        if (!writer_pool_append(w, false, 1)) {
            byte_buffer_free(logical);
            return false;
        }
    }
    east_mutex_lock(&pool->lock);
    B2V5FrameJob *job = &pool->ring[pool->submitted % pool->cap];
    job->logical = logical;
    job->frame = NULL;
    job->done = false;
    pool->submitted++;
    east_cond_signal(&pool->work);
    east_mutex_unlock(&pool->lock);
    w->inflight_frames++;
    if (w->inflight_frames > w->peak_inflight) w->peak_inflight = w->inflight_frames;
    return true;
}

size_t b2v5_writer_peak_inflight(const Beast2StreamWriter *w)
{
    return w ? w->peak_inflight : 0;
}

bool b2v5_writer_pooled(const Beast2StreamWriter *w)
{
    return w && w->pool != NULL;
}

/* The Set/Dict boundary check: a segment must start strictly above the
 * previous segment's greatest key, and its own last key becomes that. */
static bool writer_accept_keys(Beast2StreamWriter *w, EastValue *first, EastValue *last)
{
    if (w->type->kind == EAST_TYPE_ARRAY) return true;
    if (w->last_key && first && east_value_compare(w->last_key, first) >= 0) {
        east_builtin_error(
            w->type->kind == EAST_TYPE_SET
                ? "beast2 v5: Set stream batches must be strictly ascending in East element "
                  "order — segment content is the canonical value; pre-sort batches, or "
                  "encode arrival order as an Array"
                : "beast2 v5: Dict stream batches must be strictly ascending in East key "
                  "order — segment content is the canonical value; pre-sort batches, or "
                  "encode arrival order as an Array");
        w->failed = true;
        return false;
    }
    if (last) {
        if (w->last_key) east_value_release(w->last_key);
        w->last_key = last;
        east_value_retain(last);
    }
    return true;
}

/* Makes a Set or a Dict ready to be read in order, element by element, as
 * whoever is handed a segment reads it; an Array always is. False, posted, when
 * memory runs out: read without, its elements would not be there. */
static bool ready_in_order(EastValue *collection)
{
    if (east_set_sync(collection) && east_dict_sync(collection)) return true;
    east_builtin_error("beast2 v5: out of memory reading a collection in order");
    return false;
}

bool east_beast2_writer_write(Beast2StreamWriter *w, EastValue *batch)
{
    if (!w || !batch) return false;
    if (w->finished || w->failed) {
        east_builtin_error("beast2 v5: write() after finish()");
        return false;
    }

    size_t n = 0;
    switch (w->type->kind) {
    case EAST_TYPE_ARRAY:
        if (batch->kind != EAST_VAL_ARRAY) goto wrong_kind;
        n = batch->data.array.len;
        break;
    case EAST_TYPE_SET:
        if (batch->kind != EAST_VAL_SET) goto wrong_kind;
        n = batch->data.set.len;
        break;
    case EAST_TYPE_DICT:
        if (batch->kind != EAST_VAL_DICT) goto wrong_kind;
        n = batch->data.dict.len;
        break;
    default:
        goto wrong_kind;
    }
    /* Empty batches are skipped — segment counts are never zero, so the
     * stream terminator stays unambiguous. */
    if (n == 0) return true;
    if (!ready_in_order(batch)) return false;

    /* Set/Dict segment content is the canonical value split at segment
     * boundaries. Batches are btrees (internally sorted by construction), so
     * only the boundary needs checking: the batch must start strictly above
     * the previous batch's greatest key. */
    if (w->type->kind != EAST_TYPE_ARRAY) {
        EastValue *first =
            w->type->kind == EAST_TYPE_SET ? east_set_at(batch, 0) : east_dict_key_at(batch, 0);
        EastValue *last = w->type->kind == EAST_TYPE_SET ? east_set_at(batch, n - 1)
                                                         : east_dict_key_at(batch, n - 1);
        if (!writer_accept_keys(w, first, last)) return false;
    }

    /* A self-contained stream scopes aliasing per root element: an element's
     * bytes then depend on the element alone, whichever objects it shares
     * with its neighbours. */
    bool scoped = w->ctx.self_contained;
    ByteBuffer *logical = byte_buffer_new(256);
    if (!logical) return false;
    write_varint(logical, (uint64_t)n);
    switch (w->type->kind) {
    case EAST_TYPE_ARRAY:
        for (size_t i = 0; i < n && !w->ctx.failed; i++) {
            if (scoped) b2v5_enc_ctx_begin_element(&w->ctx);
            b2v5_encode_value(logical, batch->data.array.items[i], w->type->data.element, &w->ctx);
        }
        break;
    case EAST_TYPE_SET:
        for (size_t i = 0; i < n && !w->ctx.failed; i++) {
            if (scoped) b2v5_enc_ctx_begin_element(&w->ctx);
            b2v5_encode_value(logical, east_set_at(batch, i), w->type->data.element, &w->ctx);
        }
        break;
    default:
        for (size_t i = 0; i < n && !w->ctx.failed; i++) {
            if (scoped) b2v5_enc_ctx_begin_element(&w->ctx);
            b2v5_encode_value(logical, east_dict_key_at(batch, i), w->type->data.dict.key, &w->ctx);
            b2v5_encode_value(logical, east_dict_val_at(batch, i), w->type->data.dict.value,
                              &w->ctx);
        }
        break;
    }
    if (w->ctx.failed || byte_buffer_failed(logical)) {
        if (!w->ctx.failed) east_builtin_error("beast2 v5: out of memory writing a segment");
        byte_buffer_free(logical);
        w->failed = true;
        return false;
    }

    return writer_push_segment(w, logical, n); /* takes ownership */

wrong_kind:
    east_builtin_error("beast2 v5: batch value does not match the stream's collection type");
    w->failed = true;
    return false;
}

bool east_beast2_writer_write_encoded(Beast2StreamWriter *w, size_t count, const uint8_t *elements,
                                      size_t len)
{
    if (!w) return false;
    if (w->finished || w->failed) {
        east_builtin_error("beast2 v5: write() after finish()");
        return false;
    }
    if (count == 0) return true;
    ByteBuffer *logical = byte_buffer_new(len + 10);
    if (!logical) {
        east_builtin_error("beast2 v5: out of memory framing a segment");
        w->failed = true;
        return false;
    }
    write_varint(logical, (uint64_t)count);
    byte_buffer_write_bytes(logical, elements, len);
    return writer_push_segment(w, logical, count); /* takes ownership */
}

ByteBuffer *east_beast2_writer_take(Beast2StreamWriter *w)
{
    if (!w) return NULL;
    /* Frames already deflated join `pending` first; frames still in flight
     * stay behind — take() never waits. */
    if (w->pool) writer_pool_append(w, false, 0);
    if (!writer_whole(w) || !w->pending || w->pending->len == 0) return NULL;
    ByteBuffer *out = w->pending;
    if (w->finished) {
        /* Nothing more is written: these are the last bytes, and need no
         * buffer after them that could be refused. */
        w->pending = NULL;
        return out;
    }
    w->pending = byte_buffer_new(256);
    if (!w->pending) {
        /* Restore so the writer stays usable; the caller sees no bytes. */
        w->pending = out;
        return NULL;
    }
    return out;
}

bool east_beast2_writer_finish(Beast2StreamWriter *w)
{
    if (!w) return false;
    if (w->finished) return !w->failed;
    if (w->failed) return false;
    /* Every frame must be on the wire, in order, before the terminator. */
    if (w->pool && !writer_pool_append(w, true, 0)) return false;
    w->finished = true;

    static const uint8_t terminator = 0x00;
    size_t before = w->pending->len;
    b2v5_write_frame(w->pending, &terminator, 1, EAST_BEAST2_CODEC_NONE);
    w->total_emitted += w->pending->len - before;

    if (w->with_index) {
        bool self_contained = w->ctx.self_contained && !w->ctx.cross_segment_ref;
        before = w->pending->len;
        b2v5_write_index_footer(w->pending, w->total_emitted, w->seg_offsets, w->seg_counts,
                                w->seg_count, self_contained);
        w->total_emitted += w->pending->len - before;
    }
    return writer_whole(w);
}

void east_beast2_writer_set_parallel(Beast2StreamWriter *w, bool parallel)
{
    /* Only before the second segment: the pool is created there, and a
     * writer must not change framing strategy with frames in flight. */
    if (w && !w->pool) w->parallel = parallel;
}

void east_beast2_writer_free(Beast2StreamWriter *w)
{
    if (!w) return;
    /* Workers first: they may still hold job buffers. */
    b2v5_pool_free(w->pool);
    w->pool = NULL;
    if (w->type) east_type_release(w->type);
    if (w->last_key) east_value_release(w->last_key);
    b2v5_enc_ctx_free(&w->ctx);
    east_source_map_release(w->sm);
    if (w->pending) byte_buffer_free(w->pending);
    free(w->seg_offsets);
    free(w->seg_counts);
    free(w);
}

/* ================================================================== */
/*  Canonical element writer                                           */
/* ================================================================== */

/* A segment on a segment writer's pool: what its standalone blob and the sink
 * need beside its frame. */
typedef struct {
    size_t count;
    ByteBuffer *fence; /* the first key's canonical bytes; empty for an Array */
    /* Not a segment of this writer's but places kept in its order
     * (b2v5_element_writer_after), first to last: nothing is framed, and each
     * is called when the slot is reached. NULL for a segment. */
    B2V5After *after;
    B2V5After *after_last;
} B2V5PendingSegment;

struct Beast2ElementWriter {
    Beast2StreamWriter *stream; /* frames the segments this writer cuts */
    EastType *type;             /* borrowed from the stream writer */
    B2V5EncodeCtx ctx;          /* aliasing scoped per element */
    ByteBuffer *open;           /* the open segment's elements, back to back */
    size_t count;               /* elements (pairs) in the open segment */
    B2V5Cutter cutter;
    EastValue *last_key; /* retained; the last Set element / Dict key added */
    bool finished;
    bool any_length; /* an element may be of any length */
    /* Segment output: each segment goes to `sink` as a standalone blob under
     * `header` rather than into the stream's one blob. sink.segment is NULL
     * for a blob writer. */
    Beast2SegmentSink sink;
    ByteBuffer *header;
    size_t first_key_len; /* the open segment's first key — its fence */
    size_t sink_segments; /* segments the sink has taken */
    bool failed;          /* the sink refused a segment, or one could not be built */
    /* A segment writer asked to (set_parallel) frames its segments on a pool,
     * as the blob writer does, and hands each over once its frame is done, in
     * the order they were cut. */
    bool parallel;
    B2V5FramePool *pool;          /* started on the second segment */
    B2V5PendingSegment *inflight; /* in cut order: segment seq in slot seq % pool->cap */
    size_t segments_cut;
    size_t peak_inflight; /* high-water mark of segments on the pool (gate) */
    bool after_open;      /* the slot submitted last holds places, and takes more */
};

Beast2ElementWriter *east_beast2_element_writer_new(EastType *type, int32_t codec_id)
{
    return b2v5_element_writer_new(type, codec_id, NULL);
}

Beast2ElementWriter *east_beast2_element_writer_new_with_source_map(EastType *type,
                                                                    int32_t codec_id,
                                                                    EastSourceMap *source_map)
{
    return b2v5_element_writer_new(type, codec_id, source_map);
}

Beast2ElementWriter *b2v5_element_writer_new(EastType *type, int32_t codec_id, EastSourceMap *sm)
{
    Beast2StreamWriter *stream = b2v5_writer_new(type, codec_id, true, true, sm);
    if (!stream) return NULL;
    Beast2ElementWriter *w = calloc(1, sizeof(*w));
    ByteBuffer *open = byte_buffer_new(4096);
    if (!w || !open) {
        free(w);
        byte_buffer_free(open);
        east_beast2_writer_free(stream);
        east_builtin_error("beast2 v5: out of memory building an element writer");
        return NULL;
    }
    w->stream = stream;
    w->type = stream->type;
    w->open = open;
    /* Elements are encoded here, against the header's map the stream holds. */
    b2v5_enc_ctx_init(&w->ctx, stream->sm, true);
    w->ctx.def_count = 1;
    w->ctx.segment_base_def = 1;
    return w;
}

Beast2ElementWriter *east_beast2_element_writer_new_segments(EastType *type, int32_t codec_id,
                                                             const Beast2SegmentSink *sink)
{
    return b2v5_element_writer_new_segments(type, codec_id, sink, NULL);
}

Beast2ElementWriter *b2v5_element_writer_new_segments(EastType *type, int32_t codec_id,
                                                      const Beast2SegmentSink *sink,
                                                      EastSourceMap *sm)
{
    if (!sink || !sink->segment) {
        east_builtin_error("beast2 v5: a segment writer needs a sink");
        return NULL;
    }
    Beast2ElementWriter *w = b2v5_element_writer_new(type, codec_id, sm);
    if (!w) return NULL;
    /* Nothing has been written yet, so what the stream holds is the header
     * every segment is written under. */
    w->header = east_beast2_writer_take(w->stream);
    if (!w->header) {
        east_beast2_element_writer_free(w);
        east_builtin_error("beast2 v5: out of memory building a segment writer");
        return NULL;
    }
    w->sink = *sink;
    return w;
}

const uint8_t *east_beast2_element_writer_header(const Beast2ElementWriter *w, size_t *len_out)
{
    if (len_out) *len_out = w && w->header ? w->header->len : 0;
    return w && w->header ? w->header->data : NULL;
}

void east_beast2_element_writer_set_parallel(Beast2ElementWriter *w, bool parallel)
{
    if (!w) return;
    /* Only before the pool starts, as for the blob writer. */
    if (!w->sink.segment)
        east_beast2_writer_set_parallel(w->stream, parallel);
    else if (!w->pool)
        w->parallel = parallel;
}

void b2v5_element_writer_set_any_length(Beast2ElementWriter *w, bool any_length)
{
    if (w) w->any_length = any_length;
}

size_t b2v5_element_writer_peak_inflight(const Beast2ElementWriter *w)
{
    return w ? w->peak_inflight : 0;
}

bool b2v5_element_writer_pooled(const Beast2ElementWriter *w)
{
    return w && w->pool != NULL;
}

/* Hands a segment to the sink as a standalone blob: the header, its frame —
 * `logical` framed here, or `frame` as a worker framed it — the terminator,
 * and an index naming the one segment, byte for byte what carving it out of
 * the blob would give. */
static bool element_writer_hand_over(Beast2ElementWriter *w, const ByteBuffer *logical,
                                     const ByteBuffer *frame, size_t count, const uint8_t *fence,
                                     size_t fence_len)
{
    size_t frame_len = frame ? frame->len : logical->len + B2V5_FRAME_HEADER_MAX;
    ByteBuffer *blob = byte_buffer_new(w->header->len + frame_len + 64);
    if (!blob) {
        east_builtin_error("beast2 v5: out of memory writing a segment");
        w->failed = true;
        return false;
    }
    byte_buffer_write_bytes(blob, w->header->data, w->header->len);
    size_t frame_at = blob->len;
    if (frame)
        byte_buffer_write_bytes(blob, frame->data, frame->len);
    else
        b2v5_write_frame(blob, logical->data, logical->len, w->stream->codec);
    static const uint8_t terminator = 0x00;
    b2v5_write_frame(blob, &terminator, 1, EAST_BEAST2_CODEC_NONE);
    b2v5_write_index_footer(blob, blob->len, &frame_at, &count, 1, true);
    bool ok = !byte_buffer_failed(blob);
    if (ok)
        ok = w->sink.segment(w->sink.ctx, blob->data, blob->len, count, fence, fence_len);
    else
        east_builtin_error("beast2 v5: out of memory writing a segment");
    byte_buffer_free(blob);
    if (!ok) {
        w->failed = true;
        return false;
    }
    w->sink_segments++;
    return true;
}

/* Hands over the segments at the head of the pool whose frames are done, in
 * the order they were cut. wait_all: every segment on the pool; otherwise the
 * ones already done, waiting for at most `min_delivered`. Once one could not
 * be handed over, those after it are let go, never handed over. */
static bool element_writer_deliver(Beast2ElementWriter *w, bool wait_all, size_t min_delivered)
{
    B2V5FramePool *pool = w->pool;
    if (!pool) return !w->failed;
    size_t delivered = 0;
    east_mutex_lock(&pool->lock);
    while (pool->appended < pool->submitted) {
        B2V5FrameJob *job = &pool->ring[pool->appended % pool->cap];
        if (!job->done) {
            if (wait_all || delivered < min_delivered) {
                east_cond_wait(&pool->progress, &pool->lock);
                continue;
            }
            break;
        }
        ByteBuffer *frame = job->frame;
        job->frame = NULL;
        job->done = false;
        B2V5PendingSegment *segment = &w->inflight[pool->appended % pool->cap];
        pool->appended++;
        /* A place no worker has passed is passed here, so the workers' claims
         * are never behind what has been handed over: a slot is given to a
         * later segment only once its sequence number is handed over, and a
         * worker therefore never claims a place and finds that segment in
         * its slot. A segment's own number is claimed before it is done. */
        if (pool->claimed < pool->appended) pool->claimed = pool->appended;
        bool last = pool->appended == pool->submitted;
        east_mutex_unlock(&pool->lock);

        delivered++;
        if (segment->after) {
            /* Places kept in the order: each is reached now, or let go once a
             * segment before it could not be handed over. What is kept next
             * takes a slot of its own. */
            B2V5After *after = segment->after;
            segment->after = NULL;
            segment->after_last = NULL;
            if (last) w->after_open = false;
            while (after) {
                B2V5After *next = after->next;
                bool reached = !w->failed;
                if (!after->fn(after, reached) && reached) w->failed = true;
                after = next;
            }
            east_mutex_lock(&pool->lock);
            continue;
        }
        if (!frame && !w->failed) {
            east_builtin_error("beast2 v5: out of memory framing a segment");
            w->failed = true;
        }
        if (!w->failed)
            element_writer_hand_over(w, NULL, frame, segment->count, segment->fence->data,
                                     segment->fence->len);
        byte_buffer_free(frame);
        byte_buffer_free(segment->fence);
        segment->fence = NULL;
        east_mutex_lock(&pool->lock);
    }
    east_mutex_unlock(&pool->lock);
    return !w->failed;
}

/* Starts a segment writer's pool on its second segment, as the blob writer
 * starts its own: one core, or a pool that could not start, keeps framing
 * inline, and stops asking. */
static void element_writer_start_pool(Beast2ElementWriter *w)
{
    int cpus = east_cpu_count();
    if (cpus > B2V5_POOL_MAX_THREADS) cpus = B2V5_POOL_MAX_THREADS;
    if (cpus >= 2) w->pool = b2v5_pool_new(w->stream->codec, cpus);
    if (w->pool) {
        w->inflight = calloc(w->pool->cap, sizeof(B2V5PendingSegment));
        if (!w->inflight) {
            b2v5_pool_free(w->pool);
            w->pool = NULL;
        }
    }
    if (!w->pool) w->parallel = false;
}

/* Writes the open segment — `len` bytes of its elements — into the blob, or
 * hands it to the sink as a standalone blob, framed here or on the pool. */
static bool element_writer_emit(Beast2ElementWriter *w, const uint8_t *elements, size_t len)
{
    if (w->count == 0) return true;
    if (!w->sink.segment)
        return east_beast2_writer_write_encoded(w->stream, w->count, elements, len);

    size_t count = w->count;
    /* An Array has no key order, so its segments have no fence. */
    size_t fence_len = w->type->kind == EAST_TYPE_ARRAY ? 0 : w->first_key_len;
    ByteBuffer *logical = byte_buffer_new(len + 10);
    if (!logical) {
        east_builtin_error("beast2 v5: out of memory writing a segment");
        w->failed = true;
        return false;
    }
    write_varint(logical, (uint64_t)count);
    byte_buffer_write_bytes(logical, elements, len);
    w->segments_cut++;
    if (w->parallel && !w->pool && w->segments_cut >= 2) element_writer_start_pool(w);

    if (!w->pool) {
        bool ok = element_writer_hand_over(w, logical, NULL, count, elements, fence_len);
        byte_buffer_free(logical);
        return ok;
    }

    B2V5FramePool *pool = w->pool;
    /* Back-pressure: with the ring full, hand over what is done until a slot
     * frees, so memory stays O(threads x segment). */
    while (pool->submitted - pool->appended >= pool->cap) {
        if (!element_writer_deliver(w, false, 1)) {
            byte_buffer_free(logical);
            return false;
        }
    }
    B2V5PendingSegment *segment = &w->inflight[pool->submitted % pool->cap];
    segment->count = count;
    segment->after = NULL;
    segment->after_last = NULL;
    w->after_open = false;
    segment->fence = byte_buffer_new(fence_len ? fence_len : 1);
    if (!segment->fence) {
        byte_buffer_free(logical);
        east_builtin_error("beast2 v5: out of memory writing a segment");
        w->failed = true;
        return false;
    }
    byte_buffer_write_bytes(segment->fence, elements, fence_len);
    east_mutex_lock(&pool->lock);
    B2V5FrameJob *job = &pool->ring[pool->submitted % pool->cap];
    job->logical = logical;
    job->frame = NULL;
    job->done = false;
    pool->submitted++;
    east_cond_signal(&pool->work);
    size_t inflight = pool->submitted - pool->appended;
    east_mutex_unlock(&pool->lock);
    if (inflight > w->peak_inflight) w->peak_inflight = inflight;
    /* The sink takes each segment as soon as its frame is done. */
    return element_writer_deliver(w, false, 0);
}

/* Accounts for the element just appended to the open segment at `start`, and
 * when the cut rule starts a segment at it, writes out the segment it closes
 * and carries the element to the front of the next. */
static bool element_writer_place(Beast2ElementWriter *w, size_t start, size_t key_len)
{
    const uint8_t *element = w->open->data + start;
    size_t len = w->open->len - start;
    /* An Array element has no key, so the rule hashes it whole. */
    size_t hashed = w->type->kind == EAST_TYPE_ARRAY ? len : key_len;
    if (b2v5_cutter_starts_segment(&w->cutter, len, element, hashed)) {
        if (!element_writer_emit(w, w->open->data, start)) return false;
        memmove(w->open->data, element, len);
        w->open->len = len;
        w->count = 0;
    }
    if (w->count == 0) w->first_key_len = key_len;
    w->count++;
    return true;
}

/* The strict-ascent check of a Set element or Dict key against the last. */
static bool element_writer_ascends(Beast2ElementWriter *w, EastValue *key)
{
    if (!w->last_key || east_value_compare(w->last_key, key) < 0) return true;
    east_builtin_error(w->type->kind == EAST_TYPE_SET
                           ? "beast2 v5: Set elements must arrive strictly ascending in East "
                             "order — the blob holds the canonical value; sort them first, or "
                             "write arrival order as an Array"
                           : "beast2 v5: Dict keys must arrive strictly ascending in East order — "
                             "the blob holds the canonical value; sort them first, or write "
                             "arrival order as an Array");
    return false;
}

/* Whether the writer takes another element: not once finished, and not once a
 * segment has failed to write. */
static bool element_writer_open(Beast2ElementWriter *w)
{
    if (w->finished) {
        east_builtin_error("beast2 v5: add() after finish()");
        return false;
    }
    if (w->failed) {
        east_builtin_error("beast2 v5: add() after a segment failed to write");
        return false;
    }
    return true;
}

/* Encodes `head` (an Array/Set element or a Dict key) and, for a Dict,
 * `value` as one element of the open segment. A failed encode, or an element
 * longer than one may be, takes its bytes back, leaving the writer as it was. */
static bool element_writer_encode(Beast2ElementWriter *w, EastValue *head, EastValue *value)
{
    if (!element_writer_open(w)) return false;
    if (w->type->kind != EAST_TYPE_ARRAY && !element_writer_ascends(w, head)) return false;
    size_t start = w->open->len;
    /* Aliasing is scoped to the element, so no REF reaches a neighbour and
     * the element's bytes depend on it alone. */
    b2v5_enc_ctx_begin_element(&w->ctx);
    EastType *head_type =
        w->type->kind == EAST_TYPE_DICT ? w->type->data.dict.key : w->type->data.element;
    b2v5_encode_value(w->open, head, head_type, &w->ctx);
    size_t key_len = w->open->len - start;
    if (value && !w->ctx.failed)
        b2v5_encode_value(w->open, value, w->type->data.dict.value, &w->ctx);
    if (byte_buffer_failed(w->open)) {
        /* The buffer takes no more, so neither does the writer. */
        w->open->len = start;
        w->failed = true;
        if (!w->ctx.failed) east_builtin_error("beast2 v5: out of memory adding an element");
        return false;
    }
    if (w->ctx.failed) {
        w->open->len = start;
        w->ctx.failed = false;
        return false;
    }
    if (!w->any_length &&
        !b2v5_element_asked(w->type, w->open->data + start, w->open->len - start, key_len)) {
        w->open->len = start;
        return false;
    }
    if (w->type->kind != EAST_TYPE_ARRAY) {
        east_value_retain(head);
        if (w->last_key) east_value_release(w->last_key);
        w->last_key = head;
    }
    return element_writer_place(w, start, key_len);
}

bool east_beast2_element_writer_add(Beast2ElementWriter *w, EastValue *element)
{
    if (!w || !element) return false;
    if (w->type->kind == EAST_TYPE_DICT) {
        east_builtin_error("beast2 v5: a Dict writer takes pairs (add_pair)");
        return false;
    }
    return element_writer_encode(w, element, NULL);
}

bool east_beast2_element_writer_add_pair(Beast2ElementWriter *w, EastValue *key, EastValue *value)
{
    if (!w || !key || !value) return false;
    if (w->type->kind != EAST_TYPE_DICT) {
        east_builtin_error("beast2 v5: only a Dict writer takes pairs");
        return false;
    }
    return element_writer_encode(w, key, value);
}

bool east_beast2_element_writer_add_encoded(Beast2ElementWriter *w, const uint8_t *element,
                                            size_t len, size_t key_len)
{
    if (!w || (!element && len > 0)) return false;
    if (!element_writer_open(w)) return false;
    if (!w->any_length && !b2v5_element_asked(w->type, element, len, key_len)) return false;
    size_t start = w->open->len;
    byte_buffer_write_bytes(w->open, element, len);
    if (byte_buffer_failed(w->open)) {
        w->failed = true;
        east_builtin_error("beast2 v5: out of memory adding an element");
        return false;
    }
    return element_writer_place(w, start, w->type->kind == EAST_TYPE_SET ? len : key_len);
}

ByteBuffer *east_beast2_element_writer_take(Beast2ElementWriter *w)
{
    return w ? east_beast2_writer_take(w->stream) : NULL;
}

bool east_beast2_element_writer_finish(Beast2ElementWriter *w)
{
    if (!w) return false;
    if (w->finished) return !w->failed && !w->stream->failed;
    w->finished = true;
    if (w->failed || !element_writer_emit(w, w->open->data, w->open->len)) return false;
    w->count = 0;
    w->open->len = 0;
    /* A segment writer hands over every segment, those still framing on its
     * pool included; a blob writer ends its blob. */
    return w->sink.segment ? element_writer_deliver(w, true, 0)
                           : east_beast2_writer_finish(w->stream);
}

size_t east_beast2_element_writer_segments(const Beast2ElementWriter *w)
{
    if (!w) return 0;
    return w->sink.segment ? w->sink_segments : w->stream->seg_count;
}

size_t b2v5_element_writer_open_count(const Beast2ElementWriter *w)
{
    return w ? w->cutter.count : 0;
}

size_t b2v5_element_writer_open_bytes(const Beast2ElementWriter *w)
{
    return w ? w->cutter.bytes : 0;
}

bool b2v5_element_writer_close_segment(Beast2ElementWriter *w)
{
    if (!w || !element_writer_open(w)) return false;
    if (!element_writer_emit(w, w->open->data, w->open->len)) return false;
    /* The next element opens a segment: the rule starts over, as it does at
     * a collection's first element. */
    w->open->len = 0;
    w->count = 0;
    w->cutter = (B2V5Cutter){0};
    return true;
}

bool b2v5_element_writer_after(Beast2ElementWriter *w, B2V5After *after)
{
    if (!after || !after->fn) return false;
    after->next = NULL;
    if (!w) {
        after->fn(after, false);
        return false;
    }
    /* Only this thread submits and hands over, so it reads the pool's two
     * counters of those as it stands; workers move neither. */
    B2V5FramePool *pool = w->sink.segment ? w->pool : NULL;
    if (pool && !w->failed) {
        /* Behind places already kept at the end of the order: the same slot,
         * so a long run carried over takes one. */
        if (w->after_open && pool->appended < pool->submitted) {
            B2V5PendingSegment *open = &w->inflight[(pool->submitted - 1) % pool->cap];
            open->after_last->next = after;
            open->after_last = after;
            return true;
        }
        /* Back-pressure, as for a segment: with the ring full, hand over what
         * is done until a slot frees. */
        while (!w->failed && pool->submitted - pool->appended >= pool->cap)
            element_writer_deliver(w, false, 1);
    }
    if (w->failed) {
        after->fn(after, false);
        return false;
    }
    /* Nothing is framing: the place is reached now. */
    if (!pool || pool->submitted == pool->appended) {
        if (after->fn(after, true)) return true;
        w->failed = true;
        return false;
    }
    B2V5PendingSegment *slot = &w->inflight[pool->submitted % pool->cap];
    slot->count = 0;
    slot->fence = NULL;
    slot->after = after;
    slot->after_last = after;
    east_mutex_lock(&pool->lock);
    B2V5FrameJob *job = &pool->ring[pool->submitted % pool->cap];
    job->logical = NULL;
    job->frame = NULL;
    job->done = true;
    /* With no job before it left to claim, no worker need pass it. Behind
     * jobs still to claim, a worker passes it as it reaches it, or the
     * hand-over does (element_writer_deliver). */
    if (pool->claimed == pool->submitted) pool->claimed++;
    pool->submitted++;
    east_mutex_unlock(&pool->lock);
    w->after_open = true;
    return true;
}

void east_beast2_element_writer_free(Beast2ElementWriter *w)
{
    if (!w) return;
    /* Workers first: they may still hold job buffers. */
    if (w->pool) {
        size_t cap = w->pool->cap;
        b2v5_pool_free(w->pool);
        for (size_t i = 0; i < cap; i++) {
            byte_buffer_free(w->inflight[i].fence);
            /* Places never reached: each lets go of what it holds. */
            for (B2V5After *after = w->inflight[i].after; after;) {
                B2V5After *next = after->next;
                after->fn(after, false);
                after = next;
            }
        }
    }
    free(w->inflight);
    east_beast2_writer_free(w->stream);
    b2v5_enc_ctx_free(&w->ctx);
    byte_buffer_free(w->open);
    byte_buffer_free(w->header);
    if (w->last_key) east_value_release(w->last_key);
    free(w);
}

/* ================================================================== */
/*  Paged whole-value encode                                           */
/* ================================================================== */

ByteBuffer *east_beast2_encode_paged(EastValue *value, EastType *type, int32_t codec_id)
{
    if (!value || !type) return NULL;
    if (!b2v5_is_segmented_root(type)) {
        east_builtin_error("beast2 v5: paged encode holds Array, Set or Dict values");
        return NULL;
    }
    Beast2ElementWriter *w = east_beast2_element_writer_new(type, codec_id);
    if (!w) return NULL;
    if (!ready_in_order(value)) {
        east_beast2_element_writer_free(w);
        return NULL;
    }
    /* Frames deflate on worker threads (#763); where the segments fall never
     * depends on it. */
    east_beast2_element_writer_set_parallel(w, true);
    bool ok = true;
    switch (type->kind) {
    case EAST_TYPE_ARRAY:
        for (size_t i = 0; ok && i < value->data.array.len; i++)
            ok = east_beast2_element_writer_add(w, value->data.array.items[i]);
        break;
    case EAST_TYPE_SET:
        for (size_t i = 0; ok && i < value->data.set.len; i++)
            ok = east_beast2_element_writer_add(w, east_set_at(value, i));
        break;
    default:
        for (size_t i = 0; ok && i < value->data.dict.len; i++)
            ok = east_beast2_element_writer_add_pair(w, east_dict_key_at(value, i),
                                                     east_dict_val_at(value, i));
        break;
    }
    if (ok) ok = east_beast2_element_writer_finish(w);
    ByteBuffer *out = ok ? east_beast2_element_writer_take(w) : NULL;
    east_beast2_element_writer_free(w);
    return out;
}

/* ================================================================== */
/*  Sequential segment reader                                          */
/* ================================================================== */

struct Beast2SegmentReader {
    const uint8_t *data; /* borrowed — caller keeps it alive and unchanged */
    size_t len;
    EastType *type; /* retained decode type */
    B2V5Frames frames;
    B2V5DecodeCtx ctx;
    B2V5OrderCheck order;        /* strict ascent across segments (Set/Dict) */
    EastValue *root_placeholder; /* definition 0; owned, never returned */
    EastSourceMap *sm;           /* one reference (header + inline deltas) */
    B2V5Index index;
    const Beast2Projection *proj; /* borrowed column projection, or NULL (#599) */
    bool has_index;
    bool started;
    bool done;
    bool failed;
};

Beast2SegmentReader *east_beast2_reader_new(const uint8_t *data, size_t len, EastType *type)
{
    if (!data || !type) {
        east_builtin_error("beast2 v5: segment reading needs a blob and a decode type");
        return NULL;
    }
    if (!b2v5_is_segmented_root(type)) {
        east_builtin_error("beast2 v5 segment reading needs an Array, Set or Dict type");
        return NULL;
    }
    /* Pre-check the magic: b2v5_read_header returns false silently on a bad
     * prefix, and "not a v5 blob" deserves a message the caller can act on.
     * (Same checks, same order, as east_beast2_pages_new.) */
    if (len < 8) {
        char msg[64];
        snprintf(msg, sizeof(msg), "Data too short for Beast2 format: %zu bytes", len);
        east_builtin_error(msg);
        return NULL;
    }
    if (memcmp(data, BEAST2_MAGIC, 7) == 0 && data[7] == 0x04) {
        east_builtin_error("beast2 v5: segment APIs need a v5 blob; this is a v4 container "
                           "(re-encode with version 5)");
        return NULL;
    }
    if (memcmp(data, BEAST2_MAGIC_V5, 8) != 0) {
        east_builtin_error("beast2 v5: not a beast2 v5 container");
        return NULL;
    }

    Beast2SegmentReader *r = calloc(1, sizeof(*r));
    if (!r) return NULL;

    B2V5Header h;
    if (!b2v5_read_header(data, len, &h)) {
        free(r);
        return NULL;
    }
    /* Decoding follows the caller's type, exactly like east_beast2_decode_full,
     * which is why the header's type is checked against it first: segments
     * are positional, so a header of another type would be misread. */
    if (!b2_decode_type_matches(h.root_type, type)) {
        b2v5_header_dispose(&h);
        free(r);
        return NULL;
    }
    east_type_release(h.root_type);
    h.root_type = NULL;

    r->data = data;
    r->len = len;
    r->type = type;
    east_type_retain(type);
    r->sm = h.sm; /* take the header's reference */
    h.sm = NULL;
    b2v5_frames_init(&r->frames, data, len, h.frame_offset);
    b2v5_dec_ctx_init(&r->ctx, r->sm);

    int ix = b2v5_read_index(data, len, &r->index);
    if (ix == -1) {
        east_beast2_reader_free(r);
        return NULL;
    }
    r->has_index = ix == 1;
    return r;
}

static bool reader_start(Beast2SegmentReader *r)
{
    if (!b2v5_frames_next(&r->frames)) return false;
    if (b2v5_chunk_exhausted(&r->frames)) return false;
    uint8_t tag = r->frames.chunk[r->frames.chunk_off++];
    if (tag != B2V5_TAG_NEW) {
        east_builtin_error("beast2 v5: root container must be NEW");
        return false;
    }
    /* Definition 0 is the root container. Segments never alias it, but the
     * numbering must match the writer's, so register a placeholder. */
    if (r->type->kind == EAST_TYPE_ARRAY) {
        r->root_placeholder = east_array_new(r->type->data.element);
    } else if (r->type->kind == EAST_TYPE_SET) {
        r->root_placeholder = east_set_new(r->type->data.element);
    } else {
        r->root_placeholder = east_dict_new(r->type->data.dict.key, r->type->data.dict.value);
    }
    if (!r->root_placeholder) return false;
    if (!b2v5_dec_ctx_push(&r->ctx, r->root_placeholder)) return false;
    r->started = true;
    return true;
}

void east_beast2_reader_set_projection(Beast2SegmentReader *r, const Beast2Projection *pr)
{
    if (!r || r->started) return; /* projection must be set before the first next() */
    if (pr && east_beast2_projection_is_identity((Beast2Projection *)pr)) pr = NULL;
    r->proj = pr;
    r->ctx.proj_active = pr != NULL;
}

EastValue *east_beast2_reader_next(Beast2SegmentReader *r)
{
    if (!r || r->done || r->failed) return NULL;
    if (!r->started) {
        if (!reader_start(r)) {
            r->failed = true;
            return NULL;
        }
    }

    if (b2v5_chunk_exhausted(&r->frames)) {
        if (!b2v5_frames_next(&r->frames)) {
            r->failed = true;
            return NULL;
        }
    }
    uint64_t n;
    if (!read_varint_checked(r->frames.chunk, r->frames.chunk_len, &r->frames.chunk_off, &n)) {
        east_builtin_error("beast2 v5: malformed segment header");
        r->failed = true;
        return NULL;
    }
    if (n == 0) {
        /* Terminator: the chunk must be exhausted and the remaining wire
         * bytes must be nothing or the (already parsed) index + footer. */
        r->done = true;
        if (!b2v5_chunk_exhausted(&r->frames)) {
            east_builtin_error("beast2 v5: logical bytes after the root terminator");
            r->failed = true;
        } else if (r->has_index) {
            if (r->index.index_offset != r->frames.wire_offset) {
                east_builtin_error("beast2 v5: index offset does not match the value stream");
                r->failed = true;
            }
        } else if (r->frames.wire_offset != r->len) {
            east_builtin_error("beast2 v5: trailing bytes after the value stream");
            r->failed = true;
        }
        return NULL;
    }
    if (!b2_container_count_within_bounds(n, r->type, r->frames.chunk_len - r->frames.chunk_off)) {
        east_builtin_error("beast2 v5: segment count exceeds its frame");
        r->failed = true;
        return NULL;
    }

    EastValue *segment =
        b2v5_new_segment_container(r->proj ? r->proj->root->proj : r->type, (size_t)n);
    if (!segment) {
        r->failed = true;
        return NULL;
    }
    bool decoded =
        r->proj ? b2v5_decode_elements_into_projected(
                      segment, r->proj->root, n, r->frames.chunk, r->frames.chunk_len,
                      &r->frames.chunk_off, &r->ctx,
                      r->type->kind == EAST_TYPE_ARRAY ? NULL : &r->order)
                : b2v5_decode_elements_into(segment, r->type, n, r->frames.chunk,
                                            r->frames.chunk_len, &r->frames.chunk_off, &r->ctx,
                                            r->type->kind == EAST_TYPE_ARRAY ? NULL : &r->order);
    if (!decoded) {
        east_value_release(segment);
        /* Keep a specific posted message (e.g. the canonical-order
         * violation) over the generic one. */
        char *specific = east_builtin_get_error();
        if (specific) {
            east_builtin_error(specific);
            free(specific);
        } else {
            east_builtin_error("beast2 v5: malformed segment");
        }
        r->failed = true;
        return NULL;
    }
    if (!ready_in_order(segment)) {
        east_value_release(segment);
        r->failed = true;
        return NULL;
    }
    return segment;
}

bool east_beast2_reader_done(Beast2SegmentReader *r)
{
    return r && r->done && !r->failed;
}

bool east_beast2_reader_counts(Beast2SegmentReader *r, size_t *segment_count, size_t *element_count)
{
    if (!r || !r->has_index) return false;
    if (segment_count) *segment_count = r->index.count;
    if (element_count) *element_count = r->index.total;
    return true;
}

void east_beast2_reader_free(Beast2SegmentReader *r)
{
    if (!r) return;
    if (r->type) east_type_release(r->type);
    if (r->root_placeholder) east_value_release(r->root_placeholder);
    b2v5_order_check_dispose(&r->order);
    b2v5_frames_dispose(&r->frames);
    b2v5_dec_ctx_free(&r->ctx);
    east_source_map_release(r->sm);
    b2v5_index_free(&r->index);
    free(r);
}

/* ================================================================== */
/*  Splice extents — byte geometry for merging blobs (issue #484)      */
/* ================================================================== */

/* Both the root NEW tag frame and the terminator frame encode to exactly
 * these four bytes: codec 0, uncompressed len 1, payload len 1, payload 0x00. */
static const uint8_t B2V5_TAG_OR_TERMINATOR_FRAME[4] = {0x00, 0x01, 0x01, 0x00};

Beast2SpliceExtents *east_beast2_splice_extents(const uint8_t *data, size_t len)
{
    if (!data) {
        east_builtin_error("beast2 v5: splice extents need a blob");
        return NULL;
    }
    if (len < 8) {
        char msg[64];
        snprintf(msg, sizeof(msg), "Data too short for Beast2 format: %zu bytes", len);
        east_builtin_error(msg);
        return NULL;
    }
    if (memcmp(data, BEAST2_MAGIC, 7) == 0 && data[7] == 0x04) {
        east_builtin_error("beast2 v5: splice needs v5 blobs; this is a v4 container "
                           "(re-encode with version 5)");
        return NULL;
    }
    if (memcmp(data, BEAST2_MAGIC_V5, 8) != 0) {
        east_builtin_error("beast2 v5: not a beast2 v5 container");
        return NULL;
    }

    B2V5Header h;
    if (!b2v5_read_header(data, len, &h)) {
        /* Re-post any specific message (e.g. a well-known hash mismatch);
         * type-section truncation returns false silently, so cover it. */
        char *specific = east_builtin_get_error();
        if (specific) {
            east_builtin_error(specific);
            free(specific);
        } else {
            east_builtin_error("beast2 v5: malformed header sections");
        }
        return NULL;
    }
    bool source_map_empty = h.sm->num_stacks == 0;
    size_t frame_offset = h.frame_offset;
    b2v5_header_dispose(&h);

    /* Index BEFORE frame geometry: an index-less whole-value blob packs the
     * tag, segments and terminator into one frame, so probing for the framed
     * layout first would report a confusing geometry error instead of the
     * actionable one. */
    B2V5Index ix;
    int r = b2v5_read_index(data, len, &ix);
    if (r == -1) return NULL; /* error already posted */
    if (r == 0) {
        east_builtin_error("beast2 v5: blob carries no index — splice needs one "
                           "(write with the index enabled, the default)");
        return NULL;
    }

    if (frame_offset + 4 > len ||
        memcmp(data + frame_offset, B2V5_TAG_OR_TERMINATOR_FRAME, 4) != 0) {
        east_builtin_error("beast2 v5: root tag frame not found where expected");
        b2v5_index_free(&ix);
        return NULL;
    }
    size_t prefix_end = frame_offset + 4;

    size_t segments_end = prefix_end;
    if (ix.count > 0) {
        if (ix.offsets[0] != prefix_end) {
            east_builtin_error("beast2 v5: segments not contiguous with the header");
            b2v5_index_free(&ix);
            return NULL;
        }
        size_t off = ix.offsets[ix.count - 1];
        uint64_t codec, uncompressed_len, payload_len;
        if (!read_varint_checked(data, len, &off, &codec) ||
            !read_varint_checked(data, len, &off, &uncompressed_len) ||
            !read_varint_checked(data, len, &off, &payload_len) || payload_len > len - off) {
            east_builtin_error("beast2 v5: malformed segment frame header");
            b2v5_index_free(&ix);
            return NULL;
        }
        segments_end = off + (size_t)payload_len;
    }
    if (segments_end + 4 != ix.index_offset ||
        memcmp(data + segments_end, B2V5_TAG_OR_TERMINATOR_FRAME, 4) != 0) {
        east_builtin_error("beast2 v5: terminator frame not found where expected");
        b2v5_index_free(&ix);
        return NULL;
    }

    Beast2SpliceExtents *e = calloc(1, sizeof(*e));
    if (!e) {
        b2v5_index_free(&ix);
        return NULL;
    }
    e->prefix_end = prefix_end;
    e->segments_end = segments_end;
    e->index_offset = ix.index_offset;
    e->segment_count = ix.count;
    e->self_contained = ix.self_contained;
    e->source_map_empty = source_map_empty;
    /* Steal the index arrays rather than copying. */
    e->offsets = ix.offsets;
    e->counts = ix.counts;
    memset(&ix, 0, sizeof(ix));
    return e;
}

void east_beast2_splice_extents_free(Beast2SpliceExtents *e)
{
    if (!e) return;
    free(e->offsets);
    free(e->counts);
    free(e);
}

ByteBuffer *east_beast2_splice_tail(const size_t *offsets, const size_t *counts, size_t n,
                                    size_t stream_end)
{
    ByteBuffer *buf = byte_buffer_new(64);
    if (!buf) return NULL;
    byte_buffer_write_bytes(buf, B2V5_TAG_OR_TERMINATOR_FRAME, 4);
    b2v5_write_index_footer(buf, stream_end + 4, offsets, counts, n, true);
    if (byte_buffer_failed(buf)) {
        byte_buffer_free(buf);
        east_builtin_error("beast2 v5: out of memory writing an index");
        return NULL;
    }
    return buf;
}

/* ================================================================== */
/*  Paging reader — random access over an indexed, self-contained blob  */
/* ================================================================== */

/*  Deliberately shares nothing mutable with the sequential reader above.
 *  A pager holds only the parsed header/index; the frame cursor and decode
 *  context are LOCALS per call, so repeated seeks cannot corrupt each other
 *  and every error path frees exactly what it allocated.
 *
 *  The critical divergence: the pager must NOT run reader_start(). That
 *  consumes the root NEW tag and registers definition 0, which is stream
 *  position state. A self-contained segment decodes against an EMPTY
 *  definition table — REF deltas are relative, so the numbering works out —
 *  and a blob mis-flagged as self-contained then trips the delta bounds
 *  check with a real error instead of silently resolving a cross-segment
 *  backref to an empty placeholder. Wrong data is worse than no data.  */

/* Decoded segments kept for the element and keyed reads (#481 W2, #1129) —
 * never for a scan, which reads each segment fresh and keeps one at a time —
 * each decoded frozen, since every read it serves shares it.
 *
 * The cache is the pager's own: one per lazily read input, with no state per
 * process and no lock, as east.h's one-thread contract asks. It counts what
 * its segments hold in decoded weight (v5/SPEC.md, "The pager's cache"), the
 * number every runtime gives a segment, against a budget of 256 MiB of it —
 * enough for any input the query planner reads whole in each piece, which
 * decodes to at most about 16 times its stored 16 MiB. A miss puts its segment
 * at the head and evicts the least recently used until the cache is within
 * its budget, the newest never, so one segment over budget still caches; a
 * hit moves its segment to the head. Both are O(1): the entries sit on an
 * intrusive list, found from a segment through a uint32 per segment.
 *
 * Reads in key order would fill it with segments they never read again — a
 * join's lookups into an input that arrives sorted — so it drops behind
 * them. A run is the misses in a row that each read one or two segments past
 * the last; from its fourth miss — its first and three more — each miss drops
 * what the run decoded, from its first segment to two before the one it
 * reads. Segments cached before the run, or outside what it passed, are left
 * to the least-recently-used rule, so a random working set survives a pass in
 * key order over the same input. */
#define B2V5_PAGES_CACHE_BYTES_DEFAULT ((size_t)256 * 1024 * 1024)

/* No entry: the end of the recency list, an empty free list. */
#define B2V5_NO_ENTRY UINT32_MAX

/* The misses of a run — its first, then each one or two segments past the
 * last — from which it drops what it passed: one keyed read can straddle a
 * segment boundary, and four misses in order are not chance. */
#define B2V5_RUN_DROPS_FROM 4

/* A key range of a pager's collection (issue #1616): defined with the view's
 * reads, below the keyed reads it is made of. */
typedef struct B2V5View B2V5View;

typedef struct {
    EastValue *seg; /* owned while the entry is live */
    size_t segment; /* which segment it is */
    size_t weight;  /* its decoded weight */
    uint64_t run;   /* the run of misses that decoded it */
    uint32_t newer; /* toward the head, the most recently used; B2V5_NO_ENTRY at it */
    uint32_t older; /* toward the tail; a free entry's next free one */
} B2V5CacheEntry;

struct Beast2Pages {
    const uint8_t *data; /* borrowed — caller keeps it alive and unchanged */
    size_t len;
    EastType *type;       /* retained decode type */
    EastSourceMap *sm;    /* one reference (header) */
    B2V5Index index;      /* owned */
    size_t *cumulative;   /* prefix sums of index.counts; NULL when count == 0 */
    EastValue **fences;   /* lazily decoded first element/key per segment (owned) */
    bool fences_verified; /* strict ascent checked (first keyed read) */
    bool frozen;          /* frozen open: every decoded segment/fence is branded */
    /* Open-time column projection (#599): when set, EVERY segment decode —
     * including the shared cache — materializes the projected subset, so
     * cache entries all carry one shape for the pager's whole lifetime (the
     * cache-correctness rule: a segment decoded under one mask is never
     * served to an operation needing a wider one). Borrowed; the owner
     * keeps it alive for the pager's lifetime. Fences stay wire-shaped
     * (keys/elements never project). */
    const Beast2Projection *proj;
    /* The decoded-segment cache. Entries [0, cache_used) are live or free. */
    B2V5CacheEntry *cache;
    uint32_t cache_cap;   /* entries the pool has room for */
    uint32_t cache_used;  /* entries ever handed out */
    uint32_t cache_count; /* live entries */
    uint32_t cache_head;  /* the most recently used, or B2V5_NO_ENTRY */
    uint32_t cache_tail;  /* the least recently used, or B2V5_NO_ENTRY */
    uint32_t cache_free;  /* the first free entry, or B2V5_NO_ENTRY */
    uint32_t *cache_slot; /* per segment: its entry + 1, or 0; made on the first cached read */
    size_t cache_weight;  /* the live entries' decoded weight */
    size_t cache_budget;  /* decoded weight; EAST_PAGED_CACHE_BYTES overrides the default */
    /* Drop-behind: the run of misses the last miss belongs to. */
    size_t run_last;      /* the segment the last miss read; SIZE_MAX before any */
    size_t run_misses;    /* the run's misses so far, its first included */
    size_t run_next_drop; /* the first segment of the run not yet dropped behind */
    uint64_t run_id;      /* what the run marks the entries its misses decode with */
    /* What the cache has done (east_beast2_pages_cache_stats). */
    size_t cache_hits;
    size_t cache_evictions;
    size_t cache_dropped;
    size_t cache_peak;
    /* What paging has cost so far: segments and fences actually decoded —
     * a cache hit is not counted again. The runners' account of a lazy
     * input, which no residency figure can give on a mapping. */
    size_t segments_decoded;
    size_t fences_probed;
    /* The resident memory, in KB, the whole decode added when an operation
     * the pager cannot serve hydrated the value (east_paged_hydrated) — how
     * a runner's account says what decoding the input whole came to. */
    long hydrated_kb;
    /* A manifest pager: the collection is the manifest's segment blobs, each
     * opened through `segments` for the read that needs it, and the manifest
     * (retained) carries the counts and every fence. NULL for a blob pager,
     * whose segments are frames of `data`. */
    EastValue *manifest;
    Beast2SegmentSource segments;
    bool sm_from_segment; /* `sm` came from a segment's header */
    /* What a runner calls the collection — "input N" — which names its
     * decodes in a profile (east_paged_set_label); owned, NULL when unnamed. */
    char *label;
    /* A view: this pager is a key range of another pager's collection and
     * reads through it (issue #1616). NULL for a pager that reads its own
     * bytes, which is every pager but a range's; owned. A view's `index` and
     * `cumulative` describe the segments it spans, each counted by the rows of
     * it the range holds, once its ends are placed. */
    B2V5View *view;
};

static bool pages_view_place(Beast2Pages *p);
static EastValue *pages_view_segment(Beast2Pages *p, size_t k, const Beast2Projection *pr);
static EastValue *pages_view_fence(Beast2Pages *p, size_t i);
static EastValue *pages_view_get_keys(Beast2Pages *p, EastValue *keys, EastValue **missing_out);
static bool pages_view_holds_key(const Beast2Pages *p, EastValue *key);
static Beast2Pages *pages_view_source(Beast2Pages *p);
static void pages_view_free(B2V5View *view);

/* Where segment i's frame is for one read: in the blob behind a blob pager,
 * or in segment i's own blob behind a manifest pager, opened for the read. */
typedef struct {
    const uint8_t *data;
    size_t len;
    size_t offset;
    void *handle; /* what the segment source gives back on close */
    bool opened;
} B2V5FrameView;

/* The manifest's entries (borrowed) and entry i's fields, by the manifest
 * type's field order. */
static EastValue *manifest_entries(EastValue *manifest)
{
    return east_struct_get_field_idx(manifest, 5);
}

static EastValue *manifest_entry_field(EastValue *manifest, size_t i, size_t field)
{
    return east_struct_get_field_idx(east_array_get(manifest_entries(manifest), i), field);
}

/* Opens segment i's frame. A manifest pager opens the segment's blob — the
 * collection's header, one frame, the terminator and an index of that one
 * segment — and takes the source map every segment shares from the first it
 * opens. */
static bool pages_frame_open(Beast2Pages *p, size_t i, B2V5FrameView *view)
{
    memset(view, 0, sizeof(*view));
    if (!p->manifest) {
        view->data = p->data;
        view->len = p->len;
        view->offset = p->index.offsets[i];
        return true;
    }
    const uint8_t *data = NULL;
    size_t len = 0;
    void *handle = NULL;
    if (!p->segments.open(p->segments.ctx, i, &data, &len, &handle)) return false;
    char msg[160];
    B2V5Index ix;
    int found =
        len >= 8 && memcmp(data, BEAST2_MAGIC_V5, 8) == 0 ? b2v5_read_index(data, len, &ix) : 0;
    if (found != 1 || ix.count != 1 || ix.counts[0] != p->index.counts[i]) {
        if (found == 1) b2v5_index_free(&ix);
        if (found != -1) {
            snprintf(msg, sizeof(msg),
                     "beast2 v5: manifest entry %zu is not a blob of one segment of %zu elements",
                     i, p->index.counts[i]);
            east_builtin_error(msg);
        }
        p->segments.close(p->segments.ctx, handle, data, len);
        return false;
    }
    view->offset = ix.offsets[0];
    b2v5_index_free(&ix);
    /* Every segment's header is checked against the decode type, as a blob's
     * is: a segment is decoded by the type's positions. The first one's
     * source map is the one every segment shares. */
    B2V5Header h;
    if (!b2v5_read_header(data, len, &h)) {
        /* Keep a specific posted message (an out-of-order variant, say) over
         * the generic one. */
        char *specific = east_builtin_get_error();
        if (specific) {
            east_builtin_error(specific);
            free(specific);
        } else {
            snprintf(msg, sizeof(msg), "beast2 v5: manifest entry %zu has a malformed header", i);
            east_builtin_error(msg);
        }
        p->segments.close(p->segments.ctx, handle, data, len);
        return false;
    }
    if (!b2_decode_type_matches(h.root_type, p->type)) {
        b2v5_header_dispose(&h);
        p->segments.close(p->segments.ctx, handle, data, len);
        return false;
    }
    east_type_release(h.root_type);
    h.root_type = NULL;
    if (!p->sm_from_segment) {
        east_source_map_release(p->sm);
        p->sm = h.sm;
        p->sm_from_segment = true;
    } else {
        east_source_map_release(h.sm);
    }
    view->data = data;
    view->len = len;
    view->handle = handle;
    view->opened = true;
    return true;
}

static void pages_frame_close(Beast2Pages *p, B2V5FrameView *view)
{
    if (view->opened) p->segments.close(p->segments.ctx, view->handle, view->data, view->len);
    view->opened = false;
}

/* The prefix sums, an empty cache and its budget, once the index is in
 * place. */
static bool pages_finish_open(Beast2Pages *p)
{
    if (p->index.count > 0) {
        p->cumulative = malloc(p->index.count * sizeof(*p->cumulative));
        if (!p->cumulative) return false;
        size_t running = 0;
        for (size_t i = 0; i < p->index.count; i++) {
            running += p->index.counts[i];
            p->cumulative[i] = running;
        }
    }
    p->cache_head = B2V5_NO_ENTRY;
    p->cache_tail = B2V5_NO_ENTRY;
    p->cache_free = B2V5_NO_ENTRY;
    p->run_last = SIZE_MAX;
    p->cache_budget = B2V5_PAGES_CACHE_BYTES_DEFAULT;
    const char *env = getenv("EAST_PAGED_CACHE_BYTES");
    if (env && *env) {
        char *end = NULL;
        unsigned long long budget = strtoull(env, &end, 10);
        if (end && *end == '\0') p->cache_budget = (size_t)budget;
    }
    return true;
}

Beast2Pages *east_beast2_pages_new(const uint8_t *data, size_t len, EastType *type)
{
    if (!data || !type) {
        east_builtin_error("beast2 v5: paging needs a blob and a decode type");
        return NULL;
    }
    if (!b2v5_is_segmented_root(type)) {
        east_builtin_error("beast2 v5 segment reading needs an Array, Set or Dict type");
        return NULL;
    }
    /* Pre-check the magic: b2v5_read_header returns false silently on a bad
     * prefix, and "not a v5 blob" deserves a message the caller can act on. */
    if (len < 8) {
        char msg[64];
        snprintf(msg, sizeof(msg), "Data too short for Beast2 format: %zu bytes", len);
        east_builtin_error(msg);
        return NULL;
    }
    if (memcmp(data, BEAST2_MAGIC, 7) == 0 && data[7] == 0x04) {
        east_builtin_error("beast2 v5: segment APIs need a v5 blob; this is a v4 container "
                           "(re-encode with version 5)");
        return NULL;
    }
    if (memcmp(data, BEAST2_MAGIC_V5, 8) != 0) {
        east_builtin_error("beast2 v5: not a beast2 v5 container");
        return NULL;
    }

    Beast2Pages *p = calloc(1, sizeof(*p));
    if (!p) return NULL;

    B2V5Header h;
    if (!b2v5_read_header(data, len, &h)) {
        free(p);
        return NULL;
    }
    /* Decoding follows the caller's type, exactly like the sequential reader,
     * once the header's type is found to read as it. */
    if (!b2_decode_type_matches(h.root_type, type)) {
        b2v5_header_dispose(&h);
        free(p);
        return NULL;
    }
    east_type_release(h.root_type);
    h.root_type = NULL;

    p->data = data;
    p->len = len;
    p->type = type;
    east_type_retain(type);
    p->sm = h.sm; /* take the header's reference */
    h.sm = NULL;

    int ix = b2v5_read_index(data, len, &p->index);
    if (ix == -1) {
        east_beast2_pages_free(p);
        return NULL;
    }
    if (ix == 0) {
        east_builtin_error("beast2 v5: blob carries no index — random access needs one "
                           "(write with the index enabled, the default)");
        east_beast2_pages_free(p);
        return NULL;
    }
    if (!pages_finish_open(p)) {
        east_beast2_pages_free(p);
        return NULL;
    }
    return p;
}

Beast2Pages *east_beast2_pages_new_manifest(EastValue *manifest, EastType *type,
                                            const Beast2SegmentSource *source)
{
    if (!source || !source->open || !source->close) {
        east_builtin_error("beast2 v5: a manifest pager needs a segment source");
        return NULL;
    }
    char msg[128];
    Beast2Pages *p = NULL;
    EastValue *entries = manifest ? manifest_entries(manifest) : NULL;
    if (!entries || entries->kind != EAST_VAL_ARRAY || !type) {
        east_builtin_error("beast2 v5: a manifest pager needs a manifest and a decode type");
        goto fail;
    }
    EastValue *level = east_struct_get_field_idx(manifest, 1);
    if (!level || level->kind != EAST_VAL_INTEGER || level->data.integer != 0) {
        east_builtin_error("beast2 v5: the manifest names manifests (a level above 0), which this "
                           "build does not read");
        goto fail;
    }
    if (!b2v5_is_segmented_root(type)) {
        east_builtin_error("beast2 v5 segment reading needs an Array, Set or Dict type");
        goto fail;
    }
    /* The manifest's own type is checked as a blob's header is; each
     * segment's header is checked again as it is opened. */
    {
        EastType *recorded = east_type_from_value(east_struct_get_field_idx(manifest, 2));
        if (!recorded) {
            char *specific = east_builtin_get_error();
            east_builtin_error(specific ? specific : "beast2 v5: the manifest's type is no type");
            free(specific);
            goto fail;
        }
        bool reads = b2_decode_type_matches(recorded, type);
        east_type_release(recorded);
        if (!reads) goto fail;
    }
    p = calloc(1, sizeof(*p));
    if (!p) goto fail;
    p->segments = *source;
    source = NULL; /* the pager's now: freed with it */
    p->manifest = manifest;
    east_value_retain(manifest);
    p->type = type;
    east_type_retain(type);
    /* Every segment carries the source map in its header, so it is read from
     * the first segment opened; until then there is none to read against. */
    p->sm = east_source_map_new();
    size_t n = east_array_len(entries);
    p->index.count = n;
    p->index.self_contained = true;
    p->index.offsets = calloc(n ? n : 1, sizeof(size_t));
    p->index.counts = calloc(n ? n : 1, sizeof(size_t));
    if (!p->sm || !p->index.offsets || !p->index.counts) goto fail;
    for (size_t i = 0; i < n; i++) {
        EastValue *count = manifest_entry_field(manifest, i, 2);
        if (!count || count->kind != EAST_VAL_INTEGER || count->data.integer <= 0) {
            snprintf(msg, sizeof(msg), "beast2 v5: manifest entry %zu has no element count", i);
            east_builtin_error(msg);
            goto fail;
        }
        p->index.counts[i] = (size_t)count->data.integer;
        p->index.total += p->index.counts[i];
    }
    if (!pages_finish_open(p)) goto fail;
    return p;

fail:
    if (source && source->free) source->free(source->ctx);
    east_beast2_pages_free(p);
    return NULL;
}

static void cache_drop(Beast2Pages *p, uint32_t e);

void east_beast2_pages_set_cache_budget(Beast2Pages *p, size_t bytes)
{
    if (!p) return;
    p = pages_view_source(p); /* a view reads through its source's one cache */
    p->cache_budget = bytes;
    /* Within the new budget at once, the newest segment kept. */
    while (p->cache_weight > bytes && p->cache_tail != p->cache_head) {
        cache_drop(p, p->cache_tail);
        p->cache_evictions++;
    }
}

bool east_beast2_pages_prepare(Beast2Pages *p)
{
    return !p || !p->view || pages_view_place(p);
}

/* A view answers these once its ends are placed; one that cannot be placed
 * answers nothing, its error posted — east_beast2_pages_prepare is how a
 * caller hears of it. */
size_t east_beast2_pages_segment_count(Beast2Pages *p)
{
    if (!east_beast2_pages_prepare(p)) return 0;
    return p ? p->index.count : 0;
}

size_t east_beast2_pages_element_count(Beast2Pages *p)
{
    if (!east_beast2_pages_prepare(p)) return 0;
    return p ? p->index.total : 0;
}

bool east_beast2_pages_self_contained(Beast2Pages *p)
{
    return p && pages_view_source(p)->index.self_contained;
}

const size_t *east_beast2_pages_counts(Beast2Pages *p, size_t *n_out)
{
    if (!east_beast2_pages_prepare(p)) p = NULL;
    if (n_out) *n_out = p ? p->index.count : 0;
    return p ? p->index.counts : NULL;
}

/* One segment decode, optionally through a column projection (#599). The
 * projected path registers skipped containers as sentinel definitions and a
 * REF crossing the projection boundary posts B2V5_PROJ_ALIAS_MSG — the
 * caller retries whole. `weight_out`, when given, receives the segment's
 * decoded weight — the container and what the decode built in it, projected
 * fields only — which the shared cache counts it by. `freeze` decodes the
 * segment frozen whatever the pager was opened as: the cache's segments are
 * shared by every read they serve (#1129). */
static EastValue *pages_decode_one(Beast2Pages *p, size_t i, const Beast2Projection *pr,
                                   size_t *weight_out, bool freeze)
{
    if (!p) return NULL;
    /* Self-contained is checked BEFORE the range check: on a cross-aliased
     * blob every index is unusable, so reporting aliasing is more useful
     * than reporting a bound. (Matches the TS ordering.) */
    if (!p->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return NULL;
    }
    if (i >= p->index.count) {
        char msg[96];
        snprintf(msg, sizeof(msg), "beast2 v5: segment %zu out of range (%zu segments)", i,
                 p->index.count);
        east_builtin_error(msg);
        return NULL;
    }
    if (pr && east_beast2_projection_is_identity((Beast2Projection *)pr)) pr = NULL;

    B2V5FrameView view;
    B2V5Frames f;
    B2V5DecodeCtx ctx;
    B2V5OrderCheck order = {0};
    EastValue *segment = NULL;
    EastValue *result = NULL;
    uint64_t n = 0;

    if (!pages_frame_open(p, i, &view)) return NULL; /* error already posted */
    /* Opening a manifest's first segment may have brought the source map in. */
    size_t sm_mark = p->sm->num_stacks;
    b2v5_frames_init(&f, view.data, view.len, view.offset);
    b2v5_dec_ctx_init(&ctx, p->sm);
    ctx.frozen = p->frozen || freeze;
    ctx.proj_active = pr != NULL;

    if (!b2v5_frames_next(&f)) goto done; /* error already posted */
    if (!read_varint_checked(f.chunk, f.chunk_len, &f.chunk_off, &n)) {
        east_builtin_error("beast2 v5: malformed segment header");
        goto done;
    }
    /* Corruption check BEFORE any allocation sized from n. */
    if (n != (uint64_t)p->index.counts[i]) {
        char msg[128];
        snprintf(msg, sizeof(msg), "beast2 v5: segment %zu declares %llu elements, index says %zu",
                 i, (unsigned long long)n, p->index.counts[i]);
        east_builtin_error(msg);
        goto done;
    }
    if (!b2_container_count_within_bounds(n, p->type, f.chunk_len - f.chunk_off)) {
        east_builtin_error("beast2 v5: segment count exceeds its frame");
        goto done;
    }
    segment = b2v5_new_segment_container(pr ? pr->root->proj : p->type, (size_t)n);
    if (!segment) goto done;
    if (ctx.frozen) east_value_set_frozen(segment);
    bool decoded =
        pr ? b2v5_decode_elements_into_projected(segment, pr->root, n, f.chunk, f.chunk_len,
                                                 &f.chunk_off, &ctx,
                                                 p->type->kind == EAST_TYPE_ARRAY ? NULL : &order)
           : b2v5_decode_elements_into(segment, p->type, n, f.chunk, f.chunk_len, &f.chunk_off,
                                       &ctx, p->type->kind == EAST_TYPE_ARRAY ? NULL : &order);
    if (!decoded) {
        /* Keep a specific posted message (e.g. the canonical-order
         * violation) over the generic one. */
        char *specific = east_builtin_get_error();
        if (specific) {
            east_builtin_error(specific);
            free(specific);
        } else {
            east_builtin_error("beast2 v5: malformed segment");
        }
        goto done;
    }
    if (!b2v5_chunk_exhausted(&f)) {
        char msg[96];
        snprintf(msg, sizeof(msg), "beast2 v5: logical bytes after segment %zu", i);
        east_builtin_error(msg);
        goto done;
    }
    /* A self-contained stream may not grow the source map mid-segment —
     * stacks are whole-stream state, so an inline delta here means the
     * self_contained flag lied. */
    if (p->sm->num_stacks != sm_mark) {
        east_builtin_error("beast2 v5: self-contained segments cannot add source maps");
        goto done;
    }
    if (!ready_in_order(segment)) goto done;
    if (weight_out) *weight_out = b2v5_weight_container(p->type->kind, (size_t)n) + ctx.weight;
    result = segment;
    segment = NULL;
    p->segments_decoded++;

done:
    if (segment) east_value_release(segment);
    b2v5_order_check_dispose(&order);
    b2v5_dec_ctx_free(&ctx);
    b2v5_frames_dispose(&f);
    pages_frame_close(p, &view);
    return result;
}

/* Every segment a read decodes, keyed, scanned or projected: a call of its
 * collection's entry when the profiler runs. */
static EastValue *pages_decode_segment(Beast2Pages *p, size_t i, const Beast2Projection *pr,
                                       size_t *weight_out, bool freeze)
{
    east_profile_paged_enter(p ? p->label : NULL);
    EastValue *segment = pages_decode_one(p, i, pr, weight_out, freeze);
    east_profile_paged_exit();
    return segment;
}

EastValue *east_beast2_pages_segment(Beast2Pages *p, size_t i)
{
    if (p && p->view) return pages_view_segment(p, i, NULL);
    return pages_decode_segment(p, i, p ? p->proj : NULL, NULL, false);
}

EastValue *east_beast2_pages_segment_projected(Beast2Pages *p, size_t i, const Beast2Projection *pr)
{
    if (p && p->view) return pages_view_segment(p, i, pr);
    /* Per-call projections NEVER touch the shared cache: an entry decoded
     * under one mask must not answer an operation needing another. */
    return pages_decode_segment(p, i, pr, NULL, false);
}

/* The recency list: `newer` points toward the head, the most recently used,
 * and `older` toward the tail. */
static void cache_unlink(Beast2Pages *p, uint32_t e)
{
    B2V5CacheEntry *x = &p->cache[e];
    if (x->newer == B2V5_NO_ENTRY)
        p->cache_head = x->older;
    else
        p->cache[x->newer].older = x->older;
    if (x->older == B2V5_NO_ENTRY)
        p->cache_tail = x->newer;
    else
        p->cache[x->older].newer = x->newer;
}

static void cache_push_head(Beast2Pages *p, uint32_t e)
{
    B2V5CacheEntry *x = &p->cache[e];
    x->newer = B2V5_NO_ENTRY;
    x->older = p->cache_head;
    if (p->cache_head == B2V5_NO_ENTRY)
        p->cache_tail = e;
    else
        p->cache[p->cache_head].newer = e;
    p->cache_head = e;
}

/* Drops live entry e: off the list, its segment released, the entry free. */
static void cache_drop(Beast2Pages *p, uint32_t e)
{
    B2V5CacheEntry *x = &p->cache[e];
    EastValue *seg = x->seg;
    cache_unlink(p, e);
    p->cache_slot[x->segment] = 0;
    p->cache_weight -= x->weight;
    p->cache_count--;
    x->seg = NULL;
    x->older = p->cache_free;
    p->cache_free = e;
    east_value_release(seg);
}

/* An entry for a segment about to be cached: a free one, or the pool's next,
 * the pool grown when it is full. B2V5_NO_ENTRY when memory runs out. */
static uint32_t cache_entry_new(Beast2Pages *p)
{
    if (p->cache_free != B2V5_NO_ENTRY) {
        uint32_t e = p->cache_free;
        p->cache_free = p->cache[e].older;
        return e;
    }
    if (p->cache_used == p->cache_cap) {
        /* A pager caches only below B2V5_NO_ENTRY segments, an entry each at
         * most, so the pool never needs more. */
        uint32_t cap = p->cache_cap == 0                         ? 8
                       : p->cache_cap <= (B2V5_NO_ENTRY - 1) / 2 ? p->cache_cap * 2
                                                                 : B2V5_NO_ENTRY - 1;
        if (cap == p->cache_cap) return B2V5_NO_ENTRY;
        B2V5CacheEntry *grown = realloc(p->cache, (size_t)cap * sizeof(*grown));
        if (!grown) return B2V5_NO_ENTRY;
        p->cache = grown;
        p->cache_cap = cap;
    }
    return p->cache_used++;
}

/* Drops every decoded segment the shared cache holds, and forgets the run of
 * misses it was in. */
static void pages_cache_clear(Beast2Pages *p)
{
    for (uint32_t e = 0; e < p->cache_used; e++) {
        EastValue *seg = p->cache[e].seg;
        p->cache[e].seg = NULL;
        if (seg) east_value_release(seg);
    }
    p->cache_used = 0;
    p->cache_count = 0;
    p->cache_head = B2V5_NO_ENTRY;
    p->cache_tail = B2V5_NO_ENTRY;
    p->cache_free = B2V5_NO_ENTRY;
    p->cache_weight = 0;
    free(p->cache_slot);
    p->cache_slot = NULL;
    p->run_last = SIZE_MAX;
}

void east_beast2_pages_set_projection(Beast2Pages *p, const Beast2Projection *pr)
{
    /* A view reads as its source was opened: it has no projection of its own. */
    if (!p || p->view) return;
    if (pr && east_beast2_projection_is_identity((Beast2Projection *)pr)) pr = NULL;
    /* Cached segments decoded under the previous shape are unusable now. */
    pages_cache_clear(p);
    p->proj = pr;
}

/* A miss reading segment `s`: it continues the run of misses when it reads one
 * or two segments past the last — a join's lookup side can skip a segment
 * holding no key it wants — and starts a run otherwise. From the run's
 * B2V5_RUN_DROPS_FROM-th miss on, what the run itself decoded, from its first
 * segment to two before `s`, is dropped: a reader in key order keeps the
 * segment it is in and the one before. A random reader lands one or two past
 * its last miss with odds of about 2 in the segment count S, so three such
 * misses in a row are (2/S)^3 — 1 in 80,000 over 87 segments. Hits never
 * touch the run. */
static void pages_run_step(Beast2Pages *p, size_t s)
{
    size_t last = p->run_last;
    p->run_last = s;
    if (last == SIZE_MAX || s <= last || s - last > 2) {
        p->run_id++;
        p->run_misses = 1;
        p->run_next_drop = s;
        return;
    }
    if (++p->run_misses < B2V5_RUN_DROPS_FROM || !p->cache_slot) return;
    for (size_t k = p->run_next_drop; k + 2 <= s; k++) {
        uint32_t slot = p->cache_slot[k];
        if (slot && p->cache[slot - 1].run == p->run_id) {
            cache_drop(p, slot - 1);
            p->cache_dropped++;
        }
    }
    if (s - 1 > p->run_next_drop) p->run_next_drop = s - 1;
}

/* Fetch segment i through the pager's shared cache. Returns a RETAINED value
 * (caller releases); the cache keeps its own reference. Only the element and
 * keyed reads route through here: every scan reads its segments fresh
 * (segment(), segment_disjoint() and their projected forms), keeping one at a
 * time (#1129). A cached segment is shared by every read it serves, so it
 * decodes frozen, whether or not the pager was opened frozen — a caller can
 * never change what a later read is served. */
static EastValue *pages_segment_cached(Beast2Pages *p, size_t i)
{
    if (p->cache_slot && i < p->index.count && p->cache_slot[i]) {
        uint32_t e = p->cache_slot[i] - 1;
        if (e != p->cache_head) {
            cache_unlink(p, e);
            cache_push_head(p, e);
        }
        p->cache_hits++;
        east_value_retain(p->cache[e].seg);
        return p->cache[e].seg;
    }
    pages_run_step(p, i);
    size_t weight = 0;
    EastValue *seg = pages_decode_segment(p, i, p->proj, &weight, true);
    if (!seg) return NULL;

    /* The read is served whether or not the segment caches: past
     * B2V5_NO_ENTRY segments, or with no memory for an entry, it goes
     * uncached. */
    if (p->index.count >= B2V5_NO_ENTRY) return seg;
    if (!p->cache_slot) {
        p->cache_slot = calloc(p->index.count, sizeof(*p->cache_slot));
        if (!p->cache_slot) return seg;
    }
    uint32_t e = cache_entry_new(p);
    if (e == B2V5_NO_ENTRY) return seg;
    B2V5CacheEntry *x = &p->cache[e];
    x->seg = seg;
    east_value_retain(seg); /* the cache's reference */
    x->segment = i;
    x->weight = weight;
    x->run = p->run_id;
    cache_push_head(p, e);
    p->cache_slot[i] = e + 1;
    p->cache_count++;
    p->cache_weight += weight;

    /* The least recently used go until the cache is within its budget; the
     * newest never does, so one segment over budget still caches. */
    while (p->cache_weight > p->cache_budget && p->cache_tail != e) {
        cache_drop(p, p->cache_tail);
        p->cache_evictions++;
    }
    if (p->cache_weight > p->cache_peak) p->cache_peak = p->cache_weight;
    return seg;
}

EastValue *east_beast2_pages_element(Beast2Pages *p, size_t row)
{
    if (!p) return NULL;
    if (p->type->kind != EAST_TYPE_ARRAY) {
        east_builtin_error(p->type->kind == EAST_TYPE_SET
                               ? "beast2 v5: element() addresses Array roots; this blob holds a Set"
                               : "beast2 v5: element() addresses Array roots; this blob holds a "
                                 "Dict");
        return NULL;
    }
    /* Range check MUST precede the search: with zero segments the initial
     * `hi = count - 1` would underflow to SIZE_MAX. */
    if (row >= p->index.total) {
        char msg[96];
        snprintf(msg, sizeof(msg), "beast2 v5: element %zu out of range (%zu elements)", row,
                 p->index.total);
        east_builtin_error(msg);
        return NULL;
    }

    size_t lo = 0;
    size_t hi = p->index.count - 1;
    while (lo < hi) {
        /* lo + (hi - lo) / 2, never (lo + hi) / 2 — size_t addition can wrap. */
        size_t mid = lo + (hi - lo) / 2;
        if (p->cumulative[mid] <= row) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    size_t base = lo == 0 ? 0 : p->cumulative[lo - 1];

    EastValue *segment = pages_segment_cached(p, lo);
    if (!segment) return NULL;
    /* east_array_get returns a BORROWED pointer into the segment's items —
     * retain before releasing the segment or the caller gets freed memory. */
    EastValue *item = east_array_get(segment, row - base);
    if (!item) {
        east_value_release(segment);
        char msg[112];
        snprintf(msg, sizeof(msg),
                 "beast2 v5: segment %zu holds fewer elements than the index claims", lo);
        east_builtin_error(msg);
        return NULL;
    }
    east_value_retain(item);
    east_value_release(segment);
    return item;
}

void east_beast2_pages_free(Beast2Pages *p)
{
    if (!p) return;
    for (uint32_t e = 0; e < p->cache_used; e++)
        if (p->cache[e].seg) east_value_release(p->cache[e].seg);
    free(p->cache);
    free(p->cache_slot);
    if (p->fences) {
        for (size_t i = 0; i < p->index.count; i++)
            if (p->fences[i]) east_value_release(p->fences[i]);
        free(p->fences);
    }
    if (p->type) east_type_release(p->type);
    east_source_map_release(p->sm);
    b2v5_index_free(&p->index);
    free(p->cumulative);
    if (p->manifest) east_value_release(p->manifest);
    if (p->segments.free) p->segments.free(p->segments.ctx);
    free(p->label);
    pages_view_free(p->view);
    free(p);
}

/* The fence value's type: what one probe decodes — the KEY for Dict roots,
 * the element otherwise. */
static EastType *pages_fence_type(Beast2Pages *p)
{
    if (p->type->kind == EAST_TYPE_DICT) return p->type->data.dict.key;
    return p->type->data.element;
}

EastValue *east_beast2_pages_fence(Beast2Pages *p, size_t i)
{
    if (!p) return NULL;
    if (p->view) return pages_view_fence(p, i);
    if (!p->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return NULL;
    }
    if (i >= p->index.count) {
        char msg[96];
        snprintf(msg, sizeof(msg), "beast2 v5: segment %zu out of range (%zu segments)", i,
                 p->index.count);
        east_builtin_error(msg);
        return NULL;
    }
    if (!p->fences) {
        p->fences = calloc(p->index.count, sizeof(EastValue *));
        if (!p->fences) return NULL;
    }
    if (p->fences[i]) {
        east_value_retain(p->fences[i]);
        return p->fences[i];
    }

    if (p->manifest) {
        /* A manifest carries every fence in its canonical bare encoding, so
         * a keyed read opens no segment to find one. */
        EastValue *bytes = manifest_entry_field(p->manifest, i, 1);
        EastValue *fence = NULL;
        size_t at = 0;
        if (bytes && bytes->kind == EAST_VAL_BLOB) {
            B2V5DecodeCtx fctx;
            b2v5_dec_ctx_init(&fctx, p->sm);
            fctx.frozen = p->frozen;
            fence = b2v5_decode_value(bytes->data.blob.data, bytes->data.blob.len, &at,
                                      pages_fence_type(p), &fctx);
            b2v5_dec_ctx_free(&fctx);
        }
        if (fence && at != bytes->data.blob.len) {
            east_value_release(fence);
            fence = NULL;
        }
        if (!fence) {
            free(east_builtin_get_error());
            char msg[96];
            snprintf(msg, sizeof(msg), "beast2 v5: manifest entry %zu's fence is not one key", i);
            east_builtin_error(msg);
            return NULL;
        }
        p->fences[i] = fence;     /* the cache owns one reference */
        east_value_retain(fence); /* and the caller gets their own */
        p->fences_probed++;
        return fence;
    }

    size_t off = p->index.offsets[i];
    uint64_t codec, uncompressed_len, payload_len;
    if (!read_varint_checked(p->data, p->len, &off, &codec) ||
        !read_varint_checked(p->data, p->len, &off, &uncompressed_len) ||
        !read_varint_checked(p->data, p->len, &off, &payload_len) || payload_len > p->len - off) {
        east_builtin_error("beast2 v5: malformed segment frame header");
        return NULL;
    }

    EastValue *first = NULL;
    size_t sm_mark = p->sm->num_stacks;
    B2V5DecodeCtx ctx;

    if (codec == EAST_BEAST2_CODEC_NONE) {
        size_t coff = 0;
        uint64_t n;
        b2v5_dec_ctx_init(&ctx, p->sm);
        ctx.frozen = p->frozen;
        if (read_varint_checked(p->data + off, (size_t)payload_len, &coff, &n) && n > 0)
            first = b2v5_decode_value(p->data + off, (size_t)payload_len, &coff,
                                      pages_fence_type(p), &ctx);
        b2v5_dec_ctx_free(&ctx);
    } else {
        /* Inflate a bounded prefix and decode the first element from it; a
         * truncated element grows the probe until it fits (the final attempt
         * inflates the whole frame, so real corruption still surfaces). */
        size_t cap = 4096;
        for (;;) {
            if (cap > (size_t)uncompressed_len) cap = (size_t)uncompressed_len;
            uint8_t *buf = malloc(cap ? cap : 1);
            if (!buf) return NULL;
            size_t got = b2v5_inflate_prefix(p->data + off, (size_t)payload_len, buf, cap);
            if (got == 0) {
                free(buf);
                east_builtin_error("beast2 v5: segment frame failed to inflate");
                return NULL;
            }
            size_t coff = 0;
            uint64_t n;
            b2v5_dec_ctx_init(&ctx, p->sm);
            ctx.frozen = p->frozen;
            if (read_varint_checked(buf, got, &coff, &n) && n > 0)
                first = b2v5_decode_value(buf, got, &coff, pages_fence_type(p), &ctx);
            b2v5_dec_ctx_free(&ctx);
            free(buf);
            if (first || cap >= (size_t)uncompressed_len) break;
            /* Truncation, not corruption: drop the posted error, probe bigger. */
            free(east_builtin_get_error());
            cap *= 4;
        }
    }

    if (p->sm->num_stacks != sm_mark) {
        if (first) east_value_release(first);
        east_builtin_error("beast2 v5: self-contained segments cannot add source maps");
        return NULL;
    }
    if (!first) {
        char *specific = east_builtin_get_error();
        if (specific) {
            east_builtin_error(specific);
            free(specific);
        } else {
            east_builtin_error("beast2 v5: malformed segment");
        }
        return NULL;
    }
    p->fences[i] = first;     /* the cache owns one reference */
    east_value_retain(first); /* and the caller gets their own */
    p->fences_probed++;
    return first;
}

void east_beast2_pages_stats(Beast2Pages *p, size_t *segments_decoded, size_t *fences_probed)
{
    /* A view's reads are counted on its source's pager. */
    if (p) p = pages_view_source(p);
    if (segments_decoded) *segments_decoded = p ? p->segments_decoded : 0;
    if (fences_probed) *fences_probed = p ? p->fences_probed : 0;
}

void east_beast2_pages_cache_stats(Beast2Pages *p, Beast2PagesCacheStats *out)
{
    if (!out) return;
    memset(out, 0, sizeof(*out));
    if (!p) return;
    p = pages_view_source(p); /* the one cache a view reads through */
    out->hits = p->cache_hits;
    out->evictions = p->cache_evictions;
    out->dropped_behind = p->cache_dropped;
    out->segments = p->cache_count;
    out->weight = p->cache_weight;
    out->peak_weight = p->cache_peak;
    out->budget = p->cache_budget;
}

/* ================================================================== */
/*  Keyed reads (issue #481 W2)                                        */
/* ================================================================== */

/* Partition search over the lazily decoded fences: *out becomes the LAST
 * segment whose fence is < key (or <= key with or_equal), SIZE_MAX when no
 * fence satisfies it. Assumes fences ascend — keyed callers verify that
 * first; find_sorted relies on the array's own sortedness contract. Returns
 * false when a fence fails to decode (error posted). */
static bool pages_fence_search(Beast2Pages *p, EastValue *key, bool or_equal, size_t *out)
{
    size_t lo = 0;
    size_t hi = p->index.count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        EastValue *f = east_beast2_pages_fence(p, mid);
        if (!f) return false;
        int c = east_value_compare(f, key);
        east_value_release(f);
        if (or_equal ? c <= 0 : c < 0) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    *out = lo == 0 ? SIZE_MAX : lo - 1;
    return true;
}

/* Segments `a` and `a + 1` overlap or descend: posted in TypeScript's words,
 * naming the two segments and whether their ranges are of Dict keys or Set
 * elements, so every runtime fails a corrupt blob with one message. */
static void pages_disjoint_error(Beast2Pages *p, size_t a)
{
    char msg[256];
    snprintf(msg, sizeof(msg),
             "beast2 v5: segments %zu and %zu are not disjoint ascending %s ranges — the wire "
             "must hold the canonical value (corrupt or pre-contract blob)",
             a, a + 1, p->type->kind == EAST_TYPE_DICT ? "key" : "element");
    east_builtin_error(msg);
}

/* Keyed reads assume the fences ascend STRICTLY (unique keys, disjoint
 * segments) — a binary search over unsorted fences lands arbitrarily and
 * would report false misses, and wrong data is worse than no data. Verify
 * the whole table once per pager, lazily, on the first keyed operation:
 * each fence is a cached bounded probe (microseconds warm), so a
 * 1000-segment file pays ~a dozen milliseconds once, and a blob whose
 * batches were not written in sorted key order fails loudly here. */
static bool pages_verify_fences(Beast2Pages *p)
{
    if (p->fences_verified) return true;
    if (p->index.count < 2) {
        p->fences_verified = true;
        return true;
    }
    EastValue *prev = east_beast2_pages_fence(p, 0);
    if (!prev) return false;
    for (size_t i = 1; i < p->index.count; i++) {
        EastValue *f = east_beast2_pages_fence(p, i);
        if (!f) {
            east_value_release(prev);
            return false;
        }
        int c = east_value_compare(prev, f);
        east_value_release(prev);
        prev = f;
        if (c >= 0) {
            east_value_release(prev);
            pages_disjoint_error(p, i - 1);
            return false;
        }
    }
    east_value_release(prev);
    p->fences_verified = true;
    return true;
}

/* A decoded segment's greatest key must stay below the next fence — with
 * the fences verified this pins the landed segment's whole key range, so an
 * overlapping writer is caught on any segment a keyed read decodes. */
static bool pages_tail_guard(Beast2Pages *p, size_t s, EastValue *seg)
{
    if (s + 1 >= p->index.count) return true;
    size_t n = p->type->kind == EAST_TYPE_DICT ? east_dict_len(seg) : east_set_len(seg);
    if (n == 0) return true;
    EastValue *last =
        p->type->kind == EAST_TYPE_DICT ? east_dict_key_at(seg, n - 1) : east_set_at(seg, n - 1);
    EastValue *f = east_beast2_pages_fence(p, s + 1);
    if (!f) return false;
    int c = east_value_compare(last, f);
    east_value_release(f);
    if (c >= 0) {
        pages_disjoint_error(p, s);
        return false;
    }
    return true;
}

int east_beast2_pages_get_key(Beast2Pages *p, EastValue *key, EastValue **value_out)
{
    if (value_out) *value_out = NULL;
    if (!p || !key) {
        east_builtin_error("beast2 v5: keyed read needs a pager and a key");
        return -1;
    }
    if (p->view) {
        /* A key outside the range is absent, which reads nothing; one inside
         * it is the source's keyed read. */
        if (!pages_view_holds_key(p, key)) return 0;
        p = pages_view_source(p);
    }
    if (p->type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: keyed reads address Set and Dict roots; "
                           "element() addresses Array rows");
        return -1;
    }
    if (!p->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return -1;
    }
    if (p->index.count == 0) return 0;
    if (!pages_verify_fences(p)) return -1;

    size_t s;
    if (!pages_fence_search(p, key, true, &s)) return -1;
    if (s == SIZE_MAX) return 0; /* key precedes every segment's first key */

    EastValue *seg = pages_segment_cached(p, s);
    if (!seg) return -1;
    if (!pages_tail_guard(p, s, seg)) {
        east_value_release(seg);
        return -1;
    }
    int found = 0;
    if (p->type->kind == EAST_TYPE_DICT) {
        EastValue *v = east_dict_get(seg, key);
        if (v) {
            found = 1;
            if (value_out) {
                east_value_retain(v); /* east_dict_get borrows from the segment */
                *value_out = v;
            }
        }
    } else {
        found = east_set_has(seg, key) ? 1 : 0;
    }
    east_value_release(seg);
    return found;
}

EastValue *east_beast2_pages_get_keys(Beast2Pages *p, EastValue *keys, EastValue **missing_out)
{
    if (missing_out) *missing_out = NULL;
    if (!p || !keys) {
        east_builtin_error("beast2 v5: batched keyed read needs a pager and a key set");
        return NULL;
    }
    if (p->view) return pages_view_get_keys(p, keys, missing_out);
    if (p->type->kind != EAST_TYPE_DICT) {
        east_builtin_error("beast2 v5: get_keys addresses Dict roots");
        return NULL;
    }
    if (keys->kind != EAST_VAL_SET) {
        east_builtin_error("beast2 v5: get_keys takes a Set of keys");
        return NULL;
    }
    if (!p->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return NULL;
    }

    if (!pages_verify_fences(p)) return NULL;

    /* Under an open-time projection the served values are narrow, so the
     * result dict must carry the projected value type. */
    EastType *found_vt = p->proj ? p->proj->root->proj->data.dict.value : p->type->data.dict.value;
    EastValue *found = east_dict_new(p->type->data.dict.key, found_vt);
    EastValue *missing = east_set_new(p->type->data.dict.key);
    EastValue *seg = NULL;
    if (!found || !missing) goto fail;

    /* Requested keys iterate in East order and the fences ascend (verified
     * above), so one forward merge finds every owning segment: the cursor
     * advances while the next fence is <= the key, and each owning segment
     * decodes once no matter how many keys land in it. */
    size_t cur = SIZE_MAX; /* before segment 0 */
    size_t n = east_set_len(keys);
    for (size_t i = 0; i < n; i++) {
        EastValue *key = east_set_at(keys, i); /* borrowed */
        for (;;) {
            size_t next = cur == SIZE_MAX ? 0 : cur + 1;
            if (next >= p->index.count) break;
            EastValue *f = east_beast2_pages_fence(p, next);
            if (!f) goto fail;
            bool advance = east_value_compare(f, key) <= 0;
            east_value_release(f);
            if (!advance) break;
            cur = next;
            if (seg) {
                east_value_release(seg);
                seg = NULL;
            }
        }
        if (cur == SIZE_MAX) {
            east_set_insert(missing, key);
            continue;
        }
        if (!seg) {
            seg = pages_segment_cached(p, cur);
            if (!seg) goto fail;
            if (!pages_tail_guard(p, cur, seg)) goto fail;
        }
        EastValue *v = east_dict_get(seg, key); /* borrowed */
        if (v) {
            east_dict_set(found, key, v); /* dict_set retains both */
        } else {
            east_set_insert(missing, key); /* set_insert retains */
        }
    }
    /* A key either one could not hold would be neither found nor missing. */
    if (east_memory_take_refusal()) {
        east_builtin_error("out of memory");
        goto fail;
    }
    if (seg) east_value_release(seg);
    if (missing_out)
        *missing_out = missing;
    else
        east_value_release(missing);
    return found;

fail:
    if (seg) east_value_release(seg);
    if (found) east_value_release(found);
    if (missing) east_value_release(missing);
    return NULL;
}

/* Segment `i` of a Set or Dict pager that reads its own bytes, as a scan reads
 * it: decoded fresh — under `pr`, frozen when `freeze` — and never cached, as
 * an Array scan's is, so a scan holds one segment at a time and leaves the
 * keyed reads' cache as it found it (#1129). The fences, verified once per
 * pager — they decode wire-shaped keys, so a projected decode is checked as a
 * whole one is — and the tail guard keep the disjointness contract #494 reads
 * it for: a cross-segment merge can never double-count a key. */
static EastValue *pages_segment_scanned(Beast2Pages *p, size_t i, const Beast2Projection *pr,
                                        bool freeze)
{
    if (p->type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: disjoint segment reads address Set and Dict roots");
        return NULL;
    }
    if (!p->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return NULL;
    }
    if (i >= p->index.count) {
        char msg[96];
        snprintf(msg, sizeof(msg), "beast2 v5: segment %zu out of range (%zu segments)", i,
                 p->index.count);
        east_builtin_error(msg);
        return NULL;
    }
    if (!pages_verify_fences(p)) return NULL;
    EastValue *seg = pages_decode_segment(p, i, pr, NULL, freeze);
    if (!seg) return NULL;
    if (!pages_tail_guard(p, i, seg)) {
        east_value_release(seg);
        return NULL;
    }
    return seg;
}

/* Segment `s` of a Set or Dict pager that reads its own bytes, as a keyed read
 * reads it — what a key range reads its two end segments by: its fences
 * verified, through the cache, where placing an end left it — so frozen, as a
 * cached segment is — and its greatest key checked against the next fence. */
static EastValue *pages_segment_kept(Beast2Pages *p, size_t s)
{
    if (!pages_verify_fences(p)) return NULL;
    EastValue *seg = pages_segment_cached(p, s);
    if (!seg) return NULL;
    if (!pages_tail_guard(p, s, seg)) {
        east_value_release(seg);
        return NULL;
    }
    return seg;
}

/* Rows [i0, i1) of a Set or Dict segment, as a collection of their own: the
 * segment itself where they are all of it. Takes the segment's reference. */
static EastValue *pages_segment_cut(EastValue *seg, size_t i0, size_t i1)
{
    bool is_dict = seg->kind == EAST_VAL_DICT;
    if (i0 == 0 && i1 == (is_dict ? east_dict_len(seg) : east_set_len(seg))) return seg;
    EastValue *part = is_dict ? east_dict_new(seg->data.dict.key_type, seg->data.dict.val_type)
                              : east_set_new(seg->data.set.elem_type);
    bool ok = part && (is_dict ? east_dict_extend_sorted(part, seg, i0, i1)
                               : east_set_extend_sorted(part, seg, i0, i1));
    east_value_release(seg);
    if (!ok) {
        if (part) east_value_release(part);
        east_builtin_error("out of memory");
        return NULL;
    }
    return part;
}

EastValue *east_beast2_pages_segment_disjoint(Beast2Pages *p, size_t i)
{
    if (!p) return NULL;
    if (p->view) return pages_view_segment(p, i, NULL);
    return pages_segment_scanned(p, i, p->proj, false);
}

EastValue *east_beast2_pages_segment_disjoint_projected(Beast2Pages *p, size_t i,
                                                        const Beast2Projection *pr)
{
    if (!p) return NULL;
    if (p->view) return pages_view_segment(p, i, pr);
    return pages_segment_scanned(p, i, pr, false);
}

EastType *east_beast2_pages_type(Beast2Pages *p)
{
    return p ? p->type : NULL;
}

/* ================================================================== */
/*  A key range of a paged collection (issue #1616)                     */
/* ================================================================== */

/*  A range of a lazily opened Set or Dict is a view: a pager that holds its
 *  two bounds, and reads through its source's pager — so an input keeps its
 *  one cache however many ranges are taken of it. Making a view reads
 *  nothing. Its rows are found when first needed, by placing each end: the
 *  source's fences are bisected, which reads nothing once they are verified,
 *  and the one segment that can hold the end is searched, through the cache.
 *  A range of a range is placed among the rows of the range it narrows, so it
 *  reads no segment outside that one's. From then the view's own index
 *  describes the source's segments it spans, each counted by the rows of it
 *  the range holds, and the segment entries answer for those — its first and
 *  last through the cache, their rows whole; those between them as a scan's,
 *  decoded fresh — so a loop, a whole decode and a host walk a view by the
 *  code they walk any pager by.
 *
 *  A placed view holds its rows by its first key and the first key past them,
 *  and nothing of the range it narrows: its value holds the source's value
 *  from then, in place of that range's. A body may narrow a range thousands
 *  of times, so a range of a range of a range is placed by a loop, outermost
 *  first, and a chain of them never placed is released by one
 *  (east_paged_release_contents) — never a recursion — and costs no more to
 *  read than the first.  */

/* One end of a view. */
typedef struct {
    EastValue *value; /* the bound, retained; NULL for an end left open */
    EastType *type;   /* its type, a leading part of the key's; retained */
    bool past;        /* the end is the first key PAST the bound, as a prefix's
                       * upper end is; otherwise the first at or past it */
} B2V5ViewEnd;

struct B2V5View {
    Beast2Pages *source; /* the pager every read goes through. Borrowed: the
                          * view's value holds the source's value, or — until
                          * it is placed — the range it narrows, which holds
                          * it in turn */
    Beast2Pages *parent; /* the range this view narrows while this one is not
                          * placed: placing it needs that one's rows. NULL once
                          * placed, and for a range of the source */
    EastValue *self;     /* the view's own value, borrowed: what placing it
                          * moves off the range it narrows */
    EastValue *root;     /* the source's value, borrowed: what the view's value
                          * holds once the view is placed */
    B2V5ViewEnd from;
    B2V5ViewEnd to;
    bool placed; /* lo, hi, their keys and the view's index are set */
    size_t lo;   /* the view's rows of the source: [lo, hi) */
    size_t hi;
    size_t first_segment; /* the source's segment the view's first one is */
    EastValue *lo_key;    /* the key at row lo, the view's first, retained; NULL
                           * where lo is the collection's first row, or the
                           * view holds nothing */
    EastValue *hi_key;    /* the key at row hi, the first past the view,
                           * retained; NULL where hi is the collection's end,
                           * or the view holds nothing */
};

static Beast2Pages *pages_view_source(Beast2Pages *p)
{
    return p->view ? p->view->source : p;
}

static void pages_view_free(B2V5View *view)
{
    if (!view) return;
    if (view->from.value) east_value_release(view->from.value);
    if (view->from.type) east_type_release(view->from.type);
    if (view->to.value) east_value_release(view->to.value);
    if (view->to.type) east_type_release(view->to.type);
    if (view->lo_key) east_value_release(view->lo_key);
    if (view->hi_key) east_value_release(view->hi_key);
    free(view);
}

/* Whether an end's test holds for a key: false, then true, over keys in order. */
static bool view_end_holds(const B2V5ViewEnd *end, EastValue *key)
{
    int order = east_key_bound_compare(key, end->value, end->type);
    return end->past ? order > 0 : order >= 0;
}

/* Whether a key is within a view, which reads nothing. Until it is placed, by
 * its bounds and those of every range it narrows, up to the first that is
 * placed; a placed view by its rows' first key and the first key past them: a
 * key between the bounds and outside the rows is no key the source holds
 * there. A loop up the ranges, never a recursion. */
static bool pages_view_holds_key(const Beast2Pages *p, EastValue *key)
{
    for (; p && p->view; p = p->view->parent) {
        const B2V5View *view = p->view;
        if (view->placed) {
            return view->hi > view->lo &&
                   (!view->lo_key || east_value_compare(key, view->lo_key) >= 0) &&
                   (!view->hi_key || east_value_compare(key, view->hi_key) < 0);
        }
        if (view->from.value && !view_end_holds(&view->from, key)) return false;
        if (view->to.value && view_end_holds(&view->to, key)) return false;
    }
    return true;
}

/* The source's rows before segment `s`. */
static size_t pages_rows_before(const Beast2Pages *p, size_t s)
{
    return s == 0 ? 0 : p->cumulative[s - 1];
}

/* The source's segment that holds `row`, a row within it. */
static size_t pages_segment_of_row(const Beast2Pages *p, size_t row)
{
    size_t lo = 0;
    size_t hi = p->index.count - 1;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        if (p->cumulative[mid] <= row)
            lo = mid + 1;
        else
            hi = mid;
    }
    return lo;
}

/* The row an end names among rows [w_lo, w_hi) of `p`, a pager with segments
 * and verified fences: the first of them whose key the end's test holds for,
 * or w_hi when it holds for none. The window is the whole collection, or the
 * rows of the range a narrower range is taken of — so placing an end never
 * reads a segment outside the range it narrows.
 *
 * The fences of the window's segments are bisected for the first the test
 * holds for; every key from there on passes. The segment before it is the
 * one that can still hold passing keys, at its end, so it is read, through
 * the cache, and its rows in the window searched — unless there is none
 * before it in the window, or the bound is a whole key that is that fence,
 * which every earlier key is before. A whole key gives every leaf of the
 * key — as many as the key has (east_key_leaves), as TypeScript counts them —
 * so a bound that leaves out only fields holding no leaf, an empty struct's,
 * is one too, and every runtime reads the same segments for it. With no
 * fence passing, that is the window's last segment. A window that starts
 * inside a segment has no fence at its first row, so that segment is never
 * skipped on a fence's word.
 *
 * `*key` is the key at `*row` where placing the end read it — a fence, or a
 * key of the segment searched — retained; NULL where the row is the window's
 * own first row or its end, which placing it did not read. */
static bool pages_place_end(Beast2Pages *p, const B2V5ViewEnd *end, size_t w_lo, size_t w_hi,
                            size_t *row, EastValue **key)
{
    *key = NULL;
    if (w_hi <= w_lo) {
        *row = w_lo;
        return true;
    }
    bool is_dict = p->type->kind == EAST_TYPE_DICT;
    EastType *key_type = is_dict ? p->type->data.dict.key : p->type->data.element;
    size_t first_seg = pages_segment_of_row(p, w_lo);
    size_t last_seg = pages_segment_of_row(p, w_hi - 1);
    bool from_fence = w_lo == pages_rows_before(p, first_seg);
    size_t lo = from_fence ? first_seg : first_seg + 1;
    size_t hi = last_seg + 1;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        EastValue *fence = east_beast2_pages_fence(p, mid);
        if (!fence) return false;
        bool holds = view_end_holds(end, fence);
        east_value_release(fence);
        if (holds)
            hi = mid;
        else
            lo = mid + 1;
    }
    size_t first = lo; /* the first segment whose fence passes; one past the last when none does */
    if (first == first_seg) {
        *row = w_lo; /* the window's first row passes */
        return true;
    }
    if (first <= last_seg && !end->past &&
        east_key_leaves(end->type) == east_key_leaves(key_type)) {
        EastValue *fence = east_beast2_pages_fence(p, first);
        if (!fence) return false;
        /* Compared as a bound is, leaf by leaf: a whole key's type need not be the key's. */
        if (east_key_bound_compare(fence, end->value, end->type) == 0) {
            *row = pages_rows_before(p, first);
            *key = fence;
            return true;
        }
        east_value_release(fence);
    }
    size_t s = first - 1;
    EastValue *seg = pages_segment_kept(p, s);
    if (!seg) return false;
    size_t base = pages_rows_before(p, s);
    size_t held = is_dict ? east_dict_len(seg) : east_set_len(seg);
    size_t a = w_lo > base ? w_lo - base : 0;
    size_t b = w_hi < base + held ? w_hi - base : held;
    size_t k = b;
    while (a < k) {
        size_t mid = a + (k - a) / 2;
        EastValue *at = is_dict ? east_dict_key_at(seg, mid) : east_set_at(seg, mid);
        if (view_end_holds(end, at))
            k = mid;
        else
            a = mid + 1;
    }
    *row = base + a;
    if (a < b) {
        /* Borrowed from the segment, which the cache may let go. */
        *key = is_dict ? east_dict_key_at(seg, a) : east_set_at(seg, a);
        east_value_retain(*key);
    } else if (*row < w_hi) {
        /* Past the window's rows of the segment: the next segment's first
         * row, whose key is its fence. */
        *key = east_beast2_pages_fence(p, first);
        if (!*key) {
            east_value_release(seg);
            return false;
        }
    }
    east_value_release(seg);
    return true;
}

/* The rows [*lo, *hi) between two ends among rows [w_lo, w_hi) of `p`, a pager
 * that reads its own bytes; each end NULL-valued for that end of the window.
 * Refuses where a keyed read refuses.
 *
 * `*lo_key` and `*hi_key`, where given, are the keys at `*lo` and `*hi` —
 * what a view holds its rows by — retained: each NULL where that row is the
 * window's own, which no read placed, and both NULL for a range that holds
 * nothing. */
static bool pages_place_rows(Beast2Pages *p, const B2V5ViewEnd *from, const B2V5ViewEnd *to,
                             size_t w_lo, size_t w_hi, size_t *lo, size_t *hi, EastValue **lo_key,
                             EastValue **hi_key)
{
    if (lo_key) *lo_key = NULL;
    if (hi_key) *hi_key = NULL;
    if (p->type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: a key range addresses Set and Dict roots");
        return false;
    }
    if (!p->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return false;
    }
    *lo = w_lo;
    *hi = w_hi;
    if (w_hi <= w_lo || (!from->value && !to->value)) return true;
    if (!pages_verify_fences(p)) return false;
    EastValue *first_key = NULL;
    EastValue *end_key = NULL;
    if (from->value && !pages_place_end(p, from, w_lo, w_hi, lo, &first_key)) return false;
    if (to->value && !pages_place_end(p, to, w_lo, w_hi, hi, &end_key)) {
        if (first_key) east_value_release(first_key);
        return false;
    }
    if (*hi <= *lo) {
        /* An inverted range holds nothing. */
        *hi = *lo;
    } else {
        if (lo_key && *lo != w_lo) {
            *lo_key = first_key;
            first_key = NULL;
        }
        if (hi_key && *hi != w_hi) {
            *hi_key = end_key;
            end_key = NULL;
        }
    }
    if (first_key) east_value_release(first_key);
    if (end_key) east_value_release(end_key);
    return true;
}

/* Places one view among the rows of the range it narrows, which is placed, or
 * of the whole collection, and sets its own index over the segments they
 * span; then lets that range go — the view's value holds the source's value
 * from here, in place of the range it narrows. */
static bool pages_view_place_within(Beast2Pages *p)
{
    B2V5View *view = p->view;
    Beast2Pages *source = view->source;
    const B2V5View *within = view->parent ? view->parent->view : NULL;
    size_t w_lo = within ? within->lo : 0;
    size_t w_hi = within ? within->hi : source->index.total;
    size_t lo, hi;
    EastValue *lo_key, *hi_key;
    if (!pages_place_rows(source, &view->from, &view->to, w_lo, w_hi, &lo, &hi, &lo_key, &hi_key))
        return false;
    size_t first = 0;
    size_t count = 0;
    if (hi > lo) {
        first = pages_segment_of_row(source, lo);
        count = pages_segment_of_row(source, hi - 1) - first + 1;
    }
    size_t *offsets = calloc(count ? count : 1, sizeof(size_t));
    size_t *counts = calloc(count ? count : 1, sizeof(size_t));
    size_t *cumulative = calloc(count ? count : 1, sizeof(size_t));
    if (!offsets || !counts || !cumulative) {
        free(offsets);
        free(counts);
        free(cumulative);
        if (lo_key) east_value_release(lo_key);
        if (hi_key) east_value_release(hi_key);
        east_builtin_error("out of memory");
        return false;
    }
    size_t running = 0;
    for (size_t k = 0; k < count; k++) {
        size_t base = pages_rows_before(source, first + k);
        size_t end = base + source->index.counts[first + k];
        counts[k] = (hi < end ? hi : end) - (lo > base ? lo : base);
        running += counts[k];
        cumulative[k] = running;
    }
    /* An end the window's own is the window's key there. */
    if (hi > lo && within) {
        if (lo == w_lo && within->lo_key) {
            lo_key = within->lo_key;
            east_value_retain(lo_key);
        }
        if (hi == w_hi && within->hi_key) {
            hi_key = within->hi_key;
            east_value_retain(hi_key);
        }
    }
    p->index.offsets = offsets;
    p->index.counts = counts;
    p->index.count = count;
    p->index.total = hi - lo;
    p->index.self_contained = true;
    p->cumulative = cumulative;
    view->lo = lo;
    view->hi = hi;
    view->first_segment = first;
    view->lo_key = lo_key;
    view->hi_key = hi_key;
    view->placed = true;
    view->parent = NULL;
    /* The range it narrows is let go last: what this view took of it is its
     * own by now, and letting it go may free it. */
    EastValue *self = view->self;
    if (self && self->data.paged.owner != view->root) {
        EastValue *narrowed = self->data.paged.owner;
        east_value_retain(view->root);
        self->data.paged.owner = view->root;
        east_value_release(narrowed);
    }
    return true;
}

/* Places a view: its rows of the source, within those of the range it
 * narrows, and its own index over the segments they span. Once; a view that
 * could not be placed is asked again at its next read, which fails the same
 * way. The ranges it narrows that are not yet placed are placed first,
 * outermost first, by a loop: a body may narrow a range thousands of times
 * before it reads one. */
static bool pages_view_place(Beast2Pages *p)
{
    if (p->view->placed) return true;
    size_t n = 0;
    for (Beast2Pages *at = p; at && !at->view->placed; at = at->view->parent)
        n++;
    Beast2Pages *few[8];
    Beast2Pages **chain = n <= 8 ? few : malloc(n * sizeof(*chain));
    if (!chain) {
        east_builtin_error("out of memory");
        return false;
    }
    size_t k = 0;
    for (Beast2Pages *at = p; at && !at->view->placed; at = at->view->parent)
        chain[k++] = at;
    bool placed = true;
    /* Each one placed lets go the range it narrows, placed just before it and
     * never read again here. */
    for (size_t i = n; placed && i-- > 0;)
        placed = pages_view_place_within(chain[i]);
    if (chain != few) free(chain);
    return placed;
}

/* The elements [*i0, *i1) of the source's segment a view's segment `k` is. */
static size_t pages_view_cut(const Beast2Pages *p, size_t k, size_t *i0, size_t *i1)
{
    const B2V5View *view = p->view;
    size_t s = view->first_segment + k;
    size_t base = pages_rows_before(view->source, s);
    size_t whole = view->source->index.counts[s];
    *i0 = view->lo > base ? view->lo - base : 0;
    *i1 = view->hi < base + whole ? view->hi - base : whole;
    return s;
}

/* Whether a placed view's segment `k` is one its ends do not lie in: those are
 * read as a scan reads them, and its first and last through the cache. */
static bool pages_view_between(const Beast2Pages *p, size_t k)
{
    return k > 0 && k + 1 < p->index.count;
}

static bool pages_view_segment_in_range(Beast2Pages *p, size_t k)
{
    if (!pages_view_place(p)) return false;
    if (k < p->index.count) return true;
    char msg[96];
    snprintf(msg, sizeof(msg), "beast2 v5: segment %zu out of range (%zu segments)", k,
             p->index.count);
    east_builtin_error(msg);
    return false;
}

/* Segment `k` of a view: the source's segment, held to the range's rows.
 *
 * The view's first and last segments are its end segments: read through the
 * cache, where placing the ends left them and the next range of the same
 * segment finds them, their rows whole — a cached segment has one shape for
 * the pager's life, so `pr` is refused there and the caller reads the segment
 * whole, as it does any segment a projection cannot serve, and
 * east_beast2_pages_segment_projects says so before a loop asks. One the range
 * cuts is copied down to the range's rows of it. The segments between the ends
 * are a scan's: decoded fresh, under `pr` when one is given, and never cached.
 * Every segment is read as the source's keyed reads read one: its fences
 * verified first, whichever ends the range has. */
static EastValue *pages_view_segment(Beast2Pages *p, size_t k, const Beast2Projection *pr)
{
    if (!pages_view_segment_in_range(p, k)) return NULL;
    Beast2Pages *source = p->view->source;
    size_t i0, i1;
    size_t s = pages_view_cut(p, k, &i0, &i1);
    if (pages_view_between(p, k))
        return pr ? east_beast2_pages_segment_disjoint_projected(source, s, pr)
                  : east_beast2_pages_segment_disjoint(source, s);
    if (pr && !east_beast2_projection_is_identity((Beast2Projection *)pr)) {
        east_builtin_error("beast2 v5: a range's end segment is read whole, through the cache");
        return NULL;
    }
    EastValue *seg = pages_segment_kept(source, s);
    return seg ? pages_segment_cut(seg, i0, i1) : NULL;
}

/* The first key of a view's segment `k`: the source's fence where the range
 * holds the segment from its start, and the range's first key otherwise. */
static EastValue *pages_view_fence(Beast2Pages *p, size_t i)
{
    if (!pages_view_segment_in_range(p, i)) return NULL;
    Beast2Pages *source = p->view->source;
    size_t i0, i1;
    size_t s = pages_view_cut(p, i, &i0, &i1);
    if (i0 == 0) return east_beast2_pages_fence(source, s);
    EastValue *seg = pages_segment_kept(source, s);
    if (!seg) return NULL;
    EastValue *key =
        source->type->kind == EAST_TYPE_DICT ? east_dict_key_at(seg, i0) : east_set_at(seg, i0);
    if (key) east_value_retain(key); /* borrowed from the segment */
    east_value_release(seg);
    return key;
}

int east_beast2_pages_end_key(Beast2Pages *p, bool greatest, EastValue **key_out)
{
    if (key_out) *key_out = NULL;
    if (!p || !key_out) {
        east_builtin_error("beast2 v5: an end key needs a pager and somewhere to put the key");
        return -1;
    }
    if (p->type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: an end key addresses Set and Dict roots");
        return -1;
    }
    Beast2Pages *source = pages_view_source(p);
    if (!source->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return -1;
    }
    if (!east_beast2_pages_prepare(p)) return -1;
    if (p->index.count == 0) return 0;
    /* Out of order, the first fence is not the least key, nor the last
     * segment's last key the greatest. */
    if (!pages_verify_fences(source)) return -1;
    if (!greatest) {
        *key_out = east_beast2_pages_fence(p, 0);
        return *key_out ? 1 : -1;
    }
    size_t s = p->index.count - 1;
    size_t i0 = 0;
    size_t i1 = p->index.counts[s];
    if (p->view) s = pages_view_cut(p, s, &i0, &i1);
    EastValue *seg = pages_segment_kept(source, s);
    if (!seg) return -1;
    EastValue *key = source->type->kind == EAST_TYPE_DICT ? east_dict_key_at(seg, i1 - 1)
                                                          : east_set_at(seg, i1 - 1);
    east_value_retain(key); /* borrowed from the segment, which the cache may let go */
    east_value_release(seg);
    *key_out = key;
    return 1;
}

/* A batched keyed read of a view: the keys the range holds are the source's
 * read, and every other key is missing. */
static EastValue *pages_view_get_keys(Beast2Pages *p, EastValue *keys, EastValue **missing_out)
{
    if (missing_out) *missing_out = NULL;
    if (p->type->kind != EAST_TYPE_DICT) {
        east_builtin_error("beast2 v5: get_keys addresses Dict roots");
        return NULL;
    }
    if (keys->kind != EAST_VAL_SET) {
        east_builtin_error("beast2 v5: get_keys takes a Set of keys");
        return NULL;
    }
    EastValue *within = east_set_new(p->type->data.dict.key);
    if (!within) return NULL;
    size_t n = east_set_len(keys);
    for (size_t i = 0; i < n; i++) {
        EastValue *key = east_set_at(keys, i);
        if (pages_view_holds_key(p, key)) east_set_insert(within, key);
    }
    EastValue *missing = NULL;
    EastValue *found = east_beast2_pages_get_keys(p->view->source, within, &missing);
    east_value_release(within);
    if (!found) return NULL;
    for (size_t i = 0; i < n; i++) {
        EastValue *key = east_set_at(keys, i);
        if (!pages_view_holds_key(p, key)) east_set_insert(missing, key);
    }
    if (east_memory_take_refusal()) {
        east_builtin_error("out of memory");
        east_value_release(found);
        east_value_release(missing);
        return NULL;
    }
    if (missing_out)
        *missing_out = missing;
    else
        east_value_release(missing);
    return found;
}

/* A view's own rows as a collection: what any read the pager cannot serve
 * decodes, and no row beyond them. A new collection, never frozen — a range
 * is one a body may change — of rows that decode as the source's do. Its
 * source stays lazy and its cache as it was. */
static EastValue *pages_view_decode(Beast2Pages *p)
{
    if (!pages_view_place(p)) return NULL;
    Beast2Pages *source = p->view->source;
    bool is_dict = source->type->kind == EAST_TYPE_DICT;
    /* Typed as the source reads: under a projection set at open, its rows are
     * the projected ones. */
    EastType *type = source->proj ? source->proj->root->proj : source->type;
    EastValue *rows = is_dict ? east_dict_new(type->data.dict.key, type->data.dict.value)
                              : east_set_new(type->data.element);
    if (!rows) {
        east_builtin_error("out of memory");
        return NULL;
    }
    for (size_t k = 0; k < p->index.count; k++) {
        EastValue *seg = pages_view_segment(p, k, NULL);
        if (!seg) {
            east_value_release(rows);
            return NULL;
        }
        size_t n = is_dict ? east_dict_len(seg) : east_set_len(seg);
        bool ok = is_dict ? east_dict_extend_sorted(rows, seg, 0, n)
                          : east_set_extend_sorted(rows, seg, 0, n);
        east_value_release(seg);
        if (!ok) {
            east_value_release(rows);
            east_builtin_error("out of memory");
            return NULL;
        }
    }
    return rows;
}

/* Whether a bound of this type may be read against a key of the pager's:
 * posts the refusal, in the words every runtime says, when it may not. */
static bool pages_bound_taken(Beast2Pages *p, EastKeyBoundName name, EastValue *value,
                              EastType *type)
{
    if (!value) return true;
    EastType *key_type =
        p->type->kind == EAST_TYPE_DICT ? p->type->data.dict.key : p->type->data.element;
    if (east_key_bound_type_ok(key_type, type)) return true;
    char *refusal = east_key_bound_refusal(name, key_type, type);
    east_builtin_error(refusal ? refusal : "out of memory");
    free(refusal);
    return false;
}

bool east_beast2_pages_range(Beast2Pages *p, EastValue *from, EastType *from_type, bool from_past,
                             EastValue *to, EastType *to_type, bool to_past, size_t *lo_out,
                             size_t *hi_out)
{
    if (!p || !lo_out || !hi_out) {
        east_builtin_error("beast2 v5: a range needs a pager and somewhere to put its rows");
        return false;
    }
    *lo_out = 0;
    *hi_out = 0;
    if (p->type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: a key range addresses Set and Dict roots");
        return false;
    }
    if (!pages_bound_taken(p, EAST_KEY_BOUND_FROM, from, from_type) ||
        !pages_bound_taken(p, EAST_KEY_BOUND_TO, to, to_type))
        return false;
    B2V5ViewEnd from_end = {from, from_type, from_past};
    B2V5ViewEnd to_end = {to, to_type, to_past};
    Beast2Pages *source = pages_view_source(p);
    /* Rows of a view are placed among its own, and numbered from its first. */
    size_t w_lo = 0;
    size_t w_hi = source->index.total;
    if (p->view) {
        if (!pages_view_place(p)) return false;
        w_lo = p->view->lo;
        w_hi = p->view->hi;
    }
    size_t lo, hi;
    if (!pages_place_rows(source, &from_end, &to_end, w_lo, w_hi, &lo, &hi, NULL, NULL))
        return false;
    *lo_out = lo - w_lo;
    *hi_out = hi - w_lo;
    return true;
}

EastValue *east_beast2_pages_range_rows(Beast2Pages *p, EastValue *from, EastType *from_type,
                                        bool from_past, EastValue *to, EastType *to_type,
                                        bool to_past)
{
    if (!p) {
        east_builtin_error("beast2 v5: a range's rows are read from a pager");
        return NULL;
    }
    if (p->view) {
        east_builtin_error("beast2 v5: a range's rows are read from the pager of its source, "
                           "not of a range");
        return NULL;
    }
    if (p->type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: a key range addresses Set and Dict roots");
        return NULL;
    }
    if (!pages_bound_taken(p, EAST_KEY_BOUND_FROM, from, from_type) ||
        !pages_bound_taken(p, EAST_KEY_BOUND_TO, to, to_type))
        return NULL;
    B2V5ViewEnd from_end = {from, from_type, from_past};
    B2V5ViewEnd to_end = {to, to_type, to_past};
    size_t lo, hi;
    if (!pages_place_rows(p, &from_end, &to_end, 0, p->index.total, &lo, &hi, NULL, NULL))
        return NULL;
    bool is_dict = p->type->kind == EAST_TYPE_DICT;
    /* Typed as the pager reads: under a projection set at open, its rows are
     * the projected ones. */
    EastType *type = p->proj ? p->proj->root->proj : p->type;
    EastValue *rows = is_dict ? east_dict_new(type->data.dict.key, type->data.dict.value)
                              : east_set_new(type->data.element);
    if (!rows) {
        east_builtin_error("out of memory");
        return NULL;
    }
    if (hi > lo) {
        size_t first = pages_segment_of_row(p, lo);
        size_t last = pages_segment_of_row(p, hi - 1);
        for (size_t s = first; s <= last; s++) {
            size_t base = pages_rows_before(p, s);
            size_t whole = p->index.counts[s];
            size_t i0 = lo > base ? lo - base : 0;
            size_t i1 = hi < base + whole ? hi - base : whole;
            /* Its end segments through the cache, where placing its ends left
             * them, as a view reads them; those between fresh, decoded frozen. */
            EastValue *seg = s == first || s == last ? pages_segment_kept(p, s)
                                                     : pages_segment_scanned(p, s, p->proj, true);
            bool ok = seg && (is_dict ? east_dict_extend_sorted(rows, seg, i0, i1)
                                      : east_set_extend_sorted(rows, seg, i0, i1));
            if (seg) east_value_release(seg);
            if (!ok) {
                east_value_release(rows);
                if (seg) east_builtin_error("out of memory");
                return NULL;
            }
        }
    }
    east_value_set_frozen(rows);
    return rows;
}

bool east_beast2_pages_segment_projects(Beast2Pages *p, size_t i)
{
    if (!p) return false;
    if (p->view) {
        /* One between the range's ends, as the source would decode it; never
         * an end segment, which is read whole, through the cache. */
        if (!pages_view_place(p)) return false;
        return i < p->index.count && pages_view_between(p, i) &&
               east_beast2_pages_segment_projects(p->view->source, p->view->first_segment + i);
    }
    /* A Set's elements are its keys, which a projection never drops. */
    return p->type->kind != EAST_TYPE_SET;
}

size_t east_beast2_pages_stored_segment_count(Beast2Pages *p)
{
    return p ? pages_view_source(p)->index.count : 0;
}

/* ================================================================== */
/*  Lazy pager-backed collection values (issue #505)                    */
/* ================================================================== */

/* Whether every value of `t` is value-semantic for the lazy paged contract:
 * no East-mutable container (Array/Set/Dict/Ref — a write through a freshly
 * decoded pager-served element would be dropped) and no identity-compared or
 * state-carrying kind (Vector/Matrix under `Is`; functions' captures).
 * Structs/variants/scalars compare by value and have no in-place mutation
 * builtins. Mirrors the TS gate (east lazy.ts `isBeast2LazySafe`).
 * `recursive` carries the enclosing Recursive wrapper for cycle protection
 * (self-references point back at the wrapper). */
static bool lazy_safe_element(const EastType *t, const EastType *recursive)
{
    if (!t) return false;
    if (t == recursive) return true; /* back-reference: already on the checked path */
    switch (t->kind) {
    case EAST_TYPE_NEVER:
    case EAST_TYPE_NULL:
    case EAST_TYPE_BOOLEAN:
    case EAST_TYPE_INTEGER:
    case EAST_TYPE_FLOAT:
    case EAST_TYPE_STRING:
    case EAST_TYPE_DATETIME:
    case EAST_TYPE_BLOB:
        return true;
    case EAST_TYPE_STRUCT:
        for (size_t i = 0; i < t->data.struct_.num_fields; i++)
            if (!lazy_safe_element(t->data.struct_.fields[i].type, recursive)) return false;
        return true;
    case EAST_TYPE_VARIANT:
        for (size_t i = 0; i < t->data.variant.num_cases; i++)
            if (!lazy_safe_element(t->data.variant.cases[i].type, recursive)) return false;
        return true;
    case EAST_TYPE_RECURSIVE:
        return lazy_safe_element(t->data.recursive.node, t);
    default:
        /* Array/Set/Dict/Ref, Vector/Matrix, Function/AsyncFunction. */
        return false;
    }
}

/* The frozen-open variant of lazy_safe_element (issue #539): frozen values
 * cannot be mutated and frozen collections (incl. Vector/Matrix) compare as
 * value types under Is, so fresh per-segment decodes are unobservable for
 * every shape except Ref (the explicit identity cell — identity across fresh
 * decodes cannot be kept without pinning) and functions (a decoded closure
 * re-creates any mutable state it captured; captures stay mutable even in a
 * frozen decode). Mirrors the TS gate (east lazy.ts, frozen mode). */
static bool lazy_safe_element_frozen(const EastType *t, const EastType *recursive)
{
    if (!t) return false;
    if (t == recursive) return true; /* back-reference: already on the checked path */
    switch (t->kind) {
    case EAST_TYPE_REF:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return false;
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
        return lazy_safe_element_frozen(t->data.element, recursive);
    case EAST_TYPE_DICT:
        return lazy_safe_element_frozen(t->data.dict.key, recursive) &&
               lazy_safe_element_frozen(t->data.dict.value, recursive);
    case EAST_TYPE_STRUCT:
        for (size_t i = 0; i < t->data.struct_.num_fields; i++)
            if (!lazy_safe_element_frozen(t->data.struct_.fields[i].type, recursive)) return false;
        return true;
    case EAST_TYPE_VARIANT:
        for (size_t i = 0; i < t->data.variant.num_cases; i++)
            if (!lazy_safe_element_frozen(t->data.variant.cases[i].type, recursive)) return false;
        return true;
    case EAST_TYPE_RECURSIVE:
        return lazy_safe_element_frozen(t->data.recursive.node, t);
    default:
        /* Scalars, Blob, Vector, Matrix — all value types when frozen. */
        return true;
    }
}

/* The root-level shape gate: only collection roots whose element (and key)
 * shapes are value-semantic may open lazily; anything else must decode
 * eagerly. Non-collection roots pass through to east_beast2_pages_new's own
 * (more specific) refusal. `frozen` collapses the gate to the Ref/function
 * exclusions above. */
static bool lazy_shape_safe(const EastType *type, bool frozen)
{
    if (!type) return false;
    bool (*safe)(const EastType *, const EastType *) =
        frozen ? lazy_safe_element_frozen : lazy_safe_element;
    switch (type->kind) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
        return safe(type->data.element, NULL);
    case EAST_TYPE_DICT:
        return safe(type->data.dict.key, NULL) && safe(type->data.dict.value, NULL);
    default:
        return true;
    }
}

/* Post the shape-gate refusal for a type that must decode eagerly instead:
 * the plain gate (#516) excludes every element shape East can mutate in
 * place or observe by identity; the frozen gate (#539) collapses to the
 * Ref/function exclusions. */
static bool lazy_shape_gate(const EastType *type, bool frozen)
{
    if (!type || lazy_shape_safe(type, frozen)) return true;
    east_builtin_error(frozen
                           ? "beast2 v5: frozen lazy paged values need element shapes without a "
                             "Ref (an identity cell) or function values (captured state) — such "
                             "shapes must decode eagerly"
                           : "beast2 v5: lazy paged values need value-semantic element shapes — "
                             "an element containing an Array/Set/Dict/Ref (mutable in place) or a "
                             "Vector/Matrix/function (identity-compared) must decode eagerly");
    return false;
}

/* The one constructor behind every lazy open: the pager, then the value
 * born with its ownership of `data` settled (see east_paged_new) — there is
 * no state in which the bytes could be released under a mode the caller did
 * not ask for. On NULL nothing of the caller's has been taken: the bytes
 * stay theirs, an owner is not retained, a release callback never fires. */
static EastValue *open_paged_common(uint8_t *data, size_t len, EastType *type, bool frozen,
                                    bool owns_data, EastValue *owner,
                                    void (*release)(void *ctx, uint8_t *data, size_t len),
                                    void *release_ctx)
{
    Beast2Pages *pages = east_beast2_pages_new(data, len, type);
    if (!pages) return NULL;
    /* Random access (and therefore every pager-served operation) needs
     * self-contained segments; refuse now rather than on first read. */
    if (!east_beast2_pages_self_contained(pages)) {
        east_beast2_pages_free(pages);
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — lazy paged values need "
                           "self-contained segments");
        return NULL;
    }
    pages->frozen = frozen;
    EastValue *v = east_paged_new(pages, data, len, owns_data, owner, release, release_ctx);
    if (!v) {
        east_beast2_pages_free(pages);
        return NULL;
    }
    if (frozen) east_value_set_frozen(v);
    return v;
}

EastValue *east_beast2_open_paged(uint8_t *data, size_t len, EastType *type)
{
    /* Shape gate (#516): element shapes East can mutate in place (or observe
     * by identity) must not be served as fresh pager decodes — the caller
     * falls back to the eager whole decode, which is always correct. */
    if (!lazy_shape_gate(type, false)) return NULL;
    return open_paged_common(data, len, type, false, true, NULL, NULL, NULL);
}

EastValue *east_beast2_open_paged_frozen(uint8_t *data, size_t len, EastType *type)
{
    /* The collapsed frozen gate (#539): only Ref- and function-bearing
     * element shapes still force the eager (frozen) decode. */
    if (!lazy_shape_gate(type, true)) return NULL;
    return open_paged_common(data, len, type, true, true, NULL, NULL, NULL);
}

EastValue *east_beast2_open_paged_view(const uint8_t *data, size_t len, EastType *type, bool frozen)
{
    if (!lazy_shape_gate(type, frozen)) return NULL;
    return open_paged_common((uint8_t *)data, len, type, frozen, false, NULL, NULL, NULL);
}

EastValue *east_beast2_open_paged_owned(EastValue *owner, const uint8_t *data, size_t len,
                                        EastType *type, bool frozen)
{
    if (!owner) {
        east_builtin_error("beast2 v5: an owned lazy open needs the value that owns the bytes");
        return NULL;
    }
    if (!lazy_shape_gate(type, frozen)) return NULL;
    return open_paged_common((uint8_t *)data, len, type, frozen, false, owner, NULL, NULL);
}

EastValue *east_beast2_open_paged_external(uint8_t *data, size_t len, EastType *type, bool frozen,
                                           void (*release)(void *ctx, uint8_t *data, size_t len),
                                           void *ctx)
{
    if (!release) {
        east_builtin_error("beast2 v5: an external lazy open needs a release callback");
        return NULL;
    }
    if (!lazy_shape_gate(type, frozen)) return NULL;
    /* On NULL the bytes stay the caller's and the callback never fires — the
     * same ownership rule east_beast2_open_paged applies to its free(). */
    return open_paged_common(data, len, type, frozen, false, NULL, release, ctx);
}

/* The whole collection behind a manifest pager: every segment decoded into
 * one container in order, one ascent check running across them — what a
 * whole read of a manifest is, there being no one blob to decode. */
static EastValue *pages_decode_whole(Beast2Pages *p, bool frozen)
{
    EastValue *whole = b2v5_new_segment_container(p->type, p->index.total);
    if (!whole) return NULL;
    if (frozen) east_value_set_frozen(whole);
    B2V5OrderCheck order = {0};
    bool ok = true;
    for (size_t i = 0; ok && i < p->index.count; i++) {
        B2V5FrameView view;
        if (!pages_frame_open(p, i, &view)) {
            ok = false; /* error already posted */
            break;
        }
        size_t sm_mark = p->sm->num_stacks;
        B2V5Frames f;
        B2V5DecodeCtx ctx;
        uint64_t n = 0;
        b2v5_frames_init(&f, view.data, view.len, view.offset);
        b2v5_dec_ctx_init(&ctx, p->sm);
        ctx.frozen = frozen;
        ok = b2v5_frames_next(&f) && read_varint_checked(f.chunk, f.chunk_len, &f.chunk_off, &n) &&
             n == (uint64_t)p->index.counts[i] &&
             b2_container_count_within_bounds(n, p->type, f.chunk_len - f.chunk_off) &&
             b2v5_decode_elements_into(whole, p->type, n, f.chunk, f.chunk_len, &f.chunk_off, &ctx,
                                       p->type->kind == EAST_TYPE_ARRAY ? NULL : &order) &&
             b2v5_chunk_exhausted(&f) && p->sm->num_stacks == sm_mark;
        b2v5_dec_ctx_free(&ctx);
        b2v5_frames_dispose(&f);
        pages_frame_close(p, &view);
        if (!ok) {
            /* Keep a specific posted message (the canonical-order violation,
             * say) over the generic one. */
            char *specific = east_builtin_get_error();
            if (specific) {
                east_builtin_error(specific);
                free(specific);
            } else {
                char msg[96];
                snprintf(msg, sizeof(msg), "beast2 v5: manifest segment %zu is malformed", i);
                east_builtin_error(msg);
            }
        }
    }
    b2v5_order_check_dispose(&order);
    if (!ok) {
        east_value_release(whole);
        return NULL;
    }
    p->segments_decoded += p->index.count;
    return whole;
}

EastValue *east_beast2_open_paged_manifest(EastValue *manifest, EastType *type, bool frozen,
                                           const Beast2SegmentSource *source)
{
    if (!lazy_shape_gate(type, frozen)) {
        if (source && source->free) source->free(source->ctx);
        return NULL;
    }
    Beast2Pages *pages = east_beast2_pages_new_manifest(manifest, type, source);
    if (!pages) return NULL;
    pages->frozen = frozen;
    /* No bytes of its own: every read goes through the pager's source. */
    EastValue *v = east_paged_new(pages, NULL, 0, false, NULL, NULL, NULL);
    if (!v) {
        east_beast2_pages_free(pages);
        return NULL;
    }
    if (frozen) east_value_set_frozen(v);
    return v;
}

EastValue *east_beast2_decode_manifest(EastValue *manifest, EastType *type, bool frozen,
                                       const Beast2SegmentSource *source)
{
    Beast2Pages *pages = east_beast2_pages_new_manifest(manifest, type, source);
    if (!pages) return NULL;
    EastValue *whole = pages_decode_whole(pages, frozen);
    east_beast2_pages_free(pages);
    return whole;
}

EastValue *east_paged_hydrated(EastValue *v)
{
    if (!v || v->kind != EAST_VAL_PAGED) return v;
    if (v->data.paged.hydrated) return v->data.paged.hydrated;
    /* A frozen open hydrates frozen, so the eager child enforces the same
     * contract the pager-served reads did. A manifest has no one blob, so its
     * pager decodes it segment by segment. */
    Beast2Pages *pages = v->data.paged.pages;
    long before = east_resident_kb();
    if (pages->view) {
        /* A range decodes its own rows and no others, into a collection of
         * its own — not frozen, as a range is a collection a body may change —
         * and its source is left lazy, the cache it reads through as it was. */
        EastValue *rows = pages_view_decode(pages);
        if (!rows) return NULL;
        /* A host that hands a range out read-only brands the view frozen as
         * it makes it: its rows are then a frozen collection too. */
        if (v->data.paged.frozen) east_value_set_frozen(rows);
        long added = east_resident_kb() - before;
        pages->hydrated_kb = added > 0 ? added : 0;
        rows->iter_lock += v->iter_lock;
        v->data.paged.hydrated = rows;
        return rows;
    }
    /* The whole decode is one call of the collection's entry. */
    east_profile_paged_enter(pages->label);
    EastValue *whole = pages->manifest ? pages_decode_whole(pages, v->data.paged.frozen)
                       : v->data.paged.frozen
                           ? east_beast2_decode_full_frozen(v->data.paged.data, v->data.paged.len,
                                                            east_beast2_pages_type(pages))
                           : east_beast2_decode_full(v->data.paged.data, v->data.paged.len,
                                                     east_beast2_pages_type(pages));
    east_profile_paged_exit();
    if (!whole) return NULL;
    long grown = east_resident_kb() - before;
    pages->hydrated_kb = grown > 0 ? grown : 0;
    /* Every read goes to the whole value from here, so the segments the
     * pager decoded for earlier reads are dead weight beside it. */
    pages_cache_clear(pages);
    /* Iteration locks taken on the wrapper carry over, so a body that
     * hydrates mid-loop still cannot mutate the collection it iterates. */
    whole->iter_lock += v->iter_lock;
    v->data.paged.hydrated = whole;
    return whole;
}

EastValue *east_beast2_open_paged_range(EastValue *source, EastValue *from, EastType *from_type,
                                        bool from_past, EastValue *to, EastType *to_type,
                                        bool to_past)
{
    if (!source || source->kind != EAST_VAL_PAGED || !source->data.paged.pages ||
        source->data.paged.hydrated) {
        east_builtin_error("beast2 v5: a paged range is taken of a lazily opened collection "
                           "that still reads from its pager");
        return NULL;
    }
    Beast2Pages *parent = source->data.paged.pages;
    if (parent->type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: a key range addresses Set and Dict roots");
        return NULL;
    }
    if (!pages_bound_taken(parent, EAST_KEY_BOUND_FROM, from, from_type) ||
        !pages_bound_taken(parent, EAST_KEY_BOUND_TO, to, to_type))
        return NULL;
    Beast2Pages *p = calloc(1, sizeof(*p));
    B2V5View *view = calloc(1, sizeof(*view));
    if (!p || !view) {
        free(p);
        free(view);
        east_builtin_error("out of memory");
        return NULL;
    }
    p->type = parent->type;
    east_type_retain(p->type);
    p->cache_head = B2V5_NO_ENTRY;
    p->cache_tail = B2V5_NO_ENTRY;
    p->cache_free = B2V5_NO_ENTRY;
    p->run_last = SIZE_MAX;
    p->view = view;
    view->source = pages_view_source(parent);
    /* A range of a range holds it until this one is placed among its rows. */
    view->parent = parent->view ? parent : NULL;
    view->root = parent->view ? parent->view->root : source;
    view->from.past = from_past;
    view->to.past = to_past;
    if (from) {
        view->from.value = from;
        east_value_retain(from);
        view->from.type = from_type;
        east_type_retain(from_type);
    }
    if (to) {
        view->to.value = to;
        east_value_retain(to);
        view->to.type = to_type;
        east_type_retain(to_type);
    }
    /* The view holds the value it narrows, as a lazily opened Blob's
     * collection holds its Blob: the pagers it reads through outlive it. Once
     * placed it holds the source's value in its place. It is not frozen,
     * whatever its source is. */
    EastValue *v = east_paged_new(p, NULL, 0, false, source, NULL, NULL);
    if (!v) {
        east_beast2_pages_free(p);
        east_builtin_error("out of memory");
        return NULL;
    }
    view->self = v;
    return v;
}

long east_paged_hydrated_kb(EastValue *v)
{
    if (!v || v->kind != EAST_VAL_PAGED || !v->data.paged.hydrated || !v->data.paged.pages)
        return -1;
    return v->data.paged.pages->hydrated_kb;
}

void east_paged_set_label(EastValue *v, const char *label)
{
    if (!v || v->kind != EAST_VAL_PAGED || !v->data.paged.pages) return;
    Beast2Pages *p = v->data.paged.pages;
    free(p->label);
    p->label = label ? strdup(label) : NULL;
}

bool east_beast2_pages_find_sorted(Beast2Pages *p, EastValue *target, bool last, size_t *index_out)
{
    if (!p || !target || !index_out) {
        east_builtin_error("beast2 v5: find_sorted needs a pager, a target and an out param");
        return false;
    }
    *index_out = 0;
    if (p->type->kind != EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: find_sorted addresses Array roots");
        return false;
    }
    if (p->proj) {
        east_builtin_error("beast2 v5: find_sorted needs whole elements — the file is sorted by "
                           "the full element, and a projection changes comparisons; open without "
                           "project= to search");
        return false;
    }
    if (!p->index.self_contained) {
        east_builtin_error("beast2 v5: blob has cross-segment aliasing — random access needs "
                           "self-contained segments");
        return false;
    }
    if (p->index.count == 0) return true;

    /* The global insertion index decomposes: the last segment whose fence is
     * < target (<= for the upper bound) owns the boundary — everything before
     * it is entirely below — and the in-segment binary search adds its base.
     * Duplicates spanning segments make fences merely non-decreasing, which
     * both searches tolerate; sortedness itself is the caller's contract,
     * exactly as in the eager ArrayFindSorted* builtins. */
    size_t s;
    if (!pages_fence_search(p, target, last, &s)) return false;
    if (s == SIZE_MAX) s = 0;
    EastValue *seg = pages_segment_cached(p, s);
    if (!seg) return false;
    size_t lo = 0;
    size_t hi = east_array_len(seg);
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        int c = east_value_compare(east_array_get(seg, mid), target);
        if (last ? c <= 0 : c < 0) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    east_value_release(seg);
    *index_out = (s == 0 ? 0 : p->cumulative[s - 1]) + lo;
    return true;
}

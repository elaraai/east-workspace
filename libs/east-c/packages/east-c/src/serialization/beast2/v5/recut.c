/*
 * Re-cutting — the C mirror of TypeScript's recutBeast2For and its Recutter
 * (libs/east/src/serialization/beast2/v5/recut.ts): a collection's pieces in,
 * in order, and the canonical whole out, segment by segment.
 *
 * The cut rule decides where a segment starts from the elements since the last
 * boundary and nothing else. So a piece the Writer wrote cuts where the whole
 * cuts from the first boundary the two share: once the whole starts a segment
 * where the piece started one, every later segment of the piece is a segment
 * of the whole, byte for byte, and is carried over without being read. Only
 * where the two can disagree is anything cut again: at a seam, where a piece's
 * last segment ended only because the piece did, and through elements given
 * one by one, until the whole starts a segment where a piece does again.
 *
 * What comes out is what the Writer writes for the whole value, segment for
 * segment, in every runtime: the shared corpus holds east-c, east-node and
 * east-py to the same bytes, and each refusal here is TypeScript's.
 *
 * A segment that is read is held to the Writer's bytes element by element, by
 * the walk that takes no others (canonical.c): each element is stepped over,
 * never decoded, and moved as the bytes it is stored in.
 */

#include "recut.h"

#include <east/type_of_type.h>

#include <stdarg.h>

/* ================================================================== */
/*  Messages                                                           */
/* ================================================================== */

void b2v5_recut_post(const char *fmt, ...)
{
    char fixed[512];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(fixed, sizeof(fixed), fmt, ap);
    va_end(ap);
    if (n < 0) {
        east_builtin_error("beast2 v5: a re-cut failed");
        return;
    }
    if ((size_t)n < sizeof(fixed)) {
        east_builtin_error(fixed);
        return;
    }
    /* A printed key or type may be any length. */
    char *whole = malloc((size_t)n + 1);
    if (!whole) {
        east_builtin_error(fixed);
        return;
    }
    va_start(ap, fmt);
    vsnprintf(whole, (size_t)n + 1, fmt, ap);
    va_end(ap);
    east_builtin_error(whole);
    free(whole);
}

void b2v5_recut_keep_error(const char *fallback)
{
    char *posted = east_builtin_get_error();
    east_builtin_error(posted ? posted : fallback);
    free(posted);
}

char *b2v5_recut_print_type(EastType *type)
{
    if (!east_type_type) east_type_of_type_init();
    EastValue *value = east_type_to_value(type);
    char *printed = value ? east_print_value(value, east_type_type) : NULL;
    if (value) east_value_release(value);
    return printed;
}

/* A segment whose bytes a decoder refused is not that segment: in the
 * decoder's words where it gave any. */
static B2V5RecutStatus segment_refused(void)
{
    b2v5_recut_keep_error("beast2 v5: a segment does not decode");
    return B2V5_RECUT_SEGMENT;
}

/* What a writer, a reader or a sink refused, in its own words. */
static B2V5RecutStatus failed(void)
{
    b2v5_recut_keep_error("beast2 v5: a re-cut could not write its segments");
    return B2V5_RECUT_FAILED;
}

/* ================================================================== */
/*  A segment read                                                     */
/* ================================================================== */

struct B2V5SegmentContent {
    B2V5RecutSink io;   /* where the blob came from, and goes back to */
    B2V5SegmentRef ref; /* the reference it was read for */
    const uint8_t *blob;
    size_t blob_len;
    bool held;         /* io.read handed the blob over */
    EastType *type;    /* the collection's (borrowed) */
    EastSourceMap *sm; /* the segment's header's: one reference */
    B2V5Frames frames; /* the frame's logical bytes: the count, then the elements */
    size_t start;      /* where the first element starts in them */
    size_t count;
    bool frozen;
    /* How an element is stepped over: by the strict walk, or, for a type that
     * holds a function, which no walk steps over, by decoding it. */
    bool decodes;
    B2V5Walker walker;
    size_t next;   /* the element next() gives */
    size_t offset; /* where it starts */
};

/* Holds the blob to its reference: of the collection's type, one segment, the
 * count the reference says. */
static B2V5RecutStatus content_open(B2V5SegmentContent *c, const char *reader)
{
    Beast2SpliceExtents *extents = east_beast2_splice_extents(c->blob, c->blob_len);
    if (!extents) return segment_refused();

    B2V5Header header;
    if (!b2v5_read_header(c->blob, c->blob_len, &header)) {
        east_beast2_splice_extents_free(extents);
        return segment_refused();
    }
    /* The elements decode against the segment's own map. */
    c->sm = header.sm;
    header.sm = NULL;
    if (!east_type_equal(header.root_type, c->type)) {
        char *wire = b2v5_recut_print_type(header.root_type);
        char *declared = b2v5_recut_print_type(c->type);
        b2v5_recut_post("beast2 v5: %s: a segment holds %s, not %s", reader, wire ? wire : "?",
                        declared ? declared : "?");
        free(wire);
        free(declared);
        b2v5_header_dispose(&header);
        east_beast2_splice_extents_free(extents);
        return B2V5_RECUT_SEGMENT;
    }
    b2v5_header_dispose(&header);

    if (extents->segment_count != 1 || extents->counts[0] != c->ref.count) {
        if (extents->segment_count == 1)
            b2v5_recut_post("beast2 v5: %s: a segment's reference says %zu elements, and its blob "
                            "holds %zu elements",
                            reader, c->ref.count, extents->counts[0]);
        else
            b2v5_recut_post("beast2 v5: %s: a segment's reference says %zu elements, and its blob "
                            "holds %zu segments",
                            reader, c->ref.count, extents->segment_count);
        east_beast2_splice_extents_free(extents);
        return B2V5_RECUT_SEGMENT;
    }
    size_t frame_at = extents->offsets[0];
    east_beast2_splice_extents_free(extents);

    b2v5_frames_init(&c->frames, c->blob, c->blob_len, frame_at);
    if (!b2v5_frames_next(&c->frames)) return segment_refused();
    uint64_t count = 0;
    size_t at = 0;
    if (!read_varint_checked(c->frames.chunk, c->frames.chunk_len, &at, &count)) {
        east_builtin_error("beast2 v5: a segment's frame does not hold its element count");
        return B2V5_RECUT_SEGMENT;
    }
    if (count != (uint64_t)c->ref.count) {
        b2v5_recut_post("beast2 v5: %s: a segment's frame declares %llu elements, its index %zu",
                        reader, (unsigned long long)count, c->ref.count);
        return B2V5_RECUT_SEGMENT;
    }
    c->start = at;
    c->count = c->ref.count;
    b2v5_segment_content_rewind(c);
    return B2V5_RECUT_OK;
}

B2V5RecutStatus b2v5_segment_content_read(const B2V5RecutSink *io, const B2V5SegmentRef *ref,
                                          EastType *type, bool frozen, const char *reader,
                                          B2V5SegmentContent **out)
{
    *out = NULL;
    B2V5SegmentContent *c = calloc(1, sizeof(*c));
    if (!c) {
        east_builtin_error("beast2 v5: out of memory reading a segment");
        return B2V5_RECUT_FAILED;
    }
    c->io = *io;
    c->ref = *ref;
    c->type = type;
    c->frozen = frozen;
    c->decodes = east_type_holds_function(type);
    /* What the reader refuses is the caller's own, and passes on as it is. */
    if (!io->read(io->ctx, ref, &c->blob, &c->blob_len)) {
        free(c);
        return failed();
    }
    c->held = true;
    B2V5RecutStatus status = content_open(c, reader);
    if (status != B2V5_RECUT_OK) {
        b2v5_segment_content_free(c);
        return status;
    }
    *out = c;
    return B2V5_RECUT_OK;
}

size_t b2v5_segment_content_logical_bytes(const B2V5SegmentContent *content)
{
    return content->frames.chunk_len - content->start;
}

void b2v5_segment_content_rewind(B2V5SegmentContent *content)
{
    content->next = 0;
    content->offset = content->start;
}

/* The type of what an element starts with — an Array's or a Set's element, a
 * Dict pair's key — and of what follows it: a Dict's value, or NULL. */
static EastType *content_head_type(const B2V5SegmentContent *content, EastType **rest)
{
    EastType *type = content->type;
    if (type->kind == EAST_TYPE_DICT) {
        *rest = type->data.dict.value;
        return type->data.dict.key;
    }
    *rest = NULL;
    return type->data.element;
}

/* Decodes one element at d[0, len) against one definition table, as it was
 * written: what it starts with into *head and, where `rest` is a type, what
 * follows into *value, each the caller's reference. *key_len is where the
 * first ends, and *end where the element does. False, with nothing held, when
 * it does not decode. */
static bool content_decode(const B2V5SegmentContent *content, const uint8_t *d, size_t len,
                           EastValue **head, EastValue **value, size_t *key_len, size_t *end)
{
    EastType *rest = NULL;
    EastType *head_type = content_head_type(content, &rest);
    B2V5DecodeCtx ctx;
    b2v5_dec_ctx_init(&ctx, content->sm);
    ctx.frozen = content->frozen;
    size_t at = 0;
    *value = NULL;
    *head = b2v5_decode_value(d, len, &at, head_type, &ctx);
    *key_len = at;
    bool ok = *head != NULL;
    if (ok && rest) {
        *value = b2v5_decode_value(d, len, &at, rest, &ctx);
        ok = *value != NULL;
    }
    b2v5_dec_ctx_free(&ctx);
    if (!ok && *head) {
        east_value_release(*head);
        *head = NULL;
    }
    *end = at;
    return ok;
}

B2V5RecutStatus b2v5_segment_content_next(B2V5SegmentContent *content, B2V5SegmentElement *out,
                                          bool *done)
{
    memset(out, 0, sizeof(*out));
    const uint8_t *logical = content->frames.chunk;
    size_t len = content->frames.chunk_len;
    if (content->next >= content->count) {
        *done = true;
        if (content->offset != len) {
            b2v5_recut_post("beast2 v5: %zu logical bytes after a segment's last element",
                            len - content->offset);
            return B2V5_RECUT_SEGMENT;
        }
        return B2V5_RECUT_OK;
    }
    *done = false;

    EastType *type = content->type;
    size_t start = content->offset;
    size_t length = 0;
    size_t key_len = 0;
    if (content->decodes) {
        EastValue *head = NULL;
        EastValue *value = NULL;
        if (!content_decode(content, logical + start, len - start, &head, &value, &key_len,
                            &length))
            return segment_refused();
        east_value_release(head);
        if (value) east_value_release(value);
    } else {
        /* An empty definition table for every element: an element's aliasing
         * is its own, so one that refers to a container outside itself is
         * refused here, rather than moved by byte copy away from what it
         * refers to. */
        B2V5Walker *walker = &content->walker;
        walker->n_defs = 0;
        EastType *rest = NULL;
        EastType *head_type = content_head_type(content, &rest);
        size_t at = start;
        bool ok = b2v5_walk_value(walker, logical, len, &at, head_type);
        key_len = at - start;
        if (ok && rest) ok = b2v5_walk_value(walker, logical, len, &at, rest);
        if (!ok) {
            if (walker->oom) {
                walker->oom = false;
                east_builtin_error("beast2 v5: out of memory reading a segment");
                return B2V5_RECUT_FAILED;
            }
            b2v5_recut_post("beast2 v5: %s", walker->reason);
            return B2V5_RECUT_SEGMENT;
        }
        length = at - start;
    }

    out->bytes = logical + start;
    out->len = length;
    out->key_len = type->kind == EAST_TYPE_ARRAY ? 0 : key_len;
    content->offset = start + length;
    content->next++;
    return B2V5_RECUT_OK;
}

B2V5RecutStatus b2v5_segment_content_key(const B2V5SegmentContent *content,
                                         const B2V5SegmentElement *element, EastValue **out)
{
    *out = NULL;
    EastType *type = content->type;
    if (type->kind == EAST_TYPE_ARRAY) {
        east_builtin_error("beast2 v5: an Array's elements have no keys");
        return B2V5_RECUT_FAILED;
    }
    EastType *rest = NULL;
    EastType *key_type = content_head_type(content, &rest);
    B2V5DecodeCtx ctx;
    b2v5_dec_ctx_init(&ctx, content->sm);
    ctx.frozen = content->frozen;
    size_t at = 0;
    EastValue *key = b2v5_decode_value(element->bytes, element->len, &at, key_type, &ctx);
    b2v5_dec_ctx_free(&ctx);
    if (!key) return segment_refused();
    *out = key;
    return B2V5_RECUT_OK;
}

B2V5RecutStatus b2v5_segment_content_value(const B2V5SegmentContent *content,
                                           const B2V5SegmentElement *element, EastValue **out)
{
    *out = NULL;
    EastType *type = content->type;
    if (type->kind == EAST_TYPE_SET) {
        east_builtin_error("beast2 v5: a Set's elements hold no value");
        return B2V5_RECUT_FAILED;
    }
    /* A Dict's key first, against the same definition table: the pair was
     * written as one element. */
    EastValue *head = NULL;
    EastValue *value = NULL;
    size_t key_len = 0;
    size_t end = 0;
    if (!content_decode(content, element->bytes, element->len, &head, &value, &key_len, &end))
        return segment_refused();
    if (type->kind == EAST_TYPE_DICT) {
        east_value_release(head);
    } else {
        value = head;
    }
    if (end != element->len) {
        east_value_release(value);
        b2v5_recut_post("beast2 v5: an element decodes to %zu bytes where its segment holds %zu "
                        "for it",
                        end, element->len);
        return B2V5_RECUT_SEGMENT;
    }
    *out = value;
    return B2V5_RECUT_OK;
}

void b2v5_segment_content_free(B2V5SegmentContent *content)
{
    if (!content) return;
    free(content->walker.defs);
    b2v5_frames_dispose(&content->frames);
    east_source_map_release(content->sm);
    if (content->held && content->io.release)
        content->io.release(content->io.ctx, &content->ref, content->blob, content->blob_len);
    free(content);
}

/* ================================================================== */
/*  The re-cutter                                                      */
/* ================================================================== */

struct B2V5Recutter {
    EastType *type; /* the collection's (borrowed) */
    bool keyed;     /* a Set or a Dict: the rule hashes a key */
    bool dict;
    B2V5RecutSink sink;
    Beast2ElementWriter *writer; /* cuts what is not carried */
    B2V5EncodeCtx enc;           /* encodes an element as the Writer does */
    ByteBuffer *scratch;         /* one element's bytes */
    /* A segment that starts where the whole starts one, held until what
     * follows says whether the whole ends one where it ends: then it is
     * carried over whole, and otherwise its elements join what follows. The
     * writer's open segment is empty while one is held. */
    bool has_pending;
    B2V5SegmentRef pending;
    B2V5SegmentContent *pending_content; /* what has been read of it, if anything */
    size_t carried;
    size_t written;
};

/* The writer's sink: a segment it cut goes to the re-cut's own, in order. */
static bool recutter_written(void *ctx, const uint8_t *blob, size_t len, size_t count,
                             const uint8_t *fence, size_t fence_len)
{
    B2V5Recutter *r = ctx;
    r->written++;
    return r->sink.written(r->sink.ctx, blob, len, count, fence, fence_len);
}

B2V5Recutter *b2v5_recutter_new(EastType *type, const B2V5RecutSink *sink, bool parallel)
{
    if (!type || !b2v5_is_segmented_root(type)) {
        b2v5_recut_post("beast2 v5: recut addresses Array, Set or Dict values, not %s",
                        type ? east_type_kind_name(type->kind) : "no type");
        return NULL;
    }
    if (!sink || !sink->read || !sink->written || !sink->carried) {
        east_builtin_error("beast2 v5: a re-cut needs a reader and a sink");
        return NULL;
    }
    B2V5Recutter *r = calloc(1, sizeof(*r));
    ByteBuffer *scratch = byte_buffer_new(256);
    if (!r || !scratch) {
        free(r);
        byte_buffer_free(scratch);
        east_builtin_error("beast2 v5: out of memory starting a re-cut");
        return NULL;
    }
    r->type = type;
    r->keyed = type->kind != EAST_TYPE_ARRAY;
    r->dict = type->kind == EAST_TYPE_DICT;
    r->sink = *sink;
    r->scratch = scratch;
    Beast2SegmentSink writer_sink = {r, recutter_written};
    /* The Writer's codec: a segment written here is the one any writer of the
     * value writes. */
    r->writer =
        east_beast2_element_writer_new_segments(type, EAST_BEAST2_CODEC_DEFLATE, &writer_sink);
    if (!r->writer) {
        byte_buffer_free(scratch);
        free(r);
        return NULL;
    }
    east_beast2_element_writer_set_parallel(r->writer, parallel);
    /* The writer asks no element: one the re-cut is given is asked as it is
     * taken (b2v5_recutter_element), and one it moves is written as it is
     * stored. */
    b2v5_element_writer_set_any_length(r->writer, true);
    /* As the Writer encodes an element: the root is definition 0, and
     * aliasing is scoped to the element. */
    b2v5_enc_ctx_init(&r->enc, NULL, true);
    r->enc.def_count = 1;
    r->enc.segment_base_def = 1;
    return r;
}

/* Reads a segment once: `*content` is what has been read of `ref`. */
static B2V5RecutStatus recutter_content(B2V5Recutter *r, const B2V5SegmentRef *ref,
                                        B2V5SegmentContent **content)
{
    if (*content) return B2V5_RECUT_OK;
    return b2v5_segment_content_read(&r->sink, ref, r->type, false, "recut", content);
}

/* The bytes the cut rule hashes for a segment's first element: its fence for
 * a Set or Dict; the element itself for an Array, read from the segment, whose
 * content the bytes then point into. */
static B2V5RecutStatus recutter_hash_input(B2V5Recutter *r, const B2V5SegmentRef *ref,
                                           B2V5SegmentContent **content, const uint8_t **bytes,
                                           size_t *len)
{
    if (r->keyed) {
        *bytes = ref->fence;
        *len = ref->fence_len;
        return B2V5_RECUT_OK;
    }
    B2V5RecutStatus status = recutter_content(r, ref, content);
    if (status != B2V5_RECUT_OK) return status;
    b2v5_segment_content_rewind(*content);
    B2V5SegmentElement first;
    bool done = false;
    status = b2v5_segment_content_next(*content, &first, &done);
    b2v5_segment_content_rewind(*content);
    if (status != B2V5_RECUT_OK) return status;
    *bytes = first.bytes;
    *len = first.len;
    return B2V5_RECUT_OK;
}

/* Whether the cut rule starts a segment after `held` at an element whose
 * hashed bytes are `hash_input`. */
static B2V5RecutStatus recutter_cuts_after(B2V5Recutter *r, const B2V5SegmentRef *held,
                                           B2V5SegmentContent **held_content,
                                           const uint8_t *hash_input, size_t hash_len, bool *cuts)
{
    /* The rule started a segment at this key after `held` once already. */
    if (r->keyed && held->has_next_fence && held->next_fence_len == hash_len &&
        (hash_len == 0 || memcmp(held->next_fence, hash_input, hash_len) == 0)) {
        *cuts = true;
        return B2V5_RECUT_OK;
    }
    size_t logical = held->logical_bytes;
    if (!held->has_logical_bytes) {
        B2V5RecutStatus status = recutter_content(r, held, held_content);
        if (status != B2V5_RECUT_OK) return status;
        logical = b2v5_segment_content_logical_bytes(*held_content);
    }
    *cuts = east_beast2_starts_segment_after(held->count, logical, hash_input, hash_len);
    return B2V5_RECUT_OK;
}

/* A segment carried over, on its way to the sink: the place it keeps in the
 * order of the writer's segments, and its reference, whose bytes the caller
 * keeps until the re-cut has finished. */
typedef struct {
    B2V5After after; /* first, so the place is the segment */
    B2V5Recutter *r;
    B2V5SegmentRef ref;
} Carried;

/* The place is reached: every segment written before the carried one is with
 * the sink, which takes it now. Or it never is, and the segment is let go. */
static bool recutter_carried(B2V5After *after, bool reached)
{
    Carried *carried = (Carried *)after;
    bool ok = !reached || carried->r->sink.carried(carried->r->sink.ctx, &carried->ref);
    free(carried);
    return ok;
}

/* Hands a segment to the sink as it stands, after every segment written
 * before it. It keeps its place in the writer's order rather than waiting for
 * the segments still framing on the writer's pool, so the segments written
 * either side of a run carried over are framed at the same time. */
static B2V5RecutStatus recutter_carry(B2V5Recutter *r, const B2V5SegmentRef *ref,
                                      B2V5SegmentContent **content)
{
    b2v5_segment_content_free(*content);
    *content = NULL;
    Carried *carried = malloc(sizeof(*carried));
    if (!carried) {
        east_builtin_error("beast2 v5: out of memory carrying a segment over");
        return B2V5_RECUT_FAILED;
    }
    carried->after.fn = recutter_carried;
    carried->after.next = NULL;
    carried->r = r;
    carried->ref = *ref;
    r->carried++;
    if (!b2v5_element_writer_after(r->writer, &carried->after)) return failed();
    return B2V5_RECUT_OK;
}

/* Gives a segment's elements to the writer one by one: the whole does not
 * start a segment where it starts, so the writer cuts them. */
static B2V5RecutStatus recutter_dissolve(B2V5Recutter *r, const B2V5SegmentRef *ref,
                                         B2V5SegmentContent **content)
{
    B2V5RecutStatus status = recutter_content(r, ref, content);
    if (status != B2V5_RECUT_OK) return status;
    b2v5_segment_content_rewind(*content);
    for (;;) {
        B2V5SegmentElement element;
        bool done = false;
        status = b2v5_segment_content_next(*content, &element, &done);
        if (status != B2V5_RECUT_OK || done) break;
        if (!east_beast2_element_writer_add_encoded(r->writer, element.bytes, element.len,
                                                    element.key_len)) {
            status = failed();
            break;
        }
    }
    b2v5_segment_content_free(*content);
    *content = NULL;
    return status;
}

B2V5RecutStatus b2v5_recutter_segment(B2V5Recutter *r, const B2V5SegmentRef *ref, bool continues)
{
    if (ref->count < 1) {
        b2v5_recut_post("beast2 v5: recut: a segment holds at least one element, and a reference "
                        "says %zu",
                        ref->count);
        return B2V5_RECUT_SEGMENT;
    }
    /* What is read of `ref` here, until it is held or dissolved. */
    B2V5SegmentContent *content = NULL;
    B2V5RecutStatus status = B2V5_RECUT_OK;
    const uint8_t *hash_input = NULL;
    size_t hash_len = 0;

    if (r->has_pending) {
        /* The whole started `pending` where its piece did, so it cuts after
         * it wherever the piece did. */
        bool cuts = continues;
        if (!cuts) {
            status = recutter_hash_input(r, ref, &content, &hash_input, &hash_len);
            if (status == B2V5_RECUT_OK)
                status = recutter_cuts_after(r, &r->pending, &r->pending_content, hash_input,
                                             hash_len, &cuts);
        }
        if (status == B2V5_RECUT_OK && cuts) {
            status = recutter_carry(r, &r->pending, &r->pending_content);
            if (status == B2V5_RECUT_OK) {
                r->pending = *ref;
                r->pending_content = content;
                content = NULL;
            }
        } else if (status == B2V5_RECUT_OK) {
            B2V5SegmentRef held = r->pending;
            B2V5SegmentContent *held_content = r->pending_content;
            r->has_pending = false;
            r->pending_content = NULL;
            status = recutter_dissolve(r, &held, &held_content);
            if (status == B2V5_RECUT_OK) status = recutter_dissolve(r, ref, &content);
        }
    } else if (b2v5_element_writer_open_count(r->writer) == 0) {
        /* The whole's first element opens its first segment. */
        r->has_pending = true;
        r->pending = *ref;
        r->pending_content = NULL;
    } else {
        status = recutter_hash_input(r, ref, &content, &hash_input, &hash_len);
        if (status == B2V5_RECUT_OK &&
            east_beast2_starts_segment_after(b2v5_element_writer_open_count(r->writer),
                                             b2v5_element_writer_open_bytes(r->writer), hash_input,
                                             hash_len)) {
            if (!b2v5_element_writer_close_segment(r->writer)) {
                status = failed();
            } else {
                r->has_pending = true;
                r->pending = *ref;
                r->pending_content = content;
                content = NULL;
            }
        } else if (status == B2V5_RECUT_OK) {
            status = recutter_dissolve(r, ref, &content);
        }
    }
    b2v5_segment_content_free(content);
    return status;
}

B2V5RecutStatus b2v5_recutter_encoded(B2V5Recutter *r, const uint8_t *bytes, size_t len,
                                      size_t key_len)
{
    if (r->has_pending) {
        B2V5SegmentRef held = r->pending;
        B2V5SegmentContent *held_content = r->pending_content;
        r->has_pending = false;
        r->pending_content = NULL;
        /* A Dict's key at the front of its pair; a Set's element and an
         * Array's whole. */
        size_t hash_len = r->dict ? key_len : len;
        bool cuts = false;
        B2V5RecutStatus status =
            recutter_cuts_after(r, &held, &held_content, bytes, hash_len, &cuts);
        if (status == B2V5_RECUT_OK)
            status = cuts ? recutter_carry(r, &held, &held_content)
                          : recutter_dissolve(r, &held, &held_content);
        b2v5_segment_content_free(held_content);
        if (status != B2V5_RECUT_OK) return status;
    }
    if (!east_beast2_element_writer_add_encoded(r->writer, bytes, len, key_len)) return failed();
    return B2V5_RECUT_OK;
}

B2V5RecutStatus b2v5_recutter_element(B2V5Recutter *r, EastValue *head, EastValue *value)
{
    if (!head || (r->dict && !value)) {
        east_builtin_error("beast2 v5: recut: an element needs its value, and a Dict's its key "
                           "and its value");
        return B2V5_RECUT_FAILED;
    }
    /* An encode that failed left its bytes behind; this one starts clean. */
    ByteBuffer *scratch = r->scratch;
    scratch->len = 0;
    b2v5_enc_ctx_begin_element(&r->enc);
    b2v5_encode_value(scratch, head, r->dict ? r->type->data.dict.key : r->type->data.element,
                      &r->enc);
    size_t key_len = scratch->len;
    if (r->dict && !r->enc.failed)
        b2v5_encode_value(scratch, value, r->type->data.dict.value, &r->enc);
    if (r->enc.failed || byte_buffer_failed(scratch)) {
        r->enc.failed = false;
        b2v5_recut_keep_error(byte_buffer_failed(scratch)
                                  ? "beast2 v5: recut: out of memory encoding an element"
                                  : "beast2 v5: recut: an element does not encode");
        return B2V5_RECUT_FAILED;
    }
    if (!b2v5_element_asked(r->type, scratch->data, scratch->len, key_len))
        return B2V5_RECUT_FAILED;
    return b2v5_recutter_encoded(r, scratch->data, scratch->len, key_len);
}

B2V5RecutStatus b2v5_recutter_finish(B2V5Recutter *r, B2V5RecutStats *stats)
{
    /* The whole's last segment holds whatever is left, so a held segment ends
     * one wherever it ends. */
    if (r->has_pending) {
        B2V5SegmentRef held = r->pending;
        B2V5SegmentContent *held_content = r->pending_content;
        r->has_pending = false;
        r->pending_content = NULL;
        B2V5RecutStatus status = recutter_carry(r, &held, &held_content);
        b2v5_segment_content_free(held_content);
        if (status != B2V5_RECUT_OK) return status;
    }
    if (!east_beast2_element_writer_finish(r->writer)) return failed();
    if (stats) {
        stats->carried = r->carried;
        stats->written = r->written;
        stats->pooled = b2v5_element_writer_pooled(r->writer);
    }
    return B2V5_RECUT_OK;
}

const uint8_t *b2v5_recutter_header(const B2V5Recutter *r, size_t *len_out)
{
    return east_beast2_element_writer_header(r ? r->writer : NULL, len_out);
}

void b2v5_recutter_free(B2V5Recutter *r)
{
    if (!r) return;
    east_beast2_element_writer_free(r->writer);
    b2v5_segment_content_free(r->pending_content);
    b2v5_enc_ctx_free(&r->enc);
    byte_buffer_free(r->scratch);
    free(r);
}

/* ================================================================== */
/*  Pieces                                                             */
/* ================================================================== */

/* Gives a piece's elements, a value of the collection's type, to the re-cut
 * in its order: a Set's and a Dict's is East's key order, so nothing here has
 * an order to check. */
static B2V5RecutStatus recut_elements(B2V5Recutter *r, EastType *type, EastValue *elements)
{
    if (elements->kind == EAST_VAL_PAGED) {
        elements = east_paged_hydrated(elements);
        if (!elements) return failed();
    }
    bool fits = type->kind == EAST_TYPE_ARRAY ? elements->kind == EAST_VAL_ARRAY
                : type->kind == EAST_TYPE_SET ? elements->kind == EAST_VAL_SET
                                              : elements->kind == EAST_VAL_DICT;
    if (!fits) {
        east_builtin_error("beast2 v5: recut: a piece's elements are a value of the collection's "
                           "type");
        return B2V5_RECUT_FAILED;
    }
    B2V5RecutStatus status = B2V5_RECUT_OK;
    size_t n = b2v5_container_len(elements);
    for (size_t i = 0; i < n && status == B2V5_RECUT_OK; i++) {
        if (type->kind == EAST_TYPE_ARRAY)
            status = b2v5_recutter_element(r, elements->data.array.items[i], NULL);
        else if (type->kind == EAST_TYPE_SET)
            status = b2v5_recutter_element(r, east_set_at(elements, i), NULL);
        else
            status = b2v5_recutter_element(r, east_dict_key_at(elements, i),
                                           east_dict_val_at(elements, i));
    }
    return status;
}

B2V5RecutStatus b2v5_recut(EastType *type, const B2V5RecutPiece *pieces, size_t num_pieces,
                           const B2V5RecutSink *sink, bool parallel, B2V5RecutStats *stats)
{
    B2V5Recutter *r = b2v5_recutter_new(type, sink, parallel);
    if (!r) return failed();
    B2V5RecutStatus status = B2V5_RECUT_OK;
    for (size_t i = 0; i < num_pieces && status == B2V5_RECUT_OK; i++) {
        const B2V5RecutPiece *piece = &pieces[i];
        if (piece->elements) {
            status = recut_elements(r, type, piece->elements);
            continue;
        }
        for (size_t j = 0; j < piece->num_segments && status == B2V5_RECUT_OK; j++)
            status = b2v5_recutter_segment(r, &piece->segments[j], j > 0);
    }
    if (status == B2V5_RECUT_OK) status = b2v5_recutter_finish(r, stats);
    b2v5_recutter_free(r);
    return status;
}

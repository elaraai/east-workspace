/*
 * Re-cutting and patching a stored collection (v5/recut.c, v5/segment_patch.c),
 * held to the Writer: what either gives is the segments the element writer
 * writes for the whole value, byte for byte, with their counts and fences.
 *
 * Over every value of the beast2 conformance corpus
 * (east/test/beast2_corpus.spec.ts), whose Writer segments are first held to
 * the manifest TypeScript wrote for the value, by the SHA-256 of each:
 *
 *   - a re-cut of the value's own segments carries every one and reads none;
 *   - a re-cut of pieces cut at every element (at every segment boundary, the
 *     elements either side of it and a seeded sample, for a value too large to
 *     cut everywhere), each piece as the Writer's segments of its part or as
 *     its elements, in every mix, and of one-element pieces between two others;
 *   - seeded rounds of up to five cuts, on a pool and off it;
 *   - a patch of a base holding most of the value's keys, of all of them and
 *     of none: no operation, one, a few, a third of the keys, every key; the
 *     first and the last key of every segment; every other segment; one
 *     segment; two segments deleted whole; and the same through a fold. Each
 *     is held to the Writer over what ApplyPatch gives for the whole
 *     collection, and that to a model built here;
 *   - every conflict ApplyPatch raises for a Set and a Dict, at the first key,
 *     the last and one between, in ApplyPatch's own words.
 *
 * Then, over collections built here: each refusal, in the words TypeScript
 * raises it in; a patch on a pool whose rewritten segments lie apart, which
 * its sink must still be given in the collection's order, and which a sink
 * that refuses a segment ends in the sink's words, giving it no segment after
 * the one it refused; a segment holding an element that decodes but is not the
 * bytes the Writer writes for it, which a patch that lands in it and a re-cut
 * that reads it both refuse, in TypeScript's words; a collection whose values
 * may hold a function, whose elements are decoded to be stepped over; a value
 * nested deeper than a reader takes; and a landed segment truncated at every
 * length and with every byte changed, which a patch and a re-cut either refuse
 * with a message or read as the segment its bytes then are. Run under
 * ASan/LSan (run_leak_check.sh), which is what holds the last to no read or
 * write out of bounds, and every error path here to its lifetimes.
 *
 * A re-cut and a patch hold at most two segments read at once, whatever the
 * collection holds: every run here is held to that.
 *
 * Usage: test_beast2_recut [corpus-dir]
 *   (default: $EAST_TEST_IR_DIR/beast2_corpus)
 *
 * EAST_TEST_IR_DIR is set by the root paths.mk when this runs through make
 * (`make -C libs/east-c unit`). Without the corpus the checks over collections
 * built here still run, and the test then exits 77 (ctest SKIP) —
 * `make test-export` in libs/east writes the corpus beside the compliance IR.
 */

#include <east/compat.h>
#include <east/east.h>
#include <east/sha256.h>
#include <east/type_of_type.h>

/* Private to the library. A patch unit (east/unit.h) is how a host reaches
 * these; this test includes the header itself, so it is compiled against the
 * declarations the library is. */
#include "../src/serialization/beast2/v5/recut.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define SKIP_EXIT_CODE 77

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

/* The most segments a re-cut or a patch holds read at once: one being walked
 * or dissolved, and one held at a seam. */
#define MOST_HELD 2

/* A value of at most this many elements, and this many logical bytes, is cut
 * at every element. */
#define EVERY_CUT_MAX_COUNT 512
#define EVERY_CUT_MAX_BYTES (256u * 1024u)
/* A value past this many logical bytes is cut at a few places only: each cut
 * writes it again. */
#define HEAVY_BYTES (4u * 1024u * 1024u)
#define HEAVY_CUTS 12

static void *must(void *p)
{
    if (!p) {
        fprintf(stderr, "out of memory\n");
        exit(2);
    }
    return p;
}

/* The message a failure posted, for a CHECK to print; never NULL. Static: one
 * at a time. */
static const char *posted(void)
{
    static char kept[1024];
    char *err = east_builtin_get_error();
    snprintf(kept, sizeof(kept), "%s", err ? err : "(no message)");
    free(err);
    return kept;
}

/* ----- a seeded generator -------------------------------------------------- */

static uint64_t g_rng = 1;

static void rng_seed(uint64_t seed)
{
    g_rng = seed ? seed : 1;
}

/* xorshift64*: the same sequence on every platform. */
static uint64_t rng_next(void)
{
    g_rng ^= g_rng >> 12;
    g_rng ^= g_rng << 25;
    g_rng ^= g_rng >> 27;
    return g_rng * UINT64_C(0x2545F4914F6CDD1D);
}

static size_t rng_below(size_t n)
{
    return (size_t)(rng_next() % (uint64_t)n);
}

/* ----- segments ------------------------------------------------------------ */

/* One segment as the Writer hands it over: its standalone blob, its element
 * count and its fence. */
typedef struct {
    uint8_t *blob;
    size_t len;
    size_t count;
    uint8_t *fence;
    size_t fence_len;
} Seg;

/* A collection's segments in order, and the header they are under. */
typedef struct {
    Seg *items;
    size_t n;
    size_t cap;
    uint8_t *header;
    size_t header_len;
} Segs;

static uint8_t *copy_bytes(const uint8_t *bytes, size_t len)
{
    uint8_t *copy = must(malloc(len > 0 ? len : 1));
    if (len > 0) memcpy(copy, bytes, len);
    return copy;
}

static void segs_push(Segs *s, const uint8_t *blob, size_t len, size_t count, const uint8_t *fence,
                      size_t fence_len)
{
    if (s->n == s->cap) {
        s->cap = s->cap ? s->cap * 2 : 16;
        s->items = must(realloc(s->items, s->cap * sizeof(*s->items)));
    }
    Seg *seg = &s->items[s->n++];
    seg->blob = copy_bytes(blob, len);
    seg->len = len;
    seg->count = count;
    seg->fence = copy_bytes(fence, fence_len);
    seg->fence_len = fence_len;
}

static void segs_free(Segs *s)
{
    for (size_t i = 0; i < s->n; i++) {
        free(s->items[i].blob);
        free(s->items[i].fence);
    }
    free(s->items);
    free(s->header);
    memset(s, 0, sizeof(*s));
}

static bool same(const uint8_t *a, size_t a_len, const uint8_t *b, size_t b_len)
{
    return a_len == b_len && (a_len == 0 || memcmp(a, b, a_len) == 0);
}

/* Whether two lists hold the same segments: the same blobs, counts and
 * fences, in the same order. */
static bool segs_equal(const Segs *a, const Segs *b)
{
    if (a->n != b->n) return false;
    for (size_t i = 0; i < a->n; i++) {
        const Seg *x = &a->items[i];
        const Seg *y = &b->items[i];
        if (x->count != y->count || !same(x->blob, x->len, y->blob, y->len) ||
            !same(x->fence, x->fence_len, y->fence, y->fence_len))
            return false;
    }
    return true;
}

/* ----- collections --------------------------------------------------------- */

static size_t coll_len(EastValue *v)
{
    if (v->kind == EAST_VAL_ARRAY) return east_array_len(v);
    return v->kind == EAST_VAL_SET ? east_set_len(v) : east_dict_len(v);
}

/* An Array's or a Set's element, or a Dict's key, at a place in its order. */
static EastValue *coll_head(EastValue *v, size_t i)
{
    if (v->kind == EAST_VAL_ARRAY) return east_array_get(v, i);
    return v->kind == EAST_VAL_SET ? east_set_at(v, i) : east_dict_key_at(v, i);
}

/* A Dict's value at a place in its order; NULL for an Array and a Set. */
static EastValue *coll_value(EastValue *v, size_t i)
{
    return v->kind == EAST_VAL_DICT ? east_dict_val_at(v, i) : NULL;
}

static EastValue *coll_new(EastType *type)
{
    if (type->kind == EAST_TYPE_ARRAY) return must(east_array_new(type->data.element));
    if (type->kind == EAST_TYPE_SET) return must(east_set_new(type->data.element));
    return must(east_dict_new(type->data.dict.key, type->data.dict.value));
}

static void coll_add(EastValue *to, EastValue *head, EastValue *value)
{
    if (to->kind == EAST_VAL_ARRAY)
        east_array_push(to, head);
    else if (to->kind == EAST_VAL_SET)
        east_set_insert(to, head);
    else
        east_dict_set(to, head, value);
}

/* ----- the Writer ---------------------------------------------------------- */

static bool keep_segment(void *ctx, const uint8_t *blob, size_t len, size_t count,
                         const uint8_t *fence, size_t fence_len)
{
    segs_push(ctx, blob, len, count, fence, fence_len);
    return true;
}

/* The Writer's segments of the elements [lo, hi) of a collection: what a
 * re-cut and a patch are held to. */
static void writer_segments(EastType *type, EastValue *value, size_t lo, size_t hi, Segs *out)
{
    memset(out, 0, sizeof(*out));
    Beast2SegmentSink sink = {out, keep_segment};
    Beast2ElementWriter *w =
        east_beast2_element_writer_new_segments(type, EAST_BEAST2_CODEC_DEFLATE, &sink);
    bool ok = w != NULL;
    for (size_t i = lo; ok && i < hi; i++)
        ok = type->kind == EAST_TYPE_DICT
                 ? east_beast2_element_writer_add_pair(w, coll_head(value, i), coll_value(value, i))
                 : east_beast2_element_writer_add(w, coll_head(value, i));
    ok = ok && east_beast2_element_writer_finish(w);
    if (ok) {
        size_t len = 0;
        const uint8_t *header = east_beast2_element_writer_header(w, &len);
        out->header = copy_bytes(header, len);
        out->header_len = len;
    }
    CHECK(ok, "the Writer refused elements [%zu, %zu): %s", lo, hi, posted());
    if (w) east_beast2_element_writer_free(w);
}

/* ----- a reader and a sink -------------------------------------------------- */

/* Where a re-cut or a patch under test reads from and writes to: a reference's
 * handle is the Seg it names, and what comes out is kept in order. */
typedef struct {
    Segs out;
    size_t reads;
    size_t carried;
    size_t written;
    size_t held;      /* segments handed over and not taken back */
    size_t most_held; /* the most at once */
    /* The call to refuse, counted from 1; 0 refuses none. */
    size_t refuse_read;
    size_t refuse_written;
    size_t refuse_carried;
    bool refused;         /* it refused a segment it was given, written or carried */
    size_t after_refusal; /* segments of either kind it was given after that */
} Sink;

static bool sink_read(void *ctx, const B2V5SegmentRef *ref, const uint8_t **data, size_t *len)
{
    Sink *s = ctx;
    s->reads++;
    if (s->refuse_read && s->reads == s->refuse_read) {
        east_builtin_error("test: the reader refused a segment");
        return false;
    }
    const Seg *seg = ref->handle;
    *data = seg->blob;
    *len = seg->len;
    s->held++;
    if (s->held > s->most_held) s->most_held = s->held;
    return true;
}

static void sink_release(void *ctx, const B2V5SegmentRef *ref, const uint8_t *data, size_t len)
{
    (void)ref, (void)data, (void)len;
    Sink *s = ctx;
    s->held--;
}

static bool sink_written(void *ctx, const uint8_t *blob, size_t len, size_t count,
                         const uint8_t *fence, size_t fence_len)
{
    Sink *s = ctx;
    if (s->refused) s->after_refusal++;
    s->written++;
    if (s->refuse_written && s->written == s->refuse_written) {
        s->refused = true;
        east_builtin_error("test: the sink refused a written segment");
        return false;
    }
    segs_push(&s->out, blob, len, count, fence, fence_len);
    return true;
}

static bool sink_carried(void *ctx, const B2V5SegmentRef *ref)
{
    Sink *s = ctx;
    if (s->refused) s->after_refusal++;
    s->carried++;
    if (s->refuse_carried && s->carried == s->refuse_carried) {
        s->refused = true;
        east_builtin_error("test: the sink refused a carried segment");
        return false;
    }
    const Seg *seg = ref->handle;
    segs_push(&s->out, seg->blob, seg->len, seg->count, seg->fence, seg->fence_len);
    return true;
}

static B2V5RecutSink sink_of(Sink *s)
{
    B2V5RecutSink io = {s, sink_read, sink_release, sink_written, sink_carried};
    return io;
}

/* ----- references ----------------------------------------------------------- */

/* A segment's logical size, read off its frame: what a manifest that kept it
 * would hand a re-cut. */
static size_t seg_logical(EastType *type, Seg *seg)
{
    Sink plain = {0};
    B2V5RecutSink io = sink_of(&plain);
    B2V5SegmentRef ref = {0};
    ref.count = seg->count;
    ref.fence = seg->fence;
    ref.fence_len = seg->fence_len;
    ref.handle = seg;
    B2V5SegmentContent *content = NULL;
    B2V5RecutStatus status = b2v5_segment_content_read(&io, &ref, type, false, "recut", &content);
    CHECK(status == B2V5_RECUT_OK, "a segment the Writer wrote does not read: %s", posted());
    if (status != B2V5_RECUT_OK) return 0;
    size_t logical = b2v5_segment_content_logical_bytes(content);
    b2v5_segment_content_free(content);
    return logical;
}

/* References to a list's segments. `full` gives each what a reference may
 * carry beyond its count and fence: its logical size and, for a Set or a
 * Dict, the fence of the segment after it. Either way a re-cut gives the same
 * bytes; with them it reads less. */
static B2V5SegmentRef *refs_of(EastType *type, Segs *s, bool full)
{
    B2V5SegmentRef *refs = must(calloc(s->n > 0 ? s->n : 1, sizeof(*refs)));
    for (size_t i = 0; i < s->n; i++) {
        Seg *seg = &s->items[i];
        refs[i].count = seg->count;
        refs[i].fence = seg->fence;
        refs[i].fence_len = seg->fence_len;
        refs[i].handle = seg;
        if (!full) continue;
        refs[i].has_logical_bytes = true;
        refs[i].logical_bytes = seg_logical(type, seg);
        if (type->kind != EAST_TYPE_ARRAY && i + 1 < s->n) {
            refs[i].has_next_fence = true;
            refs[i].next_fence = s->items[i + 1].fence;
            refs[i].next_fence_len = s->items[i + 1].fence_len;
        }
    }
    return refs;
}

/* ============================================================================
 * Re-cutting
 * ========================================================================== */

/* One part of a whole, as a re-cut may be given it: the Writer's segments of
 * it, or its elements. */
typedef struct {
    Segs segs;
    B2V5SegmentRef *refs;
    EastValue *elements;
} Part;

#define MAX_PARTS 8

static void part_make(EastType *type, EastValue *value, size_t lo, size_t hi, bool full,
                      bool segments, bool elements, Part *p)
{
    memset(p, 0, sizeof(*p));
    if (segments) {
        writer_segments(type, value, lo, hi, &p->segs);
        p->refs = refs_of(type, &p->segs, full);
    }
    if (elements) {
        p->elements = coll_new(type);
        for (size_t i = lo; i < hi; i++)
            coll_add(p->elements, coll_head(value, i), coll_value(value, i));
    }
}

static void part_free(Part *p)
{
    segs_free(&p->segs);
    free(p->refs);
    if (p->elements) east_value_release(p->elements);
    memset(p, 0, sizeof(*p));
}

/* Re-cuts `k` parts — part i as its segments where bit i of `mask` is set, as
 * its elements otherwise — and holds what comes out to the Writer's segments
 * of the whole. */
static bool recut_is_whole(EastType *type, const Part *parts, size_t k, unsigned mask,
                           bool parallel, const Segs *whole, Sink *seen)
{
    B2V5RecutPiece pieces[MAX_PARTS];
    memset(pieces, 0, sizeof(pieces));
    for (size_t i = 0; i < k; i++) {
        if ((mask >> i) & 1u) {
            pieces[i].segments = parts[i].refs;
            pieces[i].num_segments = parts[i].segs.n;
        } else {
            pieces[i].elements = parts[i].elements;
        }
    }
    Sink sink = {0};
    B2V5RecutSink io = sink_of(&sink);
    B2V5RecutStats stats = {0};
    B2V5RecutStatus status = b2v5_recut(type, pieces, k, &io, parallel, &stats);
    bool ok = true;
    if (status != B2V5_RECUT_OK) {
        CHECK(false, "the re-cut failed (%d): %s", (int)status, posted());
        ok = false;
    } else if (!segs_equal(&sink.out, whole)) {
        CHECK(false, "the re-cut gave %zu segments that are not the Writer's %zu", sink.out.n,
              whole->n);
        ok = false;
    } else if (stats.carried != sink.carried || stats.written != sink.written ||
               sink.carried + sink.written != whole->n) {
        CHECK(false, "the re-cut counts %zu carried and %zu written, of %zu and %zu", stats.carried,
              stats.written, sink.carried, sink.written);
        ok = false;
    } else if (sink.held != 0 || sink.most_held > MOST_HELD) {
        CHECK(false, "the re-cut left %zu segments held, and held %zu at once", sink.held,
              sink.most_held);
        ok = false;
    }
    if (seen) {
        *seen = sink;
        memset(&seen->out, 0, sizeof(seen->out));
    }
    segs_free(&sink.out);
    return ok;
}

/* The Writer's segments of a value are the segments TypeScript's manifest of
 * it names: each by the SHA-256 of its bytes, with its count and its fence,
 * and the header by its own. */
static void check_whole_is_typescripts(const char *name, const Segs *whole, EastValue *manifest)
{
    char hex[EAST_SHA256_HEX_SIZE];
    east_sha256_hex(whole->header, whole->header_len, hex);
    EastValue *header = east_struct_get_field(manifest, "header");
    CHECK(strcmp(hex, header->data.string.data) == 0,
          "%s: the Writer's header is not the one TypeScript's manifest names", name);
    EastValue *entries = east_struct_get_field(manifest, "entries");
    CHECK(east_array_len(entries) == whole->n,
          "%s: the Writer cut %zu segments, TypeScript's manifest names %zu", name, whole->n,
          east_array_len(entries));
    for (size_t i = 0; i < whole->n && i < east_array_len(entries); i++) {
        const Seg *seg = &whole->items[i];
        EastValue *entry = east_array_get(entries, i);
        EastValue *fence = east_struct_get_field(entry, "fence");
        east_sha256_hex(seg->blob, seg->len, hex);
        bool is = strcmp(hex, east_struct_get_field(entry, "hash")->data.string.data) == 0 &&
                  (int64_t)seg->count == east_struct_get_field(entry, "count")->data.integer &&
                  (int64_t)seg->len == east_struct_get_field(entry, "bytes")->data.integer &&
                  same(seg->fence, seg->fence_len, fence->data.blob.data, fence->data.blob.len);
        CHECK(is, "%s: segment %zu is not the one TypeScript's manifest names", name, i);
        if (!is) break;
    }
}

/* A value given to a re-cut an element at a time comes out as the Writer's
 * segments, under the Writer's header; and an empty one as no segment under
 * it. */
static void check_recut_of_elements(const char *name, EastType *type, EastValue *value,
                                    const Segs *whole)
{
    Sink sink = {0};
    B2V5RecutSink io = sink_of(&sink);
    B2V5Recutter *r = b2v5_recutter_new(type, &io, false);
    CHECK(r != NULL, "%s: a re-cut did not start: %s", name, posted());
    if (!r) return;
    B2V5RecutStatus status = B2V5_RECUT_OK;
    size_t n = coll_len(value);
    for (size_t i = 0; status == B2V5_RECUT_OK && i < n; i++)
        status = b2v5_recutter_element(r, coll_head(value, i), coll_value(value, i));
    B2V5RecutStats stats = {0};
    if (status == B2V5_RECUT_OK) status = b2v5_recutter_finish(r, &stats);
    CHECK(status == B2V5_RECUT_OK, "%s: a re-cut of its elements failed: %s", name, posted());
    size_t len = 0;
    const uint8_t *header = b2v5_recutter_header(r, &len);
    CHECK(header && same(header, len, whole->header, whole->header_len),
          "%s: a re-cut's header is not the Writer's", name);
    CHECK(segs_equal(&sink.out, whole), "%s: a re-cut of its elements is not the Writer's", name);
    CHECK(stats.carried == 0 && stats.written == whole->n && sink.reads == 0,
          "%s: a re-cut of elements carried %zu, wrote %zu and read %zu", name, stats.carried,
          stats.written, sink.reads);
    b2v5_recutter_free(r);
    segs_free(&sink.out);
}

/* The places a value is cut at: every element of a small one; of a large one
 * every boundary the Writer cut at, the element either side of each, the two
 * at each end, and a seeded sample; of a heavy one, some of those. Ascending,
 * each within (0, n). The caller frees. */
static size_t *cut_places(size_t n, const Segs *whole, size_t logical, size_t *count_out)
{
    *count_out = 0;
    if (n < 2) return NULL;
    bool *at = must(calloc(n + 1, sizeof(*at)));
    if (n <= EVERY_CUT_MAX_COUNT && logical <= EVERY_CUT_MAX_BYTES) {
        for (size_t p = 1; p < n; p++)
            at[p] = true;
    } else {
        size_t ends[4] = {1, 2, n - 2, n - 1};
        for (size_t i = 0; i < 4; i++)
            if (ends[i] >= 1 && ends[i] < n) at[ends[i]] = true;
        size_t boundary = 0;
        for (size_t i = 0; i + 1 < whole->n; i++) {
            boundary += whole->items[i].count;
            for (size_t p = boundary - 1; p <= boundary + 1; p++)
                if (p >= 1 && p < n) at[p] = true;
        }
        for (size_t i = 0; i < 16; i++)
            at[1 + rng_below(n - 1)] = true;
    }
    size_t count = 0;
    for (size_t p = 1; p < n; p++)
        count += at[p] ? 1 : 0;
    size_t keep = logical > HEAVY_BYTES && count > HEAVY_CUTS ? HEAVY_CUTS : count;
    size_t *places = must(malloc(count * sizeof(*places)));
    size_t seen = 0;
    size_t kept = 0;
    for (size_t p = 1; p < n; p++) {
        if (!at[p]) continue;
        /* Evenly among the candidates, the first and the last among them. */
        if (kept < keep && seen * keep >= kept * count) places[kept++] = p;
        seen++;
    }
    free(at);
    *count_out = kept;
    return places;
}

/* Every re-cut of one corpus value. */
static void check_value_recut(const char *name, EastType *type, EastValue *value,
                              EastValue *manifest)
{
    size_t n = coll_len(value);
    Segs whole;
    writer_segments(type, value, 0, n, &whole);
    check_whole_is_typescripts(name, &whole, manifest);
    check_recut_of_elements(name, type, value, &whole);

    /* The value's own segments, one piece: each is carried, none read. And
     * the same between pieces that hold nothing. */
    Part own;
    part_make(type, value, 0, n, true, true, false, &own);
    size_t logical = 0;
    for (size_t i = 0; i < own.segs.n; i++)
        logical += own.refs[i].logical_bytes;
    Sink seen;
    bool ok = recut_is_whole(type, &own, 1, 1u, false, &whole, &seen);
    CHECK(!ok || (seen.carried == whole.n && seen.reads == 0 && seen.written == 0),
          "%s: a re-cut of its own segments carried %zu of %zu, read %zu and wrote %zu", name,
          seen.carried, whole.n, seen.reads, seen.written);
    /* And as little by references that say no more than a count and a fence. */
    Part bare = own;
    bare.refs = refs_of(type, &own.segs, false);
    ok = recut_is_whole(type, &bare, 1, 1u, false, &whole, &seen) && ok;
    CHECK(seen.carried == whole.n && seen.reads == 0 && seen.written == 0,
          "%s: a re-cut of its own segments by bare references carried %zu of %zu, read %zu and "
          "wrote %zu",
          name, seen.carried, whole.n, seen.reads, seen.written);
    free(bare.refs);
    Part nothing[4];
    part_make(type, value, 0, 0, false, true, true, &nothing[0]);
    part_make(type, value, 0, 0, false, true, true, &nothing[1]);
    nothing[2] = own;
    part_make(type, value, 0, 0, false, true, true, &nothing[3]);
    ok = recut_is_whole(type, nothing, 4, 4u | 2u, false, &whole, &seen) && ok;
    CHECK(seen.reads == 0, "%s: a re-cut between empty pieces read %zu segments", name, seen.reads);
    part_free(&nothing[0]);
    part_free(&nothing[1]);
    part_free(&nothing[3]);
    part_free(&own);

    /* Cut where the Writer cut the whole — after its first segment, its
     * second and its last but one — each part's segments are the whole's own:
     * every one is carried, and nothing is read but what the rule must look
     * at. That is an Array's first element after a seam, which its hash is
     * of (a Set's and a Dict's is its fence), and the size of the segment
     * before a seam, where its reference does not say it. */
    size_t first_read = type->kind == EAST_TYPE_ARRAY ? 1 : 0;
    size_t boundary = 0;
    for (size_t i = 0; ok && i + 1 < whole.n; i++) {
        boundary += whole.items[i].count;
        if (i >= 2 && i + 2 < whole.n) continue;
        size_t after = whole.n - (i + 1);
        for (int full = 0; ok && full < 2; full++) {
            Part parts[2];
            part_make(type, value, 0, boundary, full != 0, true, true, &parts[0]);
            part_make(type, value, boundary, n, full != 0, true, false, &parts[1]);
            ok = recut_is_whole(type, parts, 2, 2u, false, &whole, &seen);
            CHECK(!ok || (seen.carried == after && seen.reads == first_read),
                  "%s: elements up to the Writer's cut at %zu, then segments: %zu of %zu "
                  "carried, %zu read",
                  name, boundary, seen.carried, after, seen.reads);
            ok = ok && recut_is_whole(type, parts, 2, 3u, false, &whole, &seen);
            size_t reads = first_read + (full ? 0 : 1);
            CHECK(!ok || (seen.carried == whole.n && seen.written == 0 && seen.reads == reads),
                  "%s: segments either side of the Writer's cut at %zu: %zu of %zu carried, "
                  "%zu written, %zu read of %zu",
                  name, boundary, seen.carried, whole.n, seen.written, seen.reads, reads);
            part_free(&parts[0]);
            part_free(&parts[1]);
        }
    }

    bool every = n <= EVERY_CUT_MAX_COUNT && logical <= EVERY_CUT_MAX_BYTES;
    bool heavy = logical > HEAVY_BYTES;
    size_t num_places = 0;
    size_t *places = cut_places(n, &whole, logical, &num_places);

    /* Two pieces, cut at each place, in every mix of segments and elements;
     * a large value's elements are not written whole again at every place. */
    for (size_t j = 0; ok && j < num_places; j++) {
        size_t p = places[j];
        Part parts[2];
        part_make(type, value, 0, p, (j & 1) != 0, true, true, &parts[0]);
        part_make(type, value, p, n, (j & 1) != 0, true, true, &parts[1]);
        for (unsigned mask = every ? 0u : 1u; ok && mask < 4u; mask++) {
            ok = recut_is_whole(type, parts, 2, mask, false, &whole, NULL);
            CHECK(ok, "%s: cut at %zu of %zu, pieces as %s then %s", name, p, n,
                  (mask & 1u) ? "segments" : "elements", (mask & 2u) ? "segments" : "elements");
        }
        part_free(&parts[0]);
        part_free(&parts[1]);
    }

    /* One element between two pieces: a segment of one element is the
     * smallest a piece can be, and a seam either side of it. */
    for (size_t j = 0; ok && j < num_places; j++) {
        size_t p = places[j];
        if (p + 1 >= n) continue;
        if (!every && (j % 8) != 0) continue;
        Part parts[3];
        part_make(type, value, 0, p, false, true, every, &parts[0]);
        part_make(type, value, p, p + 1, false, true, true, &parts[1]);
        part_make(type, value, p + 1, n, true, true, every, &parts[2]);
        unsigned masks[3] = {7u, 5u, 2u};
        for (size_t m = 0; ok && m < (every ? 3u : 2u); m++) {
            ok = recut_is_whole(type, parts, 3, masks[m], false, &whole, NULL);
            CHECK(ok, "%s: one element at %zu of %zu between two pieces, mix %u", name, p, n,
                  masks[m]);
        }
        for (size_t i = 0; i < 3; i++)
            part_free(&parts[i]);
    }
    free(places);

    /* Seeded rounds: up to five cuts anywhere, each piece as either, on a
     * pool in every other round. */
    size_t rounds = n < 2 ? 0 : heavy ? 2 : 8;
    for (size_t round = 0; ok && round < rounds; round++) {
        size_t cuts[MAX_PARTS];
        size_t num_cuts = 0;
        size_t want = 1 + rng_below(5);
        for (size_t tries = 0; num_cuts < want && tries < 64; tries++) {
            size_t p = 1 + rng_below(n - 1);
            size_t at = 0;
            while (at < num_cuts && cuts[at] < p)
                at++;
            if (at < num_cuts && cuts[at] == p) continue;
            memmove(&cuts[at + 1], &cuts[at], (num_cuts - at) * sizeof(*cuts));
            cuts[at] = p;
            num_cuts++;
        }
        Part parts[MAX_PARTS];
        unsigned mask = (unsigned)rng_below(1u << (num_cuts + 1));
        for (size_t i = 0; i <= num_cuts; i++) {
            size_t lo = i == 0 ? 0 : cuts[i - 1];
            size_t hi = i == num_cuts ? n : cuts[i];
            bool segments = ((mask >> i) & 1u) != 0;
            part_make(type, value, lo, hi, (rng_next() & 1u) != 0, segments, !segments, &parts[i]);
        }
        ok = recut_is_whole(type, parts, num_cuts + 1, mask, (round & 1) != 0, &whole, NULL);
        CHECK(ok, "%s: round %zu, %zu cuts from %zu, mix %u", name, round, num_cuts, cuts[0], mask);
        for (size_t i = 0; i <= num_cuts; i++)
            part_free(&parts[i]);
    }
    segs_free(&whole);
}

/* ============================================================================
 * Patching
 * ========================================================================== */

/* What a case does at one key of the value its base was taken from. */
typedef enum {
    WANT_NONE = 0,
    WANT_PUT,  /* a key the base lacks is inserted; one it holds gets another value */
    WANT_DROP, /* a key the base holds is deleted */
    WANT_SAME, /* a key the base holds is updated to the value it holds */
} Want;

/* An operation ApplyPatch refuses, put at one key. */
typedef enum {
    BAD_NONE = 0,
    BAD_DELETE_ABSENT, /* a delete of a key the base lacks */
    BAD_INSERT_HELD,   /* an insert of a key it holds */
    BAD_UPDATE_ABSENT, /* a Dict's update of a key it lacks */
    BAD_DELETE_OTHER,  /* a Dict's delete naming another value than it holds */
    BAD_UPDATE_OTHER,  /* a Dict's update replacing another value than it holds */
} Bad;

/* A stored Set or Dict to patch: some of the keys of one corpus value, the
 * rest being keys it lacks, known in order with them. */
typedef struct {
    const char *name;
    EastType *type;
    bool dict;
    EastValue *all; /* the corpus value */
    size_t n;
    bool *in_base;   /* which of its keys the base holds */
    size_t *landing; /* the base segment an operation at each key lands in */
    EastValue *base;
    Segs segs;
    B2V5SegmentRef *refs;      /* each with its count and fence alone */
    B2V5SegmentRef *refs_full; /* each with all a reference may carry */
    EastType *ops_type;        /* an operation at one key */
    EastType *patch_type;      /* a patch of the collection */
    EastType *value_patch;     /* a Dict's value's patch */
    EastType *replace_type;    /* its `replace` case's struct */
    EastType *option_type;     /* an Option of a Dict's value */
} Base;

/* `keep` chooses the keys: 0 none of them, 1 all, and otherwise all but a
 * seeded one in `keep`. */
static void base_make(const char *name, EastType *type, EastValue *all, size_t keep, Base *b)
{
    memset(b, 0, sizeof(*b));
    b->name = name;
    b->type = type;
    b->dict = type->kind == EAST_TYPE_DICT;
    b->all = all;
    b->n = coll_len(all);
    b->in_base = must(calloc(b->n > 0 ? b->n : 1, sizeof(*b->in_base)));
    b->landing = must(calloc(b->n > 0 ? b->n : 1, sizeof(*b->landing)));
    b->base = coll_new(type);
    for (size_t i = 0; i < b->n; i++) {
        b->in_base[i] = keep == 1 || (keep > 1 && rng_below(keep) != 0);
        if (b->in_base[i]) coll_add(b->base, coll_head(all, i), coll_value(all, i));
    }
    writer_segments(type, b->base, 0, coll_len(b->base), &b->segs);
    b->refs = refs_of(type, &b->segs, false);
    b->refs_full = refs_of(type, &b->segs, true);

    /* An operation lands in the segment holding the greatest base key at or
     * below its own, and in the first when there is none. */
    size_t segment = 0;
    size_t in_segment = 0;
    for (size_t i = 0; i < b->n; i++) {
        if (b->in_base[i]) {
            if (in_segment == b->segs.items[segment].count) {
                segment++;
                in_segment = 0;
            }
            in_segment++;
        }
        b->landing[i] = segment;
    }

    EastType *key_type = b->dict ? type->data.dict.key : type->data.element;
    b->patch_type = east_patch_type(type);
    if (b->dict) {
        EastType *value_type = type->data.dict.value;
        b->ops_type = east_dict_patch_ops_type(value_type);
        b->value_patch = east_patch_type(value_type);
        size_t replace = east_variant_type_case_idx(b->value_patch, "replace");
        b->replace_type = b->value_patch->data.variant.cases[replace].type;
        const char *names[2] = {"none", "some"};
        EastType *cases[2] = {&east_null_type, value_type};
        b->option_type = east_variant_type(names, cases, 2);
    } else {
        b->ops_type = east_set_patch_ops_type(key_type);
    }
}

static void base_free(Base *b)
{
    free(b->in_base);
    free(b->landing);
    free(b->refs);
    free(b->refs_full);
    segs_free(&b->segs);
    east_value_release(b->base);
    memset(b, 0, sizeof(*b));
}

/* A Dict's value patch replacing `before` with `after`. */
static EastValue *replace_of(const Base *b, EastValue *before, EastValue *after)
{
    const char *names[2];
    EastValue *fields[2];
    for (size_t i = 0; i < 2; i++) {
        names[i] = b->replace_type->data.struct_.fields[i].name;
        fields[i] = strcmp(names[i], "before") == 0 ? before : after;
    }
    EastValue *both = must(east_struct_new(names, fields, 2, b->replace_type));
    EastValue *patch = must(east_variant_new("replace", both, b->value_patch));
    east_value_release(both);
    return patch;
}

/* The value a key is given in place of its own: another key's. */
static EastValue *other_value(const Base *b, size_t i)
{
    return coll_value(b->all, (i * 7919u + 13u) % b->n);
}

/* A case's operations, and what the collection holds after them. */
typedef struct {
    EastValue *ops;   /* Dict<K, operation> — or, for a fold, Dict<K, Option<V>> */
    EastValue *model; /* the collection after them; NULL when one is refused */
    size_t count;
    bool *lands; /* by base segment: whether an operation lands in it */
    size_t landed;
} Plan;

/* The operations of a case. Through a fold a change is the Option the key is
 * to hold, so a DROP of a key the base lacks is a change that does nothing.
 * `bad` puts one refused operation at `bad_at`. */
static void plan_make(const Base *b, const Want *wants, bool fold, size_t bad_at, Bad bad,
                      Plan *plan)
{
    memset(plan, 0, sizeof(*plan));
    EastType *key_type = b->dict ? b->type->data.dict.key : b->type->data.element;
    plan->ops = must(east_dict_new(key_type, fold ? b->option_type : b->ops_type));
    plan->model = coll_new(b->type);
    plan->lands = must(calloc(b->segs.n > 0 ? b->segs.n : 1, sizeof(*plan->lands)));
    for (size_t i = 0; i < b->n; i++) {
        EastValue *key = coll_head(b->all, i);
        EastValue *value = coll_value(b->all, i);
        bool held = b->in_base[i];
        Want want = wants ? wants[i] : WANT_NONE;
        /* What the key holds after: `after` when `present`. */
        bool present = held;
        EastValue *after = value;
        EastValue *op = NULL;
        if (bad != BAD_NONE && i == bad_at) {
            EastValue *other = b->dict ? other_value(b, i) : NULL;
            EastValue *inner = NULL;
            switch (bad) {
            case BAD_DELETE_ABSENT:
                op = east_variant_new("delete", b->dict ? value : east_null(), b->ops_type);
                break;
            case BAD_INSERT_HELD:
                op = east_variant_new("insert", b->dict ? value : east_null(), b->ops_type);
                break;
            case BAD_UPDATE_ABSENT:
                inner = replace_of(b, value, other);
                op = east_variant_new("update", inner, b->ops_type);
                break;
            case BAD_DELETE_OTHER:
                op = east_variant_new("delete", other, b->ops_type);
                break;
            case BAD_UPDATE_OTHER:
                inner = replace_of(b, other, value);
                op = east_variant_new("update", inner, b->ops_type);
                break;
            default:
                break;
            }
            if (inner) east_value_release(inner);
        } else if (fold) {
            if (want == WANT_DROP) {
                present = false;
                op = east_variant_new("none", east_null(), b->option_type);
            } else if (want == WANT_PUT || (want == WANT_SAME && held)) {
                if (want == WANT_PUT && held) after = other_value(b, i);
                present = true;
                op = east_variant_new("some", after, b->option_type);
            }
        } else if (held && want == WANT_DROP) {
            present = false;
            op = east_variant_new("delete", b->dict ? value : east_null(), b->ops_type);
        } else if (held && b->dict && want == WANT_PUT) {
            after = other_value(b, i);
            EastValue *inner = replace_of(b, value, after);
            op = east_variant_new("update", inner, b->ops_type);
            east_value_release(inner);
        } else if (held && b->dict && want == WANT_SAME) {
            EastValue *inner = must(east_variant_new("unchanged", east_null(), b->value_patch));
            op = east_variant_new("update", inner, b->ops_type);
            east_value_release(inner);
        } else if (!held && want == WANT_PUT) {
            present = true;
            op = east_variant_new("insert", b->dict ? value : east_null(), b->ops_type);
        }
        if (op) {
            east_dict_set(plan->ops, key, op);
            east_value_release(op);
            plan->count++;
            if (b->segs.n > 0 && !plan->lands[b->landing[i]]) {
                plan->lands[b->landing[i]] = true;
                plan->landed++;
            }
        }
        if (present) coll_add(plan->model, key, after);
    }
    if (bad != BAD_NONE) {
        east_value_release(plan->model);
        plan->model = NULL;
    }
}

static void plan_free(Plan *plan)
{
    east_value_release(plan->ops);
    if (plan->model) east_value_release(plan->model);
    free(plan->lands);
    memset(plan, 0, sizeof(*plan));
}

/* A patch's operations read off a Dict, in its order or against it. */
typedef struct {
    EastValue *ops;
    size_t at;
    bool backwards;
    size_t refuse; /* the call to refuse, from 1; 0 refuses none */
} OpsWalk;

static bool ops_next(void *ctx, EastValue **key, EastValue **op, bool *done)
{
    OpsWalk *w = ctx;
    size_t n = east_dict_len(w->ops);
    if (w->refuse && w->at + 1 == w->refuse) {
        east_builtin_error("test: the operations could not be read");
        return false;
    }
    if (w->at >= n) {
        *done = true;
        return true;
    }
    size_t i = w->backwards ? n - 1 - w->at : w->at;
    w->at++;
    *key = east_dict_key_at(w->ops, i);
    *op = east_dict_val_at(w->ops, i);
    *done = false;
    return true;
}

/* A fold whose change is the Option a key is to hold. It holds each call to
 * what the base holds at the key, and may be told to misbehave. */
typedef struct {
    const Base *b;
    size_t calls;
    size_t wrong_held;
    size_t refuse;   /* the call to raise a conflict at, from 1; 0 for none */
    int answer_with; /* 0 the change; 1 a value that is no Option; 2 nothing */
} Fold;

static B2V5RecutStatus fold_change(void *ctx, EastValue *key, EastValue *held, EastValue *change,
                                   EastValue **after)
{
    Fold *f = ctx;
    f->calls++;
    EastValue *stored = NULL;
    bool has = east_dict_find(f->b->base, key, &stored);
    const char *name = east_variant_case_name(held);
    bool right =
        has ? strcmp(name, "some") == 0 && east_value_equal_for(f->b->type->data.dict.value,
                                                                held->data.variant.value, stored)
            : strcmp(name, "none") == 0;
    if (!right) f->wrong_held++;
    if (f->refuse && f->calls == f->refuse) {
        east_builtin_error("test: the fold refused a change");
        return B2V5_RECUT_CONFLICT;
    }
    if (f->answer_with == 2) return B2V5_RECUT_OK;
    EastValue *answer = f->answer_with == 1 ? key : change;
    east_value_retain(answer);
    *after = answer;
    return B2V5_RECUT_OK;
}

/* One patch of a base, held to the Writer over what ApplyPatch gives for the
 * whole collection, and that to the model. Returns what the run counted. */
static bool patch_is_writers(const Base *b, const Want *wants, bool fold, bool full, bool parallel,
                             const char *what, Sink *seen, B2V5PatchStats *stats_out)
{
    int before = failures;
    Plan plan;
    plan_make(b, wants, fold, 0, BAD_NONE, &plan);

    if (!fold) {
        EastValue *patch = must(east_variant_new("patch", plan.ops, b->patch_type));
        EastValue *applied = east_patch_apply(b->type, b->base, patch);
        CHECK(applied != NULL, "%s: %s: ApplyPatch refused the operations: %s", b->name, what,
              posted());
        CHECK(!applied || east_value_equal_for(b->type, applied, plan.model),
              "%s: %s: ApplyPatch does not give the model", b->name, what);
        if (applied) east_value_release(applied);
        east_value_release(patch);
    }
    Segs expected;
    writer_segments(b->type, plan.model, 0, coll_len(plan.model), &expected);
    const B2V5SegmentRef *refs = full ? b->refs_full : b->refs;

    /* Where the operations land, asked of their keys alone. */
    OpsWalk keys = {plan.ops, 0, false, 0};
    B2V5PatchOps key_ops = {&keys, ops_next};
    size_t *landed = NULL;
    size_t num_landed = 0;
    B2V5RecutStatus status =
        b2v5_patch_landing(b->type, refs, b->segs.n, &key_ops, &landed, &num_landed);
    CHECK(status == B2V5_RECUT_OK, "%s: %s: the landing failed: %s", b->name, what, posted());
    if (status == B2V5_RECUT_OK) {
        bool right = num_landed == plan.landed;
        for (size_t i = 0; right && i < num_landed; i++)
            right = landed[i] < b->segs.n && plan.lands[landed[i]] &&
                    (i == 0 || landed[i - 1] < landed[i]);
        CHECK(right, "%s: %s: the operations land in %zu segments, not the %zu they do", b->name,
              what, num_landed, plan.landed);
    }
    free(landed);

    OpsWalk walk = {plan.ops, 0, false, 0};
    B2V5PatchOps ops = {&walk, ops_next};
    Fold folding = {b, 0, 0, 0, 0};
    B2V5PatchFold by_fold = {&folding, fold_change};
    Sink sink = {0};
    B2V5RecutSink io = sink_of(&sink);
    B2V5PatchStats stats = {0};
    status =
        b2v5_patch(b->type, refs, b->segs.n, &ops, fold ? &by_fold : NULL, &io, parallel, &stats);
    CHECK(status == B2V5_RECUT_OK, "%s: %s: the patch failed (%d): %s", b->name, what, (int)status,
          posted());
    if (status == B2V5_RECUT_OK) {
        CHECK(segs_equal(&sink.out, &expected),
              "%s: %s: the patch gave %zu segments that are not the Writer's %zu", b->name, what,
              sink.out.n, expected.n);
        CHECK(stats.ops == plan.count && stats.landed == plan.landed,
              "%s: %s: the patch counts %zu operations in %zu segments, of %zu in %zu", b->name,
              what, stats.ops, stats.landed, plan.count, plan.landed);
        CHECK(stats.carried == sink.carried && stats.written == sink.written &&
                  sink.carried + sink.written == expected.n,
              "%s: %s: the patch counts %zu carried and %zu written, of %zu and %zu", b->name, what,
              stats.carried, stats.written, sink.carried, sink.written);
        CHECK(sink.reads >= stats.landed, "%s: %s: %zu segments landed in and %zu read", b->name,
              what, stats.landed, sink.reads);
        CHECK(!fold || (folding.calls == plan.count && folding.wrong_held == 0),
              "%s: %s: the fold was called %zu times for %zu changes, %zu with another value "
              "than the base holds",
              b->name, what, folding.calls, plan.count, folding.wrong_held);
    }
    CHECK(sink.held == 0 && sink.most_held <= MOST_HELD,
          "%s: %s: the patch left %zu segments held, and held %zu at once", b->name, what,
          sink.held, sink.most_held);
    if (seen) {
        *seen = sink;
        memset(&seen->out, 0, sizeof(seen->out));
    }
    if (stats_out) *stats_out = stats;
    segs_free(&sink.out);
    segs_free(&expected);
    plan_free(&plan);
    return failures == before;
}

/* One refused operation among others: the patch ends as ApplyPatch does for
 * the whole collection, a conflict in its words. */
static void patch_conflicts(const Base *b, const Want *wants, size_t bad_at, Bad bad,
                            const char *what)
{
    Plan plan;
    plan_make(b, wants, false, bad_at, bad, &plan);
    EastValue *patch = must(east_variant_new("patch", plan.ops, b->patch_type));
    EastValue *applied = east_patch_apply(b->type, b->base, patch);
    char *words = east_builtin_get_error();
    CHECK(applied == NULL && words != NULL, "%s: %s: ApplyPatch took the operation", b->name, what);
    if (applied) east_value_release(applied);
    east_value_release(patch);

    for (int full = 0; full < 2 && words; full++) {
        OpsWalk walk = {plan.ops, 0, false, 0};
        B2V5PatchOps ops = {&walk, ops_next};
        Sink sink = {0};
        B2V5RecutSink io = sink_of(&sink);
        B2V5RecutStatus status = b2v5_patch(b->type, full ? b->refs_full : b->refs, b->segs.n, &ops,
                                            NULL, &io, false, NULL);
        char *mine = east_builtin_get_error();
        CHECK(status == B2V5_RECUT_CONFLICT, "%s: %s: the patch ended %d, not in a conflict",
              b->name, what, (int)status);
        CHECK(mine && strcmp(mine, words) == 0,
              "%s: %s: the patch's conflict is \"%s\", ApplyPatch's \"%s\"", b->name, what,
              mine ? mine : "(no message)", words);
        CHECK(sink.held == 0, "%s: %s: a conflict left %zu segments held", b->name, what,
              sink.held);
        free(mine);
        segs_free(&sink.out);
    }
    free(words);
    plan_free(&plan);
}

/* Fills `wants` for every key by `choose`, which is given the key's place. */
typedef Want (*Choose)(const Base *b, size_t i, size_t arg);

static void wants_fill(const Base *b, Want *wants, Choose choose, size_t arg)
{
    for (size_t i = 0; i < b->n; i++)
        wants[i] = choose(b, i, arg);
}

static Want put_or_drop(void)
{
    return (rng_next() & 1u) ? WANT_PUT : WANT_DROP;
}

/* One key in `arg`, seeded. */
static Want choose_some(const Base *b, size_t i, size_t arg)
{
    (void)b, (void)i;
    return rng_below(arg) == 0 ? put_or_drop() : WANT_NONE;
}

/* Every key: the base's are deleted, the rest inserted. */
static Want choose_swap(const Base *b, size_t i, size_t arg)
{
    (void)arg;
    return b->in_base[i] ? WANT_DROP : WANT_PUT;
}

static Want choose_drop(const Base *b, size_t i, size_t arg)
{
    (void)b, (void)i, (void)arg;
    return WANT_DROP;
}

static Want choose_put(const Base *b, size_t i, size_t arg)
{
    (void)b, (void)i, (void)arg;
    return WANT_PUT;
}

/* Whether key i is the first key of its base segment (`edge` 0) or the last
 * (`edge` 1). */
static bool at_edge(const Base *b, size_t i, size_t edge)
{
    if (!b->in_base[i]) return false;
    if (edge == 0) {
        for (size_t j = i; j > 0; j--) {
            if (!b->in_base[j - 1]) continue;
            return b->landing[j - 1] != b->landing[i];
        }
        return true;
    }
    for (size_t j = i + 1; j < b->n; j++) {
        if (!b->in_base[j]) continue;
        return b->landing[j] != b->landing[i];
    }
    return true;
}

/* The first key of every segment (`arg` 0), or the last (`arg` 1), deleted;
 * the first given another value (`arg` 2). */
static Want choose_edges(const Base *b, size_t i, size_t arg)
{
    if (!at_edge(b, i, arg == 1 ? 1 : 0)) return WANT_NONE;
    return arg == 2 ? WANT_PUT : WANT_DROP;
}

/* Half the keys that land in every other segment. */
static Want choose_alternate(const Base *b, size_t i, size_t arg)
{
    (void)arg;
    if (b->landing[i] % 2 != 0) return WANT_NONE;
    return (rng_next() & 1u) ? put_or_drop() : WANT_NONE;
}

/* Every key that lands in segment `arg`: a change to each. */
static Want choose_segment(const Base *b, size_t i, size_t arg)
{
    return b->landing[i] == arg ? put_or_drop() : WANT_NONE;
}

/* Every key the base holds in segments `arg` and `arg + 1`, deleted. */
static Want choose_two_segments(const Base *b, size_t i, size_t arg)
{
    return b->in_base[i] && (b->landing[i] == arg || b->landing[i] == arg + 1) ? WANT_DROP
                                                                               : WANT_NONE;
}

/* The key at place `arg`, to the value it holds. */
static Want choose_same_at(const Base *b, size_t i, size_t arg)
{
    (void)b;
    return i == arg ? WANT_SAME : WANT_NONE;
}

static Want choose_one_at(const Base *b, size_t i, size_t arg)
{
    (void)b;
    return i == arg ? put_or_drop() : WANT_NONE;
}

/* The place of a key the base holds (`held`) or lacks, the `nth` of `of`
 * equal parts of the way through; SIZE_MAX when there is none. */
static size_t key_place(const Base *b, bool held, size_t nth, size_t of)
{
    size_t count = 0;
    for (size_t i = 0; i < b->n; i++)
        count += b->in_base[i] == held ? 1 : 0;
    if (count == 0) return SIZE_MAX;
    size_t target = of <= 1 ? 0 : (count - 1) * nth / (of - 1);
    for (size_t i = 0; i < b->n; i++) {
        if (b->in_base[i] != held) continue;
        if (target == 0) return i;
        target--;
    }
    return SIZE_MAX;
}

/* Every patch of one corpus value. */
static void check_value_patch(const char *name, EastType *type, EastValue *all)
{
    if (type->kind == EAST_TYPE_ARRAY) return;
    size_t n = coll_len(all);
    Want *wants = must(calloc(n > 0 ? n : 1, sizeof(*wants)));
    Base b;
    char what[160];
    Sink seen;
    B2V5PatchStats stats;

    /* A base of most of the value's keys. */
    base_make(name, type, all, 8, &b);
    bool dict = b.dict;
    size_t held = coll_len(b.base);

    /* No operation: every segment is carried, none read. */
    bool ok = patch_is_writers(&b, NULL, false, false, false, "no operation", &seen, &stats);
    CHECK(!ok || (stats.carried == b.segs.n && seen.reads == 0 && stats.written == 0),
          "%s: a patch of no operation carried %zu of %zu segments, read %zu and wrote %zu", name,
          stats.carried, b.segs.n, seen.reads, stats.written);

    /* A key updated to the value it holds: the one segment it lands in is
     * read and written as it was, and every other carried. */
    if (dict && held > 0) {
        for (size_t nth = 0; nth < 3; nth++) {
            wants_fill(&b, wants, choose_same_at, key_place(&b, true, nth, 3));
            ok = patch_is_writers(&b, wants, false, nth == 1, false, "a key to its own value",
                                  &seen, &stats);
            CHECK(!ok || (stats.landed == 1 && stats.written == 1 &&
                          stats.carried == b.segs.n - 1 && seen.reads == 1),
                  "%s: a key to its own value: %zu landed in, %zu written, %zu of %zu carried, "
                  "%zu read",
                  name, stats.landed, stats.written, stats.carried, b.segs.n, seen.reads);
        }
    }

    if (n > 0) {
        for (size_t round = 0; round < 8; round++) {
            size_t at = rng_below(n);
            wants_fill(&b, wants, choose_one_at, at);
            snprintf(what, sizeof(what), "one operation at key %zu of %zu", at, n);
            patch_is_writers(&b, wants, false, (round & 1) != 0, false, what, NULL, NULL);
        }
        wants_fill(&b, wants, choose_some, 256);
        patch_is_writers(&b, wants, false, false, false, "one key in 256", NULL, NULL);
        wants_fill(&b, wants, choose_some, 16);
        patch_is_writers(&b, wants, false, true, true, "one key in 16, on a pool", NULL, NULL);
        wants_fill(&b, wants, choose_some, 3);
        patch_is_writers(&b, wants, false, false, false, "one key in 3", NULL, NULL);
        wants_fill(&b, wants, choose_swap, 0);
        patch_is_writers(&b, wants, false, true, false, "every key", NULL, NULL);
        wants_fill(&b, wants, choose_edges, 0);
        patch_is_writers(&b, wants, false, false, false, "the first key of every segment deleted",
                         NULL, NULL);
        wants_fill(&b, wants, choose_edges, 1);
        patch_is_writers(&b, wants, false, true, false, "the last key of every segment deleted",
                         NULL, NULL);
        wants_fill(&b, wants, choose_edges, 2);
        patch_is_writers(&b, wants, false, false, false,
                         "the first key of every segment given another value", NULL, NULL);
        wants_fill(&b, wants, choose_alternate, 0);
        patch_is_writers(&b, wants, false, false, false, "every other segment", NULL, NULL);
        if (b.segs.n > 0) {
            size_t segment = b.segs.n / 2;
            wants_fill(&b, wants, choose_segment, segment);
            snprintf(what, sizeof(what), "every key of segment %zu of %zu", segment, b.segs.n);
            patch_is_writers(&b, wants, false, true, false, what, NULL, NULL);
        }
        if (b.segs.n >= 3) {
            size_t segment = (b.segs.n - 2) / 2;
            wants_fill(&b, wants, choose_two_segments, segment);
            snprintf(what, sizeof(what), "segments %zu and %zu of %zu deleted whole", segment,
                     segment + 1, b.segs.n);
            patch_is_writers(&b, wants, false, false, false, what, NULL, NULL);
        }
    }

    /* The same through a fold. */
    if (dict && n > 0) {
        patch_is_writers(&b, NULL, true, false, false, "a fold of no change", NULL, NULL);
        wants_fill(&b, wants, choose_some, 256);
        patch_is_writers(&b, wants, true, false, false, "a fold of one key in 256", NULL, NULL);
        wants_fill(&b, wants, choose_some, 3);
        patch_is_writers(&b, wants, true, true, true, "a fold of one key in 3, on a pool", NULL,
                         NULL);
        wants_fill(&b, wants, choose_drop, 0);
        patch_is_writers(&b, wants, true, false, false, "a fold deleting every key", NULL, NULL);
        wants_fill(&b, wants, choose_same_at, key_place(&b, true, 1, 3));
        if (held > 0)
            patch_is_writers(&b, wants, true, false, false, "a fold of a key to its own value",
                             NULL, NULL);
    }

    /* Every conflict, at the first key it can be at, the last and one
     * between, among operations that apply. */
    if (n > 0) {
        Bad bads[5] = {BAD_DELETE_ABSENT, BAD_INSERT_HELD, BAD_UPDATE_ABSENT, BAD_DELETE_OTHER,
                       BAD_UPDATE_OTHER};
        const char *bad_names[5] = {"a delete of a key not held", "an insert of a key held",
                                    "an update of a key not held", "a delete of another value",
                                    "an update of another value"};
        for (size_t k = 0; k < 5; k++) {
            bool of_held = bads[k] == BAD_INSERT_HELD || bads[k] == BAD_DELETE_OTHER ||
                           bads[k] == BAD_UPDATE_OTHER;
            if (!dict && bads[k] != BAD_DELETE_ABSENT && bads[k] != BAD_INSERT_HELD) continue;
            for (size_t nth = 0; nth < 3; nth++) {
                size_t at = key_place(&b, of_held, nth, 3);
                if (at == SIZE_MAX) continue;
                /* Another value than the key holds: the other must differ. */
                if ((bads[k] == BAD_DELETE_OTHER || bads[k] == BAD_UPDATE_OTHER) &&
                    east_value_equal_for(type->data.dict.value, coll_value(all, at),
                                         other_value(&b, at)))
                    continue;
                wants_fill(&b, wants, choose_some, 64);
                snprintf(what, sizeof(what), "%s, at key %zu of %zu", bad_names[k], at, n);
                patch_conflicts(&b, wants, at, bads[k], what);
            }
        }
    }
    base_free(&b);

    /* A base of every key: all of them deleted leaves no segment. */
    base_make(name, type, all, 1, &b);
    wants_fill(&b, wants, choose_drop, 0);
    ok = patch_is_writers(&b, wants, false, false, false, "every key deleted", &seen, &stats);
    CHECK(!ok || (stats.carried == 0 && stats.written == 0),
          "%s: every key deleted left %zu segments", name, stats.carried + stats.written);
    wants_fill(&b, wants, choose_some, 3);
    patch_is_writers(&b, wants, false, true, false, "one key in 3 of every key", NULL, NULL);
    base_free(&b);

    /* A base of no key: every key inserted is the value itself. */
    base_make(name, type, all, 0, &b);
    wants_fill(&b, wants, choose_put, 0);
    patch_is_writers(&b, wants, false, false, false, "every key inserted into none", NULL, NULL);
    wants_fill(&b, wants, choose_some, 16);
    patch_is_writers(&b, wants, false, false, true, "one key in 16 inserted into none", NULL, NULL);
    if (dict) {
        wants_fill(&b, wants, choose_put, 0);
        patch_is_writers(&b, wants, true, false, false, "a fold of every key into none", NULL,
                         NULL);
    }
    base_free(&b);
    free(wants);
}

/* ============================================================================
 * Refusals, over collections built here
 * ========================================================================== */

static EastType *g_ints;     /* Dict<Integer, String> */
static EastType *g_int_set;  /* Set<Integer> */
static EastType *g_int_list; /* Array<Integer> */

/* A Dict of the keys lo, lo + step, ... below hi, each to a string of it. */
static EastValue *ints(int64_t lo, int64_t hi, int64_t step)
{
    EastValue *dict = must(east_dict_new(&east_integer_type, &east_string_type));
    for (int64_t k = lo; k < hi; k += step) {
        char text[32];
        snprintf(text, sizeof(text), "value %lld", (long long)k);
        EastValue *key = east_integer(k);
        EastValue *value = east_string(text);
        east_dict_set(dict, key, value);
        east_value_release(key);
        east_value_release(value);
    }
    return dict;
}

/* A patch of a Dict<Integer, String>: one operation, of `tag` holding
 * `value`, at each key given. */
static EastValue *int_ops(EastType *ops_type, const int64_t *keys, size_t n, const char *tag,
                          EastValue *value)
{
    EastValue *ops = must(east_dict_new(&east_integer_type, ops_type));
    for (size_t i = 0; i < n; i++) {
        EastValue *key = east_integer(keys[i]);
        EastValue *op = must(east_variant_new(tag, value, ops_type));
        east_dict_set(ops, key, op);
        east_value_release(key);
        east_value_release(op);
    }
    return ops;
}

/* Holds how a run ended to a status and to words its message holds. */
static void expect(B2V5RecutStatus status, B2V5RecutStatus want, const char *needle,
                   const char *what)
{
    char *err = east_builtin_get_error();
    CHECK(status == want, "%s: ended %d, not %d (%s)", what, (int)status, (int)want,
          err ? err : "no message");
    CHECK(err && strstr(err, needle), "%s: the message is \"%s\", which does not hold \"%s\"", what,
          err ? err : "(no message)", needle);
    free(err);
}

/* A patch of `refs` with `ops`, and how it ended. */
static B2V5RecutStatus patch_ints(EastType *type, const B2V5SegmentRef *refs, size_t n,
                                  EastValue *ops, bool backwards, const B2V5PatchFold *fold,
                                  Sink *sink)
{
    OpsWalk walk = {ops, 0, backwards, 0};
    B2V5PatchOps reader = {&walk, ops_next};
    B2V5RecutSink io = sink_of(sink);
    B2V5RecutStatus status = b2v5_patch(type, refs, n, &reader, fold, &io, false, NULL);
    CHECK(sink->held == 0, "a patch that ended %d left %zu segments held", (int)status, sink->held);
    segs_free(&sink->out);
    return status;
}

/* The last key of every third segment deleted: the segments rewritten lie
 * apart, with a run carried over between each two. */
static Want choose_apart(const Base *b, size_t i, size_t arg)
{
    (void)arg;
    return b->landing[i] % 3 == 0 && at_edge(b, i, 1) ? WANT_DROP : WANT_NONE;
}

/* A patch on a pool whose rewritten segments lie apart. A segment carried over
 * keeps its place in the order behind the segments still framing, and is not
 * waited for, so the segments either side of it frame at the same time: the
 * sink must still be given the collection's order, and a sink that refuses a
 * segment, written or carried, however many are framing, ends the patch in
 * its own words with nothing left held and no segment given it after.
 *
 * A pool starts on a host of more than one CPU, and the patch is held to
 * having framed on one there. One CPU frames inline, where this holds the
 * order and the refusals and nothing of a pool, and says so. */
static void check_pooled_order(void)
{
    EastValue *all = ints(0, 60000, 1);
    Base b;
    rng_seed(7);
    base_make("a Dict of 60,000 integers", g_ints, all, 1, &b);
    CHECK(b.segs.n >= 12, "60,000 narrow elements are %zu segments", b.segs.n);
    Want *wants = must(calloc(b.n, sizeof(*wants)));
    wants_fill(&b, wants, choose_apart, 0);

    Sink seen;
    B2V5PatchStats stats;
    bool ok = patch_is_writers(&b, wants, false, false, true, "segments rewritten apart, on a pool",
                               &seen, &stats);
    CHECK(!ok ||
              (stats.landed == (b.segs.n + 2) / 3 && stats.carried >= b.segs.n - 2 * stats.landed),
          "segments rewritten apart: %zu of %zu landed in, %zu carried", stats.landed, b.segs.n,
          stats.carried);
    int cpus = east_cpu_count();
    CHECK(!ok || stats.pooled == (cpus >= 2),
          "segments rewritten apart, on %d CPUs: the patch framed %s", cpus,
          stats.pooled ? "on a pool" : "inline");
    if (cpus < 2) printf("    one CPU: the patch framed inline, and no pool's order was held\n");

    for (size_t nth = 1; nth <= 4; nth++) {
        for (int written = 0; written < 2; written++) {
            Plan plan;
            plan_make(&b, wants, false, 0, BAD_NONE, &plan);
            OpsWalk walk = {plan.ops, 0, false, 0};
            B2V5PatchOps ops = {&walk, ops_next};
            Sink sink = {0};
            if (written)
                sink.refuse_written = nth;
            else
                sink.refuse_carried = nth;
            B2V5RecutSink io = sink_of(&sink);
            B2V5RecutStatus status =
                b2v5_patch(g_ints, b.refs, b.segs.n, &ops, NULL, &io, true, NULL);
            expect(status, B2V5_RECUT_FAILED,
                   written ? "test: the sink refused a written segment"
                           : "test: the sink refused a carried segment",
                   written ? "a sink that refuses a written segment, on a pool"
                           : "a sink that refuses a carried segment, on a pool");
            CHECK(sink.held == 0, "a patch its sink refused left %zu segments held", sink.held);
            CHECK(sink.refused && sink.after_refusal == 0,
                  "a sink that refuses its %s segment %zu %s, and was given %zu segments after",
                  written ? "written" : "carried", nth,
                  sink.refused ? "refused it" : "was never given it", sink.after_refusal);
            segs_free(&sink.out);
            plan_free(&plan);
        }
    }
    free(wants);
    base_free(&b);
    east_value_release(all);
}

static void check_refusals(void)
{
    EastType *ops_type = east_dict_patch_ops_type(&east_string_type);
    EastValue *gone = east_string("value 50");
    int64_t one_key[1] = {50};
    EastValue *delete_50 = int_ops(ops_type, one_key, 1, "delete", gone);
    /* Two keys the collections below lack. */
    EastValue *insert_two = int_ops(ops_type, (int64_t[2]){355, 455}, 2, "insert", gone);

    /* Two collections of one segment each, whose keys overlap. */
    EastValue *low = ints(0, 200, 1);
    EastValue *high = ints(100, 300, 1);
    Segs a, b;
    writer_segments(g_ints, low, 0, coll_len(low), &a);
    writer_segments(g_ints, high, 0, coll_len(high), &b);
    CHECK(a.n == 1 && b.n == 1, "200 narrow elements are one segment, not %zu and %zu", a.n, b.n);
    B2V5SegmentRef *ref_a = refs_of(g_ints, &a, false);
    B2V5SegmentRef *ref_b = refs_of(g_ints, &b, false);
    Sink sink = {0};
    B2V5RecutStatus status;

    /* What a patch addresses. */
    status = patch_ints(g_int_list, NULL, 0, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_FAILED, "patch addresses Set and Dict values by key, not Array",
           "a patch of an Array");
    Fold folding = {NULL, 0, 0, 0, 0};
    B2V5PatchFold by_fold = {&folding, fold_change};
    sink = (Sink){0};
    status = patch_ints(g_int_set, NULL, 0, delete_50, false, &by_fold, &sink);
    expect(status, B2V5_RECUT_FAILED, "and a Set holds none", "a fold over a Set");

    /* Operations out of key order, to a patch and to its landing. A patch
     * takes its operations as they come, so the first of them is applied. */
    sink = (Sink){0};
    status = patch_ints(g_ints, ref_a, 1, insert_two, true, NULL, &sink);
    expect(status, B2V5_RECUT_FAILED,
           "its operations' keys must ascend strictly in East order, and 355 follows 455",
           "operations out of order");
    OpsWalk backwards = {insert_two, 0, true, 0};
    B2V5PatchOps reader = {&backwards, ops_next};
    size_t *landed = NULL;
    size_t num_landed = 0;
    status = b2v5_patch_landing(g_ints, ref_a, 1, &reader, &landed, &num_landed);
    expect(status, B2V5_RECUT_FAILED, "its operations' keys must ascend strictly in East order",
           "a landing of operations out of order");
    CHECK(landed == NULL, "a landing that failed handed over a list");

    /* An operation that is none of the collection's: a Dict's update, to a
     * Set. */
    EastValue *unchanged =
        must(east_variant_new("unchanged", east_null(), east_patch_type(&east_string_type)));
    EastValue *update_50 = int_ops(ops_type, one_key, 1, "update", unchanged);
    sink = (Sink){0};
    status = patch_ints(g_int_set, NULL, 0, update_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_FAILED,
           "an operation on a Set is one of delete, insert, and the one at 50 is none of them",
           "a Dict's operation on a Set");
    east_value_release(update_50);
    east_value_release(unchanged);

    /* Operations that cannot be read, and a reader and a sink that refuse:
     * each in its own words. */
    OpsWalk broken = {delete_50, 0, false, 1};
    B2V5PatchOps broken_reader = {&broken, ops_next};
    sink = (Sink){0};
    B2V5RecutSink io = sink_of(&sink);
    status = b2v5_patch(g_ints, ref_a, 1, &broken_reader, NULL, &io, false, NULL);
    expect(status, B2V5_RECUT_FAILED, "test: the operations could not be read",
           "operations that cannot be read");
    segs_free(&sink.out);
    sink = (Sink){0};
    sink.refuse_read = 1;
    status = patch_ints(g_ints, ref_a, 1, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_FAILED, "test: the reader refused a segment",
           "a reader that refuses");
    sink = (Sink){0};
    sink.refuse_written = 1;
    status = patch_ints(g_ints, ref_a, 1, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_FAILED, "test: the sink refused a written segment",
           "a sink that refuses a written segment");
    CHECK(sink.refused && sink.after_refusal == 0,
          "a sink that refuses a written segment was given %zu segments after", sink.after_refusal);
    EastValue *empty_ops = must(east_dict_new(&east_integer_type, ops_type));
    sink = (Sink){0};
    sink.refuse_carried = 1;
    status = patch_ints(g_ints, ref_a, 1, empty_ops, false, NULL, &sink);
    expect(status, B2V5_RECUT_FAILED, "test: the sink refused a carried segment",
           "a sink that refuses a carried segment");
    CHECK(sink.refused && sink.after_refusal == 0,
          "a sink that refuses a carried segment was given %zu segments after", sink.after_refusal);
    east_value_release(empty_ops);

    /* A segment that is not the one its reference describes. */
    B2V5SegmentRef wrong = ref_a[0];
    wrong.count = 199;
    sink = (Sink){0};
    status = patch_ints(g_ints, &wrong, 1, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_SEGMENT,
           "patch: a segment's reference says 199 elements, and its blob holds 200 elements",
           "a reference of another count");
    wrong = ref_a[0];
    wrong.count = 0;
    sink = (Sink){0};
    status = patch_ints(g_ints, &wrong, 1, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_SEGMENT,
           "patch: a segment holds at least one element, and a reference says 0",
           "a reference of no element");
    EastValue *seven = east_integer(-7);
    ByteBuffer *fence = must(east_beast2_encode_fence(seven, &east_integer_type));
    wrong = ref_a[0];
    wrong.fence = fence->data;
    wrong.fence_len = fence->len;
    sink = (Sink){0};
    status = patch_ints(g_ints, &wrong, 1, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_SEGMENT,
           "patch: a segment's first key is 0, and its reference's fence is -7",
           "a fence that is not the first key");
    byte_buffer_free(fence);
    east_value_release(seven);

    /* A segment holding a key at or past the next segment's fence. */
    B2V5SegmentRef overlap[2] = {ref_a[0], ref_b[0]};
    sink = (Sink){0};
    status = patch_ints(g_ints, overlap, 2, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_SEGMENT,
           "patch: a segment holds 199, at or past the next segment's fence 100",
           "segments that overlap");
    B2V5SegmentRef descending[2] = {ref_b[0], ref_a[0]};
    sink = (Sink){0};
    status = patch_ints(g_ints, descending, 2, delete_50, false, NULL, &sink);
    expect(status, B2V5_RECUT_FAILED,
           "patch: the collection's fences must ascend strictly in East order, and 0 follows 100",
           "fences out of order");

    /* A segment whose keys do not ascend: the Writer takes encoded elements
     * in the caller's order, so one can be written. */
    {
        Sink plain = {0};
        B2V5RecutSink plain_io = sink_of(&plain);
        B2V5SegmentContent *content = NULL;
        status = b2v5_segment_content_read(&plain_io, &ref_a[0], g_ints, false, "recut", &content);
        CHECK(status == B2V5_RECUT_OK, "a segment the Writer wrote does not read: %s", posted());
        Segs shuffled = {0};
        Beast2SegmentSink keep = {&shuffled, keep_segment};
        Beast2ElementWriter *w =
            east_beast2_element_writer_new_segments(g_ints, EAST_BEAST2_CODEC_DEFLATE, &keep);
        B2V5SegmentElement elements[3];
        bool done = false;
        bool ok = w != NULL && content != NULL;
        for (size_t i = 0; ok && i < 3; i++)
            ok = b2v5_segment_content_next(content, &elements[i], &done) == B2V5_RECUT_OK;
        size_t order[3] = {0, 2, 1};
        for (size_t i = 0; ok && i < 3; i++)
            ok = east_beast2_element_writer_add_encoded(
                w, elements[order[i]].bytes, elements[order[i]].len, elements[order[i]].key_len);
        ok = ok && east_beast2_element_writer_finish(w);
        CHECK(ok && shuffled.n == 1, "a segment of keys out of order could not be written: %s",
              posted());
        if (w) east_beast2_element_writer_free(w);
        b2v5_segment_content_free(content);
        if (ok && shuffled.n == 1) {
            B2V5SegmentRef *ref = refs_of(g_ints, &shuffled, false);
            EastValue *delete_1 = int_ops(ops_type, (int64_t[1]){1}, 1, "delete", gone);
            sink = (Sink){0};
            status = patch_ints(g_ints, ref, 1, delete_1, false, NULL, &sink);
            expect(status, B2V5_RECUT_SEGMENT,
                   "patch: a segment's keys must ascend strictly in East order, and 1 follows 2",
                   "a segment of keys out of order");
            east_value_release(delete_1);
            free(ref);
        }
        segs_free(&shuffled);
    }

    /* A segment whose frame holds more bytes than its elements: two elements
     * given to the Writer as one, so its count is one and a second element's
     * bytes follow the first. A patch that lands in it and a re-cut that
     * looks inside it both refuse it. */
    {
        Sink plain = {0};
        B2V5RecutSink plain_io = sink_of(&plain);
        B2V5SegmentContent *content = NULL;
        status = b2v5_segment_content_read(&plain_io, &ref_a[0], g_ints, false, "recut", &content);
        Segs overfull = {0};
        Beast2SegmentSink keep = {&overfull, keep_segment};
        Beast2ElementWriter *w =
            east_beast2_element_writer_new_segments(g_ints, EAST_BEAST2_CODEC_DEFLATE, &keep);
        B2V5SegmentElement two[2];
        bool done = false;
        bool ok = status == B2V5_RECUT_OK && w != NULL;
        for (size_t i = 0; ok && i < 2; i++)
            ok = b2v5_segment_content_next(content, &two[i], &done) == B2V5_RECUT_OK;
        /* The two lie one after the other in the segment's bytes. */
        ok = ok && two[1].bytes == two[0].bytes + two[0].len &&
             east_beast2_element_writer_add_encoded(w, two[0].bytes, two[0].len + two[1].len,
                                                    two[0].key_len) &&
             east_beast2_element_writer_finish(w);
        CHECK(ok && overfull.n == 1 && overfull.items[0].count == 1,
              "a segment of more bytes than its elements could not be written: %s", posted());
        if (w) east_beast2_element_writer_free(w);
        b2v5_segment_content_free(content);
        if (ok && overfull.n == 1) {
            B2V5SegmentRef *ref = refs_of(g_ints, &overfull, false);
            EastValue *value_0 = east_string("value 0");
            EastValue *delete_0 = int_ops(ops_type, (int64_t[1]){0}, 1, "delete", value_0);
            sink = (Sink){0};
            status = patch_ints(g_ints, ref, 1, delete_0, false, NULL, &sink);
            expect(status, B2V5_RECUT_SEGMENT, "logical bytes after a segment's last element",
                   "a patch of a segment of more bytes than its elements");
            EastValue *below = ints(-1, 0, 1);
            B2V5RecutPiece pieces[2] = {{NULL, 0, below}, {ref, 1, NULL}};
            sink = (Sink){0};
            io = sink_of(&sink);
            status = b2v5_recut(g_ints, pieces, 2, &io, false, NULL);
            expect(status, B2V5_RECUT_SEGMENT, "logical bytes after a segment's last element",
                   "a re-cut of a segment of more bytes than its elements");
            CHECK(sink.held == 0, "a re-cut that failed left %zu segments held", sink.held);
            segs_free(&sink.out);
            east_value_release(below);
            east_value_release(delete_0);
            east_value_release(value_0);
            free(ref);
        }
        segs_free(&overfull);
    }

    /* A blob of another type, and one of two segments, for one segment. */
    {
        EastValue *set = must(east_set_new(&east_integer_type));
        for (int64_t k = 0; k < 200; k++) {
            EastValue *key = east_integer(k);
            east_set_insert(set, key);
            east_value_release(key);
        }
        Segs of_set;
        writer_segments(g_int_set, set, 0, 200, &of_set);
        B2V5SegmentRef other = ref_a[0];
        other.handle = &of_set.items[0];
        sink = (Sink){0};
        status = patch_ints(g_ints, &other, 1, delete_50, false, NULL, &sink);
        expect(status, B2V5_RECUT_SEGMENT, "patch: a segment holds .Set .Integer, not .Dict",
               "a segment of another type");
        segs_free(&of_set);
        east_value_release(set);

        /* A collection's whole blob, under a reference that says its first
         * segment's count: one segment is all a reference names. */
        EastValue *many = ints(0, 20000, 1);
        ByteBuffer *paged = must(east_beast2_encode_paged(many, g_ints, EAST_BEAST2_CODEC_DEFLATE));
        Segs whole;
        writer_segments(g_ints, many, 0, 20000, &whole);
        CHECK(whole.n > 1, "20,000 narrow elements are one segment");
        Seg both = {paged->data, paged->len, whole.items[0].count, whole.items[0].fence,
                    whole.items[0].fence_len};
        other = ref_a[0];
        other.count = whole.items[0].count;
        other.handle = &both;
        char holds[160];
        snprintf(holds, sizeof(holds),
                 "patch: a segment's reference says %zu elements, and its blob holds %zu segments",
                 whole.items[0].count, whole.n);
        sink = (Sink){0};
        status = patch_ints(g_ints, &other, 1, delete_50, false, NULL, &sink);
        expect(status, B2V5_RECUT_SEGMENT, holds, "a blob of several segments");
        segs_free(&whole);
        byte_buffer_free(paged);
        east_value_release(many);
    }

    /* A fold that raises, that answers with no Option, and with nothing. */
    {
        Base base = {0};
        base.base = low;
        base.type = g_ints;
        const char *names[2] = {"none", "some"};
        EastType *cases[2] = {&east_null_type, &east_string_type};
        EastType *option = east_variant_type(names, cases, 2);
        EastValue *some = must(east_variant_new("some", gone, option));
        EastValue *changes = must(east_dict_new(&east_integer_type, option));
        for (int64_t k = 40; k < 60; k += 5) {
            EastValue *key = east_integer(k);
            east_dict_set(changes, key, some);
            east_value_release(key);
        }
        Fold raising = {&base, 0, 0, 3, 0};
        B2V5PatchFold by_raising = {&raising, fold_change};
        sink = (Sink){0};
        status = patch_ints(g_ints, ref_a, 1, changes, false, &by_raising, &sink);
        expect(status, B2V5_RECUT_CONFLICT, "test: the fold refused a change",
               "a fold that raises");
        CHECK(raising.calls == 3 && raising.wrong_held == 0,
              "a fold that raises at its third change was called %zu times", raising.calls);
        Fold no_option = {&base, 0, 0, 0, 1};
        B2V5PatchFold by_no_option = {&no_option, fold_change};
        sink = (Sink){0};
        status = patch_ints(g_ints, ref_a, 1, changes, false, &by_no_option, &sink);
        expect(status, B2V5_RECUT_FAILED,
               "patch: a fold returns an Option of the Dict's value, and for 40 it returned "
               "another value",
               "a fold that answers with no Option");
        Fold nothing = {&base, 0, 0, 0, 2};
        B2V5PatchFold by_nothing = {&nothing, fold_change};
        sink = (Sink){0};
        status = patch_ints(g_ints, ref_a, 1, changes, false, &by_nothing, &sink);
        expect(status, B2V5_RECUT_FAILED, "patch: a fold returns an Option of the Dict's value",
               "a fold that answers with nothing");
        east_value_release(changes);
        east_value_release(some);
    }

    /* A fence that is no key, and one with bytes after its key. */
    {
        EastValue *key = NULL;
        uint8_t two[4] = {0x02, 0x04, 0x06, 0x08};
        status = b2v5_patch_decode_fence(&east_integer_type, two, 1, &key);
        CHECK(status == B2V5_RECUT_OK && key && key->data.integer == 1, "a fence of 1 decodes");
        if (key) east_value_release(key);
        status = b2v5_patch_decode_fence(&east_integer_type, two, 2, &key);
        expect(status, B2V5_RECUT_FAILED, "1 bytes after the encoded key",
               "a fence with a byte after its key");
        CHECK(key == NULL, "a fence that failed handed over a key");
        status = b2v5_patch_decode_fence(&east_string_type, two, 1, &key);
        char *err = east_builtin_get_error();
        CHECK(status == B2V5_RECUT_FAILED && err != NULL && key == NULL,
              "a fence cut short is refused with a message");
        free(err);
    }

    /* What a re-cut refuses. */
    {
        B2V5RecutPiece piece = {ref_a, 1, NULL};
        sink = (Sink){0};
        io = sink_of(&sink);
        status = b2v5_recut(&east_integer_type, &piece, 1, &io, false, NULL);
        expect(status, B2V5_RECUT_FAILED, "recut addresses Array, Set or Dict values, not Integer",
               "a re-cut of an Integer");
        wrong = ref_a[0];
        wrong.count = 0;
        piece.segments = &wrong;
        status = b2v5_recut(g_ints, &piece, 1, &io, false, NULL);
        expect(status, B2V5_RECUT_SEGMENT,
               "recut: a segment holds at least one element, and a reference says 0",
               "a re-cut of a reference of no element");
        segs_free(&sink.out);
        /* A piece whose first segment is not a segment of the whole is read,
         * and held to its reference. */
        EastValue *below = ints(-1, 0, 1);
        wrong = ref_a[0];
        wrong.count = 7;
        B2V5RecutPiece pieces[2] = {{NULL, 0, below}, {&wrong, 1, NULL}};
        sink = (Sink){0};
        io = sink_of(&sink);
        status = b2v5_recut(g_ints, pieces, 2, &io, false, NULL);
        expect(status, B2V5_RECUT_SEGMENT,
               "recut: a segment's reference says 7 elements, and its blob holds 200 elements",
               "a re-cut of a reference of another count");
        CHECK(sink.held == 0, "a re-cut that failed left %zu segments held", sink.held);
        segs_free(&sink.out);
        EastValue *list = must(east_array_new(&east_integer_type));
        pieces[0].elements = list;
        sink = (Sink){0};
        io = sink_of(&sink);
        status = b2v5_recut(g_ints, pieces, 1, &io, false, NULL);
        expect(status, B2V5_RECUT_FAILED,
               "recut: a piece's elements are a value of the collection's type",
               "a re-cut of elements of another type");
        segs_free(&sink.out);
        east_value_release(list);
        east_value_release(below);
        B2V5RecutSink no_reader = {&sink, NULL, sink_release, sink_written, sink_carried};
        CHECK(b2v5_recutter_new(g_ints, &no_reader, false) == NULL,
              "a re-cut started with no reader");
        expect(B2V5_RECUT_FAILED, B2V5_RECUT_FAILED, "a re-cut needs a reader and a sink",
               "a re-cut with no reader");
    }

    free(ref_a);
    free(ref_b);
    segs_free(&a);
    segs_free(&b);
    east_value_release(low);
    east_value_release(high);
    east_value_release(delete_50);
    east_value_release(insert_two);
    east_value_release(gone);
}

/* ============================================================================
 * A segment that is not the Writer's
 * ========================================================================== */

/* Runs a patch that lands in `seg`, and a re-cut that reads it, and holds
 * each to an end: a refusal with its message, or the segment taken as what
 * its bytes then are. Nothing is held after either. */
static void hostile_run(Seg *seg, const B2V5SegmentRef *around, EastValue *ops, EastValue *below,
                        size_t *refused, size_t *taken)
{
    B2V5SegmentRef refs[3] = {around[0], around[1], around[2]};
    refs[1].handle = seg;
    Sink sink = {0};
    B2V5RecutStatus status = patch_ints(g_ints, refs, 3, ops, false, NULL, &sink);
    char *err = east_builtin_get_error();
    CHECK(status == B2V5_RECUT_OK || err != NULL, "a patch ended %d with no message", (int)status);
    free(err);
    *(status == B2V5_RECUT_OK ? taken : refused) += 1;

    /* After an element, a segment is read to be cut again. */
    B2V5RecutPiece pieces[2] = {{NULL, 0, below}, {&refs[1], 1, NULL}};
    sink = (Sink){0};
    B2V5RecutSink io = sink_of(&sink);
    status = b2v5_recut(g_ints, pieces, 2, &io, false, NULL);
    err = east_builtin_get_error();
    CHECK(status == B2V5_RECUT_OK || err != NULL, "a re-cut ended %d with no message", (int)status);
    CHECK(sink.held == 0, "a re-cut that ended %d left %zu segments held", (int)status, sink.held);
    free(err);
    segs_free(&sink.out);
    *(status == B2V5_RECUT_OK ? taken : refused) += 1;
}

static void check_hostile(void)
{
    /* Three segments, the patch landing in the one between. */
    EastValue *parts[3] = {ints(0, 200, 1), ints(1000, 1200, 1), ints(2000, 2200, 1)};
    Segs segs[3];
    B2V5SegmentRef around[3];
    for (size_t i = 0; i < 3; i++) {
        writer_segments(g_ints, parts[i], 0, 200, &segs[i]);
        CHECK(segs[i].n == 1, "200 narrow elements are %zu segments", segs[i].n);
        B2V5SegmentRef *ref = refs_of(g_ints, &segs[i], false);
        around[i] = ref[0];
        free(ref);
    }
    EastType *ops_type = east_dict_patch_ops_type(&east_string_type);
    EastValue *held = east_string("value 1100");
    EastValue *ops = int_ops(ops_type, (int64_t[1]){1100}, 1, "delete", held);
    EastValue *below = ints(999, 1000, 1);

    const Seg *good = &segs[1].items[0];
    size_t refused = 0;
    size_t taken = 0;
    Seg seg = *good;
    hostile_run(&seg, around, ops, below, &refused, &taken);
    CHECK(refused == 0 && taken == 2, "the segment as the Writer wrote it is refused");

    /* Cut short at every length. */
    refused = taken = 0;
    for (size_t len = 0; len < good->len; len++) {
        seg.blob = copy_bytes(good->blob, len);
        seg.len = len;
        hostile_run(&seg, around, ops, below, &refused, &taken);
        free(seg.blob);
    }
    CHECK(taken == 0, "%zu runs took a segment cut short", taken);
    printf("    a segment cut short at each of %zu lengths: %zu refused\n", good->len, refused);

    /* Every byte changed, three ways. */
    refused = taken = 0;
    uint8_t flips[3] = {0xFF, 0x01, 0x80};
    seg.len = good->len;
    for (size_t at = 0; at < good->len; at++) {
        for (size_t f = 0; f < 3; f++) {
            seg.blob = copy_bytes(good->blob, good->len);
            seg.blob[at] ^= flips[f];
            hostile_run(&seg, around, ops, below, &refused, &taken);
            free(seg.blob);
        }
    }
    printf("    a segment with each of %zu bytes changed three ways: %zu refused, %zu read as "
           "the segment its bytes then are\n",
           good->len, refused, taken);
    CHECK(refused > 0, "no changed byte was refused");

    east_value_release(below);
    east_value_release(ops);
    east_value_release(held);
    for (size_t i = 0; i < 3; i++) {
        segs_free(&segs[i]);
        east_value_release(parts[i]);
    }
}

/* ============================================================================
 * An element that is not the Writer's bytes
 * ========================================================================== */

/* One element as a test writes it by hand: its bytes, and its key's length. */
typedef struct {
    const uint8_t *bytes;
    size_t len;
    size_t key_len;
} Raw;

#define RAW(key_len, ...)                                                                          \
    {(const uint8_t[]){__VA_ARGS__}, sizeof((const uint8_t[]){__VA_ARGS__}), key_len}

/* A segment of elements given as their bytes, whatever the bytes are: the
 * Writer takes encoded elements as they come, so a segment no Writer wrote can
 * be made. */
static bool raw_segment(EastType *type, const Raw *elements, size_t n, Segs *out)
{
    memset(out, 0, sizeof(*out));
    Beast2SegmentSink keep = {out, keep_segment};
    Beast2ElementWriter *w =
        east_beast2_element_writer_new_segments(type, EAST_BEAST2_CODEC_DEFLATE, &keep);
    bool ok = w != NULL;
    for (size_t i = 0; ok && i < n; i++)
        ok = east_beast2_element_writer_add_encoded(w, elements[i].bytes, elements[i].len,
                                                    elements[i].key_len);
    ok = ok && east_beast2_element_writer_finish(w);
    if (w) east_beast2_element_writer_free(w);
    return ok && out->n == 1;
}

/* How a run over a segment of hand-written elements ended: OK, or `want` in
 * words that hold `needle`. */
static void expect_end(B2V5RecutStatus status, B2V5RecutStatus want, const char *needle,
                       const char *who, const char *what)
{
    char label[256];
    snprintf(label, sizeof(label), "%s of a segment holding %s", who, what);
    if (want == B2V5_RECUT_OK) {
        CHECK(status == B2V5_RECUT_OK, "%s ended %d: %s", label, (int)status, posted());
        return;
    }
    expect(status, want, needle, label);
}

/* A Dict<Integer, V> of three pairs in one segment, the pair between as
 * `middle` gives it. A patch that lands in the segment at another key, and so
 * names none of its pairs, and a re-cut that reads it, each end as `want`
 * says: OK where the pair is the Writer's bytes, and otherwise SEGMENT in
 * words that hold `needle`. `value` is any value of V. */
static void check_middle(EastType *value_type, EastValue *value, const Raw *first,
                         const Raw *middle, const Raw *last, B2V5RecutStatus want,
                         const char *needle, const char *what)
{
    EastType *type = east_dict_type(&east_integer_type, value_type);
    Raw elements[3] = {*first, *middle, *last};
    Segs segs;
    bool made = raw_segment(type, elements, 3, &segs);
    CHECK(made, "a segment holding %s could not be written: %s", what, posted());
    if (!made) {
        segs_free(&segs);
        return;
    }
    B2V5SegmentRef *ref = refs_of(type, &segs, false);

    /* A key below every one the segment holds: the patch walks the segment
     * whole, and passes every pair of it on. */
    EastValue *ops =
        int_ops(east_dict_patch_ops_type(value_type), (int64_t[1]){0}, 1, "insert", value);
    Sink sink = {0};
    B2V5RecutStatus status = patch_ints(type, ref, 1, ops, false, NULL, &sink);
    expect_end(status, want, needle, "a patch", what);
    east_value_release(ops);

    /* After an element, a segment is read to be cut again. */
    EastValue *below = must(east_dict_new(&east_integer_type, value_type));
    EastValue *zero = east_integer(0);
    east_dict_set(below, zero, value);
    east_value_release(zero);
    B2V5RecutPiece pieces[2] = {{NULL, 0, below}, {ref, 1, NULL}};
    sink = (Sink){0};
    B2V5RecutSink io = sink_of(&sink);
    status = b2v5_recut(type, pieces, 2, &io, false, NULL);
    expect_end(status, want, needle, "a re-cut", what);
    CHECK(sink.held == 0, "a re-cut that ended %d left %zu segments held", (int)status, sink.held);
    segs_free(&sink.out);
    east_value_release(below);

    free(ref);
    segs_free(&segs);
}

/* `levels` Arrays one inside the other, the innermost empty, under the key 2:
 * a pair of a Dict<Integer, List>, List = Recursive(self => Array<self>). The
 * caller frees its bytes. */
static Raw nested_pair(size_t levels)
{
    size_t len = 1 + 3 * levels - 1;
    uint8_t *bytes = must(malloc(len));
    size_t at = 0;
    bytes[at++] = 0x04;
    /* Each but the innermost: NEW, one element. The innermost: NEW, none. */
    for (size_t i = 0; i + 1 < levels; i++) {
        bytes[at++] = 0x00;
        bytes[at++] = 0x01;
    }
    bytes[at++] = 0x00;
    bytes[at++] = 0x00;
    /* And each but the innermost ends its one run. */
    for (size_t i = 0; i + 1 < levels; i++)
        bytes[at++] = 0x00;
    Raw pair = {bytes, at, 1};
    return pair;
}

static void check_not_writers(void)
{
    /* Integer keys 1, 2 and 3 are the bytes 0x02, 0x04 and 0x06. */

    /* Strings: a key that is not a minimal varint, a length that is not, and
     * U+0000 as two bytes. */
    {
        EastValue *any = east_string("z");
        Raw first = RAW(1, 0x02, 0x01, 0x61);
        Raw last = RAW(1, 0x06, 0x01, 0x63);
        Raw good = RAW(1, 0x04, 0x01, 0x62);
        check_middle(&east_string_type, any, &first, &good, &last, B2V5_RECUT_OK, NULL,
                     "the Writer's own pairs of an Integer and a String");
        Raw key = RAW(2, 0x84, 0x00, 0x01, 0x62);
        check_middle(&east_string_type, any, &first, &key, &last, B2V5_RECUT_SEGMENT,
                     "beast2 v5: an Integer is not a minimal varint", "a key in two bytes for one");
        Raw length = RAW(1, 0x04, 0x81, 0x00, 0x62);
        check_middle(&east_string_type, any, &first, &length, &last, B2V5_RECUT_SEGMENT,
                     "beast2 v5: a String's length is not a minimal varint",
                     "a String's length in two bytes for one");
        Raw overlong = RAW(1, 0x04, 0x02, 0xC0, 0x80);
        check_middle(&east_string_type, any, &first, &overlong, &last, B2V5_RECUT_SEGMENT,
                     "beast2 v5: a String is not well-formed UTF-8",
                     "a String of an overlong form");
        east_value_release(any);
    }

    /* Arrays: [1, 2] in two runs, and an alias to the Array of the pair
     * before. */
    {
        EastType *list = east_array_type(&east_integer_type);
        EastValue *any = must(east_array_new(&east_integer_type));
        Raw first = RAW(1, 0x02, 0x00, 0x01, 0x02, 0x00);
        Raw last = RAW(1, 0x06, 0x00, 0x00);
        Raw good = RAW(1, 0x04, 0x00, 0x02, 0x02, 0x04, 0x00);
        check_middle(list, any, &first, &good, &last, B2V5_RECUT_OK, NULL,
                     "the Writer's own pairs of an Integer and an Array");
        Raw runs = RAW(1, 0x04, 0x00, 0x01, 0x02, 0x01, 0x04, 0x00);
        check_middle(list, any, &first, &runs, &last, B2V5_RECUT_SEGMENT,
                     "beast2 v5: an Array's elements are not written in one run",
                     "an Array in two runs");
        Raw alias = RAW(1, 0x04, 0x01, 0x01);
        check_middle(list, any, &first, &alias, &last, B2V5_RECUT_SEGMENT,
                     "beast2 v5: a container alias reaches outside its root element",
                     "an alias to the Array of the pair before");
        east_value_release(any);
    }

    /* A Float: the negative NaN, which a decoder reads as NaN. */
    {
        EastValue *any = east_float(2.5);
        Raw first = RAW(1, 0x02, 0, 0, 0, 0, 0, 0, 0xF8, 0x3F);
        Raw last = RAW(1, 0x06, 0, 0, 0, 0, 0, 0, 0xF8, 0x3F);
        Raw good = RAW(1, 0x04, 0, 0, 0, 0, 0, 0, 0xF8, 0x7F);
        check_middle(&east_float_type, any, &first, &good, &last, B2V5_RECUT_OK, NULL,
                     "the Writer's own NaN");
        Raw negative = RAW(1, 0x04, 0, 0, 0, 0, 0, 0, 0xF8, 0xFF);
        check_middle(&east_float_type, any, &first, &negative, &last, B2V5_RECUT_SEGMENT,
                     "beast2 v5: a Float is a NaN other than the one the Writer writes",
                     "the negative NaN");
        east_value_release(any);
    }

    /* A DateTime: the least an Integer holds, far before any date. */
    {
        EastValue *any = east_datetime(0);
        Raw first = RAW(1, 0x02, 0x00);
        Raw last = RAW(1, 0x06, 0x00);
        Raw good = RAW(1, 0x04, 0x02);
        check_middle(&east_datetime_type, any, &first, &good, &last, B2V5_RECUT_OK, NULL,
                     "the Writer's own pairs of an Integer and a DateTime");
        Raw before = RAW(1, 0x04, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x01);
        check_middle(&east_datetime_type, any, &first, &before, &last, B2V5_RECUT_SEGMENT,
                     "beast2 v5: a DateTime is outside the dates a Date holds",
                     "a DateTime no Date holds");
        east_value_release(any);
    }

    /* A value nested as deep as its bytes are long: stepped over no deeper
     * than a decoder reads one, and refused past that, however deep. Each
     * level is a recursive type's step and its Array's. */
    {
        EastType *rec = east_recursive_type_new();
        east_recursive_type_set(rec, east_array_type(rec));
        EastType *list = east_recursive_type_intern(rec);
        EastValue *any = must(east_array_new(list));
        Raw first = RAW(1, 0x02, 0x00, 0x00);
        Raw last = RAW(1, 0x06, 0x00, 0x00);
        Raw taken = nested_pair(4096);
        check_middle(list, any, &first, &taken, &last, B2V5_RECUT_OK, NULL,
                     "Arrays nested 4,096 deep");
        size_t depths[2] = {4097, 200000};
        for (size_t i = 0; i < 2; i++) {
            Raw deep = nested_pair(depths[i]);
            char what[64];
            snprintf(what, sizeof(what), "Arrays nested %zu deep", depths[i]);
            check_middle(list, any, &first, &deep, &last, B2V5_RECUT_SEGMENT,
                         "beast2 v5: a value nests deeper than a reader takes", what);
            free((void *)deep.bytes);
        }
        free((void *)taken.bytes);
        east_value_release(any);
    }
}

/* A collection whose elements may hold a function, none of them holding one.
 * No walk steps over a value of such a type, so a re-cut decodes each element
 * of a segment it reads to step over it, and moves it by its bytes all the
 * same: what comes out is the Writer's. */
static void check_function_typed(void)
{
    EastType *run = east_function_type(NULL, 0, &east_integer_type);
    const char *names[2] = {"none", "some"};
    EastType *cases[2] = {&east_null_type, run};
    EastType *option = east_variant_type(names, cases, 2);
    EastValue *none = must(east_variant_new("none", east_null(), option));
    size_t n = 3000;

    EastType *types[2] = {east_array_type(option), east_dict_type(&east_integer_type, option)};
    const char *type_names[2] = {"an Array of optional functions", "a Dict of optional functions"};
    for (size_t t = 0; t < 2; t++) {
        EastType *type = types[t];
        EastValue *all = coll_new(type);
        for (size_t i = 0; i < n; i++) {
            EastValue *key = east_integer((int64_t)i);
            coll_add(all, type->kind == EAST_TYPE_ARRAY ? none : key, none);
            east_value_release(key);
        }
        Segs whole;
        writer_segments(type, all, 0, n, &whole);
        /* Cut inside a segment: the second piece's first segment is no segment
         * of the whole, and is read. */
        size_t cut = whole.items[0].count / 2 + 1;
        Part parts[2];
        part_make(type, all, 0, cut, false, true, true, &parts[0]);
        part_make(type, all, cut, n, false, true, true, &parts[1]);
        for (unsigned mask = 0; mask < 4u; mask++) {
            Sink seen;
            bool ok = recut_is_whole(type, parts, 2, mask, false, &whole, &seen);
            CHECK(ok, "%s: cut at %zu, pieces as %s then %s", type_names[t], cut,
                  (mask & 1u) ? "segments" : "elements", (mask & 2u) ? "segments" : "elements");
            CHECK(!ok || !(mask & 2u) || seen.reads >= 1,
                  "%s: a piece cut inside a segment was read %zu times", type_names[t], seen.reads);
        }
        part_free(&parts[0]);
        part_free(&parts[1]);
        segs_free(&whole);
        east_value_release(all);
    }
    east_value_release(none);
}

/* ============================================================================
 * The corpus
 * ========================================================================== */

static ByteBuffer *read_file(const char *path)
{
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    ByteBuffer *buf = byte_buffer_new(len > 0 ? (size_t)len : 1);
    buf->len = fread(buf->data, 1, (size_t)len, f);
    fclose(f);
    return buf;
}

/* One corpus value, re-cut and patched. Each is seeded by its name, so a
 * failure names a case that fails the same way again. */
static void check_value(EastValue *c)
{
    const char *name = east_struct_get_field(c, "name")->data.string.data;
    EastValue *whole = east_struct_get_field(c, "value");
    EastValue *manifest_blob = east_struct_get_field(c, "manifest");

    EastType *type = east_beast2_extract_type(whole->data.blob.data, whole->data.blob.len);
    EastValue *value =
        type ? east_beast2_decode_full(whole->data.blob.data, whole->data.blob.len, type) : NULL;
    EastValue *manifest = NULL;
    int read = east_beast2_read_manifest(manifest_blob->data.blob.data,
                                         manifest_blob->data.blob.len, &manifest);
    CHECK(value != NULL && read == 1, "%s: the case does not decode: %s", name, posted());
    if (value && read == 1) {
        rng_seed(east_beast2_fnv1a64((const uint8_t *)name, strlen(name)));
        check_value_recut(name, type, value, manifest);
        check_value_patch(name, type, value);
    }
    if (manifest) east_value_release(manifest);
    if (value) east_value_release(value);
    if (type) east_type_release(type);
}

static bool run_corpus(const char *corpus)
{
    char path[1200];
    snprintf(path, sizeof(path), "%s/values.beast2", corpus);
    ByteBuffer *bytes = read_file(path);
    if (!bytes) return false;
    EastValue *cases = east_beast2_decode_auto(bytes->data, bytes->len);
    byte_buffer_free(bytes);
    CHECK(cases != NULL, "%s does not decode: %s", path, posted());
    if (!cases) return true;
    size_t n = east_array_len(cases);
    for (size_t i = 0; i < n; i++) {
        int before = failures;
        EastValue *c = east_array_get(cases, i);
        check_value(c);
        printf("[%c] %s\n", failures == before ? '+' : 'x',
               east_struct_get_field(c, "name")->data.string.data);
        fflush(stdout);
    }
    CHECK(n > 0, "%s holds no cases", path);
    east_value_release(cases);
    return true;
}

int main(int argc, char **argv)
{
    char default_corpus[1024];
    const char *corpus = argc > 1 ? argv[1] : NULL;
    if (!corpus) {
        const char *ir = getenv("EAST_TEST_IR_DIR");
        if (ir && *ir) {
            snprintf(default_corpus, sizeof(default_corpus), "%s/beast2_corpus", ir);
            corpus = default_corpus;
        }
    }

    east_type_of_type_init();
    BuiltinRegistry *builtins = builtin_registry_new();
    east_register_all_builtins(builtins);
    PlatformRegistry *platform = platform_registry_new();
    east_set_thread_context(platform, builtins);
    g_ints = east_dict_type(&east_integer_type, &east_string_type);
    g_int_set = east_set_type(&east_integer_type);
    g_int_list = east_array_type(&east_integer_type);

    int before = failures;
    check_refusals();
    printf("[%c] refusals\n", failures == before ? '+' : 'x');
    before = failures;
    check_pooled_order();
    printf("[%c] segments rewritten apart, on a pool\n", failures == before ? '+' : 'x');
    before = failures;
    check_hostile();
    printf("[%c] a segment that is not the Writer's\n", failures == before ? '+' : 'x');
    before = failures;
    check_not_writers();
    printf("[%c] an element that is not the Writer's bytes\n", failures == before ? '+' : 'x');
    before = failures;
    check_function_typed();
    printf("[%c] a collection whose elements may hold a function\n",
           failures == before ? '+' : 'x');
    fflush(stdout);

    bool ran = corpus && run_corpus(corpus);

    platform_registry_free(platform);
    builtin_registry_free(builtins);
    if (failures > 0) {
        fprintf(stderr, "beast2 recut: %d check(s) failed\n", failures);
        return 1;
    }
    if (!ran) {
        if (corpus)
            printf("SKIP: no corpus at %s (run `make test-export` in libs/east)\n", corpus);
        else
            printf("SKIP: EAST_TEST_IR_DIR is unset (run it through make: make -C libs/east-c "
                   "unit)\n");
        return SKIP_EXIT_CODE;
    }
    printf("beast2 recut: all cases passed\n");
    return 0;
}

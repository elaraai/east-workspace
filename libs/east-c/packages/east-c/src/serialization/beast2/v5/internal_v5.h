/*
 * BEAST2 v5 internal shared declarations — the segment-terminated record
 * stream (issue #416). Private to the v5 implementation files; the public
 * API surface is in east/serialization.h and the version dispatch in
 * ../full.c. Wire specification: libs/east/src/serialization/beast2/v5/SPEC.md.
 */

#ifndef BEAST2_INTERNAL_V5_H
#define BEAST2_INTERNAL_V5_H

#include "../internal.h"

/* ================================================================== */
/*  Wire constants                                                     */
/* ================================================================== */

#define B2V5_TAG_NEW 0x00
#define B2V5_TAG_REF 0x01

#define B2V5_TYPE_SECTION_STRUCTURAL 0
#define B2V5_TYPE_SECTION_WELL_KNOWN 1
/* id + hash + structural bytes. DECODE-ONLY in this release: nothing emits
 * it. It exists so a later release can add a well-known id and decoders
 * shipped now fall back to the structural bytes rather than hard-failing on
 * an id they have never heard of. The well-known registry below is part of
 * the wire format (mirrored in the TS and Python runtimes), not a runtime
 * extension point — see v5/SPEC.md. */
#define B2V5_TYPE_SECTION_WELL_KNOWN_FALLBACK 2

#define B2V5_WELL_KNOWN_IR_TYPE 1
#define B2V5_WELL_KNOWN_EAST_TYPE_VALUE_TYPE 2

#define B2V5_INDEX_FLAG_SELF_CONTAINED 0x01

/* Decompression-bomb guard: max declared uncompressed bytes per frame. */
#define B2V5_MAX_FRAME_UNCOMPRESSED ((uint64_t)1 << 30)

/* A struct decode gathers its fields in stack scratch up to this many; wider
 * structs take the heap. Rows and items are almost always narrower. */
#define B2V5_STRUCT_SCRATCH 16

/* ================================================================== */
/*  Deflate (v5/deflate.c — raw DEFLATE: own encoder, libdeflate/tinfl)   */
/* ================================================================== */

/* Compress src into a malloc'd raw-DEFLATE buffer (caller frees *out). */
bool b2v5_deflate_raw(const uint8_t *src, size_t src_len, uint8_t **out, size_t *out_len);
/* Inflate a raw-DEFLATE stream into dst; the output must be exactly dst_len. */
bool b2v5_inflate_raw(const uint8_t *src, size_t src_len, uint8_t *dst, size_t dst_len);
/* Inflate at most dst_cap bytes of a stream's logical prefix (fence probes).
 * Returns bytes produced, or 0 on corruption. */
size_t b2v5_inflate_prefix(const uint8_t *src, size_t src_len, uint8_t *dst, size_t dst_cap);

/* ================================================================== */
/*  Frames (v5/container.c)                                             */
/* ================================================================== */

/* Sequential cursor over the value stream's frames. The current logical
 * chunk is either a view into the blob (codec none) or an owned buffer
 * (deflate). The driver stops pulling frames once the logical value
 * encoding self-terminates. */
typedef struct {
    const uint8_t *data; /* whole blob (borrowed) */
    size_t len;
    size_t wire_offset;   /* next unread frame */
    const uint8_t *chunk; /* current logical chunk */
    size_t chunk_len;
    size_t chunk_off;
    uint8_t *chunk_owned; /* non-NULL when the chunk is malloc'd (deflate) */
} B2V5Frames;

void b2v5_frames_init(B2V5Frames *f, const uint8_t *data, size_t len, size_t first_frame_offset);
/* Consume the next frame into the current chunk. Posts an error and returns
 * false on truncation, unknown codec, or inconsistent lengths. */
bool b2v5_frames_next(B2V5Frames *f);
void b2v5_frames_dispose(B2V5Frames *f);

static inline bool b2v5_chunk_exhausted(const B2V5Frames *f)
{
    return f->chunk_off >= f->chunk_len;
}

/* The frame pool's accounting, for the pool gate (tests/test_beast2_frame_pool.c):
 * the most frames ever in flight at once — bounded by the ring, two per
 * worker — and whether the writer actually started a pool. */
size_t b2v5_writer_peak_inflight(const Beast2StreamWriter *w);
bool b2v5_writer_pooled(const Beast2StreamWriter *w);
/* The same of a segment writer, which frames on a pool of its own. */
size_t b2v5_element_writer_peak_inflight(const Beast2ElementWriter *w);
bool b2v5_element_writer_pooled(const Beast2ElementWriter *w);

/* The writers, their header holding `sm` (each takes a reference; NULL for
 * none): the map closures in the collection are written against — a closure
 * of it keeps its loc_ids, one of another map has each where its stack stands
 * in `sm`, or 0 (v5/codec.c). The public constructors pass NULL. */
Beast2StreamWriter *b2v5_writer_new(EastType *type, int32_t codec_id, bool self_contained,
                                    bool with_index, EastSourceMap *sm);
Beast2ElementWriter *b2v5_element_writer_new(EastType *type, int32_t codec_id, EastSourceMap *sm);
Beast2ElementWriter *b2v5_element_writer_new_segments(EastType *type, int32_t codec_id,
                                                      const Beast2SegmentSink *sink,
                                                      EastSourceMap *sm);

/* Lets a writer or a sorter take an element of any length, where it would
 * refuse one longer than EAST_BEAST2_ELEMENT_MAX_BYTES: what is written are
 * changes to a table's rows rather than rows, or elements asked already
 * (b2v5_element_asked). Off until it is set, before the first element. */
void b2v5_element_writer_set_any_length(Beast2ElementWriter *w, bool any_length);
void b2v5_manifest_writer_set_any_length(Beast2ManifestWriter *w, bool any_length);
void b2v5_run_sorter_set_any_length(Beast2RunSorter *s, bool any_length);

/* What a re-cut asks of the writer it writes through (v5/recut.c), beside
 * east_beast2_element_writer_add_encoded.
 *
 * The open segment as the cut rule counts it: its elements and their logical
 * bytes, which decide whether a segment may start at the next element. */
size_t b2v5_element_writer_open_count(const Beast2ElementWriter *w);
size_t b2v5_element_writer_open_bytes(const Beast2ElementWriter *w);
/* Writes the open segment, where it holds anything, and leaves none open: the
 * next element opens a segment, as a collection's first does. For a segment
 * the rule ends where a segment carried whole begins. False with the message
 * posted. */
bool b2v5_element_writer_close_segment(Beast2ElementWriter *w);
/* A place kept in the order of a segment writer's segments for something that
 * is not one of them: a re-cut hands its sink the segments it carries over
 * between those the writer cuts, and the sink takes them all in the
 * collection's order.
 *
 * `fn(after, true)` is called, on the writer's thread, once every segment cut
 * before the place has been handed to the sink — at once, when none is still
 * framing on the pool — and before any cut after it: the caller keeps the
 * sink's order without waiting for the pool. `fn(after, false)` is called
 * instead when a segment before it could not be handed over, or the writer is
 * freed first: the place is never reached. Either way it is called exactly
 * once, and the writer does not touch `after` again, so the callback may free
 * it. */
typedef struct B2V5After B2V5After;
struct B2V5After {
    /* False refuses, with the message posted: the writer then fails. */
    bool (*fn)(B2V5After *after, bool reached);
    B2V5After *next; /* the writer's own */
};
/* Keeps a place for `after`. False, with the message posted, once a segment
 * could not be written, or when the callback refuses. */
bool b2v5_element_writer_after(Beast2ElementWriter *w, B2V5After *after);

/* Whether the host places segments as they are read: the switch
 * EAST_BEAST2_FETCH_SEGMENTS_ENV, which a unit turns on (v5/manifest.c). */
bool b2v5_host_places_segments(void);
/* A staged manifest's segment file, asked of a host that places segments as
 * they are read (v5/manifest.c). Without the switch, or with the file there
 * already, neither does anything, and an absent file is left for its read to
 * fail.
 *
 * Makes the file at `path` present: creates `<path>.want` beside where it
 * would be, and waits for the host to place the file or to write
 * `<path>.error`, why it cannot — each whole, renamed into place, since this
 * reads either the moment it is there. False with the message posted when the
 * host cannot place it, or the ask cannot be made. */
bool b2v5_fetch_segment(const char *path);
/* Asks for the file at `path` ahead of its read, and waits for nothing: work
 * that knows several segments it will read asks for them all, so the host
 * places them together. The read that follows still goes through
 * b2v5_fetch_segment, which waits and hears why a segment cannot be placed.
 * False with the message posted when the ask cannot be made. */
bool b2v5_want_segment(const char *path);

/* Append one frame carrying `logical` to buf. codec_id degrades to none for
 * tiny or incompressible payloads. */
void b2v5_write_frame(ByteBuffer *buf, const uint8_t *logical, size_t logical_len,
                      int32_t codec_id);

/* ================================================================== */
/*  Header: type section + source map section (v5/container.c)          */
/* ================================================================== */

/* Write the v5 type section (well-known on exact match, else structural).
 * False, with nothing written, when memory cannot be had for it. */
bool b2v5_write_type_section(ByteBuffer *buf, EastType *type);
/* Read the v5 type section; returns a retained root type or NULL (error posted). */
EastType *b2v5_read_type_section(const uint8_t *data, size_t len, size_t *offset);

/* Write / read the v5 source map section (inline filenames, no string table).
 * The reader appends into a FRESH (empty) map — east_source_map_new() — so the
 * map's own bookkeeping (its reference count) is never touched. */
void b2v5_write_source_map_section(EastSourceMap *sm, ByteBuffer *buf);
bool b2v5_read_source_map_section(const uint8_t *data, size_t len, size_t *offset,
                                  EastSourceMap *sm_out);

/* Write stacks [from, to) of sm as an inline delta payload (no length prefix). */
void b2v5_write_stacks(ByteBuffer *buf, EastSourceMap *sm, size_t from, size_t to);
/* Append n_new stacks parsed from data to sm (grows the arrays). On failure
 * the stacks parsed whole stay in sm, and nothing of the one cut short. */
bool b2v5_append_stacks(EastSourceMap *sm, const uint8_t *data, size_t len, size_t *offset,
                        uint64_t n_new);

/* Whether a manifest names an object by what it is: a SHA-256 in 64
 * lowercase hex digits, and nothing else that could reach a path (manifest.c).
 * Every reader of a manifest's names holds them to this one rule. */
bool b2v5_names_sha256(const EastValue *hash);

/* Parsed v5 header. */
typedef struct {
    EastType *root_type; /* retained */
    EastSourceMap *sm;   /* heap map: one reference (NULL once stolen by a reader) */
    size_t frame_offset; /* first value-stream frame */
} B2V5Header;

/* Verify the v5 magic and parse the header sections. */
bool b2v5_read_header(const uint8_t *data, size_t len, B2V5Header *h);
void b2v5_header_dispose(B2V5Header *h);

/* ================================================================== */
/*  Index + footer (v5/container.c)                                     */
/* ================================================================== */

typedef struct {
    size_t *offsets;     /* absolute wire offset of each segment's frame */
    size_t *counts;      /* element (pair) count of each segment */
    size_t count;        /* number of segments */
    size_t total;        /* sum of counts */
    size_t index_offset; /* wire offset the footer points at */
    bool self_contained;
} B2V5Index;

/* Returns 1 with *out populated, 0 when the blob has no v5 footer, or -1
 * (error posted) when a footer is present but the index is malformed. */
int b2v5_read_index(const uint8_t *data, size_t len, B2V5Index *out);
void b2v5_index_free(B2V5Index *ix);

/* Append the index section + footer for the given segments. */
void b2v5_write_index_footer(ByteBuffer *buf, size_t index_offset, const size_t *offsets,
                             const size_t *counts, size_t n, bool self_contained);

/* ================================================================== */
/*  Value codec (v5/codec.c)                                            */
/* ================================================================== */

/* How the loc_ids of a closure map other than the stream's stand in the
 * blob's map: `ids[id]` for each id of `map` (0 where the blob holds none of
 * its stack), any id past `n` 0. A closure with no map translates every id
 * to 0. */
typedef struct {
    EastSourceMap *map; /* retained; NULL for a closure with no map */
    int64_t *ids;       /* owned */
    size_t n;
} B2V5Translation;

/* A closure's IR as written translated, kept so a closure written many times
 * is translated once. */
typedef struct {
    EastValue *ir;                      /* retained: the closure's own IR */
    const B2V5Translation *translation; /* the context's */
    EastValue *translated;              /* owned */
} B2V5TranslatedIR;

/* Where a whole-value encode writes the blob's map, once the value is
 * encoded: the header, or the first closure's delta. */
typedef enum {
    B2V5_BLOB_MAP_NOWHERE, /* no closure written yet, and no header map */
    B2V5_BLOB_MAP_HEADER,
    B2V5_BLOB_MAP_DELTA,
} B2V5BlobMapAt;

typedef struct {
    /* Identity map: EastValue* → definition index. A container with
     * ref_count == 1 at encode time, reached through unshared inline values
     * only, cannot recur in the walk and is never inserted (refcount-1
     * elision); the definition counter still counts it so decoder numbering
     * matches. */
    Beast2PtrSlot *map;
    int map_mask;
    int map_count;
    /* The slots of `map` filled since the last element reset, so the reset
     * clears exactly those instead of the whole table; `touched_lost` when a
     * fill could not be recorded (allocation failure), and the next reset
     * then walks the whole table. */
    int *touched;
    size_t touched_count;
    size_t touched_cap;
    bool touched_lost;
    size_t def_count;        /* definitions so far (counter) */
    size_t segment_base_def; /* definitions before the current root element */
    bool cross_segment_ref;  /* some REF reached below segment_base_def */
    /* Set while encoding inside a struct, variant or function value that
     * holds more than one reference. Those values have no wire identity —
     * they are encoded inline, again at every reference — so a container
     * they own with ref_count == 1 can still be met twice in the walk and
     * must be tracked. Cleared inside every container: a container is either
     * tracked (a REF on the next visit, its content never walked again) or
     * itself provably reached once. */
    bool shared_inline;
    bool self_contained; /* forbids inline source-map growth */
    EastSourceMap *sm;   /* stream source map (borrowed; adopted from the
                            first function value carrying one) */
    size_t sm_emitted;   /* stacks on the wire, incl. the empty sentinel */
    /* The blob's map, once a closure of another program brings stacks the
     * stream's map lacks: the stream map's stacks, then each one brought, by
     * content, in its own map's order. NULL while every stack a closure
     * names is the stream map's. Owned. */
    EastSourceMap *merged;
    /* The stacks of the blob's map by content — hash → id, an id of 0 an
     * empty slot — covering ids [1, stacks_indexed). Built when a closure of
     * another map is first written. */
    struct B2V5StackSlot *stack_index;
    size_t stack_index_mask;
    size_t stack_index_count;
    size_t stacks_indexed;
    /* Each closure map other than the stream's, translated once — each on
     * its own, so the IRs translated by it can name it. */
    B2V5Translation **translations;
    size_t translations_count;
    size_t translations_cap;
    /* Each closure IR written translated, by IR and translation (open
     * addressing; mask + 1 slots). */
    B2V5TranslatedIR *translated;
    size_t translated_mask;
    size_t translated_count;
    /* A whole-value encode writes the blob's map once the value is encoded:
     * in the header, or else in the first closure's delta, whose place in the
     * logical bytes is [blob_map_start, blob_map_end), written from a map of
     * blob_map_written stacks. */
    bool deferred;
    B2V5BlobMapAt blob_map_at;
    size_t blob_map_start;
    size_t blob_map_end;
    size_t blob_map_written;
    /* How deep the encode is in the value, and the stack it may use: held to
     * BEAST2_MAX_ENCODE_DEPTH and to stack_guard.h's room. */
    int depth;
    EastStackRoom stack;
    bool failed; /* an error has been posted */
} B2V5EncodeCtx;

void b2v5_enc_ctx_init(B2V5EncodeCtx *ctx, EastSourceMap *header_sm, bool self_contained);
/* Makes the context a whole-value encode's (v5/container.c): the blob's map
 * is written once the value is — in the header when `header_sm` was given,
 * else in the first closure's delta — so a closure of another program adds
 * the stacks it brings to it rather than writing a delta of its own. */
void b2v5_enc_ctx_defer(B2V5EncodeCtx *ctx);
/* The blob's map as a deferred encode leaves it: the stream's, with every
 * stack another closure brought (NULL when no closure carried one). */
EastSourceMap *b2v5_enc_ctx_blob_map(const B2V5EncodeCtx *ctx);
/* The logical bytes of a deferred encode, the first closure's delta holding
 * the blob's map: `logical` itself when the header holds the map, or the map
 * is the one the delta was written from; otherwise a buffer of its own (the
 * caller frees both), the delta written again with every stack the value's
 * closures brought. NULL on OOM. */
ByteBuffer *b2v5_enc_ctx_finish_blob_map(B2V5EncodeCtx *ctx, ByteBuffer *logical);
void b2v5_enc_ctx_free(B2V5EncodeCtx *ctx);
/* Scope aliasing to the next root element of a segmented collection: forget
 * every container the previous element defined, so no REF reaches past the
 * element it sits in (v5/SPEC.md, "Aliasing scope in a self-contained
 * collection"). A container registered before the first element — the root of
 * an indexed whole-value encode — stays. Costs the entries the previous
 * element added, not the table. */
void b2v5_enc_ctx_begin_element(B2V5EncodeCtx *ctx);
/* Register a container definition without writing a tag (the root container
 * of a segmented stream — its NEW tag is framed separately). */
void b2v5_enc_ctx_register(B2V5EncodeCtx *ctx, EastValue *value);

/* Encode one value (logical bytes) — containers emit NEW/REF + segments. One
 * nested deeper than a decode goes is refused: posted, ctx->failed set. */
void b2v5_encode_value(ByteBuffer *buf, EastValue *value, EastType *type, B2V5EncodeCtx *ctx);

/* ---------------------------------------------------------------- */
/*  Content-defined segment boundaries (boundary.c)                   */
/* ---------------------------------------------------------------- */

/* The running decision of where a collection's segments begin: the open
 * segment's element count and logical bytes. Zero-initialized. */
typedef struct {
    size_t count; /* elements (pairs) in the open segment */
    size_t bytes; /* their logical bytes */
} B2V5Cutter;

/* Accounts for one element — its logical size, and the bytes the rule hashes
 * (a Set/Dict element's key fence bytes, an Array element's canonical bytes)
 * — and reports whether it starts a new segment. Never true for the
 * collection's first element, which opens segment 0. */
bool b2v5_cutter_starts_segment(B2V5Cutter *cut, size_t element_bytes, const uint8_t *hash_input,
                                size_t hash_len);

/* Asks whether an element somebody makes is short enough to be read back: true
 * for one of at most EAST_BEAST2_ELEMENT_MAX_BYTES, and false for a longer one,
 * the refusal posted — a Dict's pair by its key, where the key is short enough
 * to show. `type` is the collection's, `element` the element's `len` canonical
 * bytes, and `key_len` the length of the key at their front (a Dict pair's;
 * unused for an Array's or a Set's element).
 *
 * The element writer and the run sorter ask it of each element they are given,
 * and a re-cut of each one that is made, not of those it copies as they are
 * stored. The refusal is an error like any a program meets, so a try around what
 * emitted the element catches it. */
bool b2v5_element_asked(EastType *type, const uint8_t *element, size_t len, size_t key_len);

typedef struct {
    EastValue **defs; /* decoded containers in definition order (borrowed) */
    /* The type each definition was decoded as (parallel to `defs`): a REF
     * resolves only to a definition of the type its site expects. NULL for
     * one no REF may name — a placeholder, a skipped container, or one inside
     * a Set's element or a Dict's key. */
    EastType **def_types;
    size_t def_count;
    size_t def_cap;
    /* Above 0 while a Set's element or a Dict's key is decoded: it orders its
     * container, so nothing in it is named from elsewhere, nor names a
     * container defined elsewhere. */
    int key_depth;
    EastSourceMap *sm; /* borrowed from the entry point / reader; every decoded
                          closure takes its own reference to it */
    int depth;
    /* The stack the decode may use, measured by its first level and again
     * whenever a level stands outside it (stack_guard.h). */
    EastStackRoom stack;
    /* Brand every constructed container/Ref/Vector/Matrix at construction
     * (task-input decodes). Cleared around Function subtrees — a decoded
     * closure and its captures stay mutable. */
    bool frozen;
    /* Column projection (issue #599). When a projection drives the decode,
     * every definition records the SHAPE it decoded under (`def_plans`,
     * parallel to `defs`): NULL for a wire-shaped decode, a B2V5ProjNode*
     * for a narrowed one, B2V5_PROJ_SKIPPED for a parsed-and-skipped
     * subtree. A REF must resolve to a definition of the SAME shape — a
     * container aliased across the projection boundary would otherwise
     * serve a value whose layout disagrees with the reference site's type,
     * which is the worst available failure — so a mismatch posts the
     * B2V5_PROJ_ALIAS_MSG error and the caller falls back to a whole
     * decode. All three fields stay zero when no projection is active, and
     * the tag reader then skips the check entirely. */
    bool proj_active;
    const void *cur_shape;  /* shape of the value being decoded right now */
    const void **def_plans; /* per-definition shape, parallel to defs */
    /* The decoded weight of every value this decode has built (#1129): what a
     * pager's cache counts a segment by. A container met again through a REF
     * is built once, so it counts once; nothing inside a function value
     * counts, the function weighing a constant. */
    size_t weight;
} B2V5DecodeCtx;

/* def_plans marker for a definition whose bytes were parsed and skipped. */
extern const void *const B2V5_PROJ_SKIPPED;

/* The detectable prefix of every projection-alias error (python retries the
 * segment as a whole decode when it sees this). */
#define B2V5_PROJ_ALIAS_MSG                                                                        \
    "beast2 v5 projection alias: a shared container crosses the projection "                       \
    "boundary — decode without a projection"

void b2v5_dec_ctx_init(B2V5DecodeCtx *ctx, EastSourceMap *sm);
void b2v5_dec_ctx_free(B2V5DecodeCtx *ctx);
/* Registers the next definition, decoded as `type` (a container's own type:
 * Array, Set, Dict or Ref), for the REFs after it. False when memory cannot
 * be had. */
bool b2v5_dec_ctx_define(B2V5DecodeCtx *ctx, EastValue *container, EastType *type);
/* Registers a definition no REF may name — the segment reader's root
 * placeholder, which keeps the numbering the writer's. */
bool b2v5_dec_ctx_push(B2V5DecodeCtx *ctx, EastValue *container);

/* Decode one value from the current logical chunk. Returns a retained value
 * or NULL (error posted where a message helps). */
EastValue *b2v5_decode_value(const uint8_t *data, size_t len, size_t *offset, EastType *type,
                             B2V5DecodeCtx *ctx);

/* ================================================================== */
/*  Decoded weight (v5/SPEC.md, "The pager's cache", #1129)            */
/* ================================================================== */

/* What a decoded value weighs, in bytes: a number defined on the value, the
 * same in every runtime, that a pager's cache counts its segments by. The
 * constants are east-c's own layout on a 64-bit build — the node each kind
 * takes from the value slab, and what it allocates beside it — so the weight
 * tracks what a cached segment holds here, and is an estimate in any other
 * runtime. They are literals, never sizeof: a 32-bit build weighs a value as
 * a 64-bit one does. */
#define B2V5_WEIGHT_SCALAR 16 /* Boolean, Integer, Float, DateTime */
#define B2V5_WEIGHT_STRING 72 /* past B2V5_WEIGHT_STRING_INLINE bytes, + its length + 1 */
#define B2V5_WEIGHT_STRING_INLINE 47
#define B2V5_WEIGHT_BLOB 24   /* + its length */
#define B2V5_WEIGHT_NODE 104  /* Array, Set, Dict, Struct, Variant, Ref */
#define B2V5_WEIGHT_VECTOR 40 /* + 8 per element, 1 per Boolean */
#define B2V5_WEIGHT_MATRIX 48 /* + 8 per element, 1 per Boolean */
#define B2V5_WEIGHT_FUNCTION 360
/* The most elements a Set, or entries a Dict, holds in its sorted arrays
 * alone; past it a tree holds them, the arrays its in-order cache. */
#define B2V5_WEIGHT_SMALL_MAX 256

/* A String of `len` UTF-8 bytes. */
static inline size_t b2v5_weight_string(size_t len)
{
    return B2V5_WEIGHT_STRING + (len > B2V5_WEIGHT_STRING_INLINE ? len + 1 : 0);
}

/* An Array, Set or Dict of `n` elements (entries), without its elements: the
 * node and its slots — 8 per element of an Array; 8 per element of a Set of at
 * most 256, 16 per element of a larger one; 16 per entry of a Dict of at most
 * 256, 32 per entry of a larger one. */
static inline size_t b2v5_weight_container(EastTypeKind kind, size_t n)
{
    size_t slot = 8;
    if (kind == EAST_TYPE_SET) slot = n <= B2V5_WEIGHT_SMALL_MAX ? 8 : 16;
    if (kind == EAST_TYPE_DICT) slot = n <= B2V5_WEIGHT_SMALL_MAX ? 16 : 32;
    return B2V5_WEIGHT_NODE + slot * n;
}

/* A Vector or Matrix's elements: 8 bytes each, 1 for a Boolean. */
static inline size_t b2v5_weight_elements(const EastType *elem, size_t count)
{
    return (elem && elem->kind == EAST_TYPE_BOOLEAN ? 1 : 8) * count;
}

/* The elements (entries) a decoded Array, Set or Dict holds. */
static inline size_t b2v5_container_len(const EastValue *c)
{
    if (c->kind == EAST_VAL_ARRAY) return c->data.array.len;
    if (c->kind == EAST_VAL_SET) return c->data.set.len;
    return c->data.dict.len;
}

/* Read the tag of a container whose site expects `type` (v5/codec.c).
 * Returns 1 and sets *aliased (retained) for a REF to a definition decoded as
 * `type`, 0 for NEW, -1 for corruption, a REF to a definition of another type
 * or inside a key, or a projection-shape mismatch. One comparison of interned
 * types per REF. */
int b2v5_read_container_tag(const uint8_t *data, size_t len, size_t *offset, B2V5DecodeCtx *ctx,
                            EastType *type, EastValue **aliased);

/* The content of a container whose elements encode to no bytes is only its
 * run headers: varint(n) for each run, then varint(0). Reads them — no
 * element is built — holding their total to BEAST2_MAX_ZERO_WIDTH_ELEMS from
 * `held` elements already in the container: *total is what they add, and
 * *ended says the varint(0) was met. A run header cut short, or a total past
 * the bound, is refused (false, with the refusal posted for the bound). With
 * `to_end`, the bytes may end at a run boundary instead of the varint(0) — a
 * root's runs go on in the next frame. `kind` names the container. */
bool b2v5_zero_width_runs(const uint8_t *data, size_t len, size_t *offset, uint64_t held,
                          bool to_end, EastTypeKind kind, uint64_t *total, bool *ended);

/* Running strict-ascent state for Set/Dict content. The wire must hold the
 * canonical value — elements/keys strictly ascending across the container's
 * whole content, segments concatenating — so decoders validate against the
 * previously accepted key and reject violations as corruption. Threading one
 * state across consecutive segments extends the check over the boundary; a
 * fresh state validates a single segment in isolation. */
typedef struct {
    EastValue *prev; /* retained; NULL until the first element lands */
} B2V5OrderCheck;

static inline void b2v5_order_check_dispose(B2V5OrderCheck *order)
{
    if (order && order->prev) {
        east_value_release(order->prev);
        order->prev = NULL;
    }
}

/* Accept `next` into the running strict-ascent state (v5/codec.c); false
 * posts the canonical-order corruption error and leaves `next` untouched. */
bool b2v5_order_accept(B2V5OrderCheck *order, EastValue *next, bool is_dict);

/* Decode n elements (pairs for Dict) from the current chunk into container.
 * `order` is required for Set/Dict content (pass NULL for Array). */
bool b2v5_decode_elements_into(EastValue *container, EastType *container_type, uint64_t n,
                               const uint8_t *data, size_t len, size_t *offset, B2V5DecodeCtx *ctx,
                               B2V5OrderCheck *order);

/* ================================================================== */
/*  The canonical walk (v5/canonical.c — canonical.ts)                  */
/* ================================================================== */

/* A walk over encoded values by their type, which builds none. Strict, it
 * takes the bytes the Writer writes for a value and no others; `lenient`, what
 * the decoder reads too: a varint that is not minimal, the negative NaN, a
 * container in several runs, and an alias to a container an earlier walk with
 * the same definitions recorded. Zero-initialized, but for `lenient`; the
 * caller frees `defs`. */
typedef struct {
    bool lenient;
    /* The containers defined so far, in definition order, which an alias names
     * one of. A caller empties it (n_defs = 0) wherever aliasing starts over:
     * at each root element, for the Writer's bytes. */
    EastType **defs;
    size_t n_defs;
    size_t cap;
    int depth; /* how deep the walk is in the value: 0 between walks */
    /* The stack the walk may use, as a decode's (stack_guard.h). */
    EastStackRoom stack;
    bool oom;         /* a walk was refused for memory, not for its bytes */
    char reason[256]; /* what is wrong, once a walk is refused: TypeScript's words */
} B2V5Walker;

/* Steps *off over one value of `type` in d[0, len). False, with w->reason
 * saying why, when the bytes are not a value of the type as the walker takes
 * one; *off is then anywhere. A function value is always refused: its
 * captures' types are known only once its IR is decoded, so a caller that
 * must read a collection whose type holds one (east_type_holds_function)
 * decodes its elements instead. So is a value nested deeper than the decoder
 * reads one (BEAST2_MAX_DEPTH) or than the thread's stack holds, whatever its
 * bytes. */
bool b2v5_walk_value(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, EastType *type);

/* A Set's element or a Dict's key, decoded from its bare bytes, which it must
 * fill: keys are of immutable types, so each decodes on its own. The caller's
 * reference, or NULL when it does not decode. */
EastValue *b2v5_walk_decode_key(const uint8_t *bytes, size_t len, EastType *type);

/* ================================================================== */
/*  Column projection (v5/project.c, issue #599)                        */
/* ================================================================== */

/* One node of a validated projection plan, mirroring the wire type. */
typedef struct B2V5ProjNode {
    EastType *wire; /* retained */
    EastType *proj; /* retained */
    int mode;       /* B2V5_PROJ_WHOLE | B2V5_PROJ_NARROW */
    /* NARROW struct: one child per WIRE field (NULL = parse-and-skip), with
     * proj_idx[i] the kept field's index in the projected struct (-1 when
     * skipped). NARROW variant: one child per case (never NULL). NARROW
     * array/ref: children[0] = element. NARROW dict: children[0] = value
     * (keys never project — they order the container). */
    struct B2V5ProjNode **children;
    size_t n_children;
    int *proj_idx;
} B2V5ProjNode;

#define B2V5_PROJ_WHOLE 0
#define B2V5_PROJ_NARROW 1

struct Beast2Projection {
    B2V5ProjNode *root;
};

/* Decode one projected value from the current chunk (NULL = error posted). */
EastValue *b2v5_decode_value_projected(const uint8_t *data, size_t len, size_t *offset,
                                       const B2V5ProjNode *node, B2V5DecodeCtx *ctx);

/* Decode n root elements (pairs for Dict) into container under the plan.
 * `order` is required for Dict content (Set roots never project narrow). */
bool b2v5_decode_elements_into_projected(EastValue *container, const B2V5ProjNode *root, uint64_t n,
                                         const uint8_t *data, size_t len, size_t *offset,
                                         B2V5DecodeCtx *ctx, B2V5OrderCheck *order);

/* ================================================================== */
/*  Whole-value entry helpers (v5/container.c)                          */
/* ================================================================== */

/* Create an empty container for one decoded segment of `type`. Shared by the
 * sequential reader and the pager so the three-way switch exists once. */
static inline EastValue *b2v5_new_segment_container(EastType *type, size_t cap)
{
    if (type->kind == EAST_TYPE_ARRAY) return east_array_new_with_capacity(type->data.element, cap);
    if (type->kind == EAST_TYPE_SET) return east_set_new_with_capacity(type->data.element, cap);
    return east_dict_new_with_capacity(type->data.dict.key, type->data.dict.value, cap);
}

static inline bool b2v5_is_segmented_root(const EastType *type)
{
    return type && (type->kind == EAST_TYPE_ARRAY || type->kind == EAST_TYPE_SET ||
                    type->kind == EAST_TYPE_DICT);
}

#endif /* BEAST2_INTERNAL_V5_H */

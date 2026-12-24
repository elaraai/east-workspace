#ifndef EAST_SERIALIZATION_H
#define EAST_SERIALIZATION_H

#include "types.h"
#include "values.h"
#include "ir.h"
#include "type_of_type.h"
#include <stddef.h>
#include <stdint.h>

// JSON serialization
char *east_json_encode(EastValue *value, EastType *type);
EastValue *east_json_decode(const char *json, EastType *type);
// JSON decode with detailed error message (caller frees *error_out on failure)
EastValue *east_json_decode_with_error(const char *json, EastType *type, char **error_out);
// The same of `len` bytes, a NUL among them being a character no JSON holds;
// `error_out` may be NULL. The text is one JSON document, as JSON.parse takes
// it, with nothing but white space round it.
EastValue *east_json_decode_len(const char *json, size_t len, EastType *type, char **error_out);
// The same of a file's or a message's bytes: a byte-order mark before the
// document is dropped, as TypeScript's decodeJSONFor drops one. A String that
// starts with one is no JSON (east_json_decode_len), as JSON.parse has it.
EastValue *east_json_decode_bytes(const uint8_t *data, size_t len, EastType *type,
                                  char **error_out);
// Shared RFC 3339 date-time parser (UTC epoch ms in 0001..9999; 0 on success).
// With allow_missing_offset=true, timezone-less timestamps default to UTC (+00:00).
int east_json_parse_datetime_ex(const char *s, size_t len, bool allow_missing_offset,
                                int64_t *epoch_ms_out);

/* ------------------------------------------------------------------ */
/*  Strict streaming JSON reader                                       */
/* ------------------------------------------------------------------ */
/*
 * A pull reader over a document too large to decode whole. It constructs one
 * value at a time against the East type and never materialises the document,
 * so a caller that maps a file reads it at whatever residency the kernel
 * chooses rather than on the heap.
 *
 * STRICT: it accepts exactly what `jsonSchemaFor(T)` describes. An integer
 * must be a quoted decimal in i64 range with no leading zeros and no sign on
 * zero; a timestamp is any RFC 3339 date-time (what the schema's format
 * "date-time" names, read through the parser east_json_decode shares) whose
 * instant falls in years 0001..9999; a blob's hex must be lowercase; a string
 * must be well-formed UTF-8 (a malformed sequence is refused, never
 * repaired). A float parses the same under any LC_NUMERIC (east_strtod_c).
 *
 * Every refusal is "<pointer>: <message>" — an array element located by its
 * index, an object member by its name, RFC 6901-escaped — and the message is
 * word for word what east-node's reader produces: the shared compliance
 * corpus pins the text on every runtime, which is what makes a published
 * contract enforceable wherever it is read. What the reader skips past (the
 * members before a pointer target, a field the type does not model) is still
 * held to JSON's grammar and to the JSON_MAX_DEPTH nesting bound, though
 * nothing after the container being iterated is examined.
 *
 * The reader BORROWS `data`: the caller keeps the bytes alive and unchanged
 * until east_json_reader_free.
 */
typedef struct EastJsonReader EastJsonReader;

/* Opens a document and descends to the RFC 6901 pointer ("" is the whole
 * document). With `enter`, steps inside the array or object named there and
 * prepares to iterate it; without, stops in front of the value so it can be
 * read whole. NULL on failure, with an allocated message in *error_out. */
EastJsonReader *east_json_reader_open(const char *data, size_t len, const char *pointer, bool enter,
                                      char **error_out);

/* Whether the container has another element. A predicate: it consumes the
 * closing bracket once nothing is left and otherwise leaves the cursor alone,
 * so it need not alternate with east_json_reader_next. */
bool east_json_reader_more(EastJsonReader *r);

/* Reads the next element as `type`. For an object container `type` must be a
 * Struct of exactly `key` (a String) and `value`, in either declared order:
 * the struct is built in the type's own order, and the type is checked before
 * anything is consumed, so a refused call leaves the reader where it was.
 * NULL on failure with *error_out set. */
EastValue *east_json_reader_next(EastJsonReader *r, EastType *type, char **error_out);

/* Reads one whole value as `type`, for a reader opened with enter=false. */
EastValue *east_json_reader_read(EastJsonReader *r, EastType *type, char **error_out);

void east_json_reader_free(EastJsonReader *r);

// Byte buffer for binary serialization
typedef struct {
    uint8_t *data;
    size_t len;
    size_t cap;
} ByteBuffer;

ByteBuffer *byte_buffer_new(size_t initial_cap);
void byte_buffer_free(ByteBuffer *buf);
void byte_buffer_write_u8(ByteBuffer *buf, uint8_t val);
void byte_buffer_write_bytes(ByteBuffer *buf, const uint8_t *data, size_t len);

// BEAST2 binary serialization (headerless, type-driven)
ByteBuffer *east_beast2_encode(EastValue *value, EastType *type);
EastValue *east_beast2_decode(const uint8_t *data, size_t len, EastType *type);

// The container version this build's encoders write by default. Kept in
// lockstep with BEAST2_WRITE_VERSION in
// libs/east/src/serialization/beast2/version.ts -- scripts/check-wire-compat.mjs
// (via `make check-version`) fails the build if the two disagree, because the
// compliance suite pins ONE golden byte string per value and replays it in
// TypeScript, east-c and east-py alike.
#define EAST_BEAST2_WRITE_VERSION 5

// BEAST2 with header (magic bytes + type schema + value). Writes
// EAST_BEAST2_WRITE_VERSION; see east_beast2_encode_v4 / east_beast2_encode_v5
// below to pin a container explicitly.
ByteBuffer *east_beast2_encode_full(EastValue *value, EastType *type);
EastValue *east_beast2_decode_full(const uint8_t *data, size_t len, EastType *type);
// Frozen (task-input) decode: every constructed container, Ref, Vector and
// Matrix carries the frozen flag from construction (inherited by nested
// allocations, no post-walk) — the mutating builtins refuse them with
// EAST_FROZEN_MUTATION_MSG and frozen collections compare as value types
// under Is. Function values and their captures stay mutable (a closure owns
// its own state).
EastValue *east_beast2_decode_full_frozen(const uint8_t *data, size_t len, EastType *type);
// Purge the type-table section skip-cache (#417). Called by
// east_type_registry_clear (cached tables retain arena-backed types); useful
// directly only in tests or before tearing down the runtime by other means.
void east_beast2_type_cache_clear(void);
// BEAST2-full decode using the embedded type schema (self-describing)
EastValue *east_beast2_decode_auto(const uint8_t *data, size_t len);
// Extract the type schema from beast2-full encoded data (returns retained EastType*)
EastType *east_beast2_extract_type(const uint8_t *data, size_t len);

// Why `data` is not a beast2 container, or NULL when its magic names a
// readable version — the diagnostics the TypeScript runtime gives
// ("Data too short for Beast2 format: N bytes", "Invalid Beast2 magic at
// offset i: expected 0x.., got 0x..", "Unknown Beast2 version: 0x.."),
// formatted into `buf`. The open paths post it under their own prefix.
const char *east_beast2_magic_problem(const uint8_t *data, size_t len, char *buf, size_t cap);
/* After a decode of `data` gave NULL: leaves the reason it posted, or posts one
 * when it posted none — a decoder says nothing of data that is no beast2, so a
 * caller may try another format. For the caller that then reports the failure;
 * it clears the posted error before the decode. */
void east_beast2_explain_failure(const uint8_t *data, size_t len);

// Decode beast2-full IR and convert to IRNode in one shot.
// Keeps the type table alive across decode + IR conversion for O(1) type resolution.
// Returns NULL on failure. Caller must call ir_node_release on the result.
// ir_value_out (optional): if non-NULL, receives the retained IR EastValue* (for re-serialization).
// source_map_out (optional): if non-NULL, receives a heap EastSourceMap* holding one reference
//   for the caller (drop it with east_source_map_release; a compiled function given the map
//   takes its own reference — see EastCompiledFn). NULL when the blob carries no stacks, or
//   when the parameter is NULL (the decoded map is then discarded).
IRNode *east_beast2_decode_ir(const uint8_t *data, size_t len, EastValue **ir_value_out,
                              EastSourceMap **source_map_out);

// Whole-value v4 encode — the legacy globally-sectioned container, for a
// reader that predates v5. The escape hatch matching TypeScript's
// encodeBeast2For(type, { version: 4 }); decoding needs no such choice, since
// every entry point above sniffs the magic. Returns NULL on failure (message
// via east_builtin_get_error).
ByteBuffer *east_beast2_encode_v4(EastValue *value, EastType *type);

// ============================================================================
// BEAST2 v5 — segment-terminated record stream (issue #416).
// Every east_beast2_decode_* entry point above already accepts v5 blobs (the
// magic's version byte dispatches); the functions below are the v5-only
// writers and readers.
// ============================================================================

// v5 frame codecs
#define EAST_BEAST2_CODEC_NONE 0
#define EAST_BEAST2_CODEC_DEFLATE 1

// Whole-value v5 encode. codec_id compresses data-sized frames
// (EAST_BEAST2_CODEC_*); with_index appends the paging index + footer for
// Array/Set/Dict roots, and then scopes aliasing per root element as the
// streaming writer does — an index-less encode aliases across the whole
// value. Returns NULL on failure (message via east_builtin_get_error).
ByteBuffer *east_beast2_encode_v5(EastValue *value, EastType *type, int32_t codec_id,
                                  bool with_index);

// Paged whole-value v5 encode (the C mirror of TypeScript's
// encodeBeast2PagedFor): one Array/Set/Dict value in, a segmented,
// self-contained, INDEXED blob out, written through the element writer below
// — so its segments fall where the content-defined cut rule places them, and
// the bytes are a function of the value. Returns NULL on failure (message via
// east_builtin_get_error).
ByteBuffer *east_beast2_encode_paged(EastValue *value, EastType *type, int32_t codec_id);

// The content-defined cut rule's pinned bounds (v5/SPEC.md, "Segmentation
// rules"): counts in elements (pairs for a Dict), sizes in logical bytes —
// the canonical encoding before compression, which per-element aliasing makes
// a function of the element alone and so identical in every runtime. A
// segment's hash is consulted once it holds MIN_COUNT elements or MIN_BYTES;
// the threshold makes a segment about TARGET_COUNT narrow elements or
// TARGET_BYTES of wide ones; one at MAX_COUNT or MAX_BYTES always closes.
#define EAST_BEAST2_SEGMENT_MIN_COUNT 256
#define EAST_BEAST2_SEGMENT_TARGET_COUNT 1024
#define EAST_BEAST2_SEGMENT_MAX_COUNT 4096
#define EAST_BEAST2_SEGMENT_MIN_BYTES (64u * 1024u)
#define EAST_BEAST2_SEGMENT_TARGET_BYTES (1024u * 1024u)
#define EAST_BEAST2_SEGMENT_MAX_BYTES (8u * 1024u * 1024u)

// The rule ids a manifest records for the segments it names: the hash, the
// bounds, and the version of the table above. A change to any of them is a
// new rule id, never a silent re-cut.
#define EAST_BEAST2_SEGMENT_RULE_KEYED "cdc/keyed/fnv1a-fmix32/256-1024-4096/64K-1M-8M/2"
#define EAST_BEAST2_SEGMENT_RULE_ARRAY "cdc/array/fnv1a-fmix32/256-1024-4096/64K-1M-8M/2"

// The 64-bit FNV-1a hash of `bytes`, pinned identically in every runtime.
uint64_t east_beast2_fnv1a64(const uint8_t *bytes, size_t len);

// The boundary hash of an element: the low 32-bit word of its FNV-1a hash,
// mixed by murmur3's 32-bit finalizer. `bytes` is a Set/Dict element's key
// fence bytes, or an Array element's canonical bytes.
uint32_t east_beast2_segment_boundary_hash(const uint8_t *bytes, size_t len);

// The rule's hash test alone: whether an element with boundary hash `hash`
// starts a segment after an open segment of `count` (at least 1) elements and
// `bytes` logical bytes. The threshold is 2^32 × max(1 / TARGET_COUNT,
// (bytes / count) / TARGET_BYTES).
bool east_beast2_segment_is_boundary(uint32_t hash, size_t count, size_t bytes);

// The whole rule for every element but a collection's first: whether the
// element whose hashed bytes are `hash_input` starts a segment after an open
// segment of `count` elements and `bytes` logical bytes.
bool east_beast2_starts_segment_after(size_t count, size_t bytes, const uint8_t *hash_input,
                                      size_t len);

// The canonical bare encoding of one value: its v5 value bytes with no
// container, header or index around them, encoded against a fresh context so
// no container REF can fire and the bytes depend on the value alone. This is
// what a segment fence holds and what the boundary rule hashes. Returns NULL
// with the message posted; the caller frees the buffer.
ByteBuffer *east_beast2_encode_fence(EastValue *value, EastType *type);

// The element indices at which a collection's segments begin under the cut
// rule, excluding 0, in ascending order — the whole segmentation of one value
// in one call. Writes at most `out_cap` of them and returns how many there
// are. Returns SIZE_MAX with the message posted on a non-collection root, an
// element that fails to encode, or when `out` was given and too small.
size_t east_beast2_segment_starts(EastValue *collection, EastType *type, size_t *out,
                                  size_t out_cap);

// Streaming v5 writer: each write() encodes one batch (a value of the declared
// Array/Set/Dict type) as one root segment, so writer memory is O(batch).
// Output bytes accumulate internally; drain with take() (returns a ByteBuffer
// the caller frees, or NULL when nothing is pending). finish() appends the
// terminator (and index + footer unless disabled). self_contained scopes
// aliasing per root element, so the output is pageable and an element's
// bytes depend on the element alone (the default for paging). Where the
// segments fall is the caller's choice here; a stored collection is written
// through the element writer below, which cuts where the rule says.
typedef struct Beast2StreamWriter Beast2StreamWriter;
Beast2StreamWriter *east_beast2_writer_new(EastType *type, int32_t codec_id, bool self_contained,
                                           bool with_index);
bool east_beast2_writer_write(Beast2StreamWriter *w, EastValue *batch);
// One root segment from elements that are already encoded — `count` elements
// back to back in `elements`, each in its canonical bytes with aliasing scoped
// to itself. The bytes are copied before this returns; their order is the
// caller's to keep (nothing here decodes them to check a Set or Dict's
// ascent). A zero count writes nothing.
bool east_beast2_writer_write_encoded(Beast2StreamWriter *w, size_t count, const uint8_t *elements,
                                      size_t len);
ByteBuffer *east_beast2_writer_take(Beast2StreamWriter *w);
bool east_beast2_writer_finish(Beast2StreamWriter *w);
void east_beast2_writer_free(Beast2StreamWriter *w);

// Frame parallelism (issue #763). Opt in before the second segment and the
// writer deflates frames on a pool of worker threads — one per CPU the process
// may use (the affinity mask, capped by the cgroup CPU quota), and at most 32:
// the ring holds two segments per worker and throughput flattens well before
// that — appending them in order so the bytes are identical to the inline
// writer's. A single-core host stays inline. take() then returns only the
// frames already done, and finish() waits for the rest.
void east_beast2_writer_set_parallel(Beast2StreamWriter *w, bool parallel);

// The canonical writer of a collection blob (the C mirror of TypeScript's
// Beast2ElementWriter): elements go in one at a time, in canonical order, and
// segments come out wherever the content-defined cut rule places them. Each
// element is encoded as it arrives with aliasing scoped to itself, so the blob
// is a function of the value — whichever runtime writes it, however its
// elements were produced. Memory is one open segment. The blob is always
// self-contained and indexed; drain it with take(), as for the stream writer.
//
// add() takes an Array or Set element, add_pair() a Dict's key and value; a
// Set element or Dict key must ascend strictly from the last in East order.
// add_encoded() takes an element already in its canonical bytes — for a Dict
// the key's bytes then the value's, `key_len` the key's length; for a Set the
// whole element; ignored for an Array — whose order is the caller's to keep.
// An add that fails leaves the writer as it was, with the message posted.
typedef struct Beast2ElementWriter Beast2ElementWriter;
Beast2ElementWriter *east_beast2_element_writer_new(EastType *type, int32_t codec_id);
// The same, the header holding `source_map` (the writer takes a reference;
// NULL for none), as east_beast2_manifest_writer_new_with_source_map.
Beast2ElementWriter *east_beast2_element_writer_new_with_source_map(EastType *type,
                                                                    int32_t codec_id,
                                                                    EastSourceMap *source_map);
void east_beast2_element_writer_set_parallel(Beast2ElementWriter *w, bool parallel);
bool east_beast2_element_writer_add(Beast2ElementWriter *w, EastValue *element);
bool east_beast2_element_writer_add_pair(Beast2ElementWriter *w, EastValue *key, EastValue *value);
bool east_beast2_element_writer_add_encoded(Beast2ElementWriter *w, const uint8_t *element,
                                            size_t len, size_t key_len);
ByteBuffer *east_beast2_element_writer_take(Beast2ElementWriter *w);
// Writes the open segment, then the terminator, index and footer.
bool east_beast2_element_writer_finish(Beast2ElementWriter *w);
// Segments written so far: the open one is not counted until it closes, nor,
// for a segment writer, one still framing on its pool until the sink takes it.
size_t east_beast2_element_writer_segments(const Beast2ElementWriter *w);
void east_beast2_element_writer_free(Beast2ElementWriter *w);

// Segment output (the C mirror of TypeScript's Beast2SegmentSink): the writer
// hands each segment over once it is cut, in order, as the standalone blob
// carving it out of the collection's blob would give — the header, the
// segment's frame, the terminator, and an index naming the one segment — with
// its element count and its fence, the first key's canonical bytes (a Set
// element or a Dict key; empty for an Array). The sink returns false with the
// message posted to fail the add or finish that wrote the segment. With
// set_parallel a segment writer frames on a pool, as the blob writer does, and
// hands each segment over once its frame is done, still in order: an add may
// hand over segments cut before it, and finish() waits for the rest. take()
// returns nothing.
typedef struct {
    void *ctx;
    bool (*segment)(void *ctx, const uint8_t *blob, size_t len, size_t count, const uint8_t *fence,
                    size_t fence_len);
} Beast2SegmentSink;
Beast2ElementWriter *east_beast2_element_writer_new_segments(EastType *type, int32_t codec_id,
                                                             const Beast2SegmentSink *sink);
// The header every segment of a segment writer is written under (borrowed,
// valid until free); NULL for a blob writer.
const uint8_t *east_beast2_element_writer_header(const Beast2ElementWriter *w, size_t *len_out);

// Sorted runs (the C mirror of TypeScript's Beast2RunSorter): a Set's or
// Dict's elements go in in any order and come out as sorted canonical runs.
// Each element is encoded as it is added, with aliasing scoped to itself, so
// what the sorter holds is bounded by bytes rather than by what the elements
// decode to. A run closes once it holds EAST_BEAST2_RUN_MAX_COUNT elements
// (pairs, for a Dict) or EAST_BEAST2_RUN_MAX_BYTES of their encoding, keys and
// values both: its elements sort by key, stably, so a key's values stay in
// the order they were added; a key added more than once folds, `acc =
// merge(key, acc, value)` (Dict roots, with merge_fn), is kept once (Set
// roots, with union_mode), or is refused; and the run is written through the
// element writer as the canonical blob of its value. A key that repeats across
// runs is the merge's to fold (east/merge.h). A run whose keys all come after
// the last of the run before it goes on from where that one ended, the two one
// run: elements added in key order are one, however many, and merge with none.
//
// The caps are platform constants, not settings: where a run closes decides
// how a repeated key's values group before they fold, which for a fold over
// floats decides the output's bytes, and both caps count what every runtime
// measures alike, so every runtime closes a run at the same element.
//
// A fold whose values do not grow — a Dict's merge_fn over a value type whose
// encoding is bounded (Null, Boolean, Integer, Float, DateTime, and Structs
// and Variants of those), a Set's union — folds a key's values as they are
// added, in a fold table in front of the open run (v5/SPEC.md, "Folding as
// added"). The table holds at most EAST_BEAST2_FOLD_TABLE_MAX_KEYS keys and
// EAST_BEAST2_FOLD_TABLE_MAX_KEY_BYTES of their canonical bytes. A new key that
// would take a table holding keys past either spills it — each key as one
// element of the open run, in the order the keys entered, its values folded
// pairwise as a run folds them — and at the first spill, a table that absorbed
// fewer than two elements a key steps aside: every element after goes to the
// open run. Any other fold, and none, add every element to the open run.
#define EAST_BEAST2_RUN_MAX_COUNT 131072
#define EAST_BEAST2_RUN_MAX_BYTES (64u * 1024u * 1024u)
#define EAST_BEAST2_FOLD_TABLE_MAX_KEYS 65536u
#define EAST_BEAST2_FOLD_TABLE_MAX_KEY_BYTES (16u * 1024u * 1024u)

// The most sorted collections a merge reads at once (v5/SPEC.md, "Sorted runs
// and merges"): it holds a decoded segment of each. More are merged in rounds,
// each round's consecutive inputs in groups of this many, in order, a group of
// one passed on as it is — so which values of a repeated key fold together, and
// a fold over floats with them, is the same on every runtime.
#define EAST_BEAST2_RUN_MERGE_FAN_IN 32

// Where the runs go: open() starts run `run` — runs are numbered from 0 in the
// order they begin — write() takes its next bytes, and close() follows its
// last, the blob complete: once the run after it begins, or finish(). Each
// returns false with the message posted, which fails the add or finish writing
// the run; a run that fails is left without its close.
typedef struct {
    void *ctx;
    bool (*open)(void *ctx, size_t run);
    bool (*write)(void *ctx, const uint8_t *bytes, size_t len);
    bool (*close)(void *ctx);
} Beast2RunSink;

// merge_fn (Dict roots) is borrowed, and must be associative: a key's values
// fold within each run before the runs merge. NULL with the message posted
// for a root other than a Set or Dict, or a fold that does not fit it.
typedef struct Beast2RunSorter Beast2RunSorter;
Beast2RunSorter *east_beast2_run_sorter_new(EastType *type, int32_t codec_id,
                                            const Beast2RunSink *sink, EastCompiledFn *merge_fn,
                                            bool union_mode);
// Where each run goes as a manifest directory: path() answers the file run
// `run`'s manifest is written to, allocated (the sorter frees it), its objects
// beside it in `<file>.segments/`. `last` says finish() is beginning it, and so no
// run follows: one that is the first and the last holds everything added, and a
// runner writes it where its output goes (east/unit.h). A run that is not said to
// be the last may be the only one all the same, whose keys were added in order.
// The directory the file is in must exist. NULL with the message posted fails the
// add or finish writing the run.
typedef struct {
    void *ctx;
    char *(*path)(void *ctx, size_t run, bool last);
} Beast2RunPlaces;
// A sorter whose runs are manifest directories, each where `places` says.
Beast2RunSorter *east_beast2_run_sorter_new_dirs(EastType *type, int32_t codec_id,
                                                 const Beast2RunPlaces *places,
                                                 EastCompiledFn *merge_fn, bool union_mode);
// Gives a sorter of manifest directories a sink for a run that is the first and
// the last: it goes there as a blob, and nothing is asked of `places`. What was
// added is then held in memory while it is small, and on disk once it is not.
// Before finish().
void east_beast2_run_sorter_set_only(Beast2RunSorter *s, const Beast2RunSink *only);
// Frames of every run deflate on a pool, as east_beast2_writer_set_parallel.
void east_beast2_run_sorter_set_parallel(Beast2RunSorter *s, bool parallel);
// The map every run's header holds (the sorter takes a reference; NULL for
// none), which the closures in the elements are written against — a runner's
// program's, so they keep their lines. Only before the first element.
void east_beast2_run_sorter_set_source_map(Beast2RunSorter *s, EastSourceMap *source_map);
// add() takes a Set element, add_pair() a Dict's key and value. An element
// that fails to encode, or whose fold in the fold table fails, leaves the
// sorter as it was; a spill or a run that fails as it is written — a key added
// twice without a fold, the merge function's error, the sink's — ends the
// sorter. False with the message posted.
bool east_beast2_run_sorter_add(Beast2RunSorter *s, EastValue *element);
bool east_beast2_run_sorter_add_pair(Beast2RunSorter *s, EastValue *key, EastValue *value);
// Spills the fold table, and writes the open run, if it holds anything.
// Idempotent.
bool east_beast2_run_sorter_finish(Beast2RunSorter *s);
// Runs begun so far; what is held for the open one begins none until a cap or
// finish() writes it.
size_t east_beast2_run_sorter_runs(const Beast2RunSorter *s);
// Whether the fold table takes the elements added, and the keys and canonical
// key bytes it holds (either out pointer may be NULL): a table that stepped
// aside, or that the fold never had, is off and holds nothing.
bool east_beast2_run_sorter_fold_table(const Beast2RunSorter *s, size_t *keys, size_t *key_bytes);
void east_beast2_run_sorter_free(Beast2RunSorter *s);

// Sequential v5 segment reader over a complete blob (the caller keeps `data`
// alive and unchanged for the reader's lifetime). new() refuses — NULL, the
// message posted — a blob whose header names a type that does not read as
// `type`, as east_beast2_decode_full does: the segments are decoded by
// `type`'s positions, so a header of another type would be misread. next()
// returns one decoded collection per root segment (caller releases), NULL when
// done or on error — distinguish with done(). counts() reports the trailing
// index's totals when present (returns false for index-less blobs).
typedef struct Beast2SegmentReader Beast2SegmentReader;
Beast2SegmentReader *east_beast2_reader_new(const uint8_t *data, size_t len, EastType *type);
EastValue *east_beast2_reader_next(Beast2SegmentReader *r);
bool east_beast2_reader_done(Beast2SegmentReader *r);
bool east_beast2_reader_counts(Beast2SegmentReader *r, size_t *segment_count,
                               size_t *element_count);
void east_beast2_reader_free(Beast2SegmentReader *r);

// Random access over an indexed, self-contained v5 collection blob (the caller
// keeps `data` alive and unchanged for the pages object's lifetime). new()
// parses the header + trailing index once, so counts are O(1); it fails when
// the blob carries no index, or — as the sequential reader does — when its
// header names a type that does not read as `type`. segment() seeks to and decodes exactly ONE
// segment (caller releases the returned collection) and additionally requires self-contained
// segments — self_contained() reports the flag either way. element() addresses Array roots only: it
// binary-searches the index and decodes just the owning segment. Both return NULL on failure
// (message via east_builtin_get_error). counts() borrows the per-segment element (pair) counts,
// valid until free().
typedef struct Beast2Pages Beast2Pages;
Beast2Pages *east_beast2_pages_new(const uint8_t *data, size_t len, EastType *type);
size_t east_beast2_pages_segment_count(Beast2Pages *p);
size_t east_beast2_pages_element_count(Beast2Pages *p);
bool east_beast2_pages_self_contained(Beast2Pages *p);
const size_t *east_beast2_pages_counts(Beast2Pages *p, size_t *n_out);
// What paging has cost so far: the segments and fences actually decoded —
// a cache hit (segment or fence) is not counted again.
// A runner reports these per lazy input — the account residency cannot give
// on a mapping, where the kernel decides how much of a touched file is resident.
// A key range's view counts its reads on its source's pager.
void east_beast2_pages_stats(Beast2Pages *p, size_t *segments_decoded, size_t *fences_probed);
// The segments the collection is stored in — a key range's view's source's —
// which asking reads nothing and places no view: what an account of a lazy
// value reports beside east_beast2_pages_stats.
size_t east_beast2_pages_stored_segment_count(Beast2Pages *p);
// What the pager's cache of decoded segments has done (#1129) — the cache
// element(), the keyed reads, get_keys() and find_sorted() go through — in
// decoded weight (see east_beast2_pages_set_cache_budget). For tests and
// diagnostics; a runner's account is east_beast2_pages_stats'.
typedef struct {
    size_t hits;           // reads it served
    size_t evictions;      // segments it evicted to stay within its budget
    size_t dropped_behind; // segments it dropped behind reads in key order
    size_t segments;       // segments it holds now
    size_t weight;         // their decoded weight
    size_t peak_weight;    // the most it has held
    size_t budget;         // its budget
} Beast2PagesCacheStats;
void east_beast2_pages_cache_stats(Beast2Pages *p, Beast2PagesCacheStats *out);
EastValue *east_beast2_pages_segment(Beast2Pages *p, size_t i);
EastValue *east_beast2_pages_element(Beast2Pages *p, size_t row);
// Segment i's FENCE: its first element (Array/Set) or first key (Dict),
// decoded from a bounded inflate of the frame's prefix and cached — the
// microsecond probe behind keyed lookups (#481 W2). Requires self-contained
// segments. Returns a retained value or NULL (message via
// east_builtin_get_error).
EastValue *east_beast2_pages_fence(Beast2Pages *p, size_t i);
// Keyed reads over Set/Dict roots (#481 W2): a binary search over the fences
// picks the owning segment, that one segment decodes through the pager's
// cache — the one element(), get_keys() and find_sorted() read through — and
// the in-segment lookup answers. A cached segment decodes frozen, so what a
// read hands out cannot change what a later read is served (#1129). Requires
// the key-disjoint segments sorted-order writers produce: the first keyed
// read verifies the fences ascend strictly, and every decoded segment's
// greatest key is checked against the next fence — violations post "segments
// are not key-disjoint". get_key returns 1 found (Dict: *value_out retained;
// Set: membership only), 0 not found, -1 error.
int east_beast2_pages_get_key(Beast2Pages *p, EastValue *key, EastValue **value_out);
// Batched Dict lookup: keys is a Set of the root's key type, walked in one
// forward merge against the fences so each owning segment decodes once.
// Returns a retained Dict of the found pairs, and via *missing_out (retained)
// the Set of keys not present; NULL on failure.
EastValue *east_beast2_pages_get_keys(Beast2Pages *p, EastValue *keys, EastValue **missing_out);
// GLOBAL insertion index over a sorted Array root: last=false is the leftmost
// position of an equal element, last=true just past the rightmost — the
// fences pick the boundary segment, its in-segment binary search adds the
// base. Sortedness is the caller's contract, as in the eager builtins.
bool east_beast2_pages_find_sorted(Beast2Pages *p, EastValue *target, bool last, size_t *index_out);
// Segment i for the streamed compute family over Set/Dict roots (#481 W4):
// the same disjointness contract as the keyed reads — fences verified
// strictly ascending on first use, and the segment's greatest key checked
// against the next fence — so a cross-segment fold sees exactly the
// key-disjoint stream a whole-value decode would produce. The segment decodes
// fresh, as segment() does: a scan keeps nothing in the pager's cache, so it
// never evicts the segments keyed reads keep there (#1129), and the caller
// owns what it is handed, frozen only when the pager is. Returns a retained
// value or NULL (message via east_builtin_get_error).
EastValue *east_beast2_pages_segment_disjoint(Beast2Pages *p, size_t i);
void east_beast2_pages_free(Beast2Pages *p);
// The pager's root collection type (borrowed — owned by the pager).
EastType *east_beast2_pages_type(Beast2Pages *p);

// ============================================================================
// BEAST2 v5 column projection (issue #599, finishing #481 W3).
// A Beast2Projection is a validated plan from the WIRE type to a subset
// PROJECTED type: struct fields subset by name at any depth (skipped fields
// are parsed-and-hopped, never materialized); variant case lists must match
// exactly though payloads may project; Dict keys and Set elements must be
// identical (they order the container); primitives/Vector/Matrix/functions
// must be identical. Zero wire change — the same blob decodes whole or
// projected. Validation failures post an error naming the offending field
// and the wire type's fields.
// ============================================================================
typedef struct Beast2Projection Beast2Projection;
// Build + validate a plan. Returns NULL with the validation error posted.
Beast2Projection *east_beast2_projection_new(EastType *wire, EastType *proj);
void east_beast2_projection_free(Beast2Projection *pr);
// The plan's endpoint types (borrowed — owned by the projection).
EastType *east_beast2_projection_wire_type(Beast2Projection *pr);
EastType *east_beast2_projection_root_type(Beast2Projection *pr);
// Whether the plan is a no-op (projected type deep-equals the wire type).
bool east_beast2_projection_is_identity(Beast2Projection *pr);
// One segment decoded through `pr`, bypassing the pager's shared cache — a
// segment decoded under one mask is never served to an operation needing a
// wider one. A REF crossing the projection boundary (a container aliased
// from a projected-away field) fails with a "beast2 v5 projection alias"
// error; retry with east_beast2_pages_segment for the whole decode.
EastValue *east_beast2_pages_segment_projected(Beast2Pages *p, size_t i,
                                               const Beast2Projection *pr);
// The disjointness-checked sibling for Set/Dict roots (fences verify on
// wire-shaped keys; the decode itself is projected and uncached).
EastValue *east_beast2_pages_segment_disjoint_projected(Beast2Pages *p, size_t i,
                                                        const Beast2Projection *pr);
// Whether segment i decodes to a loop's projection, through the two entries
// above: every segment of an Array or a Dict, and none of a Set, whose
// elements are its keys; of a key range's view, only the segments between its
// ends — its end segments are read whole, through the cache. A paged loop asks
// first, so a segment that cannot be projected is read whole with no failed
// attempt. False for a view whose ends cannot be placed, the reason posted.
bool east_beast2_pages_segment_projects(Beast2Pages *p, size_t i);
// Open-time projection: EVERY pager read (segment(), element(), keyed gets,
// the shared cache) decodes through `pr` from now on — the cache stays
// consistent because the pager's shape is fixed for its lifetime. `pr` is
// borrowed (caller keeps it alive for the pager's lifetime); NULL clears.
// The decoded-segment cache is dropped on every change. find_sorted refuses
// under a projection (the file is sorted by whole elements).
void east_beast2_pages_set_projection(Beast2Pages *p, const Beast2Projection *pr);
// Sequential-reader sibling; must be called before the first next().
void east_beast2_reader_set_projection(Beast2SegmentReader *r, const Beast2Projection *pr);
// Derive a projection for a paged for-loop from the loop BODY's IR: the mask
// is the set of GetField paths the body reaches from `target` (the loop's
// element/value variable). Returns NULL — decode whole — when the variable
// escapes a field read, a binder shadows it, the row is not a struct, every
// field is read, or the plan refuses (a skipped function field). The caller
// owns a non-NULL result (east_beast2_projection_free).
Beast2Projection *east_beast2_projection_for_loop(const IRNode *body, const char *target,
                                                  EastType *root_type);
// Thread-local segment counters for the paged-loop seam (task inputs): how
// many segments decoded projected vs whole. Surfaced through eager_stats().
void east_beast2_paged_loop_count(bool projected);
void east_beast2_paged_loop_stats(size_t *projected, size_t *whole);

// Lazy pager-backed collection value (issue #505): wraps an indexed,
// self-contained v5 blob as an EAST_VAL_PAGED value whose size, keyed reads
// and for-loop iteration answer from the pager, and whose every other
// operation hydrates once and delegates. Takes ownership of `data`
// (free()-compatible) ON SUCCESS; on NULL (no index, aliased segments, or a
// malformed container — message via east_builtin_get_error) the caller keeps
// ownership. `type` must be the blob's Array/Set/Dict decode type.
EastValue *east_beast2_open_paged(uint8_t *data, size_t len, EastType *type);

// Frozen lazy open (issue #539): the paged value and every pager-served
// segment decode frozen, so mutation refuses and the collection is a value
// type under Is. Because frozen values cannot be mutated, the shape gate
// collapses — any Array/Set/Dict element shape opens lazily except those
// carrying a Ref (an identity cell) or function values (captured state),
// which still fall back to the eager frozen decode.
EastValue *east_beast2_open_paged_frozen(uint8_t *data, size_t len, EastType *type);

// Borrowed-bytes lazy open (issue #560): like east_beast2_open_paged(_frozen),
// but the blob bytes are BORROWED — the caller keeps them alive and unchanged
// (an mmap'd file) for the value's whole lifetime, and nothing is freed on
// release. Never takes ownership, success or failure.
EastValue *east_beast2_open_paged_view(const uint8_t *data, size_t len, EastType *type,
                                       bool frozen);

// Owned-bytes lazy open (issue #658): `data` aliases bytes that `owner` (a
// Blob value, typically) keeps alive — the paged value RETAINS `owner` for
// its whole lifetime and releases it after its pager, so the bytes outlive
// every read. Never frees `data` itself. Returns NULL (owner not retained)
// when the blob is not pageable or the element shape is gated, exactly like
// east_beast2_open_paged; the caller then decodes whole.
EastValue *east_beast2_open_paged_owned(EastValue *owner, const uint8_t *data, size_t len,
                                        EastType *type, bool frozen);

// Host-released lazy open (issue #658): the bytes belong to the host (an
// mmap, a foreign buffer) and `release(ctx, data, len)` is invoked EXACTLY
// ONCE, after the pager is freed, when the value dies — on the refcount
// path and under the cycle collector alike. On NULL (not pageable, gated
// shape, malformed container) the callback never fires and the bytes stay
// the caller's, matching east_beast2_open_paged's ownership rule. The hook
// may run inside the collector's destroy phase, so it must only release
// what it owns (munmap, free, a Py_DECREF) and never re-enter the runtime.
EastValue *east_beast2_open_paged_external(uint8_t *data, size_t len, EastType *type, bool frozen,
                                           void (*release)(void *ctx, uint8_t *data, size_t len),
                                           void *ctx);

// ============================================================================
// Segment manifests (v5/SPEC.md, "Segment manifests"). A collection may be
// held as standalone segment blobs — each a v5 blob of one segment under the
// collection's header — and a manifest naming them in order. A manifest
// directory is the manifest's file and, in `<file>.segments/`, every object
// the manifest names — the header and each segment — as `<sha256>.beast2`:
// the layout e3 stages collection inputs in, and the one every runtime writes.
// ============================================================================

#define EAST_BEAST2_MANIFEST_KIND "$segments"

// The manifest struct — { kind, level, type, rule, header, entries: [{ hash,
// fence, count, bytes }] }, the struct TypeScript's CollectionManifestType
// declares. Interned, like every constructed type.
EastType *east_beast2_manifest_type(void);

// The manifest `data` holds: 1 with it in *manifest_out (retained); 0 when
// the data holds something else — not a v5 blob, another root type, or a
// struct of the manifest's shape with another kind; -1 with the message
// posted when it is typed as a manifest but does not decode, or names
// manifests rather than segments (a level above 0), which this build does not
// read.
int east_beast2_read_manifest(const uint8_t *data, size_t len, EastValue **manifest_out);

// Where a manifest's segments are read from: open() hands over segment i's
// standalone blob — and in *handle what close() needs to give it back — or
// returns false with the message posted; free(), when set, releases ctx once
// the reader is done with the source. A reader opens a segment for each read
// that decodes it, and closes it after.
typedef struct {
    void *ctx;
    bool (*open)(void *ctx, size_t i, const uint8_t **data, size_t *len, void **handle);
    void (*close)(void *ctx, void *handle, const uint8_t *data, size_t len);
    void (*free)(void *ctx);
} Beast2SegmentSource;

// Random access over a collection held as a manifest: the pager above, with
// the counts and fences taken from the manifest's entries — so a keyed read
// opens exactly the segment it lands in — and each segment from `source`. The
// manifest's own type is checked against `type` at open, and each segment's
// header as the segment is opened, as a blob's header is. The
// manifest is retained. The source is taken: its free() runs with the
// pager's, or at once when this fails (NULL, message posted).
Beast2Pages *east_beast2_pages_new_manifest(EastValue *manifest, EastType *type,
                                            const Beast2SegmentSource *source);
// A lazy paged value over a manifest, as east_beast2_open_paged_view is over
// a blob: it holds no bytes of its own, and a hydrate decodes it segment by
// segment. The shape gate is east_beast2_open_paged_view's and the source is
// taken as above; NULL when either refuses.
EastValue *east_beast2_open_paged_manifest(EastValue *manifest, EastType *type, bool frozen,
                                           const Beast2SegmentSource *source);
// The whole collection a manifest holds, decoded segment by segment into one
// value — the value decoding the spliced blob gives. Takes the source.
EastValue *east_beast2_decode_manifest(EastValue *manifest, EastType *type, bool frozen,
                                       const Beast2SegmentSource *source);
// The three above over a manifest directory: `path` is the manifest's file
// (its decoded `manifest` the caller's), and segment i is
// `<path>.segments/<hash>.beast2`, mapped for each read.
Beast2Pages *east_beast2_pages_new_manifest_dir(const char *path, EastValue *manifest,
                                                EastType *type);
EastValue *east_beast2_open_manifest_dir(const char *path, EastValue *manifest, EastType *type,
                                         bool frozen);
// The lazy value over a manifest directory of its own: `owned`, the directory
// the manifest is in, is taken, and removed with all it holds when the value
// goes — or at once when this fails.
EastValue *east_beast2_open_manifest_dir_owned(const char *path, EastValue *manifest,
                                               EastType *type, bool frozen, const char *owned);
EastValue *east_beast2_decode_manifest_dir(const char *path, EastValue *manifest, EastType *type,
                                           bool frozen);
// Segments on demand, the runner protocol's (east/unit.h): while this
// environment variable holds "1" — set by a runner's exec in its own process
// when its unit's `fetch` says the host places segments as they are read — a
// read of a segment file absent from `<path>.segments/` asks for it, by
// creating `<segment file>.want`, and waits until the host places the file or
// writes `<segment file>.error`, why it cannot, which the read fails with. The
// host writes either whole, renamed into place: the read takes each the moment
// it is there.
#define EAST_BEAST2_FETCH_SEGMENTS_ENV "E3_FETCH_SEGMENTS"

// The canonical writer of a collection as a manifest directory (the C mirror
// of TypeScript's Beast2ManifestWriter): elements go in as the element writer
// takes them, and out come the header, each segment the cut rule places, and
// then the manifest naming them, every object under the SHA-256 of its bytes
// in lowercase hex. object() receives each object — the header first, then
// each segment as it is cut; an Array holding two equal segments hands the
// same one over twice — and manifest() the manifest, last. Each returns false
// with the message posted, failing the add or finish that wrote it; a finish
// that fails writes no manifest.
typedef struct {
    void *ctx;
    bool (*object)(void *ctx, const char *hash, const uint8_t *bytes, size_t len);
    bool (*manifest)(void *ctx, const uint8_t *bytes, size_t len);
} Beast2ManifestSink;
typedef struct Beast2ManifestWriter Beast2ManifestWriter;
Beast2ManifestWriter *east_beast2_manifest_writer_new(EastType *type, int32_t codec_id,
                                                      const Beast2ManifestSink *sink);
// The writer of a manifest directory: the manifest at `path`, and every
// object in `<path>.segments/`, which is created when missing.
Beast2ManifestWriter *east_beast2_manifest_writer_new_dir(EastType *type, int32_t codec_id,
                                                          const char *path);
// The two above, the header every segment is written under holding
// `source_map` (the writer takes a reference; NULL for none): the map the
// closures in the collection are written against — a closure of it keeps its
// loc_ids, one of another map has each where its stack stands in it, or 0,
// no location. A runner gives its program's, so the closures a program
// returns keep their lines.
Beast2ManifestWriter *east_beast2_manifest_writer_new_with_source_map(
    EastType *type, int32_t codec_id, const Beast2ManifestSink *sink, EastSourceMap *source_map);
Beast2ManifestWriter *
east_beast2_manifest_writer_new_dir_with_source_map(EastType *type, int32_t codec_id,
                                                    const char *path, EastSourceMap *source_map);
// Frames the segments on a pool, as east_beast2_element_writer_set_parallel
// frames a segment writer's; the objects and the manifest are the same bytes.
void east_beast2_manifest_writer_set_parallel(Beast2ManifestWriter *w, bool parallel);
bool east_beast2_manifest_writer_add(Beast2ManifestWriter *w, EastValue *element);
bool east_beast2_manifest_writer_add_pair(Beast2ManifestWriter *w, EastValue *key,
                                          EastValue *value);
bool east_beast2_manifest_writer_add_encoded(Beast2ManifestWriter *w, const uint8_t *element,
                                             size_t len, size_t key_len);
bool east_beast2_manifest_writer_finish(Beast2ManifestWriter *w);
// Segments written so far: the open one is not counted until it closes, nor
// one still framing on the pool until it is written.
size_t east_beast2_manifest_writer_segments(const Beast2ManifestWriter *w);
void east_beast2_manifest_writer_free(Beast2ManifestWriter *w);
// One whole Array/Set/Dict value written as a manifest directory at `path`,
// its segments framed on a pool as a paged encode's are.
bool east_beast2_write_manifest_dir(EastValue *value, EastType *type, int32_t codec_id,
                                    const char *path);
// The same under `source_map`, as east_beast2_manifest_writer_new_with_source_map.
bool east_beast2_write_manifest_dir_with_source_map(EastValue *value, EastType *type,
                                                    int32_t codec_id, const char *path,
                                                    EastSourceMap *source_map);

// Taking a delivered collection in (the C mirror of TypeScript's
// intakeBeast2For): a beast2 blob of an Array, Set or Dict whose header names
// exactly `type` is read a segment at a time and written through the manifest
// writer as the manifest directory at `output` — the Writer's bytes for the
// value it holds, however it was cut, framed or encoded. `ranged` limits it
// to the delivery's segments [from, to), by its index: a piece of a large
// delivery, whose rows are checked to ascend within it and whose seams are the
// assembler's to check. Each segment's rows are walked by their type without a
// decode: a segment whose rows are the Writer's bytes is carried as they
// stand; one the decoder reads is decoded and written again row by row; any
// other is refused. False with the refusal posted, in the words every runner
// uses, leaving no manifest. `parallel` frames on a pool. `stats`, when given,
// says what it came to.
typedef struct {
    size_t rows;      // rows taken in: elements, or a Dict's pairs
    size_t segments;  // segments of the delivery read; a version 4 delivery counts as one
    size_t rewritten; // of those, the segments read and written again
} EastBeast2IntakeStats;
bool east_beast2_intake(const uint8_t *data, size_t len, EastType *type, bool ranged, int64_t from,
                        int64_t to, const char *output, bool parallel,
                        EastBeast2IntakeStats *stats);
// The same over the file at `path`, mapped; a declared type no delivery is
// refused before the file is read.
bool east_beast2_intake_file(const char *path, EastType *type, bool ranged, int64_t from,
                             int64_t to, const char *output, bool parallel,
                             EastBeast2IntakeStats *stats);

// The budget of a pager's decoded-segment cache (#560, #1129), which the
// keyed and row reads go through; a scan decodes fresh. The cache is the
// pager's own, and counts its segments in decoded weight: a number defined on
// the values, the same in every runtime (v5/SPEC.md, "The pager's cache"),
// which is east-c's memory on a 64-bit build. It keeps the most recently used
// segments within the budget — the newest always, so 1 keeps one segment —
// and drops behind reads in key order, which keep about two. Defaults to
// 256 MiB; the EAST_PAGED_CACHE_BYTES environment variable sets it at open.
// Setting it evicts down to it at once.
void east_beast2_pages_set_cache_budget(Beast2Pages *p, size_t bytes);

// ── A key range of a paged collection (issue #1616) ──────────────────────
//
// A range of a lazily opened Set or Dict is a view: a paged value that holds
// the one it narrows and two bounds, and reads through its source's pager and
// that pager's one cache. A bound is a leading part of the key
// (east/key_bound.h): its value and its type, and whether the end is the first
// key at or past it (`past` false) or the first key past it (`past` true, a
// prefix's upper end). A NULL bound leaves that end open.
//
// Opening a view reads nothing. Its rows are found at the first read that
// needs them: each end by a bisect of the fences, which reads no segment once
// they are verified, then a search of the one segment that can hold it,
// through the cache. A range of a range is placed among the rows of the range
// it narrows, and reads no segment outside that one's. Every pager entry then
// answers for the view's rows: its
// size, a keyed read (a key outside the view is absent, with nothing read),
// its segments — its first and last through the cache, rows whole; those
// between them decoded fresh, as a scan's — and a range of it again.
//
// A placed view holds its rows by its first key and the first key past them,
// and nothing of the range it narrows: from then its value holds the
// source's value instead. So a body may narrow a range thousands of times — a
// range of a range of a range is placed by a loop, outermost first, and a
// chain of them never placed is released by one — and the last costs no more
// to read than the first.
// east_paged_hydrated on a view decodes its own rows and no others, into a
// collection of its own, and leaves its source lazy.
//
// A view is never frozen, whatever its source is: a range is a new collection
// a body may change, and changing it decodes its rows and changes those. Its
// rows decode as the source's do. A host that hands a range out read-only —
// a range of a file it keeps open — brands the view frozen as it makes it
// (east_value_set_frozen): it then refuses a change, and its own rows decode
// into a frozen collection.
//
// `source` is a paged value that still reads from its pager, of a Set or Dict
// root; the view retains it. Returns NULL (message via east_builtin_get_error)
// when it is not one, or a bound's type is no leading part of the key.
EastValue *east_beast2_open_paged_range(EastValue *source, EastValue *from, EastType *from_type,
                                        bool from_past, EastValue *to, EastType *to_type,
                                        bool to_past);
// Places a view's ends if they are not yet placed. The entries that have no
// way to fail — east_beast2_pages_segment_count, _element_count and _counts —
// answer nothing for a view whose ends cannot be placed, the reason posted, so
// a caller that reads them asks here first. True at once for a pager that is
// no view.
bool east_beast2_pages_prepare(Beast2Pages *p);
// The rows [*lo_out, *hi_out) of a Set or Dict root between two bounds, in the
// pager's own row numbering: what a host reads a range of a file by. Bounds
// are given as east_beast2_open_paged_range takes them. Over a manifest it
// opens only the segments its ends land in. Refuses where a keyed read
// refuses — an Array root, segments that are not self-contained, fences that
// do not ascend — and a bound whose type is no leading part of the key.
bool east_beast2_pages_range(Beast2Pages *p, EastValue *from, EastType *from_type, bool from_past,
                             EastValue *to, EastType *to_type, bool to_past, size_t *lo_out,
                             size_t *hi_out);
// The rows of a Set or Dict root between two bounds, as one read-only
// collection of their own: what a host that keeps no lazily opened value of
// the collection — a file read under a projection — reads a range by. The rows
// are placed as east_beast2_pages_range places them, and the segments they
// span are read once each, as a view reads them: the two its ends land in
// through the cache, where placing the ends left them, and those between them
// decoded fresh. The collection is frozen, and so is every value in it — the
// cache's segments are, and those between the ends decode frozen — so it
// refuses a change at any depth, as a frozen decode does. Bounds are given as
// east_beast2_open_paged_range takes them; `p` reads its own bytes, and is no
// view. Returns a retained value, or NULL (message via east_builtin_get_error)
// where east_beast2_pages_range refuses.
EastValue *east_beast2_pages_range_rows(Beast2Pages *p, EastValue *from, EastType *from_type,
                                        bool from_past, EastValue *to, EastType *to_type,
                                        bool to_past);
// The least key of a Set or Dict root, or its greatest. The least is the first
// fence, which decodes no segment; the greatest the last key of the last
// segment, the one segment it decodes, through the cache. A view's are those of
// its own rows: placing its ends may read a segment for each, as any read of it
// does, and leaves them in the cache. Read as a keyed read reads — the fences
// verified first, a decoded segment checked against the next — so a corrupt
// blob is refused, never answered with a key that is not the end. Returns 1
// with the key in *key_out (retained), 0 when there is none, -1 on an error
// (message via east_builtin_get_error), an Array root among them.
int east_beast2_pages_end_key(Beast2Pages *p, bool greatest, EastValue **key_out);

// The eager collection behind a paged value, decoding the whole blob on
// first use (cached on the wrapper; iteration locks carry over). Every read
// goes to it from then on, so the pager's decoded-segment cache is dropped.
// Returns a BORROWED value kept alive by `v` — retain to keep it past `v` —
// or NULL on decode failure (message via east_builtin_get_error). Non-paged
// values pass through unchanged, so call sites can unpage unconditionally.
EastValue *east_paged_hydrated(EastValue *v);
// The resident memory, in KB, the whole decode east_paged_hydrated made of
// `v` added — what decoding the input whole came to, for a runner's account
// of it. -1 when `v` is not a paged value that has been hydrated.
long east_paged_hydrated_kb(EastValue *v);
// Names a paged value for the profiler, which times its segment decodes as an
// entry of that name (east_profile_paged_enter): a runner names each lazily
// opened input as its -v account does, "input N". Copied; NULL unnames it.
// Nothing for a value that is not paged.
void east_paged_set_label(EastValue *v, const char *label);

// Byte extents of an indexed v5 collection blob, for splicing (issue #484):
// everything a host needs to byte-copy the blob's segment frames into a merged
// stream without decoding a value. All offsets are wire offsets; offsets and
// counts are owned by the struct (free with east_beast2_splice_extents_free).
// self_contained / source_map_empty report the blob's flags rather than
// failing, so the host can name the offending file in its own error.
typedef struct {
    size_t prefix_end;   /* end of header + root NEW tag frame = first segment frame */
    size_t segments_end; /* end of the last segment frame = terminator frame start */
    size_t index_offset; /* wire offset of the index section */
    size_t *offsets;     /* per-segment frame offsets */
    size_t *counts;      /* per-segment element (pair) counts */
    size_t segment_count;
    bool self_contained;
    bool source_map_empty; /* the header source map carries no stacks */
} Beast2SpliceExtents;

// Parse the extents of one indexed v5 blob. Returns NULL on failure (message
// via east_builtin_get_error): not a v5 container, no trailing index, or
// malformed/misplaced sections. Never decodes a value.
Beast2SpliceExtents *east_beast2_splice_extents(const uint8_t *data, size_t len);
void east_beast2_splice_extents_free(Beast2SpliceExtents *e);

// The bytes that terminate a spliced stream whose segment frames end at wire
// offset `stream_end`: terminator frame + self-contained index for the given
// segment table + footer. Returns a ByteBuffer the caller frees, or NULL on
// allocation failure.
ByteBuffer *east_beast2_splice_tail(const size_t *offsets, const size_t *counts, size_t n,
                                    size_t stream_end);

// Decode JSON IR in wrapper format {ir, source_map} and convert to IRNode.
// Tries wrapper format first (TS test suite export), falls back to raw IR.
// ir_value_out (optional): if non-NULL, receives the retained IR EastValue*.
// source_map_out (optional): if non-NULL, receives a heap EastSourceMap* holding one reference
//   for the caller (drop it with east_source_map_release), or NULL when the wrapper carried
//   no stacks. Same ownership contract as east_beast2_decode_ir.
IRNode *east_json_decode_ir(const char *json, EastValue **ir_value_out,
                            EastSourceMap **source_map_out);

// The heap source map (one reference, the caller's) a decoded wrapper's
// `source_map` value describes — `{stacks: [[{filename, line, column}]]}` —
// or NULL when it carries no stacks.
EastSourceMap *east_source_map_from_value(EastValue *sm_val);

// Encode an IR value (IRType) as a beast2 (v5) blob whose header carries
// `source_map` (NULL: an empty map) — the twin of east_beast2_decode_ir, for
// re-encoding an IR file with its locations intact.
ByteBuffer *east_beast2_encode_ir(EastValue *ir_value, EastSourceMap *source_map);

// Beast v1 binary serialization (magic + type schema + twiddled values)
ByteBuffer *east_beast_encode(EastValue *value, EastType *type);
EastValue *east_beast_decode(const uint8_t *data, size_t len, EastType *type);

// CSV serialization
// config may be NULL for defaults, or an EastValue struct with Option fields
char *east_csv_encode(EastValue *array, EastType *type, EastValue *config);
// Length-explicit CSV encode with detailed error message (embedded-NUL safe;
// caller frees returned buffer or *error_out on failure)
char *east_csv_encode_len_with_error(EastValue *array, EastType *type, EastValue *config,
                                     size_t *len_out, char **error_out);
EastValue *east_csv_decode(const char *csv, EastType *type, EastValue *config);
// CSV decode with detailed error message (caller frees *error_out on failure)
EastValue *east_csv_decode_with_error(const char *csv, EastType *type, EastValue *config,
                                      char **error_out);
// Length-explicit CSV decode (embedded-NUL safe; caller frees *error_out on failure)
EastValue *east_csv_decode_len_with_error(const char *csv, size_t len, EastType *type,
                                          EastValue *config, char **error_out);

/* ------------------------------------------------------------------ */
/*  Streaming CSV reader                                               */
/* ------------------------------------------------------------------ */
/* Pull reader over a CSV byte buffer (e.g. an mmap'd file), decoding one
 * typed Struct row per east_csv_reader_next call in O(single row) memory.
 * The reader BORROWS `data`: the caller keeps the bytes alive and unchanged
 * until east_csv_reader_free. */
typedef struct EastCsvReader EastCsvReader;

EastCsvReader *east_csv_reader_open(const char *data, size_t len, EastType *row_type,
                                    EastValue *config, char **error_out);
bool east_csv_reader_more(EastCsvReader *r);
EastValue *east_csv_reader_next(EastCsvReader *r, char **error_out);
EastType *east_csv_reader_row_type(const EastCsvReader *r);
void east_csv_reader_free(EastCsvReader *r);

// East text format. A string escapes only `\` and `"`, and a quoted identifier
// only `\` and `` ` ``; every other character is written as itself, as every
// runtime prints it — a NUL among them, so text that holds one is read and
// written with its length, through the _len forms.
//
// This one's text is for a message, and ends at its NUL: a NUL the value holds
// is written as an error's message writes it (east_error_message,
// eval_result.h).
char *east_print_value(EastValue *value, EastType *type);
// The text and, in *len_out, its length, which counts any NUL it holds.
char *east_print_value_len(EastValue *value, EastType *type, size_t *len_out);
// NULL on any text east_parse_value_with_error refuses — an escape the grammar
// has no meaning for, a field missing or out of order, trailing input — without
// saying why.
EastValue *east_parse_value(const char *text, EastType *type);
// East parse with detailed error message (caller frees *error_out on failure)
EastValue *east_parse_value_with_error(const char *text, EastType *type, char **error_out);
// The parse of `len` bytes of text, which may hold a NUL; error_out may be NULL.
EastValue *east_parse_value_len(const char *text, size_t len, EastType *type, char **error_out);
char *east_print_type(EastType *type);
EastType *east_parse_type(const char *text);

#endif

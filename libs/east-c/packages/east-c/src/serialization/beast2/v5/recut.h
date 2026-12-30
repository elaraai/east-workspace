/*
 * Re-cutting and patching a stored collection — the C mirrors of TypeScript's
 * v5/recut.ts and v5/patch.ts. Private to the library: a patch unit
 * (east/unit.h) is how a host reaches them. tests/test_beast2_recut.c, which
 * holds both to the Writer, includes this header by its path.
 *
 * Both write what the Writer (the element writer, v5/stream.c) writes for the
 * whole value, segment for segment: a segment of the input that is a segment
 * of the result is handed on by its reference, never read, and everything else
 * goes through the Writer, which cuts it by the rule. Wire specification:
 * libs/east/src/serialization/beast2/v5/SPEC.md.
 */

#ifndef BEAST2_V5_RECUT_H
#define BEAST2_V5_RECUT_H

#include "internal_v5.h"

/* How a re-cut or a patch ended. On anything but OK the message is posted
 * (east_builtin_get_error), in the words TypeScript raises it in, and what the
 * sink was given is part of a whole, which is no collection: the caller
 * discards it. */
typedef enum {
    B2V5_RECUT_OK = 0,
    /* An operation the collection refuses, in ApplyPatch's words, or what a
     * fold raised (TypeScript's ConflictError). */
    B2V5_RECUT_CONFLICT,
    /* A segment that was read is not the one its reference describes, or
     * holds an element that is not the bytes the Writer writes for it
     * (TypeScript's Beast2SegmentError). */
    B2V5_RECUT_SEGMENT,
    /* Anything else: an argument that cannot be patched or re-cut, operations
     * out of order, what the caller's reader, operations or sink refused, or
     * memory. */
    B2V5_RECUT_FAILED,
} B2V5RecutStatus;

/* A segment of a collection the Writer wrote: what a manifest entry records of
 * it (TypeScript's Beast2SegmentRef). Borrowed: the bytes a reference points
 * at stay valid until the re-cut or patch given it has finished or been freed. */
typedef struct {
    size_t count;         /* elements (pairs, for a Dict); at least one */
    const uint8_t *fence; /* Set/Dict: the first key's canonical bytes; Array: none */
    size_t fence_len;
    /* The segment's logical size, when the caller knows it; otherwise it is
     * read from the segment's frame when a seam after it needs it. */
    bool has_logical_bytes;
    size_t logical_bytes;
    /* Set/Dict: the fence of the segment that followed this one in the
     * collection it was written in. The rule started a segment at that key
     * after this one, so a seam where the same key follows again is decided
     * without reading anything. */
    bool has_next_fence;
    const uint8_t *next_fence;
    size_t next_fence_len;
    void *handle; /* the caller's own: what read() and carried() know it by */
} B2V5SegmentRef;

/* Where a re-cut reads segments from and puts the whole's segments, in order
 * (TypeScript's Beast2SegmentRef.read and Beast2RecutSink). Each callback
 * returns false with its message posted, which ends the re-cut FAILED with
 * that message as it stands: what a reader or a sink refuses is the caller's
 * own. */
typedef struct {
    void *ctx;
    /* Hands over a segment's standalone blob, which holds exactly it. */
    bool (*read)(void *ctx, const B2V5SegmentRef *ref, const uint8_t **data, size_t *len);
    /* Takes back what read() handed over. May be NULL. */
    void (*release)(void *ctx, const B2V5SegmentRef *ref, const uint8_t *data, size_t len);
    /* Receives a segment that was written, as a standalone blob, with its
     * element count and its fence (empty for an Array). */
    bool (*written)(void *ctx, const uint8_t *blob, size_t len, size_t count, const uint8_t *fence,
                    size_t fence_len);
    /* Receives a segment of the input that is a segment of the whole as it
     * stands, never written again. */
    bool (*carried)(void *ctx, const B2V5SegmentRef *ref);
} B2V5RecutSink;

/* What both files say a refusal with: a formatted message of any length,
 * posted (east_builtin_error). */
void b2v5_recut_post(const char *fmt, ...);
/* Leaves posted the message a callee posted as it failed, or posts `fallback`
 * where it posted none, so every status but OK comes with its words. */
void b2v5_recut_keep_error(const char *fallback);
/* A type as a refusal prints it: its type value, printed as East prints
 * values. Allocated; NULL when out of memory. */
char *b2v5_recut_print_type(EastType *type);

/* ------------------------------------------------------------------ */
/*  A segment read (recut.ts: readSegmentContent, SegmentContent)      */
/* ------------------------------------------------------------------ */

/* A segment's frame, read and held to its reference: of the collection's type,
 * one segment, the count its reference says. */
typedef struct B2V5SegmentContent B2V5SegmentContent;

/* One root element as a segment holds it. The bytes point into the content,
 * and stay valid until it is freed. */
typedef struct {
    const uint8_t *bytes; /* its canonical bytes: a Dict pair's key, then its value */
    size_t len;
    size_t key_len; /* a Set element's whole length, a Dict pair's key, 0 for an Array's */
} B2V5SegmentElement;

/* Reads the segment `ref` names through `io`. `reader` is who reads it, as
 * its refusals name it: "recut" or "patch". `frozen` decodes frozen what is
 * decoded of it (b2v5_segment_content_key, b2v5_segment_content_value).
 * SEGMENT when the blob does not read as a v5 blob holding exactly that
 * segment; FAILED, with the reader's own message, when io->read refuses. */
B2V5RecutStatus b2v5_segment_content_read(const B2V5RecutSink *io, const B2V5SegmentRef *ref,
                                          EastType *type, bool frozen, const char *reader,
                                          B2V5SegmentContent **out);
/* The elements' canonical bytes before compression: what the cut rule measures
 * a segment by. */
size_t b2v5_segment_content_logical_bytes(const B2V5SegmentContent *content);
/* Starts over at the first element. */
void b2v5_segment_content_rewind(B2V5SegmentContent *content);
/* The next element, or *done once the last has been given.
 *
 * Each is stepped over against an empty definition table and held to the bytes
 * the Writer writes for it (canonical.c), and none is decoded. So an element
 * that refers to a container outside itself — a segment written before
 * aliasing was scoped per element — is refused, and so is one that decodes but
 * that the Writer would write otherwise: a varint that is not minimal, a
 * nested container in more than one run, a String that is not well-formed
 * UTF-8. Neither is moved by byte copy into a segment that would then not be
 * the Writer's. An element of a type that holds a function is decoded to be
 * stepped over, there being no other way past one, and is held to what the
 * decoder reads.
 *
 * SEGMENT when an element is not the Writer's bytes, or bytes are left after
 * the last. */
B2V5RecutStatus b2v5_segment_content_next(B2V5SegmentContent *content, B2V5SegmentElement *out,
                                          bool *done);
/* The key of an element next() gave, decoded: a Set's element, or a Dict
 * pair's key. The caller's reference in *out. FAILED for an Array's, which
 * has none; SEGMENT when it does not decode. */
B2V5RecutStatus b2v5_segment_content_key(const B2V5SegmentContent *content,
                                         const B2V5SegmentElement *element, EastValue **out);
/* The value of an element next() gave, decoded: a Dict pair's value, or an
 * Array's element. A walk of a segment builds no value; this is how a reader
 * gets the one it needs, when it needs it. The caller's reference in *out.
 * FAILED for a Set's, which holds none; SEGMENT when the element does not
 * decode, or decodes to another length than its bytes. */
B2V5RecutStatus b2v5_segment_content_value(const B2V5SegmentContent *content,
                                           const B2V5SegmentElement *element, EastValue **out);
void b2v5_segment_content_free(B2V5SegmentContent *content);

/* ------------------------------------------------------------------ */
/*  Re-cutting (recut.ts: Recutter, recutBeast2For)                    */
/* ------------------------------------------------------------------ */

typedef struct {
    size_t carried; /* segments carried over from the pieces */
    size_t written; /* segments written */
    /* Whether the written segments were framed on a pool, as a parallel
     * re-cut's are from its second on a host of more than one CPU
     * (b2v5_element_writer_pooled). For the gate that holds a pool's order
     * (tests/test_beast2_recut.c), which is held to nothing where none ran. */
    bool pooled;
} B2V5RecutStats;

/* One re-cut in progress: the pieces of a whole go in, in order, a segment or
 * an element at a time, and the whole's segments come out at its sink. */
typedef struct B2V5Recutter B2V5Recutter;

/* `type` is the collection's (Array/Set/Dict). `parallel` frames the written
 * segments on a pool; the bytes are the same. NULL with the message posted.
 *
 * What is written is under the header the Writer builds for the type
 * (b2v5_recutter_header), its frames DEFLATE. TypeScript's re-cut takes the
 * Writer's options: a codec, a source map and, as `headerPrefix`, the header
 * the carried segments are under where that is another. This one takes none of
 * them, and holds no segment it carries over to the header: a collection whose
 * segments are under another header than the Writer's own for its type, as one
 * under a source map is, is not one to re-cut or patch here. Its caller holds
 * a collection to that: a patch unit refuses a base under another header
 * (unit_patch.c). */
B2V5Recutter *b2v5_recutter_new(EastType *type, const B2V5RecutSink *sink, bool parallel);
/* Takes the next segment of a piece. `continues`: the segment before it came
 * from the same piece, whose writer cut between them. */
B2V5RecutStatus b2v5_recutter_segment(B2V5Recutter *r, const B2V5SegmentRef *ref, bool continues);
/* Takes the next element, one that is made and not one a segment holds: an
 * Array or Set element in `head`, or a Dict's key in `head` and its value in
 * `value`. FAILED for one longer than EAST_BEAST2_ELEMENT_MAX_BYTES, which
 * leaves the re-cut as it was. */
B2V5RecutStatus b2v5_recutter_element(B2V5Recutter *r, EastValue *head, EastValue *value);
/* Takes the next element already in its canonical bytes, encoded with
 * aliasing scoped to itself, which are copied. It is moved as a segment holds
 * it, so its length is not asked. `key_len` is the length of the
 * key at their front: a Dict pair's key; ignored for a Set and an Array. */
B2V5RecutStatus b2v5_recutter_encoded(B2V5Recutter *r, const uint8_t *bytes, size_t len,
                                      size_t key_len);
/* Writes what is left and hands the last segments to the sink. */
B2V5RecutStatus b2v5_recutter_finish(B2V5Recutter *r, B2V5RecutStats *stats);
/* The header every segment of the whole is under (borrowed, valid until
 * free): what a manifest of it names. */
const uint8_t *b2v5_recutter_header(const B2V5Recutter *r, size_t *len_out);
void b2v5_recutter_free(B2V5Recutter *r);

/* A piece of a collection: a run of consecutive segments of a collection the
 * Writer wrote, or — with `elements` set — elements, as a value of the
 * collection's type. */
typedef struct {
    const B2V5SegmentRef *segments;
    size_t num_segments;
    EastValue *elements;
} B2V5RecutPiece;

/* Writes the canonical whole of a collection given as pieces in order
 * (TypeScript's recutBeast2For). The order across pieces is the caller's. FAILED
 * when an element of a piece given as `elements` is longer than one may be
 * (EAST_BEAST2_ELEMENT_MAX_BYTES); a longer one a segment holds already is moved
 * with the rest. */
B2V5RecutStatus b2v5_recut(EastType *type, const B2V5RecutPiece *pieces, size_t num_pieces,
                           const B2V5RecutSink *sink, bool parallel, B2V5RecutStats *stats);

/* ------------------------------------------------------------------ */
/*  Patching (patch.ts: patchBeast2LandingFor, patchBeast2For)         */
/* ------------------------------------------------------------------ */

/* The operations of a patch, in key order: next() gives the next key and what
 * to do at it — one of the collection's patch operations, or a fold's change
 * — both borrowed until the call after, or sets *done once there is none.
 * False with the message posted when they cannot be read. A reader of keys
 * alone (b2v5_patch_landing) may leave *op unset. */
typedef struct {
    void *ctx;
    bool (*next)(void *ctx, EastValue **key, EastValue **op, bool *done);
} B2V5PatchOps;

/* A fold: what a Dict holds under a key after a change, given what it held
 * (`held`, an Option of the Dict's value). *after receives a new reference to
 * an Option of the Dict's value: `none` leaves the key absent. CONFLICT with
 * the message posted for what the fold raised. */
typedef struct {
    void *ctx;
    B2V5RecutStatus (*fold)(void *ctx, EastValue *key, EastValue *held, EastValue *change,
                            EastValue **after);
} B2V5PatchFold;

typedef struct {
    size_t carried; /* segments of the collection never written again */
    size_t written; /* segments written */
    size_t landed;  /* segments an operation landed in: each was read, once */
    size_t ops;     /* operations applied */
    bool pooled;    /* its re-cut's: B2V5RecutStats.pooled */
} B2V5PatchStats;

/* The key a fence holds: its bytes decoded, frozen, against a fresh context,
 * which they must fill. The caller's reference in *out. FAILED with the
 * message posted for bytes that are no key of `key_type`, or more than one. */
B2V5RecutStatus b2v5_patch_decode_fence(EastType *key_type, const uint8_t *bytes, size_t len,
                                        EastValue **out);

/* The segments of a Set or Dict that operations at `keys` land in: the
 * zero-based positions, ascending, each once, in *landed_out (the caller
 * frees; NULL when none). An operation lands in the segment whose fence is the
 * greatest at or below its key, and in the first when its key is below every
 * fence. FAILED when the keys do not ascend strictly in East order, or the
 * fences do not. */
B2V5RecutStatus b2v5_patch_landing(EastType *type, const B2V5SegmentRef *base, size_t num_base,
                                   const B2V5PatchOps *keys, size_t **landed_out,
                                   size_t *num_landed_out);

/* Writes the canonical whole of a stored Set or Dict with operations applied
 * to it: what the Writer writes for the value ApplyPatch gives. The collection
 * is its segments, in order; `fold`, when given (a Dict's only), takes every
 * operation in place of ApplyPatch. A segment an operation lands in is read
 * and checked whole before any operation is applied to it — every element
 * stepped over as the Writer's bytes, and every key decoded and held to its
 * place — and a value is decoded only for the element an operation names; a
 * segment beside one is read only where the cut rule must look inside it;
 * every other goes to the sink's carried() unread. The operations are applied
 * in key order, so the patch ends with whichever comes first in that order: an
 * operation refused (CONFLICT), a segment that is not the one its reference
 * describes (SEGMENT), or an operation that leaves an element longer than one
 * may be (FAILED, naming its key). A longer element no operation names passes on
 * as it is stored. */
B2V5RecutStatus b2v5_patch(EastType *type, const B2V5SegmentRef *base, size_t num_base,
                           const B2V5PatchOps *ops, const B2V5PatchFold *fold,
                           const B2V5RecutSink *sink, bool parallel, B2V5PatchStats *stats);

#endif /* BEAST2_V5_RECUT_H */

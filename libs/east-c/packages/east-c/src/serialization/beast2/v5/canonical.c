/*
 * Stepping over an encoded value by its type, building none, and holding it to
 * the bytes the Writer writes — the C mirror of TypeScript's canonical.ts
 * (libs/east/src/serialization/beast2/v5/canonical.ts).
 *
 * A value has one encoding the Writer writes and others a decoder reads all
 * the same: a varint padded with zero bytes, a NaN of another bit pattern, a
 * container's elements in several runs, a container an earlier element
 * defined named again. The strict walk takes the Writer's alone, so bytes it
 * passes are moved as they stand into a collection that is then still the
 * Writer's own; the lenient walk takes what the decoder reads, too, which is
 * how a reader learns that bytes the strict walk refused are worth decoding
 * and encoding again. Every reason here is TypeScript's, word for word: the
 * conformance corpus holds the runtimes to the same refusals.
 *
 * Who walks with it: the intake of a delivery (intake.c), row by row, and a
 * re-cut and a patch (recut.c, segment_patch.c), over each element of a
 * segment they read.
 */

#include "internal_v5.h"

#include <stdarg.h>
#include <stdio.h>

/* The largest zigzag form of a date a JavaScript Date holds: 8.64e15 ms
 * either side of the epoch. */
#define WALK_DATE_ZIGZAG_MAX 17280000000000000ULL
/* JavaScript's Number.MAX_SAFE_INTEGER: the largest length a varint says. */
#define WALK_SAFE_INTEGER_MAX 9007199254740991ULL

static EAST_PRINTF_FMT(2, 3) bool walk_refuse(B2V5Walker *w, const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(w->reason, sizeof(w->reason), fmt, ap);
    va_end(ap);
    return false;
}

/* A varint the Writer writes: minimal — or, lenient, not — and no larger
 * than a safe integer, in eight bytes at most. */
static bool walk_varint(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, const char *what,
                        uint64_t *out)
{
    size_t p = *off;
    uint64_t value = 0;
    for (int i = 0;; i++) {
        if (p >= len) return walk_refuse(w, "%s runs past the end of its bytes", what);
        uint8_t byte = d[p++];
        value |= (uint64_t)(byte & 0x7f) << (7 * i);
        if ((byte & 0x80) == 0) {
            if (byte == 0 && i > 0 && !w->lenient)
                return walk_refuse(w, "%s is not a minimal varint", what);
            break;
        }
        if (i == 7) return walk_refuse(w, "%s is larger than a safe integer", what);
    }
    if (value > WALK_SAFE_INTEGER_MAX)
        return walk_refuse(w, "%s is larger than a safe integer", what);
    *off = p;
    *out = value;
    return true;
}

/* An Integer: a zigzag varint of 64 bits at most. Ten bytes carry bits 63 and
 * up in the last, which 64 bits leave 1 — or, lenient, 0 too, when the varint
 * is padded. */
static bool walk_integer(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off)
{
    size_t p = *off;
    for (int i = 0;; i++) {
        if (p >= len) return walk_refuse(w, "an Integer runs past the end of its bytes");
        uint8_t byte = d[p++];
        if ((byte & 0x80) == 0) {
            if (byte == 0 && i > 0 && !w->lenient)
                return walk_refuse(w, "an Integer is not a minimal varint");
            if (i == 9 && byte > 1) return walk_refuse(w, "an Integer is larger than 64 bits");
            break;
        }
        if (i == 9) return walk_refuse(w, "an Integer is larger than 64 bits");
    }
    *off = p;
    return true;
}

/* A DateTime: an Integer of the milliseconds of a date a Date holds. Seven
 * bytes or fewer always are one; more are measured. */
static bool walk_datetime(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off)
{
    size_t start = *off;
    if (!walk_integer(w, d, len, off)) return false;
    size_t length = *off - start;
    if (length < 8) return true;
    uint64_t zigzag = 0;
    for (size_t i = length; i-- > 0;)
        zigzag = (zigzag << 7) | (uint64_t)(d[start + i] & 0x7f);
    if (zigzag > WALK_DATE_ZIGZAG_MAX)
        return walk_refuse(w, "a DateTime is outside the dates a Date holds");
    return true;
}

/* A Float: any 64 bits but a NaN other than the encoder's,
 * 0x7FF8000000000000 — or, lenient, the negative one the decoder also reads,
 * 0xFFF8000000000000. */
static bool walk_float(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off)
{
    size_t p = *off;
    if (p + 8 > len) return walk_refuse(w, "a Float runs past the end of its bytes");
    uint8_t top = d[p + 7], next = d[p + 6];
    if ((top & 0x7f) == 0x7f && (next & 0xf0) == 0xf0) {
        bool low = (d[p] | d[p + 1] | d[p + 2] | d[p + 3] | d[p + 4] | d[p + 5]) == 0;
        bool infinite = low && (next & 0x0f) == 0;
        bool writers = low && next == 0xf8 && (top == 0x7f || (w->lenient && top == 0xff));
        if (!infinite && !writers)
            return walk_refuse(w, "a Float is a NaN other than the one the Writer writes");
    }
    *off = p + 8;
    return true;
}

/* A String: a length, then that many bytes of well-formed UTF-8 — no overlong
 * form, surrogate or code point past U+10FFFF. */
static bool walk_string(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off)
{
    uint64_t length;
    if (!walk_varint(w, d, len, off, "a String's length", &length)) return false;
    size_t p = *off;
    if (length > len - p) return walk_refuse(w, "a String runs past the end of its bytes");
    size_t end = p + (size_t)length;
    while (p < end) {
        uint8_t lead = d[p];
        if (lead < 0x80) {
            p++;
            continue;
        }
        /* The well-formed sequences: the second byte's range turns on the lead. */
        int follow;
        uint8_t low = 0x80, high = 0xbf;
        if (lead >= 0xc2 && lead <= 0xdf) {
            follow = 1;
        } else if (lead == 0xe0) {
            follow = 2;
            low = 0xa0;
        } else if ((lead >= 0xe1 && lead <= 0xec) || lead == 0xee || lead == 0xef) {
            follow = 2;
        } else if (lead == 0xed) {
            follow = 2;
            high = 0x9f;
        } else if (lead == 0xf0) {
            follow = 3;
            low = 0x90;
        } else if (lead >= 0xf1 && lead <= 0xf3) {
            follow = 3;
        } else if (lead == 0xf4) {
            follow = 3;
            high = 0x8f;
        } else {
            return walk_refuse(w, "a String is not well-formed UTF-8");
        }
        if (p + (size_t)follow >= end) return walk_refuse(w, "a String is not well-formed UTF-8");
        uint8_t second = d[p + 1];
        if (second < low || second > high)
            return walk_refuse(w, "a String is not well-formed UTF-8");
        for (int k = 2; k <= follow; k++) {
            uint8_t byte = d[p + (size_t)k];
            if (byte < 0x80 || byte > 0xbf)
                return walk_refuse(w, "a String is not well-formed UTF-8");
        }
        p += (size_t)follow + 1;
    }
    *off = end;
    return true;
}

/* A mutable container's tag: 1 when NEW, whose content follows, recorded as a
 * definition of `type`; 0 for a REF to an earlier definition of the same
 * type; -1 when refused. */
static int walk_container(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, EastType *type)
{
    if (*off >= len) {
        walk_refuse(w, "a container runs past the end of its bytes");
        return -1;
    }
    uint8_t tag = d[(*off)++];
    if (tag == B2V5_TAG_NEW) {
        if (w->n_defs == w->cap) {
            size_t cap = w->cap ? w->cap * 2 : 64;
            EastType **grown = realloc(w->defs, cap * sizeof(EastType *));
            if (!grown) {
                w->oom = true;
                walk_refuse(w, "a container cannot be recorded: out of memory");
                return -1;
            }
            w->defs = grown;
            w->cap = cap;
        }
        w->defs[w->n_defs++] = type;
        return 1;
    }
    if (tag != B2V5_TAG_REF) {
        walk_refuse(w, "a container's tag is 0x%x, neither NEW nor REF", tag);
        return -1;
    }
    uint64_t delta;
    if (!walk_varint(w, d, len, off, "a container alias", &delta)) return -1;
    if (delta < 1 || delta > w->n_defs) {
        walk_refuse(w, w->lenient ? "a container alias reaches outside its segment"
                                  : "a container alias reaches outside its root element");
        return -1;
    }
    EastType *target = w->defs[w->n_defs - (size_t)delta];
    if (target != type && !east_type_equal(target, type)) {
        walk_refuse(w, "a container alias names a container of another type");
        return -1;
    }
    return 0;
}

/* The count of a container's next run — `noun`'s length for the first, its
 * end after — held to one run unless lenient, and bounded for elements that
 * encode to no bytes. */
static bool walk_run(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, const char *noun,
                     uint64_t index, bool zero, uint64_t *n)
{
    char what[64];
    snprintf(what, sizeof(what), index == 0 ? "%s's length" : "%s's end", noun);
    if (!walk_varint(w, d, len, off, what, n)) return false;
    if (*n == 0) return true;
    if (index > 0 && !w->lenient)
        return walk_refuse(w, "%s's elements are not written in one run", noun);
    if (zero && *n > BEAST2_MAX_ZERO_WIDTH_ELEMS - index)
        return walk_refuse(w, "%s holds more elements than a reader takes", noun);
    return true;
}

EastValue *b2v5_walk_decode_key(const uint8_t *bytes, size_t len, EastType *type)
{
    B2V5DecodeCtx ctx;
    b2v5_dec_ctx_init(&ctx, NULL);
    size_t off = 0;
    EastValue *key = b2v5_decode_value(bytes, len, &off, type, &ctx);
    b2v5_dec_ctx_free(&ctx);
    if (key && off != len) {
        east_value_release(key);
        key = NULL;
    }
    return key;
}

/* A Set's or Dict's content: each element (or key) walked and decoded, and
 * held to strict ascent from the one before; a Dict's value after its key. */
static bool walk_keyed(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, EastType *key_type,
                       EastType *value_type, const char *noun, const char *ascent,
                       const char *undecodable)
{
    bool zero =
        b2_type_is_zero_width(key_type) && (!value_type || b2_type_is_zero_width(value_type));
    EastValue *previous = NULL;
    bool ok = true;
    for (uint64_t index = 0; ok;) {
        uint64_t n;
        if (!walk_run(w, d, len, off, noun, index, zero, &n)) {
            ok = false;
            break;
        }
        if (n == 0) break;
        for (uint64_t i = 0; ok && i < n; i++, index++) {
            size_t start = *off;
            if (!b2v5_walk_value(w, d, len, off, key_type)) {
                ok = false;
                break;
            }
            EastValue *key = b2v5_walk_decode_key(d + start, *off - start, key_type);
            if (!key) {
                ok = walk_refuse(w, "%s", undecodable);
                break;
            }
            if (index > 0 && east_value_compare(previous, key) >= 0) {
                east_value_release(key);
                ok = walk_refuse(w, "%s", ascent);
                break;
            }
            if (previous) east_value_release(previous);
            previous = key;
            if (value_type && !b2v5_walk_value(w, d, len, off, value_type)) ok = false;
        }
    }
    if (previous) east_value_release(previous);
    return ok;
}

static bool walk_inner(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, EastType *type);

bool b2v5_walk_value(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, EastType *type)
{
    /* Bytes nest a recursive type's values as deep as they are long, and the
     * walk goes down with them: no deeper than the decoder does, which counts
     * the same steps (b2v5_decode_value). TypeScript's walk has no count of
     * its own, and ends such a value with its engine's stack error. */
    if (w->depth >= BEAST2_MAX_DEPTH)
        return walk_refuse(w, "a value nests deeper than a reader takes");
    w->depth++;
    bool ok = walk_inner(w, d, len, off, type);
    w->depth--;
    return ok;
}

/* Whether a value that holds others may be walked here: the thread's stack
 * has room for a level more (stack_guard.h), or the walk is refused. Checked
 * where a value recurses; a scalar never does, and pays nothing. */
static inline bool walk_stack_room(B2V5Walker *w)
{
    return east_stack_room_left(&w->stack) ||
           walk_refuse(w, "a value nests deeper than the thread's stack holds");
}

static bool walk_inner(B2V5Walker *w, const uint8_t *d, size_t len, size_t *off, EastType *type)
{
    switch (type->kind) {
    case EAST_TYPE_NEVER:
        return walk_refuse(w, "a value of type Never");
    case EAST_TYPE_NULL:
        return true;
    case EAST_TYPE_BOOLEAN:
        if (*off >= len) return walk_refuse(w, "a Boolean runs past the end of its bytes");
        if (d[(*off)++] > 1) return walk_refuse(w, "a Boolean is neither 0 nor 1");
        return true;
    case EAST_TYPE_INTEGER:
        return walk_integer(w, d, len, off);
    case EAST_TYPE_FLOAT:
        return walk_float(w, d, len, off);
    case EAST_TYPE_STRING:
        return walk_string(w, d, len, off);
    case EAST_TYPE_DATETIME:
        return walk_datetime(w, d, len, off);
    case EAST_TYPE_BLOB: {
        uint64_t length;
        if (!walk_varint(w, d, len, off, "a Blob's length", &length)) return false;
        if (length > len - *off) return walk_refuse(w, "a Blob runs past the end of its bytes");
        *off += (size_t)length;
        return true;
    }
    case EAST_TYPE_VECTOR: {
        uint64_t width = type->data.element->kind == EAST_TYPE_BOOLEAN ? 1 : 8;
        uint64_t length;
        if (!walk_varint(w, d, len, off, "a Vector's length", &length)) return false;
        if (length > (len - *off) / width)
            return walk_refuse(w, "a Vector runs past the end of its bytes");
        *off += (size_t)(length * width);
        return true;
    }
    case EAST_TYPE_MATRIX: {
        uint64_t width = type->data.element->kind == EAST_TYPE_BOOLEAN ? 1 : 8;
        uint64_t rows, cols;
        if (!walk_varint(w, d, len, off, "a Matrix's rows", &rows)) return false;
        if (!walk_varint(w, d, len, off, "a Matrix's columns", &cols)) return false;
        if (rows > 0 && cols > ((len - *off) / width) / rows)
            return walk_refuse(w, "a Matrix runs past the end of its bytes");
        *off += (size_t)(rows * cols * width);
        return true;
    }
    case EAST_TYPE_ARRAY: {
        if (!walk_stack_room(w)) return false;
        int tag = walk_container(w, d, len, off, type);
        if (tag <= 0) return tag == 0;
        EastType *element = type->data.element;
        bool zero = b2_type_is_zero_width(element);
        for (uint64_t index = 0;;) {
            uint64_t n;
            if (!walk_run(w, d, len, off, "an Array", index, zero, &n)) return false;
            if (n == 0) return true;
            for (uint64_t i = 0; i < n; i++, index++)
                if (!b2v5_walk_value(w, d, len, off, element)) return false;
        }
    }
    case EAST_TYPE_SET: {
        if (!walk_stack_room(w)) return false;
        int tag = walk_container(w, d, len, off, type);
        if (tag <= 0) return tag == 0;
        return walk_keyed(w, d, len, off, type->data.element, NULL, "a Set",
                          "a Set's elements do not strictly ascend",
                          "a Set's element does not decode");
    }
    case EAST_TYPE_DICT: {
        if (!walk_stack_room(w)) return false;
        int tag = walk_container(w, d, len, off, type);
        if (tag <= 0) return tag == 0;
        return walk_keyed(w, d, len, off, type->data.dict.key, type->data.dict.value, "a Dict",
                          "a Dict's keys do not strictly ascend", "a Dict's key does not decode");
    }
    case EAST_TYPE_REF: {
        if (!walk_stack_room(w)) return false;
        int tag = walk_container(w, d, len, off, type);
        if (tag <= 0) return tag == 0;
        return b2v5_walk_value(w, d, len, off, type->data.element);
    }
    case EAST_TYPE_STRUCT:
        if (!walk_stack_room(w)) return false;
        for (size_t i = 0; i < type->data.struct_.num_fields; i++)
            if (!b2v5_walk_value(w, d, len, off, type->data.struct_.fields[i].type)) return false;
        return true;
    case EAST_TYPE_VARIANT: {
        if (!walk_stack_room(w)) return false;
        uint64_t tag;
        if (!walk_varint(w, d, len, off, "a Variant's case", &tag)) return false;
        if (tag >= type->data.variant.num_cases)
            return walk_refuse(w, "a Variant's case %llu is not one of its %zu",
                               (unsigned long long)tag, type->data.variant.num_cases);
        return b2v5_walk_value(w, d, len, off, type->data.variant.cases[tag].type);
    }
    case EAST_TYPE_RECURSIVE:
        if (!type->data.recursive.node) return walk_refuse(w, "a recursive type holds no type");
        if (!walk_stack_room(w)) return false;
        return b2v5_walk_value(w, d, len, off, type->data.recursive.node);
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return walk_refuse(w, "a function value, whose captures' types only its decoded IR says");
    }
    return walk_refuse(w, "a value of an unknown type");
}

/*
 * Binary utilities for East serialization.
 *
 * Provides ByteBuffer for managed binary writing, and varint/zigzag
 * encoding/decoding for variable-length integer representation.
 */

#include "binary_utils.h"

#include "east/checked.h"

#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ */
/*  ByteBuffer                                                         */
/* ------------------------------------------------------------------ */

/* A buffer whose grow fails has failed for good, and says so by its
 * capacity: 0, which no live buffer has (one is born with at least a byte).
 * Every later write then finds no room, as the one capacity test each write
 * makes already asks, and comes here to be refused — so a failed buffer costs
 * the writes nothing more. Its bytes and length are kept as they were, so a
 * caller that goes back over what it wrote stays within them. */

ByteBuffer *byte_buffer_new(size_t initial_cap)
{
    ByteBuffer *buf = malloc(sizeof(ByteBuffer));
    if (!buf) return NULL;

    if (initial_cap == 0) initial_cap = 256;

    buf->data = malloc(initial_cap);
    if (!buf->data) {
        free(buf);
        return NULL;
    }
    buf->len = 0;
    buf->cap = initial_cap;
    return buf;
}

void byte_buffer_free(ByteBuffer *buf)
{
    if (!buf) return;
    free(buf->data);
    free(buf);
}

bool byte_buffer_failed(const ByteBuffer *buf)
{
    return buf->cap == 0;
}

void byte_buffer_fail(ByteBuffer *buf)
{
    buf->cap = 0;
}

/* Room for `needed` more bytes: false, the buffer failed, when it has failed
 * before, when the size cannot be represented, or when the memory cannot be
 * had. */
static bool byte_buffer_grow(ByteBuffer *buf, size_t needed)
{
    size_t required;
    if (buf->cap == 0 || !east_size_add(buf->len, needed, &required)) goto failed;
    if (required <= buf->cap) return true;

    /* Exponential growth: at least double, but at least required */
    size_t new_cap;
    if (!east_size_mul(buf->cap, 2, &new_cap)) new_cap = required;
    if (new_cap < required) new_cap = required;

    /* Cap growth at +1GB per resize */
    size_t max_growth;
    if (east_size_add(buf->cap, (size_t)1024 * 1024 * 1024, &max_growth) && new_cap > max_growth &&
        max_growth >= required) {
        new_cap = max_growth;
    }

    uint8_t *new_data = realloc(buf->data, new_cap);
    if (!new_data) goto failed;
    buf->data = new_data;
    buf->cap = new_cap;
    return true;
failed:
    buf->cap = 0;
    return false;
}

void byte_buffer_write_u8(ByteBuffer *buf, uint8_t val)
{
    if (buf->len >= buf->cap && !byte_buffer_grow(buf, 1)) return;
    buf->data[buf->len++] = val;
}

void byte_buffer_write_bytes(ByteBuffer *buf, const uint8_t *data, size_t len)
{
    if (len == 0) return;
    /* A sum, never a difference: a failed buffer's length is past its
     * capacity of 0. A sum that wraps is no room, the carry tested with the
     * add itself. */
    size_t end;
    if ((!east_size_add(buf->len, len, &end) || end > buf->cap) && !byte_buffer_grow(buf, len))
        return;
    memcpy(buf->data + buf->len, data, len);
    buf->len += len;
}

/* ------------------------------------------------------------------ */
/*  Varint encoding (unsigned LEB128)                                  */
/* ------------------------------------------------------------------ */

void write_varint(ByteBuffer *buf, uint64_t val)
{
    while (val >= 0x80) {
        byte_buffer_write_u8(buf, (uint8_t)((val & 0x7F) | 0x80));
        val >>= 7;
    }
    byte_buffer_write_u8(buf, (uint8_t)(val & 0x7F));
}

/* The varint at data[*offset]. Its tenth byte holds the value's top bit and
 * ends it: one that goes on is refused, as is one holding more than that bit
 * unless `wide_last` — the zig-zag reader's, which takes the top bit and lets
 * the rest go, as it always has. */
static inline bool varint_read(const uint8_t *data, size_t len, size_t *offset, uint64_t *out,
                               bool wide_last)
{
    uint64_t result = 0;
    int shift = 0;
    size_t pos = *offset;

    for (;;) {
        if (pos >= len) goto refused; /* Truncated: buffer ends mid-varint */
        uint8_t byte = data[pos++];
        result |= (uint64_t)(byte & 0x7F) << shift;
        if ((byte & 0x80) == 0) break;
        shift += 7;
        if (shift == 63) {
            if (pos >= len) goto refused;
            byte = data[pos++];
            if ((byte & 0x80) != 0 || (!wide_last && byte > 1)) goto refused;
            result |= (uint64_t)(byte & 1) << 63;
            break;
        }
    }

    *offset = pos;
    *out = result;
    return true;
refused:
    *out = 0;
    *offset = len;
    return false;
}

bool read_varint_checked(const uint8_t *data, size_t len, size_t *offset, uint64_t *out)
{
    return varint_read(data, len, offset, out, false);
}

/* ------------------------------------------------------------------ */
/*  Zigzag encoding (signed -> unsigned mapping)                       */
/*                                                                     */
/*  Maps: 0->0, -1->1, 1->2, -2->3, 2->4, ...                       */
/*  Formula: encode = (n << 1) ^ (n >> 63)                            */
/*  Formula: decode = (n >> 1) ^ -(n & 1)                             */
/* ------------------------------------------------------------------ */

void write_zigzag(ByteBuffer *buf, int64_t val)
{
    /* On the unsigned type: the sign, spread over every bit, as 0 or all
     * ones */
    uint64_t u = (uint64_t)val;
    write_varint(buf, (u << 1) ^ (0 - (u >> 63)));
}

bool read_zigzag_checked(const uint8_t *data, size_t len, size_t *offset, int64_t *out)
{
    uint64_t raw;
    if (!varint_read(data, len, offset, &raw, true)) {
        *out = 0;
        return false;
    }
    /* Decode zigzag: (raw >> 1) ^ -(raw & 1) */
    *out = (int64_t)((raw >> 1) ^ (~(raw & 1) + 1));
    return true;
}

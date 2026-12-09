#ifndef EAST_BINARY_UTILS_H
#define EAST_BINARY_UTILS_H

#include "east/serialization.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* Whether a write to `buf` was refused for want of memory — a grow that
 * failed, or a size that cannot be represented. A failed buffer takes no
 * more bytes and stays failed; what it holds is the bytes written before,
 * and is no whole encoding. An encoder that finishes a buffer asks once, and
 * fails its encode if so. */
bool byte_buffer_failed(const ByteBuffer *buf);

/* Fails `buf` as a write it cannot take does. A section built in a buffer of
 * its own that could not be had, or could not grow, fails the buffer it was
 * to be copied into, so the encoder that finishes that buffer fails rather
 * than write the encoding without the section. */
void byte_buffer_fail(ByteBuffer *buf);

void write_varint(ByteBuffer *buf, uint64_t val);
void write_zigzag(ByteBuffer *buf, int64_t val);

/* Bounds-checked reads: decode at most up to `len`. On success, store the
 * decoded value in *out, advance *offset, and return true. On truncation
 * (buffer ends mid-varint) store 0, clamp *offset to len, and return false
 * so every subsequent read also fails. A varint that runs past its tenth
 * byte is refused the same way, as TypeScript's readers refuse it; and
 * read_varint_checked refuses one whose tenth byte holds more than the
 * value's top bit, a value no 64 bits hold, as TypeScript's readVarint does
 * (read_zigzag_checked takes that bit and lets the rest go, as it always
 * has). Input bytes are untrusted. */
bool read_varint_checked(const uint8_t *data, size_t len, size_t *offset, uint64_t *out);
bool read_zigzag_checked(const uint8_t *data, size_t len, size_t *offset, int64_t *out);

#endif

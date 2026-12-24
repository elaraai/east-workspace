/*
 * A String's text by its code points: how many, where each stands, and one
 * read or written. Private to east-c.
 */
#ifndef EAST_UTF8_H
#define EAST_UTF8_H

#include <stddef.h>
#include <stdint.h>

/* Return the byte length of a UTF-8 character starting at *p. */
static inline size_t utf8_char_len(const unsigned char *p)
{
    if (*p < 0x80) return 1;
    if ((*p & 0xE0) == 0xC0) return 2;
    if ((*p & 0xF0) == 0xE0) return 3;
    if ((*p & 0xF8) == 0xF0) return 4;
    return 1; /* invalid byte — advance 1 */
}

/* utf8_char_len of the character at p in a string ending at `end` (p <
 * end). A string's bytes can be anything, so a sequence its lead byte says
 * is longer than what is left is cut short by the end: it is one invalid
 * byte, as a byte that starts no sequence is. An ASCII byte is answered
 * before the bound is looked at. */
static inline size_t utf8_char_len_in(const unsigned char *p, const unsigned char *end)
{
    if (*p < 0x80) return 1;
    size_t cl = utf8_char_len(p);
    return cl <= (size_t)(end - p) ? cl : 1;
}

/* Count the number of Unicode codepoints in a UTF-8 string. */
static inline size_t utf8_codepoint_count(const char *s, size_t byte_len)
{
    size_t count = 0;
    const unsigned char *p = (const unsigned char *)s;
    const unsigned char *end = p + byte_len;
    while (p < end) {
        p += utf8_char_len_in(p, end);
        count++;
    }
    return count;
}

/* Convert a codepoint index to a byte offset, never past byte_len.
 * Returns byte_len if cp_index >= total codepoints. */
static inline size_t utf8_cp_to_byte(const char *s, size_t byte_len, size_t cp_index)
{
    const unsigned char *p = (const unsigned char *)s;
    const unsigned char *end = p + byte_len;
    size_t cp = 0;
    while (p < end && cp < cp_index) {
        p += utf8_char_len_in(p, end);
        cp++;
    }
    return (size_t)(p - (const unsigned char *)s);
}

/* Convert a byte offset (at most byte_len) to a codepoint index. */
static inline size_t utf8_byte_to_cp(const char *s, size_t byte_len, size_t byte_offset)
{
    const unsigned char *p = (const unsigned char *)s;
    const unsigned char *end = p + byte_len;
    const unsigned char *target = p + byte_offset;
    size_t cp = 0;
    while (p < target) {
        p += utf8_char_len_in(p, end);
        cp++;
    }
    return cp;
}

/* Decode one UTF-8 codepoint of a string ending at `end` (p < end), returning
 * the codepoint and setting *advance. A sequence cut short by the end is one
 * invalid byte, U+FFFD, as a byte that starts no sequence is. */
static inline uint32_t utf8_decode_cp(const unsigned char *p, const unsigned char *end,
                                      size_t *advance)
{
    if (*p < 0x80) {
        *advance = 1;
        return *p;
    }
    if (utf8_char_len(p) > (size_t)(end - p)) {
        *advance = 1;
        return 0xFFFD;
    }
    if ((*p & 0xE0) == 0xC0) {
        *advance = 2;
        return ((uint32_t)(p[0] & 0x1F) << 6) | (p[1] & 0x3F);
    }
    if ((*p & 0xF0) == 0xE0) {
        *advance = 3;
        return ((uint32_t)(p[0] & 0x0F) << 12) | ((uint32_t)(p[1] & 0x3F) << 6) | (p[2] & 0x3F);
    }
    if ((*p & 0xF8) == 0xF0) {
        *advance = 4;
        return ((uint32_t)(p[0] & 0x07) << 18) | ((uint32_t)(p[1] & 0x3F) << 12) |
               ((uint32_t)(p[2] & 0x3F) << 6) | (p[3] & 0x3F);
    }
    *advance = 1;
    return 0xFFFD;
}

/* Encode one codepoint as UTF-8, return bytes written. */
static inline size_t utf8_encode_cp(uint32_t cp, char *buf)
{
    if (cp < 0x80) {
        buf[0] = (char)cp;
        return 1;
    }
    if (cp < 0x800) {
        buf[0] = (char)(0xC0 | (cp >> 6));
        buf[1] = (char)(0x80 | (cp & 0x3F));
        return 2;
    }
    if (cp < 0x10000) {
        buf[0] = (char)(0xE0 | (cp >> 12));
        buf[1] = (char)(0x80 | ((cp >> 6) & 0x3F));
        buf[2] = (char)(0x80 | (cp & 0x3F));
        return 3;
    }
    buf[0] = (char)(0xF0 | (cp >> 18));
    buf[1] = (char)(0x80 | ((cp >> 12) & 0x3F));
    buf[2] = (char)(0x80 | ((cp >> 6) & 0x3F));
    buf[3] = (char)(0x80 | (cp & 0x3F));
    return 4;
}

/* The bytes of the well-formed character at the start of the `len` at `s`; 0
 * when they start with none: a byte that starts no sequence, one cut short, a
 * longer spelling than need be, half a character, or one past U+10FFFF. */
static inline size_t utf8_valid_len(const char *s, size_t len)
{
    if (len == 0) return 0;
    const unsigned char *u = (const unsigned char *)s;
    if (u[0] < 0x80) return 1;
    size_t n = utf8_char_len(u);
    if (n == 1 || n > len) return 0;
    for (size_t i = 1; i < n; i++)
        if ((u[i] & 0xC0) != 0x80) return 0;
    size_t advance;
    uint32_t cp = utf8_decode_cp(u, u + len, &advance);
    if (cp < (n == 2 ? 0x80u : n == 3 ? 0x800u : 0x10000u)) return 0;
    return cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF) ? 0 : n;
}

#endif /* EAST_UTF8_H */

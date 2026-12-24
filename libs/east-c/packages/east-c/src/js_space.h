/*
 * White space as JavaScript has it: WhiteSpace and LineTerminator, what `\s`
 * matches and trim removes. One definition for String.trim and for the East
 * text parser, both held to TypeScript's; isspace is ASCII only and asks the
 * host's locale. Private to east-c.
 */
#ifndef EAST_JS_SPACE_H
#define EAST_JS_SPACE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

static inline bool js_whitespace(uint32_t cp)
{
    if (cp <= 0x20) return cp == 0x20 || (cp >= 0x09 && cp <= 0x0D);
    return cp == 0xA0 || cp == 0x1680 || (cp >= 0x2000 && cp <= 0x200A) || cp == 0x2028 ||
           cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF;
}

/* The bytes of the white space character at the start of the `len` bytes of
 * UTF-8 at `s`, or 0 when they start with none. */
static inline size_t js_space_len(const char *s, size_t len)
{
    if (len == 0) return 0;
    const unsigned char *u = (const unsigned char *)s;
    if (u[0] < 0x80) return js_whitespace(u[0]) ? 1 : 0;
    if ((u[0] & 0xE0) == 0xC0 && len >= 2 && (u[1] & 0xC0) == 0x80)
        return js_whitespace((uint32_t)(u[0] & 0x1F) << 6 | (u[1] & 0x3F)) ? 2 : 0;
    if ((u[0] & 0xF0) == 0xE0 && len >= 3 && (u[1] & 0xC0) == 0x80 && (u[2] & 0xC0) == 0x80)
        return js_whitespace((uint32_t)(u[0] & 0x0F) << 12 | (uint32_t)(u[1] & 0x3F) << 6 |
                             (u[2] & 0x3F))
                   ? 3
                   : 0;
    return 0;
}

#endif /* EAST_JS_SPACE_H */

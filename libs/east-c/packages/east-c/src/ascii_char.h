/*
 * What a character of East text is: a digit, or part of a word - an ASCII
 * letter, a digit or `_`, as TypeScript's patterns have it. The C library's
 * isalnum and its like ask the host's locale, and python sets one for a whole
 * process: under a code page of one byte a character, the bytes of a
 * character past ASCII are letters to them. Private to east-c.
 */
#ifndef EAST_ASCII_CHAR_H
#define EAST_ASCII_CHAR_H

#include <stdbool.h>

static inline bool ascii_digit(char c)
{
    return c >= '0' && c <= '9';
}

/* What a word may start with */
static inline bool ascii_word_start(char c)
{
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
}

static inline bool ascii_word(char c)
{
    return ascii_word_start(c) || ascii_digit(c);
}

#endif /* EAST_ASCII_CHAR_H */

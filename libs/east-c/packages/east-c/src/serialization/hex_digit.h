/*
 * A hex digit's value, as the text decoders read one: a Blob's bytes in East
 * text and in JSON, and a JSON \u escape. Private to east-c.
 */
#ifndef EAST_HEX_DIGIT_H
#define EAST_HEX_DIGIT_H

/* A hex digit's value, either case; -1 for any other character. */
static inline int east_hex_digit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

#endif /* EAST_HEX_DIGIT_H */

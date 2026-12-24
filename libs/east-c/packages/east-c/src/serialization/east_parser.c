/*
 * Parser for East text format.
 *
 * Type-directed parser: the target type guides how text is parsed.
 * Includes its own Token2 tokenizer.
 *
 * east_parse_value(text, type) -> EastValue*
 * east_parse_type(text) -> EastType*
 *
 * Text is untrusted: every allocation is checked, and one that fails fails
 * the parse; nesting is held to EAST_TEXT_MAX_DEPTH (nesting.h), so no text
 * can exhaust the C stack; and a back-reference resolves only to a container
 * the parse still holds a reference to.
 */

#include "east/checked.h"
#include "east/serialization.h"
#include "east/types.h"
#include "east/values.h"
#include "../js_space.h"
#include "east_text.h"
#include "hex_digit.h"
#include "nesting.h"
#include "value_kind.h"

#include <ctype.h>
#include <errno.h>
#include <limits.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ================================================================== */
/*  Token types                                                        */
/* ================================================================== */

typedef enum {
    TOK_STRING,
    TOK_INTEGER,
    TOK_FLOAT,
    TOK_TRUE,
    TOK_FALSE,
    TOK_NULL_TOK,
    TOK_DOT,
    TOK_COLON,
    TOK_COMMA,
    TOK_LBRACKET,
    TOK_RBRACKET,
    TOK_LBRACE,
    TOK_RBRACE,
    TOK_LPAREN,
    TOK_RPAREN,
    TOK_EQUALS,
    TOK_AMPERSAND,
    TOK_PIPE,
    TOK_HEX,
    TOK_DATETIME_LIT,
    TOK_IDENTIFIER,
    TOK_VARIANT_TAG,
    TOK_BACKREF,
    TOK_EOF_TOK,
    TOK_ERROR,
} EastTokenType2; /* suffix to avoid conflict when compiled together */

typedef struct {
    EastTokenType2 type;
    /* The token's own text, freed with it; for a TOK_ERROR the message it
     * carries — a constant, never freed — or NULL for a positional error */
    char *text;
    size_t text_len;
    union {
        int64_t int_val;  /* TOK_INTEGER */
        double float_val; /* TOK_FLOAT */
        size_t error_at;  /* TOK_ERROR with a message: the byte its error is found at */
    };
    /* Where the token starts, as TypeScript names the input it meets there —
     * an error's too, whose own message is placed at error_at */
    size_t line;
    size_t column;
} Token2;

typedef struct {
    Token2 *tokens;
    size_t count;
    size_t cap;
    bool failed; /* out of memory: the text is not read whole */
} TokenArr2;

typedef struct {
    TokenArr2 ta;
    size_t pos;
} TokStream2;

/* ================================================================== */
/*  Inline tokenizer (self-contained for this compilation unit)        */
/* ================================================================== */

static TokenArr2 ta2_new(void)
{
    TokenArr2 ta;
    ta.tokens = east_alloc_array(64, sizeof(Token2));
    ta.cap = ta.tokens ? 64 : 0;
    ta.count = 0;
    ta.failed = !ta.tokens;
    return ta;
}

/* Appends a token, which the array owns from here. Out of memory, the token
 * is freed and the array marked failed, as it is for good. */
static void ta2_push(TokenArr2 *ta, Token2 tok)
{
    if (ta->count == ta->cap) {
        void *grown = ta->tokens;
        if (ta->failed || !east_grow(&grown, &ta->cap, ta->count + 1, sizeof(Token2))) {
            if (tok.type != TOK_ERROR) free(tok.text);
            ta->failed = true;
            return;
        }
        ta->tokens = grown;
    }
    ta->tokens[ta->count++] = tok;
}

static void ta2_free(TokenArr2 *ta)
{
    for (size_t i = 0; i < ta->count; i++) {
        if (ta->tokens[i].type != TOK_ERROR) free(ta->tokens[i].text);
    }
    free(ta->tokens);
}

/* A token's text as it is read: a growing buffer that always has room for a
 * terminator after what it holds. A buffer that cannot grow marks the
 * tokenizer failed, and takes nothing more. */
typedef struct {
    char *data;
    size_t len;
    size_t cap;
} TBuf;

static inline void tb_init(TBuf *b, bool *failed)
{
    b->data = *failed ? NULL : malloc(64);
    b->len = 0;
    b->cap = b->data ? 64 : 0;
    if (!b->data) *failed = true;
}

/* Grown through locals, so the buffer's own address never leaves the
 * tokenizer and what it holds stays in registers as each byte is put */
static inline void tb_put(TBuf *b, char c, bool *failed)
{
    if (b->len + 1 >= b->cap) {
        void *grown = b->data;
        size_t cap = b->cap;
        if (*failed || !grown || !east_grow(&grown, &cap, b->len + 2, 1)) {
            *failed = true;
            return;
        }
        b->data = grown;
        b->cap = cap;
    }
    b->data[b->len++] = c;
}

/* The text read, terminated, for a token to own; NULL — the buffer freed —
 * when the tokenizer has failed. */
static inline char *tb_take(TBuf *b, bool failed)
{
    if (failed || !b->data) {
        free(b->data);
        b->data = NULL;
        return NULL;
    }
    b->data[b->len] = '\0';
    return b->data;
}

/* The columns a byte of the text moves on: a column is a UTF-16 unit, as
 * JavaScript counts a string's, so a character's first byte is one, or two for
 * a character past U+FFFF, and the bytes after it are none. */
static inline size_t byte_columns(char c)
{
    unsigned char b = (unsigned char)c;
    if (b < 0x80) return 1;
    return b < 0xC0 ? 0 : b < 0xF0 ? 1 : 2;
}

/* Scans the quoted identifier whose opening backtick is at text[*pos], keeping
 * *line and *col: `\\` and `\`` are its escapes, and every other character
 * stands for itself, as the TypeScript parser reads one. Read whole, it is a
 * token of `kind` at (start_line, start_col), holding the identifier; an
 * escape the grammar has no meaning for, or a missing closing backtick, is a
 * TOK_ERROR there saying which, its error at the byte it was found at. */
static Token2 scan_quoted_identifier(const char *text, size_t len, size_t *pos, size_t *line,
                                     size_t *col, size_t start_line, size_t start_col,
                                     EastTokenType2 kind, bool *failed)
{
#define QADV()                                                                                     \
    do {                                                                                           \
        if (text[*pos] == '\n') {                                                                  \
            (*line)++;                                                                             \
            *col = 1;                                                                              \
        } else {                                                                                   \
            *col += byte_columns(text[*pos]);                                                      \
        }                                                                                          \
        (*pos)++;                                                                                  \
    } while (0)

    Token2 t = {0};
    TBuf buf;
    tb_init(&buf, failed);
    const char *refusal = NULL;
    QADV(); /* the opening backtick */
    for (;;) {
        if (*pos >= len) {
            refusal = "unterminated identifier (missing closing `)";
            break;
        }
        char c = text[*pos];
        if (c == '`') {
            QADV();
            break;
        }
        if (c == '\\') {
            QADV();
            if (*pos >= len) {
                refusal = "unterminated identifier (missing closing `)";
                break;
            }
            c = text[*pos];
            if (c != '\\' && c != '`') {
                refusal = "unexpected escape sequence in identifier";
                break;
            }
        }
        tb_put(&buf, c, failed);
        QADV();
    }
#undef QADV

    if (refusal) {
        free(buf.data);
        t.type = TOK_ERROR;
        t.text = (char *)refusal;
        t.error_at = *pos;
        t.line = start_line;
        t.column = start_col;
        return t;
    }
    t.type = kind;
    t.text_len = buf.len;
    t.text = tb_take(&buf, *failed);
    t.line = start_line;
    t.column = start_col;
    return t;
}

/* The position after the string or quoted name opening at text[pos]: its
 * closing quote is the first no `\` escapes, and with none it runs to the end
 * of the text. */
static size_t skip_quoted(const char *text, size_t len, size_t pos)
{
    char quote = text[pos++];
    while (pos < len) {
        if (text[pos] == '\\')
            pos += 2;
        else if (text[pos] == quote)
            return pos + 1;
        else
            pos++;
    }
    return len;
}

/* Where a back-reference's path ends, from text[pos]: the run of components a
 * printer writes - `.` and a field or case name, bare or quoted in backticks,
 * and a bracketed array index, Dict key or a Ref's `[]`. A quoted name, and a
 * string or quoted name in a key, is taken whole, so a `.` or `]` in one does
 * not end the path; as the TypeScript parser scans one. */
static size_t scan_reference_path(const char *text, size_t len, size_t pos)
{
    while (pos < len) {
        char c = text[pos];
        if (c == '.') {
            pos++;
            if (pos < len && text[pos] == '`') {
                pos = skip_quoted(text, len, pos);
            } else {
                while (pos < len && (isalnum((unsigned char)text[pos]) || text[pos] == '_'))
                    pos++;
            }
        } else if (c == '[') {
            pos++;
            size_t depth = 1;
            while (pos < len && depth > 0) {
                char k = text[pos];
                if (k == '"' || k == '`') {
                    pos = skip_quoted(text, len, pos);
                    continue;
                }
                if (k == '[')
                    depth++;
                else if (k == ']')
                    depth--;
                pos++;
            }
        } else {
            break;
        }
    }
    return pos > len ? len : pos;
}

/* The digits of the year at the start of a DateTime, after its sign when it
 * has one: six when a sign is before six, and otherwise four. */
static size_t year_digits(const char *s, size_t n)
{
    if (n < 7 || (s[0] != '+' && s[0] != '-')) return 4;
    for (size_t i = 1; i < 7; i++)
        if (!isdigit((unsigned char)s[i])) return 4;
    return 6;
}

/* The length of the DateTime at the start of `s` (`n` bytes) as TypeScript's
 * parser matches one, or 0 when it holds none:
 * /^(?:[+-]\d{6}|-?\d{4})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?/ */
static size_t datetime_match(const char *s, size_t n)
{
    const char *shape = "dddddd-dd-ddTdd:dd:dd";
    size_t i = 0;
    if (year_digits(s, n) == 6) {
        i = 1;
    } else {
        shape += 2;
        if (i < n && s[i] == '-') i++;
    }
    for (size_t k = 0; shape[k]; k++, i++) {
        if (i >= n) return 0;
        if (shape[k] == 'd' ? !isdigit((unsigned char)s[i]) : s[i] != shape[k]) return 0;
    }
    if (i + 1 < n && s[i] == '.' && isdigit((unsigned char)s[i + 1])) {
        i++;
        for (size_t k = 0; k < 3 && i < n && isdigit((unsigned char)s[i]); k++)
            i++;
    }
    return i;
}

/* A token with no text */
static void push_simple(TokenArr2 *ta, EastTokenType2 type, size_t line, size_t column)
{
    Token2 t = {0};
    t.type = type;
    t.line = line;
    t.column = column;
    ta2_push(ta, t);
}

/* Simplified re-implementation of tokenizer for parser self-containment.
 * Reads `len` bytes, a NUL among them standing for itself in a string. Out of
 * memory, it stops, the array marked failed. */
static TokenArr2 tokenize2(const char *text, size_t len)
{
    TokenArr2 result = ta2_new();
    size_t pos = 0;
    size_t line = 1, col = 1;

#define ADV2()                                                                                     \
    do {                                                                                           \
        if (pos < len) {                                                                           \
            if (text[pos] == '\n') {                                                               \
                line++;                                                                            \
                col = 1;                                                                           \
            } else {                                                                               \
                col += byte_columns(text[pos]);                                                    \
            }                                                                                      \
            pos++;                                                                                 \
        }                                                                                          \
    } while (0)

#define CUR2() (pos < len ? text[pos] : '\0')
#define PEEK2(off) ((pos + (off)) < len ? text[pos + (off)] : '\0')

    for (;;) {
        for (;;) {
            size_t space = js_space_len(text + pos, len - pos);
            if (space == 0) break;
            while (space-- > 0)
                ADV2();
        }

        if (pos >= len) {
            push_simple(&result, TOK_EOF_TOK, line, col);
            break;
        }

        char c = CUR2();
        size_t sl = line, sc = col, sp = pos;

        if (c == '[') {
            ADV2();
            push_simple(&result, TOK_LBRACKET, sl, sc);
        } else if (c == ']') {
            ADV2();
            push_simple(&result, TOK_RBRACKET, sl, sc);
        } else if (c == '{') {
            ADV2();
            push_simple(&result, TOK_LBRACE, sl, sc);
        } else if (c == '}') {
            ADV2();
            push_simple(&result, TOK_RBRACE, sl, sc);
        } else if (c == '(') {
            ADV2();
            push_simple(&result, TOK_LPAREN, sl, sc);
        } else if (c == ')') {
            ADV2();
            push_simple(&result, TOK_RPAREN, sl, sc);
        } else if (c == ',') {
            ADV2();
            push_simple(&result, TOK_COMMA, sl, sc);
        } else if (c == ':') {
            ADV2();
            push_simple(&result, TOK_COLON, sl, sc);
        } else if (c == '=') {
            ADV2();
            push_simple(&result, TOK_EQUALS, sl, sc);
        } else if (c == '&') {
            ADV2();
            push_simple(&result, TOK_AMPERSAND, sl, sc);
        } else if (c == '|') {
            ADV2();
            push_simple(&result, TOK_PIPE, sl, sc);
        }

        /* Variant tag .Identifier */
        else if (c == '.') {
            ADV2();
            char next = CUR2();
            if (isalpha((unsigned char)next) || next == '_') {
                TBuf buf;
                tb_init(&buf, &result.failed);
                while (pos < len && (isalnum((unsigned char)CUR2()) || CUR2() == '_')) {
                    tb_put(&buf, CUR2(), &result.failed);
                    ADV2();
                }
                Token2 t = {0};
                t.type = TOK_VARIANT_TAG;
                t.text_len = buf.len;
                t.text = tb_take(&buf, result.failed);
                t.line = sl;
                t.column = sc;
                if (t.text) ta2_push(&result, t);
            } else if (next == '`') {
                /* A case name that is no plain identifier, quoted as one */
                Token2 t = scan_quoted_identifier(text, len, &pos, &line, &col, sl, sc,
                                                  TOK_VARIANT_TAG, &result.failed);
                if (!result.failed) ta2_push(&result, t);
            } else {
                push_simple(&result, TOK_DOT, sl, sc);
            }
        }

        /* String: double-quoted, as the grammar has it - a `'` is no quote,
         * and is refused below as any character the grammar has no use for */
        else if (c == '"') {
            ADV2();
            TBuf buf;
            tb_init(&buf, &result.failed);
            /* The first error is the string's, as TypeScript stops at it; the
             * scan goes on to the closing quote, taking nothing more */
            const char *err_msg = NULL;
            size_t err_at = 0;
            bool terminated = false;
            while (pos < len && !result.failed) {
                char cc = CUR2();
                if (cc == '"') {
                    ADV2();
                    terminated = true;
                    break;
                }
                if (cc == '\\') {
                    ADV2();
                    if (pos >= len) {
                        /* Unterminated at end */
                        if (!err_msg) {
                            err_msg = "unterminated string (missing closing quote)";
                            err_at = pos;
                        }
                        break;
                    }
                    size_t esc_at = pos;
                    char esc = CUR2();
                    ADV2();
                    if (esc == '\\' || esc == '"') {
                        if (!err_msg) tb_put(&buf, esc, &result.failed);
                    } else if (!err_msg) {
                        /* An escape the grammar has no meaning for, at the
                         * character after its backslash */
                        err_msg = "unexpected escape sequence in string";
                        err_at = esc_at;
                    }
                } else {
                    if (!err_msg) tb_put(&buf, cc, &result.failed);
                    ADV2();
                }
            }
            if (!terminated && !err_msg) {
                err_msg = "unterminated string (missing closing quote)";
                err_at = pos;
            }
            if (err_msg) {
                /* The string is refused where its error was found */
                free(buf.data);
                Token2 te = {0};
                te.type = TOK_ERROR;
                te.text = (char *)err_msg;
                te.error_at = err_at;
                te.line = sl;
                te.column = sc;
                ta2_push(&result, te);
            } else {
                Token2 t = {0};
                t.type = TOK_STRING;
                t.text_len = buf.len;
                t.text = tb_take(&buf, result.failed);
                t.line = sl;
                t.column = sc;
                if (t.text) ta2_push(&result, t);
            }
        }

        /* Blob 0x... */
        else if (c == '0' && PEEK2(1) == 'x') {
            ADV2();
            ADV2();
            TBuf buf;
            tb_init(&buf, &result.failed);
            while (pos < len && isxdigit((unsigned char)CUR2())) {
                tb_put(&buf, CUR2(), &result.failed);
                ADV2();
            }
            Token2 t = {0};
            t.type = TOK_HEX;
            t.text_len = buf.len;
            t.text = tb_take(&buf, result.failed);
            t.line = sl;
            t.column = sc;
            if (t.text) ta2_push(&result, t);
        }

        /* Number or datetime. A leading '+' is a number start only when a
         * digit follows: the reference integer grammar accepts "+5" (the
         * float grammar rejects it - see the typed float branches). */
        else if (isdigit((unsigned char)c) ||
                 (c == '-' && (isdigit((unsigned char)PEEK2(1)) || PEEK2(1) == 'I')) ||
                 (c == '+' && isdigit((unsigned char)PEEK2(1)))) {
            /* Check -Infinity */
            if (c == '-' && pos + 9 <= len && memcmp(text + pos + 1, "Infinity", 8) == 0) {
                for (int i = 0; i < 9; i++)
                    ADV2();
                Token2 t = {0};
                t.type = TOK_FLOAT;
                t.float_val = -INFINITY;
                t.text = malloc(10);
                if (!t.text) {
                    result.failed = true;
                    break;
                }
                memcpy(t.text, "-Infinity", 10);
                t.text_len = 9;
                t.line = sl;
                t.column = sc;
                ta2_push(&result, t);
            } else {
                /* Collect number/datetime chars. A ':' is a datetime's alone:
                 * the two of its time of day (HH:MM:SS) and the one of an
                 * offset after it (+HH:MM). Any other ':' ends the token, as
                 * the one after a Dict key does, so "{-5:1}" and
                 * "{2024-01-01T00:00:00.000:1}" read back key and ':' apart,
                 * as the TS reference reads them. */
                TBuf buf;
                tb_init(&buf, &result.failed);
                bool has_t = false, has_offset = false;
                int colons = 0;
                while (pos < len) {
                    char cc = CUR2();
                    if (cc == ':') {
                        if (has_t && colons < (has_offset ? 3 : 2)) {
                            colons++;
                            tb_put(&buf, cc, &result.failed);
                            ADV2();
                        } else
                            break;
                    } else if (isdigit((unsigned char)cc) || cc == '+' || cc == '-' || cc == '.' ||
                               cc == 'T' || cc == 'Z' || cc == 'e' || cc == 'E') {
                        if (cc == 'T')
                            has_t = true;
                        else if (has_t && (cc == '+' || cc == '-'))
                            has_offset = true;
                        tb_put(&buf, cc, &result.failed);
                        ADV2();
                    } else
                        break;
                }
                if (result.failed) {
                    free(buf.data);
                    break;
                }
                Token2 t = {0};
                t.line = sl;
                t.column = sc;

                /* Check for backreference: a count of levels, digits alone,
                 * immediately followed by # */
                bool levels = buf.len > 0;
                for (size_t k = 0; k < buf.len && levels; k++)
                    levels = isdigit((unsigned char)buf.data[k]);
                if (pos < len && text[pos] == '#' && levels) {
                    /* The # and the path after it, which ends where
                     * scan_reference_path says */
                    size_t end = scan_reference_path(text, len, pos + 1);
                    while (pos < end) {
                        tb_put(&buf, CUR2(), &result.failed);
                        ADV2();
                    }
                    t.type = TOK_BACKREF;
                    t.text_len = buf.len;
                    t.text = tb_take(&buf, result.failed);
                    if (t.text) ta2_push(&result, t);
                } else if (has_t) {
                    /* A DateTime is what TypeScript's pattern matches; what
                     * the scan took past it is input after the value, a
                     * positional error where it starts */
                    size_t k = datetime_match(buf.data, buf.len);
                    bool junk = k > 0 && k < buf.len;
                    if (junk) buf.len = k;
                    t.type = TOK_DATETIME_LIT;
                    t.text_len = buf.len;
                    t.text = tb_take(&buf, false);
                    ta2_push(&result, t);
                    if (junk) push_simple(&result, TOK_ERROR, sl, sc + k);
                } else {
                    /* Strict number validation (#392). The fused scan above
                     * folds sign/exponent/datetime chars into one buffer, and
                     * strtod/strtoll silently parse a PREFIX of it - so
                     * "1.2.3" became 1.2, "598-" became 598, "0+4" became 0.
                     * Re-scan the buffer against the reference grammar
                     *   -? digits+ ('.' digits*)? ([eE] [+-]? digits+)?
                     * and emit the strict value token plus an error token for
                     * any remainder, so the typed parser / trailing-input
                     * check rejects it exactly like the TS reference parser.
                     */
                    const char *b = buf.data;
                    size_t blen = buf.len;
                    size_t k = 0;
                    bool is_float = false, num_digits = false, exp_error = false;
                    size_t exp_err_at = 0;
                    if (k < blen && (b[k] == '-' || b[k] == '+')) k++;
                    while (k < blen && isdigit((unsigned char)b[k])) {
                        num_digits = true;
                        k++;
                    }
                    if (num_digits) {
                        if (k < blen && b[k] == '.') {
                            is_float = true;
                            k++;
                            while (k < blen && isdigit((unsigned char)b[k]))
                                k++;
                        }
                        if (k < blen && (b[k] == 'e' || b[k] == 'E')) {
                            size_t j = k + 1;
                            if (j < blen && (b[j] == '+' || b[j] == '-')) j++;
                            if (j < blen && isdigit((unsigned char)b[j])) {
                                is_float = true;
                                k = j;
                                while (k < blen && isdigit((unsigned char)b[k]))
                                    k++;
                            } else {
                                /* Committed exponent with no digits: a
                                 * complete-message error, positioned after
                                 * the 'e' and optional sign (matches the TS
                                 * reference message and position). */
                                exp_error = true;
                                exp_err_at = j;
                            }
                        }
                    }
                    if (!num_digits || exp_error) {
                        t.type = TOK_ERROR;
                        if (exp_error) {
                            t.text = (char *)"expected digits in float exponent";
                            t.error_at = sp + exp_err_at;
                        }
                        /* !num_digits (e.g. a bare '-'): positional error at
                         * the token start; the typed parser formats it as
                         * "expected <type>, got '-'". */
                        free(buf.data);
                        ta2_push(&result, t);
                    } else {
                        /* A valid number followed by junk the fused scan
                         * swallowed: the value token takes the strict
                         * prefix, the remainder becomes a positional error
                         * token so "unexpected input after parsed value"
                         * points at it. */
                        bool junk = k < blen;
                        buf.len = k;
                        t.text = tb_take(&buf, false);
                        t.text_len = k;
                        if (is_float) {
                            t.type = TOK_FLOAT;
                            /* East text spells the point '.', whatever
                             * LC_NUMERIC the host has set: the C library's
                             * strtod would stop at it under a comma locale and
                             * hand back 1 for 1.5. */
                            t.float_val = east_strtod_c(t.text, NULL);
                        } else {
                            t.type = TOK_INTEGER;
                            t.int_val = strtoll(t.text, NULL, 10);
                        }
                        ta2_push(&result, t);
                        if (junk) push_simple(&result, TOK_ERROR, sl, sc + k);
                    }
                }
            }
        }

        /* Identifier/keyword */
        else if (isalpha((unsigned char)c) || c == '_' || c == '`') {
            if (c == '`') {
                Token2 t = scan_quoted_identifier(text, len, &pos, &line, &col, sl, sc,
                                                  TOK_IDENTIFIER, &result.failed);
                if (!result.failed) ta2_push(&result, t);
            } else {
                TBuf buf;
                tb_init(&buf, &result.failed);
                while (pos < len && (isalnum((unsigned char)CUR2()) || CUR2() == '_')) {
                    tb_put(&buf, CUR2(), &result.failed);
                    ADV2();
                }
                Token2 t = {0};
                t.text_len = buf.len;
                t.text = tb_take(&buf, result.failed);
                t.line = sl;
                t.column = sc;
                if (!t.text) break;

                if (strcmp(t.text, "null") == 0)
                    t.type = TOK_NULL_TOK;
                else if (strcmp(t.text, "true") == 0)
                    t.type = TOK_TRUE;
                else if (strcmp(t.text, "false") == 0)
                    t.type = TOK_FALSE;
                else if (strcmp(t.text, "NaN") == 0) {
                    t.type = TOK_FLOAT;
                    t.float_val = NAN;
                } else if (strcmp(t.text, "Infinity") == 0) {
                    t.type = TOK_FLOAT;
                    t.float_val = INFINITY;
                } else
                    t.type = TOK_IDENTIFIER;

                ta2_push(&result, t);
            }
        } else {
            /* Unrecognized character (#392): surface it instead of silently
             * skipping - a skipped '$' made "$5" parse as 5.0. The typed
             * parser reports it as "expected <type>, got '<c>'" (pe_got_token
             * reads the char at this position), and the trailing-input check
             * rejects it after a parsed value. */
            push_simple(&result, TOK_ERROR, sl, sc);
            ADV2();
        }
        /* Out of memory, the tokens stop here (tested after the token, where
         * it costs the loop nothing measurable) */
        if (result.failed) break;
    }

#undef ADV2
#undef CUR2
#undef PEEK2

    return result;
}

/* ================================================================== */
/*  Stream helpers                                                     */
/* ================================================================== */

/* The tokens of `len` bytes of text. The stream is read only when the
 * tokenizer did not fail, when it ends in its EOF token. */
static TokStream2 ts2_new(const char *text, size_t len)
{
    TokStream2 ts;
    ts.ta = tokenize2(text, len);
    ts.pos = 0;
    return ts;
}

static void ts2_free(TokStream2 *ts)
{
    ta2_free(&ts->ta);
}

static Token2 *ts2_cur(TokStream2 *ts)
{
    if (ts->pos >= ts->ta.count) return &ts->ta.tokens[ts->ta.count - 1];
    return &ts->ta.tokens[ts->pos];
}

/* The token after the current one: the last, EOF, when there is none */
static Token2 *ts2_peek(TokStream2 *ts)
{
    if (ts->pos + 1 >= ts->ta.count) return &ts->ta.tokens[ts->ta.count - 1];
    return &ts->ta.tokens[ts->pos + 1];
}

static Token2 *ts2_adv(TokStream2 *ts)
{
    Token2 *t = ts2_cur(ts);
    if (ts->pos < ts->ta.count - 1) ts->pos++;
    return t;
}

static bool ts2_match(TokStream2 *ts, EastTokenType2 type)
{
    if (ts2_cur(ts)->type == type) {
        ts2_adv(ts);
        return true;
    }
    return false;
}

/* Whether a token's text is `name`, all of it: a quoted identifier's may hold
 * a NUL, and one that does names nothing a C string does. */
static bool token_is(const Token2 *tok, const char *name)
{
    size_t n = strlen(name);
    return tok->text && tok->text_len == n && memcmp(tok->text, name, n) == 0;
}

/* ================================================================== */
/*  Parse context for alias / backreference tracking                   */
/* ================================================================== */

typedef struct {
    EastValue *value;   /* a reference held, so it outlives whatever drops it */
    EastType *type;     /* the type it was read as (the parse's own, borrowed) */
    EastPathNode *path; /* where it stands: a reference held; NULL the root */
} ParseRefEntry;

typedef struct {
    ParseRefEntry *refs;
    size_t ref_count;
    size_t ref_cap;
    EastPathNode *top; /* the current path's last step; NULL at the root */
} ParseContext;

/* Steps the current path down to `node`, made one step below it; false for
 * a node there was no memory for. */
static bool pctx_push(ParseContext *ctx, EastPathNode *node)
{
    if (!node) return false;
    ctx->top = node;
    return true;
}

static void pctx_pop(ParseContext *ctx)
{
    EastPathNode *node = ctx->top;
    ctx->top = node->parent;
    east_path_release(node);
}

/* Registers a container read as `type` at the current path, holding a
 * reference to it: a container a later Dict key replaces, and anything
 * registered inside it, is still there for a back-reference to name, as it is
 * in TypeScript's map of paths. False when out of memory. */
static bool pctx_register(ParseContext *ctx, EastValue *val, EastType *type)
{
    if (ctx->ref_count == ctx->ref_cap) {
        void *grown = ctx->refs;
        if (!east_grow(&grown, &ctx->ref_cap, ctx->ref_count + 1, sizeof(ParseRefEntry)))
            return false;
        ctx->refs = grown;
    }
    ParseRefEntry *e = &ctx->refs[ctx->ref_count++];
    e->value = val;
    east_value_retain(val);
    e->type = type;
    e->path = ctx->top;
    east_path_retain(ctx->top);
    return true;
}

static void pctx_free(ParseContext *ctx)
{
    for (size_t i = 0; i < ctx->ref_count; i++) {
        east_path_release(ctx->refs[i].path);
        east_value_release(ctx->refs[i].value);
    }
    free(ctx->refs);
    while (ctx->top)
        pctx_pop(ctx);
}

/* Whether the path ending at `node` is the path ending at `anchor` and then
 * the steps `rest` spells: its steps below `anchor`'s depth, laid end to end,
 * are `rest`, never split apart — so a quoted name or a key's text holding a
 * `.` or a `]` names what it named — and its steps above are `anchor`'s,
 * component for component. */
static bool path_names(const EastPathNode *node, const EastPathNode *anchor, const char *rest,
                       size_t rest_len)
{
    size_t base = anchor ? anchor->depth : 0;
    size_t at = rest_len; /* matched from the end back */
    while (node && node->depth > base) {
        if (node->len > at || memcmp(rest + at - node->len, node->text, node->len) != 0)
            return false;
        at -= node->len;
        node = node->parent;
    }
    if (at != 0 || (node ? node->depth : 0) != base) return false;
    /* A step both share holds everything above it */
    while (node != anchor) {
        if (!east_path_component_equal(node, anchor)) return false;
        node = node->parent;
        anchor = anchor->parent;
    }
    return true;
}

/* ================================================================== */
/*  Errors                                                             */
/* ================================================================== */

typedef struct {
    char *message; /* e.g. "expected null, got '1'" */
    /* The path, e.g. "[1].fieldname": its steps, each its own copy, the last
     * first, as a failure is carried out through the values around it — and
     * joined once, at the end */
    char **steps;
    size_t nsteps;
    size_t steps_cap;
    bool path_lost; /* a step could not be kept: no path is given */
    size_t line;
    size_t column;
} ParseErr;

static void pe_init(ParseErr *e)
{
    memset(e, 0, sizeof *e);
    e->line = 1;
    e->column = 1;
}

static void pe_free(ParseErr *e)
{
    free(e->message);
    for (size_t i = 0; i < e->nsteps; i++)
        free(e->steps[i]);
    free(e->steps);
    e->message = NULL;
    e->steps = NULL;
    e->nsteps = 0;
    e->steps_cap = 0;
    e->path_lost = false;
}

/* The failure `msg` (taken; NULL when there was no memory for it) at a
 * position, replacing whatever `e` held. Nothing when `e` is NULL — the
 * plain parse, which says no more than that it failed. */
static void pe_set(ParseErr *e, char *msg, size_t line, size_t col)
{
    if (!e) {
        free(msg);
        return;
    }
    pe_free(e);
    e->message = msg;
    e->line = line;
    e->column = col;
}

static void pe_setf(ParseErr *e, size_t line, size_t col, const char *fmt, ...)
    EAST_PRINTF_FMT(4, 5);

static void pe_setf(ParseErr *e, size_t line, size_t col, const char *fmt, ...)
{
    if (!e) return;
    va_list ap;
    va_start(ap, fmt);
    char *msg = east_vstrfmt(fmt, ap);
    va_end(ap);
    pe_set(e, msg, line, col);
}

/* A step that could not be kept: the failure is given with no path, never
 * one missing a step */
static void pe_lose_path(ParseErr *e)
{
    for (size_t i = 0; i < e->nsteps; i++)
        free(e->steps[i]);
    e->nsteps = 0;
    e->path_lost = true;
}

/* One step further out: `len` bytes of `step`, before the path so far */
static void pe_prepend_path(ParseErr *e, const char *step, size_t len)
{
    if (!e->message || e->path_lost) return;
    char *copy = malloc(len + 1);
    void *grown = e->steps;
    if (!copy || !east_grow(&grown, &e->steps_cap, e->nsteps + 1, sizeof(char *))) {
        free(copy);
        pe_lose_path(e);
        return;
    }
    e->steps = grown;
    memcpy(copy, step, len);
    copy[len] = '\0';
    e->steps[e->nsteps++] = copy;
}

/* The path, joined; NULL for none, or none that could be had */
static char *pe_path(const ParseErr *e)
{
    if (e->path_lost || e->nsteps == 0) return NULL;
    size_t total = 1;
    for (size_t i = 0; i < e->nsteps; i++)
        if (!east_size_add(total, strlen(e->steps[i]), &total)) return NULL;
    char *path = malloc(total);
    if (!path) return NULL;
    size_t at = 0;
    for (size_t i = e->nsteps; i-- > 0;) {
        size_t n = strlen(e->steps[i]);
        memcpy(path + at, e->steps[i], n);
        at += n;
    }
    path[at] = '\0';
    return path;
}

/* A child's failure, in `err`, made this value's: the step down to the child
 * before its path. Nothing for the plain parse, or a failure with nothing to
 * say. */
static void pe_step(ParseErr *err, const char *step, size_t len)
{
    if (err) pe_prepend_path(err, step, len);
}

/* pe_step with the step naming a field or case: `.` and the name as the text
 * spells it */
static void pe_step_name(ParseErr *err, const char *name)
{
    if (!err || !err->message) return;
    size_t len = east_text_name_len(name);
    char *step = malloc(len + 1);
    if (step) {
        east_text_name_write(step, name);
        pe_prepend_path(err, step, len);
        free(step);
    } else {
        pe_lose_path(err);
    }
}

/* Format "got" for a token into `out`: either 'c' for its first character,
 * all its bytes, or "end of input". `input` is the `len` bytes the tokens were read from,
 * looked at as far as the first NUL. */
static void pe_got_token(const Token2 *tok, const char *input, size_t len, char out[16])
{
    if (tok->type == TOK_EOF_TOK) {
        snprintf(out, 16, "end of input");
        return;
    }
    /* For single-char tokens, we know what they are */
    char c = '\0';
    switch (tok->type) {
    case TOK_LBRACKET:
        c = '[';
        break;
    case TOK_RBRACKET:
        c = ']';
        break;
    case TOK_LBRACE:
        c = '{';
        break;
    case TOK_RBRACE:
        c = '}';
        break;
    case TOK_LPAREN:
        c = '(';
        break;
    case TOK_RPAREN:
        c = ')';
        break;
    case TOK_COMMA:
        c = ',';
        break;
    case TOK_COLON:
        c = ':';
        break;
    case TOK_EQUALS:
        c = '=';
        break;
    case TOK_AMPERSAND:
        c = '&';
        break;
    case TOK_PIPE:
        c = '|';
        break;
    case TOK_DOT:
        c = '.';
        break;
    default:
        break;
    }
    if (c) {
        snprintf(out, 16, "'%c'", c);
        return;
    }
    /* For multi-char tokens, the first character from input text at the
     * token's position, found by scanning to its line and column */
    if (input) {
        size_t line = 1, col = 1;
        for (const char *p = input; p < input + len && *p; p++) {
            size_t columns = byte_columns(*p);
            if (columns > 0 && line == tok->line && col == tok->column) {
                int bytes = 1;
                while (bytes < 4 && p + bytes < input + len && byte_columns(p[bytes]) == 0)
                    bytes++;
                snprintf(out, 16, "'%.*s'", bytes, p);
                return;
            }
            if (*p == '\n') {
                line++;
                col = 1;
            } else {
                col += columns;
            }
        }
    }
    /* Fallback: use first char of token text */
    if (tok->type != TOK_ERROR && tok->text && tok->text[0]) {
        snprintf(out, 16, "'%c'", tok->text[0]);
        return;
    }
    snprintf(out, 16, "end of input");
}

/* "expected <what>, got <token>" at the token */
static void pe_expected(ParseErr *err, const char *what, const Token2 *tok, const char *input,
                        size_t len)
{
    if (!err) return;
    char got[16];
    pe_got_token(tok, input, len, got);
    pe_setf(err, tok->line, tok->column, "expected %s, got %s", what, got);
}

/* The line and column of byte `at` of the `len` bytes of `input`, counted as
 * the tokenizer counts them */
static void text_position(const char *input, size_t len, size_t at, size_t *line, size_t *col)
{
    *line = 1;
    *col = 1;
    for (size_t i = 0; i < at && i < len; i++) {
        if (input[i] == '\n') {
            (*line)++;
            *col = 1;
        } else {
            *col += byte_columns(input[i]);
        }
    }
}

/* ================================================================== */
/*  Public API: east_parse_value                                       */
/* ================================================================== */

/* The plain entry is the one parser, refusing what it refuses - an escape the
 * grammar has no meaning for, a field missing or out of order, trailing input
 * - and answering NULL without saying why: east_parse_value_len, below, says
 * why. */
EastValue *east_parse_value(const char *text, EastType *type)
{
    if (!text) return NULL;
    return east_parse_value_len(text, strlen(text), type, NULL);
}

/* ================================================================== */
/*  Error-enhanced parser                                              */
/* ================================================================== */

typedef struct {
    TokStream2 ts;
    ParseContext ctx;
    const char *input; /* the text, input_len bytes of it, NUL-terminated or not */
    size_t input_len;
    size_t depth; /* the values around the one being read */
} Parser;

/* A failure for want of memory, at the token */
static EastValue *parse_oom(ParseErr *err, const Token2 *tok)
{
    pe_setf(err, tok->line, tok->column, "out of memory");
    return NULL;
}

/* Whether a value of `type` may hold a container a back-reference names:
 * the path is kept down to such a value only, never to a scalar. */
static inline bool may_hold_container(const EastType *type)
{
    switch (type ? type->kind : EAST_TYPE_NEVER) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_DICT:
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT:
    case EAST_TYPE_REF:
    case EAST_TYPE_RECURSIVE:
        return true;
    default:
        return false;
    }
}

/* The bytes one element of a Vector or Matrix of `elem` takes; 0 for an
 * element type no Vector or Matrix has (Float, Integer and Boolean are all
 * there are, as TypeScript's VectorType and MatrixType say). */
static size_t tensor_elem_size(const EastType *elem)
{
    switch (elem ? elem->kind : EAST_TYPE_NEVER) {
    case EAST_TYPE_FLOAT:
        return sizeof(double);
    case EAST_TYPE_INTEGER:
        return sizeof(int64_t);
    case EAST_TYPE_BOOLEAN:
        return sizeof(bool);
    default:
        return 0;
    }
}

/* Whether a Vector or Matrix opens here: `word` and its `[` as one, nothing
 * between them, as TypeScript reads `vec[` and `mat[`. Passed over when so. */
static bool tensor_open(TokStream2 *ts, const char *word)
{
    const Token2 *tok = ts2_cur(ts);
    const Token2 *next = ts2_peek(ts);
    if (tok->type != TOK_IDENTIFIER || !token_is(tok, word) || next->type != TOK_LBRACKET ||
        next->line != tok->line || next->column != tok->column + strlen(word))
        return false;
    ts2_adv(ts);
    ts2_adv(ts);
    return true;
}

/* Stores scalar `elem` of `kind` as element `i` of a buffer */
static void tensor_store(void *data, size_t i, EastTypeKind kind, const EastValue *elem)
{
    if (kind == EAST_TYPE_FLOAT)
        ((double *)data)[i] = elem->data.float64;
    else if (kind == EAST_TYPE_INTEGER)
        ((int64_t *)data)[i] = elem->data.integer;
    else
        ((bool *)data)[i] = elem->data.boolean;
}

/* The value of `n` decimal digits */
static int dec_digits(const char *s, size_t n)
{
    int v = 0;
    for (size_t i = 0; i < n; i++)
        v = v * 10 + (s[i] - '0');
    return v;
}

/* Resolve a backreference token like "1#.a" or "2#[0]": the container
 * registered at the current path up its count of levels, then down its
 * components as written — the latest so registered, as TypeScript's map of
 * paths keeps the last set at a path. The container is one of `type`, the one
 * the text expects where the reference stands, as east_type_equal has it:
 * one of another type would be read as a value of the wrong type. A reference
 * to no container, or to one of another type, is refused, with the TypeScript
 * parser's message. */
static EastValue *pctx_resolve_backref(Parser *p, ParseErr *err, EastType *type)
{
    ParseContext *ctx = &p->ctx;
    Token2 *tok = ts2_adv(&p->ts);
    const char *ref_str = tok->text;
    const char *hash = ref_str ? memchr(ref_str, '#', tok->text_len) : NULL;
    if (!hash) return NULL;

    /* The count of levels, read no further than the current depth */
    size_t depth = ctx->top ? ctx->top->depth : 0;
    size_t up_levels = 0;
    for (const char *d = ref_str; d < hash; d++) {
        up_levels = up_levels * 10 + (size_t)(*d - '0');
        if (up_levels > depth) {
            /* The count as a number, as TypeScript's parseInt reads it */
            const char *digits = ref_str;
            while (digits + 1 < hash && *digits == '0')
                digits++;
            size_t ndigits = (size_t)(hash - digits);
            pe_setf(err, tok->line, tok->column,
                    "invalid reference %s: Invalid relative reference: going up %.*s levels from "
                    "depth %zu",
                    ref_str, (int)(ndigits > INT_MAX ? INT_MAX : ndigits), digits, depth);
            return NULL;
        }
    }
    size_t base = depth - up_levels;
    EastPathNode *anchor = ctx->top;
    while (anchor && anchor->depth > base)
        anchor = anchor->parent;
    const char *rest = hash + 1;
    size_t rest_len = tok->text_len - (size_t)(rest - ref_str);

    for (size_t i = ctx->ref_count; i-- > 0;) {
        ParseRefEntry *e = &ctx->refs[i];
        if (!path_names(e->path, anchor, rest, rest_len)) continue;
        if (!east_type_equal(e->type, type)) {
            pe_setf(err, tok->line, tok->column,
                    "invalid reference %s: it names a value of another type", ref_str);
            return NULL;
        }
        east_value_retain(e->value);
        return e->value;
    }

    pe_setf(err, tok->line, tok->column, "undefined reference %s", ref_str);
    return NULL;
}

static EastValue *parse_val_err(Parser *p, EastType *type, ParseErr *err);

/* A value one level below the one being read */
static inline EastValue *parse_child(Parser *p, EastType *type, ParseErr *err)
{
    p->depth++;
    EastValue *v = parse_val_err(p, type, err);
    p->depth--;
    return v;
}

/* "unknown variant case .x, expected one of: .a, .b": each name as the text
 * spells it, the type's cases in its own order, as TypeScript lists them */
static void pe_unknown_case(ParseErr *err, const Token2 *tok, const EastType *type)
{
    if (!err) return;
    size_t nc = type->data.variant.num_cases;
    size_t total = 64 + east_text_name_len(tok->text ? tok->text : "");
    char *msg = NULL;
    for (size_t i = 0; i < nc; i++)
        if (!east_size_add(total, east_text_name_len(type->data.variant.cases[i].name) + 2, &total))
            goto set;
    msg = malloc(total);
    if (msg) {
        size_t at = (size_t)snprintf(msg, total, "unknown variant case ");
        east_text_name_write(msg + at, tok->text ? tok->text : "");
        at += strlen(msg + at);
        at += (size_t)snprintf(msg + at, total - at, ", expected one of: ");
        for (size_t i = 0; i < nc; i++) {
            if (i > 0) {
                memcpy(msg + at, ", ", 3);
                at += 2;
            }
            east_text_name_write(msg + at, type->data.variant.cases[i].name);
            at += strlen(msg + at);
        }
    }
set:
    /* Position: column of the case name (after the dot) */
    pe_set(err, msg, tok->line, tok->column + 1);
}

/* "unknown field 'x', expected one of: a, b" */
static void pe_unknown_field(ParseErr *err, const Token2 *name_tok, const EastType *type)
{
    if (!err) return;
    size_t nf = type->data.struct_.num_fields;
    size_t total = 64 + strlen(name_tok->text);
    char *msg = NULL;
    for (size_t i = 0; i < nf; i++)
        if (!east_size_add(total, strlen(type->data.struct_.fields[i].name) + 2, &total)) goto set;
    msg = malloc(total);
    if (msg) {
        size_t at =
            (size_t)snprintf(msg, total, "unknown field '%s', expected one of: ", name_tok->text);
        for (size_t i = 0; i < nf; i++) {
            const char *name = type->data.struct_.fields[i].name;
            size_t n = strlen(name);
            if (i > 0) {
                memcpy(msg + at, ", ", 2);
                at += 2;
            }
            memcpy(msg + at, name, n);
            at += n;
        }
        msg[at] = '\0';
    }
set:
    pe_set(err, msg, name_tok->line, name_tok->column);
}

/* A Dict value's failure made the Dict's: the step `[`, its key's text as
 * every printer writes it, `]` */
static void pe_step_key(ParseErr *err, EastValue *key, EastType *key_type)
{
    if (!err || !err->message) return;
    size_t key_len = 0;
    char *key_text = east_print_value_len(key, key_type, &key_len);
    char *step = key_text ? malloc(key_len + 2) : NULL;
    if (step) {
        step[0] = '[';
        memcpy(step + 1, key_text, key_len);
        step[key_len + 1] = ']';
        pe_prepend_path(err, step, key_len + 2);
    } else {
        pe_lose_path(err);
    }
    free(step);
    free(key_text);
}

static EastValue *parse_val_err(Parser *p, EastType *type, ParseErr *err)
{
    /* A Recursive wrapper stands for its node, no level of its own */
    if (type && type->kind == EAST_TYPE_RECURSIVE) type = east_type_unwrap_recursive(type);
    if (!type) return NULL;
    TokStream2 *ts = &p->ts;
    ParseContext *ctx = &p->ctx;
    const char *input = p->input;
    size_t input_len = p->input_len;
    Token2 *tok = ts2_cur(ts);

    /* A tokenizer-diagnosed error that carries its own message (unterminated
     * string, bad escape, float exponent without digits) is authoritative -
     * report it verbatim where its error is. Positional error tokens (text ==
     * NULL, from unrecognized or trailing characters) fall through so each
     * type branch formats "expected <type>, got '<c>'". */
    if (tok->type == TOK_ERROR && tok->text) {
        if (err) {
            size_t line, col;
            text_position(input, input_len, tok->error_at, &line, &col);
            pe_setf(err, line, col, "%s", tok->text);
        }
        return NULL;
    }

    /* Nesting, as every text codec bounds it: a value at a level no reader
     * goes to is refused, never recursed into */
    if (p->depth >= EAST_TEXT_MAX_DEPTH) {
        pe_setf(err, tok->line, tok->column, "value nests deeper than %d", EAST_TEXT_MAX_DEPTH);
        return NULL;
    }

    switch (type->kind) {
    case EAST_TYPE_NULL:
        if (tok->type == TOK_NULL_TOK) {
            ts2_adv(ts);
            return east_null();
        }
        pe_expected(err, "null", tok, input, input_len);
        return NULL;

    case EAST_TYPE_BOOLEAN:
        if (tok->type == TOK_TRUE || tok->type == TOK_FALSE) {
            ts2_adv(ts);
            EastValue *v = east_boolean(tok->type == TOK_TRUE);
            return v ? v : parse_oom(err, tok);
        }
        pe_expected(err, "boolean", tok, input, input_len);
        return NULL;

    case EAST_TYPE_INTEGER:
        if (tok->type == TOK_INTEGER) {
            /* Check overflow by re-parsing with errno; this tolerates leading zeros
             * (e.g. "01") which a round-trip check would reject. */
            if (tok->text) {
                errno = 0;
                char *endptr = NULL;
                (void)strtoll(tok->text, &endptr, 10);
                if (errno == ERANGE) {
                    pe_setf(err, tok->line, tok->column,
                            "integer out of range (must be 64-bit signed), got %s", tok->text);
                    return NULL;
                }
            }
            ts2_adv(ts);
            EastValue *v = east_integer(tok->int_val);
            return v ? v : parse_oom(err, tok);
        }
        pe_expected(err, "integer", tok, input, input_len);
        return NULL;

    case EAST_TYPE_FLOAT: {
        /* The reference float grammar rejects a leading '+' (the integer
         * grammar accepts it), so a '+'-signed number token is not a float:
         * report "expected float, got '+'" at the sign. */
        if ((tok->type == TOK_FLOAT || tok->type == TOK_INTEGER) && tok->text &&
            tok->text[0] == '+') {
            pe_expected(err, "float", tok, input, input_len);
            return NULL;
        }
        /* Exponent validation happens in the tokenizer (#392): a float token
         * never ends in a bare 'e'/'E' - that input arrives as a TOK_ERROR
         * carrying "expected digits in float exponent". */
        EastValue *v = NULL;
        if (tok->type == TOK_FLOAT)
            v = east_float(tok->float_val);
        else if (tok->type == TOK_INTEGER)
            /* The number its digits spell: past 2^53, or a zero that may be
             * signed, the Integer they were read as is another */
            v = east_float(tok->text_len <= 15 && tok->int_val != 0
                               ? (double)tok->int_val
                               : east_strtod_c(tok->text, NULL));
        else {
            pe_expected(err, "float", tok, input, input_len);
            return NULL;
        }
        ts2_adv(ts);
        return v ? v : parse_oom(err, tok);
    }

    case EAST_TYPE_STRING:
        /* Text-bearing string tokenizer errors (bad escape, unterminated)
         * are reported by the TOK_ERROR intercept above; a positional error
         * token falls through to "expected '\"', got ..." below. */
        if (tok->type == TOK_STRING) {
            ts2_adv(ts);
            EastValue *v = east_string_len(tok->text, tok->text_len);
            return v ? v : parse_oom(err, tok);
        }
        pe_expected(err, "'\"'", tok, input, input_len);
        return NULL;

    case EAST_TYPE_DATETIME: {
        /* What TypeScript's pattern matches, read field by field at fixed
         * widths, and checked as a JavaScript Date checks one: a year of
         * four digits and no sign, or of a sign and six that is not -000000,
         * month 1-12, day 1-31 (a day past the month's end rolls on into the
         * next), 24:00:00.000 as the next day's start, minutes and seconds
         * 0-59, and an instant a DateTime holds. A year no wider than six
         * digits keeps every sum below in range. */
        if (tok->type == TOK_DATETIME_LIT && tok->text &&
            datetime_match(tok->text, tok->text_len) == tok->text_len) {
            const char *s = tok->text;
            size_t width = year_digits(s, tok->text_len);
            bool negative = s[0] == '-';
            if (negative || s[0] == '+') s++;
            int year = dec_digits(s, width);
            bool no_year = negative && (width == 4 || year == 0);
            if (negative) year = -year;
            s += width - 4; /* from here on, as after a year of four digits */
            int month = dec_digits(s + 5, 2), day = dec_digits(s + 8, 2);
            int hour = dec_digits(s + 11, 2), min = dec_digits(s + 14, 2),
                sec = dec_digits(s + 17, 2), ms = 0;
            if (s[19] == '.') {
                /* One to three digits, as fractions of a second */
                size_t n = strlen(s + 20);
                ms = dec_digits(s + 20, n) * (n == 1 ? 100 : n == 2 ? 10 : 1);
            }
            if (no_year || month < 1 || month > 12 || day < 1 || day > 31 || hour > 24 ||
                min > 59 || sec > 59 || (hour == 24 && (min != 0 || sec != 0 || ms != 0)))
                goto invalid_datetime;
            int64_t y = year, m_adj = month;
            if (m_adj <= 2) {
                y--;
                m_adj += 9;
            } else {
                m_adj -= 3;
            }
            int64_t era = (y >= 0 ? y : y - 399) / 400;
            int64_t yoe = y - era * 400;
            int64_t doy = (153 * m_adj + 2) / 5 + day - 1;
            int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
            int64_t days = era * 146097 + doe - 719468;
            int64_t epoch_secs = days * 86400 + (int64_t)hour * 3600 + (int64_t)min * 60 + sec;
            int64_t epoch_ms = epoch_secs * 1000 + ms;
            if (epoch_ms < -EAST_DATETIME_MAX_MS || epoch_ms > EAST_DATETIME_MAX_MS)
                goto invalid_datetime;
            ts2_adv(ts);
            EastValue *v = east_datetime(epoch_ms);
            return v ? v : parse_oom(err, tok);
        invalid_datetime:
            pe_setf(err, tok->line, tok->column, "invalid DateTime value, got \"%s\"", tok->text);
            return NULL;
        }
        pe_setf(err, tok->line, tok->column, "expected DateTime in format YYYY-MM-DDTHH:MM:SS.sss");
        return NULL;
    }

    case EAST_TYPE_BLOB: {
        if (tok->type == TOK_HEX && tok->text) {
            size_t hlen = tok->text_len;
            if (hlen % 2 != 0) {
                pe_setf(err, tok->line, tok->column,
                        "invalid hex string (odd length), got \"0x%s\"", tok->text);
                return NULL;
            }
            size_t blen = hlen / 2;
            EastValue *val;
            if (blen == 0) {
                val = east_blob(NULL, 0);
            } else {
                uint8_t *bdata = malloc(blen);
                if (!bdata) return parse_oom(err, tok);
                /* The tokenizer took hex digits alone */
                for (size_t i = 0; i < blen; i++)
                    bdata[i] = (uint8_t)(east_hex_digit(tok->text[i * 2]) << 4 |
                                         east_hex_digit(tok->text[i * 2 + 1]));
                val = east_blob(bdata, blen);
                free(bdata);
            }
            if (!val) return parse_oom(err, tok);
            ts2_adv(ts);
            return val;
        }
        pe_setf(err, tok->line, tok->column, "expected Blob starting with 0x");
        return NULL;
    }

    case EAST_TYPE_ARRAY: {
        if (tok->type == TOK_BACKREF) return pctx_resolve_backref(p, err, type);
        EastType *elem_type = type->data.element;
        if (!ts2_match(ts, TOK_LBRACKET)) {
            pe_setf(err, tok->line, tok->column, "expected '[' to start array");
            return NULL;
        }
        EastValue *arr = east_array_new(elem_type);
        if (!arr || !pctx_register(ctx, arr, type)) {
            east_value_release(arr);
            return parse_oom(err, tok);
        }

        if (ts2_cur(ts)->type != TOK_RBRACKET) {
            bool paths = may_hold_container(elem_type);
            for (size_t idx = 0;; idx++) {
                if (paths && !pctx_push(ctx, east_path_index(ctx->top, idx))) {
                    east_value_release(arr);
                    return parse_oom(err, ts2_cur(ts));
                }
                Token2 *at = ts2_cur(ts);
                EastValue *elem = parse_child(p, elem_type, err);
                if (paths) pctx_pop(ctx);
                if (!elem) {
                    char step[24];
                    int n = snprintf(step, sizeof(step), "[%zu]", idx);
                    pe_step(err, step, (size_t)n);
                    east_value_release(arr);
                    return NULL;
                }
                size_t before = arr->data.array.len;
                east_array_push(arr, elem);
                east_value_release(elem);
                if (arr->data.array.len == before) {
                    east_value_release(arr);
                    return parse_oom(err, at);
                }

                Token2 *next = ts2_cur(ts);
                if (next->type == TOK_RBRACKET) break;
                if (next->type == TOK_COMMA) {
                    ts2_adv(ts);
                    continue;
                }
                pe_setf(err, next->line, next->column, "expected ',' or ']' after array element");
                east_value_release(arr);
                return NULL;
            }
        }
        ts2_adv(ts); /* the ']' */
        return arr;
    }

    case EAST_TYPE_SET: {
        if (tok->type == TOK_BACKREF) return pctx_resolve_backref(p, err, type);
        EastType *elem_type = type->data.element;
        if (!ts2_match(ts, TOK_LBRACE)) {
            pe_setf(err, tok->line, tok->column, "expected '{' to start set");
            return NULL;
        }
        EastValue *set = east_set_new(elem_type);
        if (!set || !pctx_register(ctx, set, type)) {
            east_value_release(set);
            return parse_oom(err, tok);
        }

        if (ts2_cur(ts)->type != TOK_RBRACE) {
            for (size_t idx = 0;; idx++) {
                Token2 *at = ts2_cur(ts);
                EastValue *elem = parse_child(p, elem_type, err);
                if (!elem) {
                    char step[24];
                    int n = snprintf(step, sizeof(step), "[%zu]", idx);
                    pe_step(err, step, (size_t)n);
                    east_value_release(set);
                    return NULL;
                }
                /* One that could not be kept is a failure */
                bool kept = east_codec_set_insert(set, elem);
                east_value_release(elem);
                if (!kept) {
                    east_value_release(set);
                    return parse_oom(err, at);
                }

                Token2 *next = ts2_cur(ts);
                if (next->type == TOK_RBRACE) break;
                if (next->type == TOK_COMMA) {
                    ts2_adv(ts);
                    continue;
                }
                pe_setf(err, next->line, next->column, "expected ',' or '}' after set element");
                east_value_release(set);
                return NULL;
            }
        }
        ts2_adv(ts); /* the '}' */
        return set;
    }

    case EAST_TYPE_DICT: {
        if (tok->type == TOK_BACKREF) return pctx_resolve_backref(p, err, type);
        EastType *key_type = type->data.dict.key;
        EastType *val_type = type->data.dict.value;

        if (!ts2_match(ts, TOK_LBRACE)) {
            pe_setf(err, tok->line, tok->column, "expected '{' to start dict");
            return NULL;
        }
        EastValue *dict = east_dict_new(key_type, val_type);
        if (!dict || !pctx_register(ctx, dict, type)) {
            east_value_release(dict);
            return parse_oom(err, tok);
        }

        /* Handle empty dict: {} or {:} */
        if (ts2_cur(ts)->type == TOK_RBRACE) {
            ts2_adv(ts);
            return dict;
        }
        if (ts2_cur(ts)->type == TOK_COLON) {
            ts2_adv(ts);
            if (ts2_cur(ts)->type == TOK_RBRACE) {
                ts2_adv(ts);
                return dict;
            }
            pe_setf(err, ts2_cur(ts)->line, ts2_cur(ts)->column,
                    "expected '}' after ':' in empty dict");
            east_value_release(dict);
            return NULL;
        }

        bool paths = may_hold_container(val_type);
        for (size_t entry_idx = 0;; entry_idx++) {
            EastValue *k = parse_child(p, key_type, err);
            if (!k) {
                char step[40];
                int n = snprintf(step, sizeof(step), "[%zu](key)", entry_idx);
                pe_step(err, step, (size_t)n);
                east_value_release(dict);
                return NULL;
            }

            Token2 *colon_check = ts2_cur(ts);
            if (colon_check->type != TOK_COLON) {
                pe_setf(err, colon_check->line, colon_check->column,
                        "expected ':' after dict key at entry %zu", entry_idx);
                east_value_release(k);
                east_value_release(dict);
                return NULL;
            }
            ts2_adv(ts);

            /* The value's path component: `[`, the key's text as every
             * printer writes it, `]` */
            if (paths) {
                size_t key_len = 0;
                char *key_str = east_print_value_len(k, key_type, &key_len);
                bool pushed = key_str && pctx_push(ctx, east_path_key(ctx->top, key_str, key_len));
                free(key_str);
                if (!pushed) {
                    east_value_release(k);
                    east_value_release(dict);
                    return parse_oom(err, colon_check);
                }
            }
            Token2 *at = ts2_cur(ts);
            EastValue *v = parse_child(p, val_type, err);
            if (paths) pctx_pop(ctx);
            if (!v) {
                pe_step_key(err, k, key_type);
                east_value_release(k);
                east_value_release(dict);
                return NULL;
            }

            /* One that could not be kept is a failure */
            bool kept = east_codec_dict_set(dict, k, v);
            east_value_release(k);
            east_value_release(v);
            if (!kept) {
                east_value_release(dict);
                return parse_oom(err, at);
            }

            Token2 *next = ts2_cur(ts);
            if (next->type == TOK_RBRACE) {
                ts2_adv(ts);
                return dict;
            }
            if (next->type == TOK_COMMA) {
                ts2_adv(ts);
                continue;
            }
            pe_setf(err, next->line, next->column, "expected ',' or '}' after dict entry");
            east_value_release(dict);
            return NULL;
        }
    }

    case EAST_TYPE_STRUCT: {
        Token2 *open = ts2_cur(ts);
        if (!ts2_match(ts, TOK_LPAREN)) {
            pe_setf(err, open->line, open->column, "expected '(' to start struct");
            return NULL;
        }

        size_t nf = type->data.struct_.num_fields;
        const char **names = east_alloc_array(nf, sizeof(char *));
        EastValue **values = east_calloc_array(nf, sizeof(EastValue *));
        EastValue *result = NULL;
        if (!names || !values) {
            parse_oom(err, open);
            goto struct_done;
        }
        for (size_t i = 0; i < nf; i++)
            names[i] = type->data.struct_.fields[i].name;

        /* Parse fields in declaration order (matching TS behavior) */
        for (size_t fi = 0; fi < nf; fi++) {
            const char *expected_name = names[fi];
            Token2 *cur = ts2_cur(ts);

            /* An early closing paren, the end, or anything but a name: the
             * field is missing */
            if (cur->type != TOK_IDENTIFIER) {
                pe_setf(err, cur->line, cur->column, "missing required field '%s'", expected_name);
                goto struct_done;
            }

            Token2 *name_tok = ts2_adv(ts);

            /* Check field name matches expected, all of it */
            if (!token_is(name_tok, expected_name)) {
                pe_unknown_field(err, name_tok, type);
                goto struct_done;
            }

            /* Check for '=' */
            Token2 *eq_tok = ts2_cur(ts);
            if (eq_tok->type != TOK_EQUALS) {
                pe_setf(err, eq_tok->line, eq_tok->column, "expected '=' after field name '%s'",
                        expected_name);
                goto struct_done;
            }
            ts2_adv(ts);

            /* Parse field value: its path component is `.` and the name as
             * the text spells it, as every printer writes it */
            EastType *ftype = type->data.struct_.fields[fi].type;
            bool path = may_hold_container(ftype);
            if (path && !pctx_push(ctx, east_path_name(ctx->top, expected_name))) {
                parse_oom(err, ts2_cur(ts));
                goto struct_done;
            }
            values[fi] = parse_child(p, ftype, err);
            if (path) pctx_pop(ctx);
            if (!values[fi]) {
                pe_step_name(err, expected_name);
                goto struct_done;
            }

            /* Look for comma or closing paren */
            Token2 *sep = ts2_cur(ts);
            if (sep->type == TOK_COMMA) {
                ts2_adv(ts);
                /* After the last field, the check for ')' below */
            } else if (sep->type == TOK_RPAREN) {
                /* Check if we've parsed all fields */
                if (fi < nf - 1) {
                    pe_setf(err, sep->line, sep->column, "missing required field '%s'",
                            names[fi + 1]);
                    goto struct_done;
                }
                /* All fields parsed and at ')' — break */
                break;
            } else if (sep->type == TOK_EOF_TOK) {
                pe_setf(err, sep->line, sep->column, "unexpected end of input in struct");
                goto struct_done;
            } else {
                pe_setf(err, sep->line, sep->column, "expected ',' or ')' after struct field");
                goto struct_done;
            }
        }

        /* After loop, expect ')' */
        Token2 *close = ts2_cur(ts);
        if (close->type != TOK_RPAREN) {
            pe_setf(err, close->line, close->column, "expected ')' to close struct");
            goto struct_done;
        }
        ts2_adv(ts);

        /* The struct takes the reference to each value */
        result = east_struct_new_owned(names, values, nf, type);
        if (result) {
            free(names);
            free(values);
            return result;
        }
        parse_oom(err, close);
    struct_done:
        for (size_t i = 0; values && i < nf; i++)
            east_value_release(values[i]);
        free(names);
        free(values);
        return NULL;
    }

    case EAST_TYPE_VARIANT: {
        /* Expect '.' for variant */
        if (tok->type == TOK_DOT) {
            /* Whitespace between '.' and identifier: DOT was tokenized
             * alone, the name a token after it */
            Token2 *next = ts2_cur(ts);
            ts2_adv(ts); /* consume DOT */
            pe_setf(err, next->line, next->column + 1,
                    "whitespace not allowed between '.' and case identifier");
            return NULL;
        }
        if (tok->type != TOK_VARIANT_TAG) {
            pe_setf(err, tok->line, tok->column, "expected '.' to start variant case");
            return NULL;
        }
        ts2_adv(ts);

        /* The case by its whole name: one holding a NUL is no case a C
         * string names */
        size_t ci = tok->text && strlen(tok->text) == tok->text_len
                        ? east_variant_type_case_idx(type, tok->text)
                        : SIZE_MAX;
        if (ci == SIZE_MAX) {
            pe_unknown_case(err, tok, type);
            return NULL;
        }
        const char *case_name = type->data.variant.cases[ci].name;
        EastType *case_type = type->data.variant.cases[ci].type;

        EastValue *case_value;
        if (case_type->kind == EAST_TYPE_NULL) {
            /* Nullary variant: optionally accept explicit "null", but error on non-null data */
            Token2 *next = ts2_cur(ts);
            if (next->type == TOK_NULL_TOK) {
                ts2_adv(ts);
                case_value = east_null();
            } else if (next->type == TOK_EOF_TOK || next->type == TOK_COMMA ||
                       next->type == TOK_COLON || next->type == TOK_RPAREN ||
                       next->type == TOK_RBRACKET || next->type == TOK_RBRACE) {
                /* At a terminator, the ':' after a Dict key among them -
                 * that's ok for optional null */
                case_value = east_null();
            } else {
                /* Non-null data for a null case */
                pe_expected(err, "null", next, input, input_len);
                pe_step_name(err, case_name);
                return NULL;
            }
        } else {
            /* The case's path component names it as the text spells it, as
             * every printer writes it */
            bool path = may_hold_container(case_type);
            if (path && !pctx_push(ctx, east_path_name(ctx->top, case_name)))
                return parse_oom(err, tok);
            case_value = parse_child(p, case_type, err);
            if (path) pctx_pop(ctx);
            if (!case_value) {
                pe_step_name(err, case_name);
                return NULL;
            }
        }

        EastValue *result = east_variant_new_idx(ci, case_value, type);
        east_value_release(case_value);
        return result ? result : parse_oom(err, tok);
    }

    case EAST_TYPE_REF: {
        if (tok->type == TOK_BACKREF) return pctx_resolve_backref(p, err, type);
        if (!ts2_match(ts, TOK_AMPERSAND)) {
            pe_setf(err, tok->line, tok->column, "expected '&' to start ref");
            return NULL;
        }
        /* Registered before its content, as the printer registers it, so a
         * back-reference in the content to the Ref itself reads back; the
         * content is a step down from it, `[]` */
        EastValue *ref = east_ref_new(east_null());
        if (!ref || !pctx_register(ctx, ref, type)) {
            east_value_release(ref);
            return parse_oom(err, tok);
        }
        bool path = may_hold_container(type->data.element);
        if (path && !pctx_push(ctx, east_path_ref(ctx->top))) {
            east_value_release(ref);
            return parse_oom(err, tok);
        }
        EastValue *content = parse_child(p, type->data.element, err);
        if (path) pctx_pop(ctx);
        if (!content) {
            pe_step(err, "[]", 2);
            east_value_release(ref);
            return NULL;
        }
        east_ref_set(ref, content);
        east_value_release(content);
        return ref;
    }

    case EAST_TYPE_VECTOR: {
        EastType *elem_type = type->data.element;
        size_t esize = tensor_elem_size(elem_type);
        if (!esize) {
            pe_setf(err, tok->line, tok->column,
                    "a Vector or Matrix element must be Float, Integer or Boolean");
            return NULL;
        }
        if (!tensor_open(ts, "vec")) {
            pe_setf(err, tok->line, tok->column, "expected 'vec[' to start vector");
            return NULL;
        }
        void *buf = NULL;
        size_t vlen = 0, cap = 0;
        if (ts2_cur(ts)->type != TOK_RBRACKET) {
            for (;;) {
                Token2 *at = ts2_cur(ts);
                EastValue *elem = parse_child(p, elem_type, err);
                if (!elem) {
                    char step[24];
                    int n = snprintf(step, sizeof(step), "[%zu]", vlen);
                    pe_step(err, step, (size_t)n);
                    free(buf);
                    return NULL;
                }
                if (vlen == cap && !east_grow(&buf, &cap, vlen < 16 ? 16 : vlen + 1, esize)) {
                    east_value_release(elem);
                    free(buf);
                    return parse_oom(err, at);
                }
                tensor_store(buf, vlen++, elem_type->kind, elem);
                east_value_release(elem);

                Token2 *next = ts2_cur(ts);
                if (next->type == TOK_RBRACKET) break;
                if (next->type == TOK_COMMA) {
                    ts2_adv(ts);
                    continue;
                }
                pe_setf(err, next->line, next->column, "expected ',' or ']' after vector element");
                free(buf);
                return NULL;
            }
        }
        Token2 *close = ts2_adv(ts); /* the ']' */
        EastValue *vec = east_vector_new(elem_type, vlen);
        if (vec && vlen > 0) memcpy(vec->data.vector.data, buf, vlen * esize);
        free(buf);
        return vec ? vec : parse_oom(err, close);
    }

    case EAST_TYPE_MATRIX: {
        EastType *elem_type = type->data.element;
        size_t esize = tensor_elem_size(elem_type);
        if (!esize) {
            pe_setf(err, tok->line, tok->column,
                    "a Vector or Matrix element must be Float, Integer or Boolean");
            return NULL;
        }
        if (!tensor_open(ts, "mat")) {
            pe_setf(err, tok->line, tok->column, "expected 'mat[' to start matrix");
            return NULL;
        }
        /* Every row is read before its width is held to the first's, as
         * TypeScript reads them: an element a later row cannot read is that
         * row's failure, and the first row of another width is the
         * matrix's */
        void *flat = NULL;
        size_t flat_len = 0, cap = 0;
        size_t rows = 0, cols = 0;
        size_t ragged = SIZE_MAX, ragged_cols = 0;
        if (ts2_cur(ts)->type != TOK_RBRACKET) {
            for (;;) {
                Token2 *row_open = ts2_cur(ts);
                if (!ts2_match(ts, TOK_LBRACKET)) {
                    pe_setf(err, row_open->line, row_open->column,
                            "expected '[' to start matrix row");
                    free(flat);
                    return NULL;
                }
                size_t row_cols = 0;
                if (ts2_cur(ts)->type != TOK_RBRACKET) {
                    for (;;) {
                        Token2 *at = ts2_cur(ts);
                        EastValue *elem = parse_child(p, elem_type, err);
                        if (!elem) {
                            char step[48];
                            int n = snprintf(step, sizeof(step), "[%zu][%zu]", rows, row_cols);
                            pe_step(err, step, (size_t)n);
                            free(flat);
                            return NULL;
                        }
                        if (flat_len == cap &&
                            !east_grow(&flat, &cap, flat_len < 64 ? 64 : flat_len + 1, esize)) {
                            east_value_release(elem);
                            free(flat);
                            return parse_oom(err, at);
                        }
                        tensor_store(flat, flat_len++, elem_type->kind, elem);
                        east_value_release(elem);
                        row_cols++;

                        Token2 *next = ts2_cur(ts);
                        if (next->type == TOK_RBRACKET) break;
                        if (next->type == TOK_COMMA) {
                            ts2_adv(ts);
                            continue;
                        }
                        pe_setf(err, next->line, next->column,
                                "expected ',' or ']' after matrix element");
                        free(flat);
                        return NULL;
                    }
                }
                ts2_adv(ts); /* the row's ']' */
                if (rows == 0)
                    cols = row_cols;
                else if (row_cols != cols && ragged == SIZE_MAX) {
                    ragged = rows;
                    ragged_cols = row_cols;
                }
                rows++;

                Token2 *next = ts2_cur(ts);
                if (next->type == TOK_RBRACKET) break;
                if (next->type == TOK_COMMA) {
                    ts2_adv(ts);
                    continue;
                }
                pe_setf(err, next->line, next->column, "expected ',' or ']' after matrix row");
                free(flat);
                return NULL;
            }
        }
        Token2 *close = ts2_adv(ts); /* the matrix's ']' */
        if (ragged != SIZE_MAX) {
            pe_setf(err, close->line, close->column, "matrix row %zu has %zu columns, expected %zu",
                    ragged, ragged_cols, cols);
            free(flat);
            return NULL;
        }
        /* Every row as wide as the first, so the rows hold rows x cols
         * elements: the copy is the matrix's own size */
        EastValue *mat = east_matrix_new(elem_type, rows, cols);
        if (mat && rows * cols > 0) memcpy(mat->data.matrix.data, flat, rows * cols * esize);
        free(flat);
        return mat ? mat : parse_oom(err, close);
    }

    case EAST_TYPE_NEVER:
        pe_setf(err, tok->line, tok->column, "Attempted to parse value of type .Never");
        return NULL;

    case EAST_TYPE_RECURSIVE: /* unwrapped above */
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return NULL;
    }
    return NULL;
}

/* ================================================================== */
/*  Public API: east_parse_value_with_error, east_parse_value_len      */
/* ================================================================== */

EastValue *east_parse_value_with_error(const char *text, EastType *type, char **error_out)
{
    if (!text) return NULL;
    return east_parse_value_len(text, strlen(text), type, error_out);
}

/* The parse of `len` bytes of text, which may hold a NUL: a string's NUL is
 * read as itself, as every runtime prints one. A message's "got" names the
 * character a token starts at as far as the first NUL. */
EastValue *east_parse_value_len(const char *text, size_t len, EastType *type, char **error_out)
{
    if (!text || !type) return NULL;
    Parser p;
    memset(&p, 0, sizeof p);
    p.ts = ts2_new(text, len);
    p.input = text;
    p.input_len = len;
    ParseErr err;
    pe_init(&err);

    EastValue *result = NULL;
    if (p.ts.ta.failed)
        pe_setf(&err, 1, 1, "out of memory");
    else
        result = parse_val_err(&p, type, error_out ? &err : NULL);

    if (result && ts2_cur(&p.ts)->type != TOK_EOF_TOK) {
        /* Unexpected trailing input */
        Token2 *extra = ts2_cur(&p.ts);
        if (error_out) {
            char *type_str = east_print_type(type);
            *error_out = east_strfmt(
                "Error occurred because unexpected input after parsed value (line %zu, col %zu) "
                "while parsing value of type \"%s\"",
                extra->line, extra->column, type_str ? type_str : "?");
            free(type_str);
        }
        east_value_release(result);
        result = NULL;
    } else if (!result && error_out && err.message) {
        char *type_str = east_print_type(type);
        char *path_str = pe_path(&err);
        if (path_str) {
            *error_out = east_strfmt(
                "Error occurred because %s at %s (line %zu, col %zu) while parsing value of "
                "type \"%s\"",
                err.message, path_str, err.line, err.column, type_str ? type_str : "?");
        } else {
            *error_out = east_strfmt(
                "Error occurred because %s (line %zu, col %zu) while parsing value of type \"%s\"",
                err.message, err.line, err.column, type_str ? type_str : "?");
        }
        free(path_str);
        free(type_str);
    } else if (error_out) {
        *error_out = NULL;
    }

    pe_free(&err);
    pctx_free(&p.ctx);
    ts2_free(&p.ts);
    return result;
}

/* ================================================================== */
/*  Type parser                                                        */
/* ================================================================== */

/* Types in East text format are the type values TypeScript prints:
 * .Null, .Boolean, .Integer, .Float, .String, .DateTime, .Blob, .Never,
 * .Array <elem>, .Set <elem>, .Ref <inner>, .Vector <elem>, .Matrix <elem>,
 * .Dict (key=<type>, value=<type>),
 * .Struct [(name="field", type=<type>), ...], .Variant [...] alike,
 * .Function (inputs=[<type>, ...], output=<type>), .AsyncFunction alike,
 * .Recursive. Each attribute is read once, in that order, as the struct of a
 * type value's is; a type nests no deeper than a value does. NULL for any
 * other text, with whatever was built for it let go. */

/* `name=`: the next attribute of a type */
static bool type_attr(TokStream2 *ts, const char *name)
{
    Token2 *t = ts2_cur(ts);
    if (t->type != TOK_IDENTIFIER || !token_is(t, name)) return false;
    ts2_adv(ts);
    return ts2_match(ts, TOK_EQUALS);
}

static EastType *parse_type_internal(TokStream2 *ts, size_t depth);

/* `[(name="..", type=<type>), ...]`: a Struct's fields or a Variant's cases.
 * The names are the tokens' own, borrowed for as long as the tokens last. */
static EastType *parse_type_fields(TokStream2 *ts, size_t depth, bool variant)
{
    if (!ts2_match(ts, TOK_LBRACKET)) return NULL;
    void *names = NULL, *types = NULL;
    size_t count = 0, names_cap = 0, types_cap = 0;
    EastType *t = NULL;
    if (ts2_cur(ts)->type != TOK_RBRACKET) {
        for (;;) {
            if (!ts2_match(ts, TOK_LPAREN) || !type_attr(ts, "name")) goto done;
            Token2 *s = ts2_cur(ts);
            if (s->type != TOK_STRING) goto done;
            ts2_adv(ts);
            if (!ts2_match(ts, TOK_COMMA) || !type_attr(ts, "type")) goto done;
            EastType *ftype = parse_type_internal(ts, depth + 1);
            if (!ftype || !ts2_match(ts, TOK_RPAREN)) goto done;
            if (!east_grow(&names, &names_cap, count + 1, sizeof(char *)) ||
                !east_grow(&types, &types_cap, count + 1, sizeof(EastType *)))
                goto done;
            ((const char **)names)[count] = s->text;
            ((EastType **)types)[count] = ftype;
            count++;
            if (!ts2_match(ts, TOK_COMMA)) break;
        }
    }
    if (!ts2_match(ts, TOK_RBRACKET)) goto done;
    t = variant ? east_variant_type(names, types, count) : east_struct_type(names, types, count);
done:
    free(names);
    free(types);
    return t;
}

/* `(inputs=[<type>, ...], output=<type>)` */
static EastType *parse_type_function(TokStream2 *ts, size_t depth, bool is_async)
{
    if (!ts2_match(ts, TOK_LPAREN) || !type_attr(ts, "inputs") || !ts2_match(ts, TOK_LBRACKET))
        return NULL;
    void *inputs = NULL;
    size_t num_inputs = 0, cap = 0;
    EastType *t = NULL;
    if (ts2_cur(ts)->type != TOK_RBRACKET) {
        for (;;) {
            EastType *inp = parse_type_internal(ts, depth + 1);
            if (!inp || !east_grow(&inputs, &cap, num_inputs + 1, sizeof(EastType *))) goto done;
            ((EastType **)inputs)[num_inputs++] = inp;
            if (!ts2_match(ts, TOK_COMMA)) break;
        }
    }
    if (!ts2_match(ts, TOK_RBRACKET) || !ts2_match(ts, TOK_COMMA) || !type_attr(ts, "output"))
        goto done;
    EastType *output = parse_type_internal(ts, depth + 1);
    if (!output || !ts2_match(ts, TOK_RPAREN)) goto done;
    t = is_async ? east_async_function_type(inputs, num_inputs, output)
                 : east_function_type(inputs, num_inputs, output);
done:
    free(inputs);
    return t;
}

static EastType *parse_type_internal(TokStream2 *ts, size_t depth)
{
    if (depth >= EAST_TEXT_MAX_DEPTH) return NULL;
    Token2 *tok = ts2_cur(ts);
    if (tok->type != TOK_VARIANT_TAG) return NULL;
    ts2_adv(ts);

    if (token_is(tok, "Never")) return &east_never_type;
    if (token_is(tok, "Null")) return &east_null_type;
    if (token_is(tok, "Boolean")) return &east_boolean_type;
    if (token_is(tok, "Integer")) return &east_integer_type;
    if (token_is(tok, "Float")) return &east_float_type;
    if (token_is(tok, "String")) return &east_string_type;
    if (token_is(tok, "DateTime")) return &east_datetime_type;
    if (token_is(tok, "Blob")) return &east_blob_type;

    if (token_is(tok, "Array") || token_is(tok, "Set") || token_is(tok, "Ref") ||
        token_is(tok, "Vector") || token_is(tok, "Matrix")) {
        EastType *elem = parse_type_internal(ts, depth + 1);
        if (!elem) return NULL;
        if (token_is(tok, "Array")) return east_array_type(elem);
        if (token_is(tok, "Set")) return east_set_type(elem);
        if (token_is(tok, "Ref")) return east_ref_type(elem);
        /* A Vector or Matrix holds Floats, Integers or Booleans alone, as
         * TypeScript's VectorType and MatrixType refuse any other */
        if (!tensor_elem_size(elem)) return NULL;
        return token_is(tok, "Vector") ? east_vector_type(elem) : east_matrix_type(elem);
    }

    if (token_is(tok, "Dict")) {
        if (!ts2_match(ts, TOK_LPAREN) || !type_attr(ts, "key")) return NULL;
        EastType *key = parse_type_internal(ts, depth + 1);
        if (!key || !ts2_match(ts, TOK_COMMA) || !type_attr(ts, "value")) return NULL;
        EastType *val = parse_type_internal(ts, depth + 1);
        if (!val || !ts2_match(ts, TOK_RPAREN)) return NULL;
        return east_dict_type(key, val);
    }

    if (token_is(tok, "Struct")) return parse_type_fields(ts, depth, false);
    if (token_is(tok, "Variant")) return parse_type_fields(ts, depth, true);
    if (token_is(tok, "Function")) return parse_type_function(ts, depth, false);
    if (token_is(tok, "AsyncFunction")) return parse_type_function(ts, depth, true);

    if (token_is(tok, "Recursive")) {
        /* Recursive types cannot be fully reconstituted from text alone
         * because they require circular references. Create an empty wrapper. */
        return east_recursive_type_new();
    }

    return NULL;
}

EastType *east_parse_type(const char *text)
{
    if (!text) return NULL;
    TokStream2 ts = ts2_new(text, strlen(text));
    EastType *result = ts.ta.failed ? NULL : parse_type_internal(&ts, 0);
    ts2_free(&ts);
    return result;
}

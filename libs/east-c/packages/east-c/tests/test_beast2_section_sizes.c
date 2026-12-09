/*
 * A beast2 section is read to its length exactly: a type table whose entries
 * leave bytes of its section unread is refused in TypeScript's words, by every
 * reader of one — the v4 decoders, typed and not, the IR decoder, the type
 * extractor and the v5 container, whose type section is the same table. What
 * follows such a table is not read at all, and nothing is printed: a decoder
 * refuses an input with the refusal posted, never with words on stderr.
 *
 * The first inputs are three v4 blobs whose type table ends short of its
 * section, each followed by a value table whose one row claims tens to
 * hundreds of millions of elements that take no bytes. TypeScript refuses
 * each at its type table at once.
 *
 * The v4 sections after the type table — the string table, the source map
 * and the value table — are held to their lengths the same way, and one that
 * does not read fails the decode, whatever the value after it: a Null root
 * reads no bytes, so the poisoned offset a failed section leaves stops
 * nothing there.
 *
 * Every input is a small byte array.
 */

#include <east/east.h>
#include <east/serialization.h>
#include <east/type_of_type.h>

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef _WIN32
#include <unistd.h>
#endif

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

/* Drops any message a previous step left, so the next one read is this
 * step's own. */
static void clear_error(void)
{
    free(east_builtin_get_error());
}

/* The message the last step left must hold `words`. */
static void check_words(const char *words, const char *what)
{
    char *err = east_builtin_get_error();
    CHECK(err && strstr(err, words), "%s: refused with \"%s\", expected it to say \"%s\"", what,
          err ? err : "(no message)", words);
    free(err);
}

/* `got` must be no value, with a message holding `words`. */
static void check_refused(EastValue *got, const char *words, const char *what)
{
    CHECK(got == NULL, "%s: read, where it must be refused", what);
    if (got) east_value_release(got);
    check_words(words, what);
}

/* ------------------------------------------------------------------ */
/*  Nothing on stderr                                                  */
/* ------------------------------------------------------------------ */

typedef struct {
    const uint8_t *bytes;
    size_t len;
    EastValue *got;
} AutoDecode;

static void decode_auto(void *arg)
{
    AutoDecode *d = arg;
    d->got = east_beast2_decode_auto(d->bytes, d->len);
}

/* Runs `fn(arg)` with the process's stderr sent to a scratch file, and gives
 * how many bytes were written there; -1 where it cannot be watched (Windows,
 * or no scratch file), where `fn` runs all the same. */
static long stderr_bytes_during(void (*fn)(void *), void *arg)
{
#ifdef _WIN32
    fn(arg);
    return -1;
#else
    FILE *scratch = tmpfile();
    int saved = scratch ? dup(2) : -1;
    if (saved < 0) {
        if (scratch) fclose(scratch);
        fn(arg);
        return -1;
    }
    fflush(stderr);
    dup2(fileno(scratch), 2);
    fn(arg);
    fflush(stderr);
    dup2(saved, 2);
    close(saved);
    long written = (long)lseek(fileno(scratch), 0, SEEK_END);
    fclose(scratch);
    return written;
#endif
}

/* decode_auto of `bytes` must be refused with `words`, nothing printed. */
static void check_auto_refused_quietly(const uint8_t *bytes, size_t len, const char *words,
                                       const char *what)
{
    AutoDecode d = {bytes, len, NULL};
    clear_error();
    long printed = stderr_bytes_during(decode_auto, &d);
    CHECK(printed <= 0, "%s: the decode printed %ld bytes on stderr", what, printed);
    check_refused(d.got, words, what);
}

/* ------------------------------------------------------------------ */
/*  A type table short of its section                                  */
/* ------------------------------------------------------------------ */

/* Type table: root 2 of String, Struct{}, Null, a byte short of its 7. Value
 * table: one row, an Array of entry 1 claiming 33,471,591 elements. */
static const uint8_t ARRAY_OF_EMPTY_STRUCTS[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x07, 0x02, 0x03, 0x01, 0x09, 0x00, 0x00,
    0x3a, 0x05, 0x00, 0x01, 0x32, 0x01, 0x62, 0x01, 0x00, 0x18, 0x01, 0x16, 0x0a, 0x01, 0xe7,
    0xf8, 0xfa, 0x0f, 0x00, 0x00, 0xff, 0xcb, 0xfa, 0x45, 0x1b, 0x02, 0x02, 0x3a, 0x21, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x05, 0x00, 0x44, 0x31, 0x02, 0x45, 0x01};

/* Type table: root 2 of three Nulls, two bytes short of its 7. Value table:
 * one row, a Set of entry 1 claiming 71,292,553 elements. */
static const uint8_t SET_OF_NULLS[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x07, 0x02, 0x03, 0x00, 0x00, 0x00, 0x12, 0x3a,
    0x05, 0x00, 0x01, 0x31, 0x01, 0x62, 0x01, 0x00, 0x18, 0x01, 0x16, 0x0c, 0x01, 0x89, 0xad, 0xff,
    0x21, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x45, 0x61, 0x0a, 0x05, 0x73, 0x74, 0x0d,
    0x00, 0x05, 0x01, 0x02, 0x03, 0x00, 0x00, 0x01, 0x00, 0x45, 0xbb, 0x9f, 0xff};

/* Type table: root 2 of three Nulls, two bytes short of its 7. Value table:
 * one row, a Dict of entries 1 and 2 claiming 266,338,166 pairs. */
static const uint8_t DICT_OF_NULLS[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x07, 0x02, 0x03, 0x00, 0x00, 0x00, 0x00, 0x3a,
    0x05, 0x00, 0x01, 0x31, 0x01, 0x62, 0x01, 0x00, 0x23, 0x01, 0x16, 0x0b, 0x01, 0x02, 0xf6, 0xfe,
    0xff, 0xfe, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80, 0x39, 0x39, 0x36, 0x32,
    0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x08, 0x12, 0x00, 0x00, 0x11, 0x89, 0x45, 0x0f, 0x00,
    0x00, 0x00, 0x00, 0xee, 0xfb, 0x61, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x07, 0x02, 0x0a, 0x05,
    0x58, 0x07, 0x89, 0x45, 0x61, 0x73, 0x0a, 0x05, 0x00, 0x02, 0x07, 0x03, 0x32, 0x45, 0x0f};

static void test_short_type_tables(void)
{
    check_auto_refused_quietly(ARRAY_OF_EMPTY_STRUCTS, sizeof ARRAY_OF_EMPTY_STRUCTS,
                               "Type table size mismatch: expected offset 7, got 6",
                               "an Array of empty structs behind a short type table");
    check_auto_refused_quietly(SET_OF_NULLS, sizeof SET_OF_NULLS,
                               "Type table size mismatch: expected offset 7, got 5",
                               "a Set of Nulls behind a short type table");
    check_auto_refused_quietly(DICT_OF_NULLS, sizeof DICT_OF_NULLS,
                               "Type table size mismatch: expected offset 7, got 5",
                               "a Dict of Nulls behind a short type table");
}

/* The Integer 1 in v4, its type table (Integer) followed by a byte of its
 * section it does not fill. */
static const uint8_t V4_INTEGER_TABLE_LONG[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a,
                                                0x04, 0x04, 0x00, 0x01, 0x02, 0x7f, 0x01,
                                                0x00, 0x01, 0x00, 0x01, 0x00, 0x02};

/* The same Integer with its table whole: it reads. */
static const uint8_t V4_INTEGER[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x03, 0x00,
                                     0x01, 0x02, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00, 0x02};

/* A v5 blob whose structural type section is the long table above. */
static const uint8_t V5_INTEGER_TABLE_LONG[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05,
                                                0x00, 0x04, 0x00, 0x01, 0x02, 0x7f, 0x01, 0x00};

static const char *const LONG_TABLE = "Type table size mismatch: expected offset 4, got 3";

static void test_every_reader_of_a_type_table(void)
{
    clear_error();
    EastValue *v = east_beast2_decode_full(V4_INTEGER, sizeof V4_INTEGER, &east_integer_type);
    CHECK(v && v->kind == EAST_VAL_INTEGER && v->data.integer == 1,
          "the Integer 1 with its type table whole does not read");
    if (v) east_value_release(v);

    clear_error();
    check_refused(east_beast2_decode_auto(V4_INTEGER_TABLE_LONG, sizeof V4_INTEGER_TABLE_LONG),
                  LONG_TABLE, "v4, read by its own header");
    clear_error();
    check_refused(east_beast2_decode_full(V4_INTEGER_TABLE_LONG, sizeof V4_INTEGER_TABLE_LONG,
                                          &east_integer_type),
                  LONG_TABLE, "v4, read as an Integer");
    clear_error();
    check_refused(east_beast2_decode_full_frozen(V4_INTEGER_TABLE_LONG,
                                                 sizeof V4_INTEGER_TABLE_LONG, &east_integer_type),
                  LONG_TABLE, "v4, read frozen as an Integer");

    clear_error();
    EastValue *ir_value = NULL;
    IRNode *ir =
        east_beast2_decode_ir(V4_INTEGER_TABLE_LONG, sizeof V4_INTEGER_TABLE_LONG, &ir_value, NULL);
    CHECK(ir == NULL && ir_value == NULL, "v4, read as IR: read, where it must be refused");
    check_words(LONG_TABLE, "v4, read as IR");

    clear_error();
    EastType *type = east_beast2_extract_type(V4_INTEGER_TABLE_LONG, sizeof V4_INTEGER_TABLE_LONG);
    CHECK(type == NULL, "v4, its type asked for: a type is given, where it must be refused");
    if (type) east_type_release(type);
    check_words(LONG_TABLE, "v4, its type asked for");

    clear_error();
    check_refused(east_beast2_decode_auto(V5_INTEGER_TABLE_LONG, sizeof V5_INTEGER_TABLE_LONG),
                  LONG_TABLE, "v5, read by its own header");
    clear_error();
    check_refused(east_beast2_decode_full(V5_INTEGER_TABLE_LONG, sizeof V5_INTEGER_TABLE_LONG,
                                          &east_integer_type),
                  LONG_TABLE, "v5, read as an Integer");
    clear_error();
    type = east_beast2_extract_type(V5_INTEGER_TABLE_LONG, sizeof V5_INTEGER_TABLE_LONG);
    CHECK(type == NULL, "v5, its type asked for: a type is given, where it must be refused");
    if (type) east_type_release(type);
    check_words(LONG_TABLE, "v5, its type asked for");
}

/* ------------------------------------------------------------------ */
/*  A string the string table does not hold                            */
/* ------------------------------------------------------------------ */

/* A String in v4 naming string 0 of a table that holds none. */
static const uint8_t V4_STRING_NOT_HELD[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a,
                                             0x04, 0x03, 0x00, 0x01, 0x01, 0x01, 0x00,
                                             0x01, 0x00, 0x01, 0x00, 0x00};

static void test_string_not_held(void)
{
    check_auto_refused_quietly(V4_STRING_NOT_HELD, sizeof V4_STRING_NOT_HELD,
                               "String table index 0 out of bounds (table has 0 entries)",
                               "a String the string table does not hold");
}

/* ------------------------------------------------------------------ */
/*  The v4 sections after the type table                               */
/* ------------------------------------------------------------------ */

/* Null in v4, each with one section a byte longer than what it holds, or cut
 * short: the type table (Null) is whole in each. */
static const uint8_t V4_NULL_STRINGS_LONG[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a,
                                               0x04, 0x03, 0x00, 0x01, 0x00, 0x02, 0x00,
                                               0x7f, 0x01, 0x00, 0x01, 0x00};
static const uint8_t V4_NULL_STACKS_LONG[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a,
                                              0x04, 0x03, 0x00, 0x01, 0x00, 0x01, 0x00,
                                              0x02, 0x00, 0x7f, 0x01, 0x00};
static const uint8_t V4_NULL_NO_ROWS_LONG[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a,
                                               0x04, 0x03, 0x00, 0x01, 0x00, 0x01, 0x00,
                                               0x01, 0x00, 0x02, 0x00, 0x7f};
/* One row, a Ref of Null, then a byte the section holds past it. */
static const uint8_t V4_NULL_ROWS_LONG[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04,
                                            0x03, 0x00, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00,
                                            0x05, 0x01, 0x02, 0x0d, 0x00, 0x7f};
/* A value table section whose length runs past the end of the blob. */
static const uint8_t V4_NULL_ROWS_CUT_SHORT[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d,
                                                 0x0a, 0x04, 0x03, 0x00, 0x01, 0x00,
                                                 0x01, 0x00, 0x01, 0x00, 0x01};
/* A value table whose one row's entry runs past the section. */
static const uint8_t V4_NULL_ROW_PAST_SECTION[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a,
                                                   0x04, 0x03, 0x00, 0x01, 0x00, 0x01, 0x00,
                                                   0x01, 0x00, 0x03, 0x01, 0x05, 0x00};
/* The same Null with every section whole: it reads. */
static const uint8_t V4_NULL[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x03,
                                  0x00, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00};

static void test_sections_after_the_type_table(void)
{
    clear_error();
    EastValue *v = east_beast2_decode_auto(V4_NULL, sizeof V4_NULL);
    CHECK(v && v->kind == EAST_VAL_NULL, "Null with every section whole does not read");
    if (v) east_value_release(v);

    check_auto_refused_quietly(V4_NULL_STRINGS_LONG, sizeof V4_NULL_STRINGS_LONG,
                               "String table size mismatch: expected offset 15, got 14",
                               "a string table longer than its strings");
    check_auto_refused_quietly(V4_NULL_STACKS_LONG, sizeof V4_NULL_STACKS_LONG,
                               "Source map section size mismatch: expected offset 17, got 16",
                               "a source map longer than its stacks");
    check_auto_refused_quietly(V4_NULL_NO_ROWS_LONG, sizeof V4_NULL_NO_ROWS_LONG,
                               "Value table section size mismatch",
                               "a value table of no rows longer than its count");
    check_auto_refused_quietly(V4_NULL_ROWS_LONG, sizeof V4_NULL_ROWS_LONG,
                               "Value table section size mismatch: expected 22, got 21",
                               "a value table longer than its rows");

    /* Refused for want of bytes, which TypeScript says in its reader's words. */
    clear_error();
    v = east_beast2_decode_auto(V4_NULL_ROWS_CUT_SHORT, sizeof V4_NULL_ROWS_CUT_SHORT);
    CHECK(v == NULL, "a value table cut short reads as null");
    if (v) east_value_release(v);
    clear_error();
    v = east_beast2_decode_auto(V4_NULL_ROW_PAST_SECTION, sizeof V4_NULL_ROW_PAST_SECTION);
    CHECK(v == NULL, "a row past its value table's section reads as null");
    if (v) east_value_release(v);

    /* The typed decoders and the IR decoder read the same sections. */
    clear_error();
    check_refused(
        east_beast2_decode_full(V4_NULL_STRINGS_LONG, sizeof V4_NULL_STRINGS_LONG, &east_null_type),
        "String table size mismatch", "a long string table, read as Null");
    clear_error();
    check_refused(east_beast2_decode_full_frozen(V4_NULL_ROWS_LONG, sizeof V4_NULL_ROWS_LONG,
                                                 &east_null_type),
                  "Value table section size mismatch", "a long value table, read frozen as Null");
    clear_error();
    v = east_beast2_decode_full(V4_NULL_ROWS_CUT_SHORT, sizeof V4_NULL_ROWS_CUT_SHORT,
                                &east_null_type);
    CHECK(v == NULL, "a value table cut short reads as null, read as Null");
    if (v) east_value_release(v);
}

int main(void)
{
    east_type_of_type_init();

    test_short_type_tables();
    test_every_reader_of_a_type_table();
    test_string_not_held();
    test_sections_after_the_type_table();

    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d check(s) failed\n", failures);
        return 1;
    }
    printf("beast2 section sizes: all checks passed\n");
    return 0;
}

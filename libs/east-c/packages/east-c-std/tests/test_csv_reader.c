/*
 * Streaming CSV reader tests on east-c (run under ASan/LSan via make leak-check-all).
 */
#include <east/east.h>
#include <east/serialization.h>
#include <east/type_of_type.h>
#include <east_std/east_std.h>

#include <locale.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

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

static EastType *struct_of(const char *field, EastType *type)
{
    return east_struct_type((const char *[]){field}, (EastType *[]){type}, 1);
}

static EastType *option_of(EastType *inner)
{
    const char *cases[] = {"none", "some"};
    EastType *types[] = {&east_null_type, inner};
    return east_variant_type(cases, types, 2);
}

static EastValue *make_config_single(const char *field, EastValue *some_val, EastType *inner_type)
{
    EastType *opt_type = option_of(inner_type);
    EastValue *opt_val = east_variant_new("some", some_val, opt_type);
    const char *names[] = {field};
    EastType *ftypes[] = {opt_type};
    EastType *cfg_type = east_struct_type(names, ftypes, 1);
    EastValue *vals[] = {opt_val};
    EastValue *cfg = east_struct_new(names, vals, 1, cfg_type);
    east_value_release(opt_val);
    east_type_release(cfg_type);
    east_type_release(opt_type);
    return cfg;
}

int main(void)
{
    east_type_of_type_init();

    EastType *str_row = struct_of("v", &east_string_type);
    EastType *int_row = struct_of("v", &east_integer_type);
    EastType *flt_row = struct_of("v", &east_float_type);
    EastType *dt_row = struct_of("v", &east_datetime_type);
    EastType *two_str = east_struct_type((const char *[]){"a", "b"},
                                         (EastType *[]){&east_string_type, &east_string_type}, 2);

    /* 0-byte input with hasHeader=false yields 0 rows cleanly. */
    {
        EastValue *b_false = east_boolean(false);
        EastValue *cfg = make_config_single("hasHeader", b_false, &east_boolean_type);
        east_value_release(b_false);

        char *err = NULL;
        EastCsvReader *r = east_csv_reader_open(NULL, 0, str_row, cfg, &err);
        CHECK(r != NULL && err == NULL, "0-byte hasHeader=false opens cleanly: %s", err ? err : "");
        if (r) {
            CHECK(east_type_equal(east_csv_reader_row_type(r), str_row), "row_type matches");
            CHECK(!east_csv_reader_more(r), "0-byte reader has no rows");
            EastValue *v = east_csv_reader_next(r, &err);
            CHECK(v == NULL && err && strcmp(err, "the reader is exhausted") == 0,
                  "exhausted error matches: %s", err ? err : "(none)");
            free(err);
            east_csv_reader_free(r);
        }
        east_value_release(cfg);
    }

    /* 0-byte input with hasHeader=true reports empty input. */
    {
        char *err = NULL;
        EastCsvReader *r = east_csv_reader_open(NULL, 0, str_row, NULL, &err);
        CHECK(r == NULL && err && strcmp(err, "CSV error: empty input (no header row)") == 0,
              "0-byte hasHeader=true fails: %s", err ? err : "(none)");
        free(err);
    }

    /* escapeChar != quoteChar: escaped escape before closing quote ("foo\\",bar) */
    {
        EastValue *esc = east_string("\\");
        EastValue *cfg = make_config_single("escapeChar", esc, &east_string_type);
        east_value_release(esc);

        const char *doc = "a,b\n\"foo\\\\\",bar\n\"foo\\\"\",baz\n";
        char *err = NULL;
        EastCsvReader *r = east_csv_reader_open(doc, strlen(doc), two_str, cfg, &err);
        CHECK(r != NULL, "escapeChar open: %s", err ? err : "");
        free(err);
        if (r) {
            CHECK(east_csv_reader_more(r), "row 1 available");
            EastValue *r1 = east_csv_reader_next(r, &err);
            CHECK(r1 != NULL, "row 1 decoded: %s", err ? err : "");
            free(err);
            if (r1) {
                EastValue *a = east_struct_get_field(r1, "a");
                EastValue *b = east_struct_get_field(r1, "b");
                CHECK(a && strcmp(a->data.string.data, "foo\\") == 0, "a is foo\\");
                CHECK(b && strcmp(b->data.string.data, "bar") == 0, "b is bar");
                east_value_release(r1);
            }
            CHECK(east_csv_reader_more(r), "row 2 available");
            EastValue *r2 = east_csv_reader_next(r, &err);
            CHECK(r2 != NULL, "row 2 decoded: %s", err ? err : "");
            free(err);
            if (r2) {
                EastValue *a = east_struct_get_field(r2, "a");
                EastValue *b = east_struct_get_field(r2, "b");
                CHECK(a && strcmp(a->data.string.data, "foo\"") == 0, "a is foo\"");
                CHECK(b && strcmp(b->data.string.data, "baz") == 0, "b is baz");
                east_value_release(r2);
            }
            CHECK(!east_csv_reader_more(r), "EOF reached");
            east_csv_reader_free(r);
        }
        east_value_release(cfg);
    }

    /* Split UTF-8 0xC2 'a' 0x80 rejected in header and data rows. */
    {
        const char bad_hdr[] = {'v', (char)0xC2, 'a', (char)0x80, '\n', '1', '\n'};
        char *err = NULL;
        EastCsvReader *r = east_csv_reader_open(bad_hdr, sizeof bad_hdr, str_row, NULL, &err);
        CHECK(r == NULL && err && strcmp(err, "CSV error: invalid UTF-8") == 0,
              "bad UTF-8 header: %s", err ? err : "(none)");
        free(err);

        const char bad_row[] = {'v', '\n', (char)0xC2, 'a', (char)0x80, '\n'};
        r = east_csv_reader_open(bad_row, sizeof bad_row, str_row, NULL, &err);
        CHECK(r != NULL, "valid header opens");
        free(err);
        if (r) {
            CHECK(east_csv_reader_more(r), "deferred error reports more=true");
            EastValue *v = east_csv_reader_next(r, &err);
            CHECK(v == NULL && err &&
                      strcmp(err, "CSV error: invalid UTF-8 at row 1, column 0") == 0,
                  "bad UTF-8 row: %s", err ? err : "(none)");
            free(err);
            CHECK(!east_csv_reader_more(r), "reader exhausted after deferred error");
            east_csv_reader_free(r);
        }
    }

    /* Embedded NUL preserved in String cells and rejected in Integer cells. */
    {
        const char nul_str[] = {'v', '\n', 'a', '\0', 'b', '\n'};
        char *err = NULL;
        EastType *arr_str = east_array_type(str_row);
        EastValue *rows =
            east_csv_decode_len_with_error(nul_str, sizeof nul_str, arr_str, NULL, &err);
        CHECK(rows != NULL, "embedded NUL string decodes: %s", err ? err : "");
        free(err);
        if (rows) {
            EastValue *r0 = east_array_get(rows, 0);
            EastValue *sv = east_struct_get_field(r0, "v");
            CHECK(sv && sv->data.string.len == 3 && sv->data.string.data[0] == 'a' &&
                      sv->data.string.data[1] == '\0' && sv->data.string.data[2] == 'b',
                  "embedded NUL preserved in String");
            east_value_release(rows);
        }
        east_type_release(arr_str);

        const char nul_int[] = {'v', '\n', '1', '\0', '2', '\n'};
        EastType *arr_int = east_array_type(int_row);
        EastValue *bad =
            east_csv_decode_len_with_error(nul_int, sizeof nul_int, arr_int, NULL, &err);
        CHECK(bad == NULL && err &&
                  strcmp(err, "CSV error: expected integer, got '1\\02' at row 1, column 0 (v)") ==
                      0,
              "embedded NUL integer rejected with \\0: %s", err ? err : "(none)");
        free(err);

        /* Embedded NUL in strict-mode unexpected header formats as \\0. */
        const char nul_strict[] = {'v', ',', 'a', '\0', 'b', '\n', '1', ',', '2', '\n'};
        EastValue *b_true = east_boolean(true);
        EastValue *strict_cfg = make_config_single("strict", b_true, &east_boolean_type);
        east_value_release(b_true);
        EastCsvReader *rs =
            east_csv_reader_open(nul_strict, sizeof nul_strict, int_row, strict_cfg, &err);
        CHECK(rs == NULL && err &&
                  strcmp(err, "CSV error: unexpected column 'a\\0b' in strict mode") == 0,
              "embedded NUL strict header rejected with \\0: %s", err ? err : "(none)");
        free(err);
        east_value_release(strict_cfg);

        /* east_csv_encode_len_with_error preserves embedded NUL and reports bad options. */
        EastType *arr_two = east_array_type(two_str);
        EastValue *arr_val = east_array_new(two_str);
        EastValue *fa = east_string_len("x\0y", 3);
        EastValue *fb = east_string("z");
        const char *fnames[] = {"a", "b"};
        EastValue *fvals[] = {fa, fb};
        EastValue *row_val = east_struct_new(fnames, fvals, 2, two_str);
        east_array_push(arr_val, row_val);
        east_value_release(fa);
        east_value_release(fb);
        east_value_release(row_val);

        size_t enc_len = 0;
        char *enc_bytes = east_csv_encode_len_with_error(arr_val, arr_two, NULL, &enc_len, &err);
        CHECK(enc_bytes != NULL && enc_len == 10 && memcmp(enc_bytes, "a,b\r\nx\0y,z", 10) == 0,
              "encode preserves embedded NUL (len=%zu)", enc_len);
        free(enc_bytes);
        free(err);

        EastValue *empty_delim = east_string("");
        EastValue *bad_cfg = make_config_single("delimiter", empty_delim, &east_string_type);
        east_value_release(empty_delim);
        enc_bytes = east_csv_encode_len_with_error(arr_val, arr_two, bad_cfg, &enc_len, &err);
        CHECK(enc_bytes == NULL && err &&
                  strstr(err, "delimiter must be a single ASCII character") != NULL,
              "encode rejects invalid delimiter with error: %s", err ? err : "(none)");
        free(err);
        east_value_release(bad_cfg);
        east_value_release(arr_val);
        east_type_release(arr_two);
        east_type_release(arr_int);
    }

    /* 200-codepoint error clipping matches JsonReader / TS CsvReader. */
    {
        char doc[300];
        int at = snprintf(doc, sizeof doc, "v\n");
        memset(doc + at, 'x', 250);
        snprintf(doc + at + 250, sizeof doc - (size_t)at - 250, "\n");
        char *err = NULL;
        EastCsvReader *r = east_csv_reader_open(doc, strlen(doc), int_row, NULL, &err);
        CHECK(r != NULL, "open for clip test");
        free(err);
        if (r) {
            EastValue *v = east_csv_reader_next(r, &err);
            CHECK(v == NULL && err != NULL, "clipped int fails");
            char want[300];
            int head = snprintf(want, sizeof want, "CSV error: expected integer, got '");
            memset(want + head, 'x', 200);
            snprintf(want + head + 200, sizeof want - (size_t)head - 200,
                     "\xE2\x80\xA6' at row 1, column 0 (v)");
            CHECK(err && strcmp(err, want) == 0, "clipped message matches:\nwant: %s\ngot:  %s",
                  want, err ? err : "(none)");
            free(err);
            east_csv_reader_free(r);
        }
    }

    /* Empty StructType({}) handled cleanly without malloc(0) UB. */
    {
        EastType *empty_struct = east_struct_type(NULL, NULL, 0);
        EastValue *b_false = east_boolean(false);
        EastValue *cfg = make_config_single("hasHeader", b_false, &east_boolean_type);
        east_value_release(b_false);

        const char *doc = "ignored\n";
        char *err = NULL;
        EastCsvReader *r = east_csv_reader_open(doc, strlen(doc), empty_struct, cfg, &err);
        CHECK(r != NULL, "empty struct opens: %s", err ? err : "");
        free(err);
        if (r) {
            CHECK(east_csv_reader_more(r), "empty struct row present");
            EastValue *v = east_csv_reader_next(r, &err);
            CHECK(v != NULL && v->kind == EAST_VAL_STRUCT && v->data.struct_.num_fields == 0,
                  "empty struct decoded");
            if (v) east_value_release(v);
            free(err);
            east_csv_reader_free(r);
        }
        east_value_release(cfg);
        east_type_release(empty_struct);
    }

    /* Unsupported field types (Never, nested Option, fake Option) refused. */
    {
        EastType *never_row = struct_of("a", &east_never_type);
        EastType *opt_int = option_of(&east_integer_type);
        EastType *opt_opt_int = option_of(opt_int);
        EastType *nested_opt = struct_of("a", opt_opt_int);
        const char *cases[] = {"none", "some"};
        EastType *fake_opt_v =
            east_variant_type(cases, (EastType *[]){&east_integer_type, &east_string_type}, 2);
        EastType *fake_opt_row = struct_of("a", fake_opt_v);

        char *err = NULL;
        CHECK(east_csv_reader_open("a\n1\n", 4, never_row, NULL, &err) == NULL,
              "Never field rejected");
        free(err);
        CHECK(east_csv_reader_open("a\n1\n", 4, nested_opt, NULL, &err) == NULL,
              "nested Option field rejected");
        free(err);
        CHECK(east_csv_reader_open("a\n1\n", 4, fake_opt_row, NULL, &err) == NULL,
              "fake Option with non-Null none rejected");
        free(err);

        east_type_release(never_row);
        east_type_release(nested_opt);
        east_type_release(opt_opt_int);
        east_type_release(opt_int);
        east_type_release(fake_opt_v);
        east_type_release(fake_opt_row);
    }

    /* DateTime UTC & range bounds. */
    {
        const char *ok_doc = "v\n2024-01-15T10:30:00\n0001-01-01T00:00:00.000Z\n";
        char *err = NULL;
        EastCsvReader *r = east_csv_reader_open(ok_doc, strlen(ok_doc), dt_row, NULL, &err);
        CHECK(r != NULL, "DateTime doc opens: %s", err ? err : "");
        free(err);
        if (r) {
            EastValue *v1 = east_csv_reader_next(r, &err);
            CHECK(v1 != NULL, "naive ISO datetime parses: %s", err ? err : "");
            if (v1) east_value_release(v1);
            free(err);
            EastValue *v2 = east_csv_reader_next(r, &err);
            CHECK(v2 != NULL &&
                      east_struct_get_field(v2, "v")->data.datetime == INT64_C(-62135596800000),
                  "0001-01-01Z parses cleanly");
            if (v2) east_value_release(v2);
            free(err);
            east_csv_reader_free(r);
        }
    }

    /* Comma-decimal LC_NUMERIC locale: "1.5" reads as 1.5, "1,5" is refused! */
    {
        const char *locales[] = {"de_DE.UTF-8", "de_DE.utf8", "de_DE", "fr_FR.UTF-8", "de-DE"};
        const char *chosen = NULL;
        for (size_t i = 0; i < sizeof locales / sizeof *locales && !chosen; i++) {
            if (setlocale(LC_NUMERIC, locales[i])) chosen = locales[i];
        }
        if (chosen && localeconv()->decimal_point[0] == ',') {
            char *err = NULL;
            const char *ok = "v\n1.5\n-0.0\n";
            EastCsvReader *r = east_csv_reader_open(ok, strlen(ok), flt_row, NULL, &err);
            CHECK(r != NULL, "locale float open");
            free(err);
            if (r) {
                EastValue *v1 = east_csv_reader_next(r, &err);
                CHECK(v1 && east_struct_get_field(v1, "v")->data.float64 == 1.5,
                      "under %s 1.5 reads as 1.5", chosen);
                if (v1) east_value_release(v1);
                free(err);
                EastValue *v2 = east_csv_reader_next(r, &err);
                CHECK(v2 && signbit(east_struct_get_field(v2, "v")->data.float64),
                      "under %s -0.0 preserves signbit", chosen);
                if (v2) east_value_release(v2);
                free(err);
                east_csv_reader_free(r);
            }

            const char *bad = "v\n\"1,5\"\n";
            r = east_csv_reader_open(bad, strlen(bad), flt_row, NULL, &err);
            free(err);
            if (r) {
                EastValue *v = east_csv_reader_next(r, &err);
                CHECK(v == NULL && err &&
                          strcmp(err,
                                 "CSV error: expected float, got '1,5' at row 1, column 0 (v)") ==
                              0,
                      "under %s '1,5' is refused: %s", chosen, err ? err : "(none)");
                if (v) east_value_release(v);
                free(err);
                east_csv_reader_free(r);
            }
            setlocale(LC_NUMERIC, "C");
        } else {
            printf("test_csv_reader: no comma-decimal locale on this host, locale case skipped\n");
        }
    }

    east_type_release(str_row);
    east_type_release(int_row);
    east_type_release(flt_row);
    east_type_release(dt_row);
    east_type_release(two_str);

    if (failures == 0) {
        printf("test_csv_reader: all cases passed\n");
        return 0;
    }
    fprintf(stderr, "test_csv_reader: %d failure(s)\n", failures);
    return 1;
}

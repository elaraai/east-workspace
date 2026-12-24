/*
 * East text gate (#964).
 *
 * A string's East text escapes `\` and `"`, and a quoted identifier's `\` and
 * a backtick: every other character is written as itself, as the TypeScript
 * printer writes it. The compliance corpus pins the printed text against
 * TypeScript's through the IR every runtime runs; this gate pins what no IR
 * reaches, the host entry points:
 *
 *   - east_parse_value, the plain entry the python bridge and the CLI read
 *     text through, refuses what east_parse_value_with_error refuses — an
 *     escape the grammar has no meaning for, which it once read with the
 *     backslash dropped, a field missing or out of order, trailing input —
 *     rather than answer a wrong value;
 *   - a string holding every control character, a NUL among them, prints and
 *     parses back at its length, through east_print_value_len and
 *     east_parse_value_len;
 *   - field and case names holding backslashes and backticks — one at the
 *     end, more than one — print every one escaped and parse back;
 *   - a string is double-quoted: a single-quoted one is refused, as
 *     TypeScript refuses it (#1135);
 *   - a back-reference is written with TypeScript's path components — a
 *     field or case named as the text spells it, a Dict key's text in
 *     brackets, a Ref's content a step `[]` down — and reads back to the one
 *     container, under a quoted name, a key holding `]` or a NUL, and round a
 *     Ref's cycle; one to nothing is refused with TypeScript's message
 *     (#1135);
 *   - a failure names what it meets where TypeScript's does — the start of the
 *     token there, a string, name or number that is itself in error among
 *     them — while such a token's own error stays where it is found; and
 *     naming the character a token starts at reads the text at its length,
 *     never past its end;
 *   - white space is what JavaScript's `\s` is and `#` starts no comment, a
 *     whole number read as a Float is the number it spells, and a failure
 *     names a whole character, at a column counted in UTF-16 units (#2107);
 *   - a value nested too deeply to print is said to be so;
 *   - a float's point is '.', whatever LC_NUMERIC the host process has set:
 *     under a comma locale 1.5 reads as 1.5 and prints as "1.5" (skipped where
 *     the host has no such locale);
 *   - a word is ASCII letters, digits and `_`, whatever LC_CTYPE the host
 *     process has set: under a one-byte locale the first byte of a wide space
 *     ends a word, and a name past ASCII is quoted (skipped alike).
 */
#include <east/east.h>

#include <ctype.h>
#include <locale.h>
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

/* The plain entry refuses `text`, and the entry that says why says `why`. */
static void refuses(const char *text, EastType *type, const char *why)
{
    EastValue *plain = east_parse_value(text, type);
    CHECK(plain == NULL, "east_parse_value refuses %s", text);
    if (plain) east_value_release(plain);
    char *err = NULL;
    EastValue *v = east_parse_value_with_error(text, type, &err);
    CHECK(v == NULL && err && strstr(err, why),
          "east_parse_value_with_error refuses %s saying %s, got %s", text, why,
          err ? err : "(no message)");
    if (v) east_value_release(v);
    free(err);
}

static void test_refusals(void)
{
    /* Escapes the grammar has no meaning for: once read as "atb", "au0009b" */
    refuses("\"a\\tb\"", &east_string_type, "unexpected escape sequence in string");
    refuses("\"a\\u0009b\"", &east_string_type, "unexpected escape sequence in string");
    refuses("\"a\\nb\"", &east_string_type, "unexpected escape sequence in string");
    refuses("\"ok\" more", &east_string_type, "unexpected input after parsed value");

    /* A struct is read whole and in order: a missing field was once null */
    const char *names[2] = {"a", "b"};
    EastType *types[2] = {&east_integer_type, &east_integer_type};
    EastType *ab = east_struct_type(names, types, 2);
    refuses("(a=1)", ab, "missing required field 'b'");
    refuses("(b=2, a=1)", ab, "unknown field 'b'");
    east_type_release(ab);

    /* A quoted name holds only the two escapes, and closes */
    const char *id[1] = {"id"};
    EastType *one[1] = {&east_integer_type};
    EastType *s = east_struct_type(id, one, 1);
    refuses("(`id\\x`=1)", s, "missing required field 'id'");
    east_type_release(s);
    const char *spaced[1] = {"a b"};
    EastType *v = east_variant_type(spaced, one, 1);
    refuses(".`a\\x` 1", v, "unexpected escape sequence in identifier");
    refuses(".`a b 1", v, "unterminated identifier (missing closing `)");
    east_type_release(v);

    /* A string is double-quoted: a single-quoted one was once read as one */
    refuses("'a'", &east_string_type, "expected '\"', got '''");
    refuses("\"a\\'b\"", &east_string_type, "unexpected escape sequence in string");

    /* A back-reference to nothing the text holds, or above its root */
    const char *pair[2] = {"a", "b"};
    EastType *ints = east_array_type(&east_integer_type);
    EastType *arrays[2] = {ints, ints};
    EastType *two = east_struct_type(pair, arrays, 2);
    refuses("(a=[1], b=1#.c)", two, "undefined reference 1#.c at .b");
    refuses("(a=[1], b=3#)", two,
            "invalid reference 3#: Invalid relative reference: going up 3 levels from depth 1");
    /* A reference's count of levels is digits alone: a signed one was once
     * read as a count wrapped round, far above the root */
    refuses("(a=[1], b=-1#.a)", two, "expected '[' to start array at .b");
    east_type_release(two);

    /* A back-reference to a container of another type than the text expects
     * where it stands, which read would be a value of the wrong type (#1139) */
    EastType *ints_dict = east_dict_type(&east_integer_type, &east_integer_type);
    EastType *dict_types[2] = {ints, ints_dict};
    EastType *to_dict = east_struct_type(pair, dict_types, 2);
    refuses("(a=[1], b=1#.a)", to_dict,
            "invalid reference 1#.a: it names a value of another type at .b");
    east_type_release(to_dict);
    east_type_release(ints_dict);
    EastType *strings = east_array_type(&east_string_type);
    EastType *string_types[2] = {ints, strings};
    EastType *to_strings = east_struct_type(pair, string_types, 2);
    refuses("(a=[1], b=1#.a)", to_strings,
            "invalid reference 1#.a: it names a value of another type at .b");
    east_type_release(to_strings);
    east_type_release(strings);
    const char *ref_pair[2] = {"r", "x"};
    EastType *ref_ints = east_ref_type(ints);
    EastType *ref_types[2] = {ref_ints, ints};
    EastType *to_ref = east_struct_type(ref_pair, ref_types, 2);
    refuses("(r=&[1], x=1#.r)", to_ref,
            "invalid reference 1#.r: it names a value of another type at .x");
    east_type_release(to_ref);
    east_type_release(ref_ints);
    east_type_release(ints);
}

/* `value` prints as exactly `want` (`want_len` bytes) and parses back, both at
 * their length; the value read back is the caller's. */
static EastValue *reads_back(EastValue *value, EastType *type, const char *want, size_t want_len,
                             const char *what)
{
    size_t len = 0;
    char *text = east_print_value_len(value, type, &len);
    CHECK(text && len == want_len && memcmp(text, want, want_len) == 0,
          "%s prints as TypeScript does, got %.*s", what, (int)len, text ? text : "");
    char *err = NULL;
    EastValue *back = text ? east_parse_value_len(text, len, type, &err) : NULL;
    CHECK(back != NULL, "%s parses back: %s", what, err ? err : "");
    free(err);
    free(text);
    return back;
}

/* `value` prints as exactly `want` (`want_len` bytes) and parses back equal,
 * both at their length. */
static void round_trips(EastValue *value, EastType *type, const char *want, size_t want_len,
                        const char *what)
{
    EastValue *back = reads_back(value, type, want, want_len, what);
    CHECK(!back || east_value_equal(back, value), "%s parses back equal", what);
    if (back) east_value_release(back);
}

static void test_strings(void)
{
    /* Every C0 control character, a NUL first among them, DEL, a quote and a
     * backslash: only the last two are escaped. */
    char raw[40];
    size_t n = 0;
    for (int c = 0; c < 32; c++)
        raw[n++] = (char)c;
    raw[n++] = 0x7f;
    raw[n++] = '"';
    raw[n++] = '\\';
    char want[48];
    size_t w = 0;
    want[w++] = '"';
    for (size_t i = 0; i < n; i++) {
        if (raw[i] == '"' || raw[i] == '\\') want[w++] = '\\';
        want[w++] = raw[i];
    }
    want[w++] = '"';
    EastValue *s = east_string_len(raw, n);
    round_trips(s, &east_string_type, want, w, "a string of every control character");
    east_value_release(s);

    /* Text holding a NUL, read at its length: the NUL is the string's */
    const char text[] = {'"', 'a', '\0', 'b', '"'};
    char *err = NULL;
    EastValue *at_length = east_parse_value_len(text, sizeof(text), &east_string_type, &err);
    CHECK(at_length && at_length->data.string.len == 3 &&
              memcmp(at_length->data.string.data, "a\0b", 3) == 0,
          "a NUL in the text is read as itself: %s", err ? err : "");
    if (at_length) east_value_release(at_length);
    free(err);
}

static void test_identifiers(void)
{
    struct {
        const char *name;
        const char *field_text;
        const char *case_text;
    } names[] = {
        {"a\\", "(`a\\\\`=1)", ".`a\\\\` 1"},
        {"a`", "(`a\\``=1)", ".`a\\`` 1"},
        {"a\\b\\c", "(`a\\\\b\\\\c`=1)", ".`a\\\\b\\\\c` 1"},
        {"a`b`c", "(`a\\`b\\`c`=1)", ".`a\\`b\\`c` 1"},
        {"my case", "(`my case`=1)", ".`my case` 1"},
    };
    for (size_t i = 0; i < sizeof(names) / sizeof(names[0]); i++) {
        const char *name[1] = {names[i].name};
        EastType *types[1] = {&east_integer_type};

        EastType *st = east_struct_type(name, types, 1);
        EastValue *field[1] = {east_integer(1)};
        EastValue *sv = east_struct_new(name, field, 1, st);
        round_trips(sv, st, names[i].field_text, strlen(names[i].field_text), names[i].field_text);
        east_value_release(field[0]);
        east_value_release(sv);
        east_type_release(st);

        EastType *vt = east_variant_type(name, types, 1);
        EastValue *payload = east_integer(1);
        EastValue *vv = east_variant_new(names[i].name, payload, vt);
        round_trips(vv, vt, names[i].case_text, strlen(names[i].case_text), names[i].case_text);
        east_value_release(payload);
        east_value_release(vv);
        east_type_release(vt);
    }
}

/* An array of two integers */
static EastValue *ints_of(int64_t a, int64_t b)
{
    EastValue *arr = east_array_new(&east_integer_type);
    EastValue *x = east_integer(a);
    EastValue *y = east_integer(b);
    east_array_push(arr, x);
    east_array_push(arr, y);
    east_value_release(x);
    east_value_release(y);
    return arr;
}

/* A struct of `holder`, typed `holder_type` and holding `shared`, and then
 * `shared` again: it prints as `want` (`want_len` bytes), and reads back
 * equal, with its second field the very array `held` finds in its first. */
static void shares(const char *holder_name, EastType *holder_type, EastValue *holder,
                   const char *shared_name, EastValue *shared, const char *want, size_t want_len,
                   EastValue *(*held)(EastValue *), const char *what)
{
    const char *names[2] = {holder_name, shared_name};
    EastType *types[2] = {holder_type, east_array_type(&east_integer_type)};
    EastType *st = east_struct_type(names, types, 2);
    EastValue *fields[2] = {holder, shared};
    EastValue *sv = east_struct_new(names, fields, 2, st);
    EastValue *back = reads_back(sv, st, want, want_len, what);
    if (back) {
        CHECK(east_value_equal(back, sv), "%s reads back equal", what);
        CHECK(held(east_struct_get_field_idx(back, 0)) == east_struct_get_field_idx(back, 1),
              "%s reads back to the one array", what);
        east_value_release(back);
    }
    east_value_release(sv);
    east_type_release(st);
}

static EastValue *dict_a_bracket_b(EastValue *d)
{
    EastValue *key = east_string("a]b");
    EastValue *v = east_dict_get(d, key);
    east_value_release(key);
    return v;
}

static EastValue *dict_say_quote(EastValue *d)
{
    EastValue *key = east_string("say \"]\" \\");
    EastValue *v = east_dict_get(d, key);
    east_value_release(key);
    return v;
}

static EastValue *dict_a_nul_c(EastValue *d)
{
    EastValue *key = east_string_len("a\0c", 3);
    EastValue *v = east_dict_get(d, key);
    east_value_release(key);
    return v;
}

static EastValue *variant_payload(EastValue *v)
{
    return v->data.variant.value;
}

static EastValue *itself(EastValue *v)
{
    return v;
}

static void test_back_references(void)
{
    EastType *ints = east_array_type(&east_integer_type);

    /* Under a quoted field name: the reference names the field as the text
     * spells it */
    {
        EastValue *shared = ints_of(1, 2);
        const char want[] = "(`a b`=[1, 2], c=1#.`a b`)";
        shares("a b", ints, shared, "c", shared, want, sizeof(want) - 1, itself,
               "a back-reference under a quoted field name");
        east_value_release(shared);
    }

    /* Under a Dict key holding `]`: the key's text is taken whole */
    {
        EastValue *shared = ints_of(1, 2);
        EastType *dt = east_dict_type(&east_string_type, ints);
        EastValue *d = east_dict_new(&east_string_type, ints);
        EastValue *key = east_string("a]b");
        east_dict_set(d, key, shared);
        const char want[] = "(d={\"a]b\":[1, 2]}, x=1#.d[\"a]b\"])";
        shares("d", dt, d, "x", shared, want, sizeof(want) - 1, dict_a_bracket_b,
               "a back-reference under a Dict key holding ]");
        east_value_release(key);
        east_value_release(d);
        east_value_release(shared);
        east_type_release(dt);
    }

    /* Under a Dict key holding a quote, a `]` and a backslash, each escaped in
     * the key's text: an escaped quote ends no string */
    {
        EastValue *shared = ints_of(1, 2);
        EastType *dt = east_dict_type(&east_string_type, ints);
        EastValue *d = east_dict_new(&east_string_type, ints);
        EastValue *key = east_string("say \"]\" \\");
        east_dict_set(d, key, shared);
        const char want[] = "(d={\"say \\\"]\\\" \\\\\":[1, 2]}, x=1#.d[\"say \\\"]\\\" \\\\\"])";
        shares("d", dt, d, "x", shared, want, sizeof(want) - 1, dict_say_quote,
               "a back-reference under a Dict key holding an escaped quote");
        east_value_release(key);
        east_value_release(d);
        east_value_release(shared);
        east_type_release(dt);
    }

    /* Under one of two Dict keys alike up to a NUL: a key's text is matched
     * at its length, so the reference names the second, not the first */
    {
        EastValue *first = ints_of(1, 2);
        EastValue *shared = ints_of(3, 4);
        EastType *dt = east_dict_type(&east_string_type, ints);
        EastValue *d = east_dict_new(&east_string_type, ints);
        EastValue *k1 = east_string_len("a\0b", 3);
        EastValue *k2 = east_string_len("a\0c", 3);
        east_dict_set(d, k1, first);
        east_dict_set(d, k2, shared);
        const char want[] = "(d={\"a\0b\":[1, 2],\"a\0c\":[3, 4]}, x=1#.d[\"a\0c\"])";
        shares("d", dt, d, "x", shared, want, sizeof(want) - 1, dict_a_nul_c,
               "a back-reference under a Dict key holding a NUL");
        east_value_release(k1);
        east_value_release(k2);
        east_value_release(d);
        east_value_release(first);
        east_value_release(shared);
        east_type_release(dt);
    }

    /* Under a quoted case name: the case is a step down, named as the text
     * spells it */
    {
        EastValue *shared = ints_of(1, 2);
        const char *cases[2] = {"my case", "other"};
        EastType *case_types[2] = {ints, &east_null_type};
        EastType *vt = east_variant_type(cases, case_types, 2);
        EastValue *v = east_variant_new("my case", shared, vt);
        const char want[] = "(v=.`my case` [1, 2], x=1#.v.`my case`)";
        shares("v", vt, v, "x", shared, want, sizeof(want) - 1, variant_payload,
               "a back-reference under a quoted case name");
        east_value_release(v);
        east_value_release(shared);
        east_type_release(vt);
    }

    /* Through a Ref: its content is a step `[]` down from it */
    {
        EastValue *shared = ints_of(1, 2);
        EastType *rt = east_ref_type(ints);
        EastValue *r = east_ref_new(shared);
        const char want[] = "(r=&[1, 2], x=1#.r[])";
        shares("r", rt, r, "x", shared, want, sizeof(want) - 1, east_ref_get,
               "a back-reference to a Ref's content");
        east_value_release(r);
        east_value_release(shared);
        east_type_release(rt);
    }

    /* Round a Ref's cycle, Node = Ref<Array<Node>>: the Ref is registered
     * before its content, so the reference in it reads back to the Ref */
    {
        EastType *rec = east_recursive_type_new();
        east_recursive_type_set(rec, east_ref_type(east_array_type(rec)));
        EastType *node = east_recursive_type_intern(rec);
        EastValue *arr = east_array_new(node);
        EastValue *r = east_ref_new(arr);
        east_array_push(arr, r);
        east_value_release(arr);
        EastValue *back = reads_back(r, node, "&[2#]", 5, "a Ref's cycle");
        if (back) {
            CHECK(east_array_get(east_ref_get(back), 0) == back, "a Ref's cycle reads back to it");
            east_ref_set(back, east_null());
            east_value_release(back);
        }
        east_ref_set(r, east_null());
        east_value_release(r);
    }

    east_type_release(ints);
}

/* ------------------------------------------------------------------ */
/*  What the text holds is untrusted                                   */
/* ------------------------------------------------------------------ */

/* refuses(), for `len` bytes of text that may hold a NUL */
static void refuses_len(const char *text, size_t len, EastType *type, const char *why,
                        const char *what)
{
    EastValue *plain = east_parse_value_len(text, len, type, NULL);
    CHECK(plain == NULL, "%s is refused", what);
    if (plain) east_value_release(plain);
    char *err = NULL;
    EastValue *v = east_parse_value_len(text, len, type, &err);
    CHECK(v == NULL && err && strstr(err, why), "%s is refused saying %s, got %s", what, why,
          err ? err : "(no message)");
    if (v) east_value_release(v);
    free(err);
}

/* `text` parses; the value is the caller's */
static EastValue *parses(const char *text, EastType *type)
{
    char *err = NULL;
    EastValue *v = east_parse_value_with_error(text, type, &err);
    CHECK(v != NULL, "%s parses: %s", text, err ? err : "");
    free(err);
    return v;
}

/* A Dict key given twice: the later value stands, and a back-reference to
 * the key's path names it; one into the value the later replaced still names
 * what was read there, as TypeScript's map of paths keeps it. The replaced
 * value was once freed while the parse still named it. */
static void test_duplicate_keys(void)
{
    EastType *ints = east_array_type(&east_integer_type);
    EastType *dt = east_dict_type(&east_string_type, ints);
    EastValue *d = parses("{\"a\": [1], \"a\": [2], \"b\": 1#[\"a\"]}", dt);
    if (d) {
        EastValue *a_key = east_string("a");
        EastValue *b_key = east_string("b");
        EastValue *a = east_dict_get(d, a_key);
        EastValue *b = east_dict_get(d, b_key);
        CHECK(a && a == b, "the back-reference names the value the key holds now");
        CHECK(a && a->data.array.len == 1 && a->data.array.items[0]->data.integer == 2,
              "the later value stands");
        east_value_release(a_key);
        east_value_release(b_key);
        east_value_release(d);
    }

    const char *names[2] = {"d", "x"};
    EastType *nested = east_dict_type(&east_string_type, east_array_type(ints));
    EastType *types[2] = {nested, ints};
    EastType *st = east_struct_type(names, types, 2);
    EastValue *s = parses("(d={\"a\":[[1],[9]], \"a\":[[2]]}, x=1#.d[\"a\"][1])", st);
    if (s) {
        EastValue *x = east_struct_get_field_idx(s, 1);
        CHECK(x && x->kind == EAST_VAL_ARRAY && x->data.array.len == 1 &&
                  x->data.array.items[0]->data.integer == 9,
              "a reference into a replaced value names what was read there");
        east_value_release(s);
    }
    east_type_release(st);
    east_type_release(dt);
}

/* A matrix's rows all as wide as its first, held so after every row is
 * read, as TypeScript holds them: a ragged one was once copied whole into
 * the first row's width times the rows. */
static void test_matrix_rows(void)
{
    EastType *mt = east_matrix_type(&east_float_type);
    refuses_len("mat[[1],[2,3]]", 14, mt, "matrix row 1 has 2 columns, expected 1 (line 1, col 14)",
                "a second row wider than the first");
    refuses_len("mat[[],[1,2]]", 13, mt, "matrix row 1 has 2 columns, expected 0",
                "a row wider than an empty first");
    refuses_len("mat[[1,2],[3],[4]]", 18, mt, "matrix row 1 has 1 columns, expected 2",
                "a row narrower than the first");
    refuses_len("mat[[1,2],[3],[x]]", 18, mt, "expected float, got 'x' at [2][0]",
                "an element no row can read, before the widths");
    EastValue *m = parses("mat[[1, 2], [3, 4], [5, 6]]", mt);
    CHECK(m && m->data.matrix.rows == 3 && m->data.matrix.cols == 2 &&
              ((double *)m->data.matrix.data)[5] == 6.0,
          "a matrix of equal rows reads");
    if (m) east_value_release(m);
    EastValue *empty_rows = parses("mat[[], []]", mt);
    CHECK(empty_rows && empty_rows->data.matrix.rows == 2 && empty_rows->data.matrix.cols == 0,
          "rows of no columns read");
    if (empty_rows) east_value_release(empty_rows);
    east_type_release(mt);
}

/* A Recursive type nests as deep as the text does; a value deeper than
 * EAST_TEXT_MAX_DEPTH (2048) levels is refused rather than recursed into,
 * which once ran off the C stack, and none deeper is printed. */
static char *nested_text(size_t depth)
{
    char *text = malloc(2 * depth + 1);
    if (!text) return NULL;
    memset(text, '[', depth);
    memset(text + depth, ']', depth);
    text[2 * depth] = '\0';
    return text;
}

static EastValue *nested_value(EastType *node, size_t depth)
{
    EastValue *v = east_array_new(node);
    for (size_t i = 1; i < depth; i++) {
        EastValue *outer = east_array_new(node);
        east_array_push(outer, v);
        east_value_release(v);
        v = outer;
    }
    return v;
}

static void test_nesting(void)
{
    EastType *rec = east_recursive_type_new();
    east_recursive_type_set(rec, east_array_type(rec));
    EastType *node = east_recursive_type_intern(rec);

    char *at_bound = nested_text(2048);
    EastValue *v = at_bound ? parses(at_bound, node) : NULL;
    CHECK(v != NULL, "2048 levels read");
    if (v) east_value_release(v);
    free(at_bound);

    char *past = nested_text(2049);
    if (past) refuses_len(past, strlen(past), node, "value nests deeper than 2048", "2049 levels");
    free(past);

    char *million = nested_text(1000000);
    if (million)
        refuses_len(million, strlen(million), node, "value nests deeper than 2048",
                    "a million levels");
    free(million);

    EastValue *deepest = nested_value(node, 2048);
    size_t len = 0;
    char *text = east_print_value_len(deepest, node, &len);
    CHECK(text && len == 2 * 2048, "a value of 2048 levels prints");
    free(text);
    east_value_release(deepest);

    EastValue *deeper = nested_value(node, 3000);
    text = east_print_value(deeper, node);
    CHECK(text == NULL, "a value deeper than any parser reads prints nothing");
    free(text);
    char *why = east_builtin_get_error();
    CHECK(why && strstr(why, "nested too deeply"), "and the printer says why: %s",
          why ? why : "(nothing)");
    free(why);
    east_value_release(deeper);

    /* A type's text nests no deeper than a value's */
    size_t n = 1000000;
    char *type_text = malloc(7 * n + 9);
    if (type_text) {
        for (size_t i = 0; i < n; i++)
            memcpy(type_text + 7 * i, ".Array ", 7);
        memcpy(type_text + 7 * n, ".Integer", 9);
        CHECK(east_parse_type(type_text) == NULL, "a type of a million levels is refused");
        free(type_text);
    }
}

/* A field's or case's name is matched whole: a quoted one holding a NUL was
 * once read up to it, as the name before it. */
static void test_names_whole(void)
{
    const char *a[1] = {"a"};
    EastType *one[1] = {&east_integer_type};
    EastType *st = east_struct_type(a, one, 1);
    const char field[] = "(`a\0x`=1)";
    refuses_len(field, sizeof(field) - 1, st, "unknown field 'a", "a field name holding a NUL");
    east_type_release(st);

    EastType *vt = east_variant_type(a, one, 1);
    const char tag[] = ".`a\0x` 1";
    refuses_len(tag, sizeof(tag) - 1, vt, "unknown variant case", "a case name holding a NUL");
    east_type_release(vt);

    /* The cases a refusal lists are named as the text spells them */
    const char *two[2] = {"my case", "b"};
    EastType *ints[2] = {&east_integer_type, &east_integer_type};
    EastType *spaced = east_variant_type(two, ints, 2);
    refuses_len(".zz 1", 5, spaced, "unknown variant case .zz, expected one of: .b, .`my case`",
                "a case the type does not have");
    east_type_release(spaced);
}

/* A DateTime is what TypeScript's parser reads: four digits of year and no
 * sign, and nothing after the milliseconds, the next day's 24:00:00 among
 * them. A wider year once overflowed the sum that makes its milliseconds. */
static void test_datetimes(void)
{
    EastType *dt = &east_datetime_type;
    EastValue *v = parses("2024-01-01T24:00:00", dt);
    CHECK(v && v->data.datetime == INT64_C(1704153600000), "24:00:00 is the next day's start");
    if (v) east_value_release(v);
    v = parses("2024-02-30T00:00:00", dt);
    CHECK(v && v->data.datetime == INT64_C(1709251200000), "a day past the month's end rolls on");
    if (v) east_value_release(v);
    v = parses("2024-01-01T00:00:00.5", dt);
    CHECK(v && v->data.datetime == INT64_C(1704067200500), "one digit of fraction is tenths");
    if (v) east_value_release(v);

    refuses_len("2024-01-01T00:00:00Z", 20, dt,
                "unexpected input after parsed value (line 1, col 20)", "a Z after a DateTime");
    refuses_len("-0001-01-01T00:00:00", 20, dt,
                "invalid DateTime value, got \"-0001-01-01T00:00:00\"", "a signed year");
    refuses_len("2024-01-01T24:00:01", 19, dt, "invalid DateTime value", "a second past 24:00");
    refuses_len("12345-01-01T00:00:00", 20, dt,
                "expected DateTime in format YYYY-MM-DDTHH:MM:SS.sss", "a year of five digits");
    refuses_len("-470000000-01-01T00:00:00", 25, dt,
                "expected DateTime in format YYYY-MM-DDTHH:MM:SS.sss", "a year far off");
    EastType *at = east_array_type(dt);
    refuses_len("[2024-01-01T00:00:00+05:00]", 27, at,
                "expected ',' or ']' after array element (line 1, col 21)", "an offset");
    east_type_release(at);
}

/* A string's first bad escape is its error, as TypeScript stops at it; one
 * that ended the text after it once replaced it, and lost its message. */
static void test_string_errors(void)
{
    refuses_len("\"a\\q\\", 5, &east_string_type, "unexpected escape sequence in string",
                "a bad escape before an unterminated one");
}

/* refuses_len(), the text read from a buffer holding it and nothing after:
 * a read past its end is the leak checker's to find */
static void refuses_exactly(const char *text, EastType *type, const char *why, const char *what)
{
    size_t len = strlen(text);
    char *bytes = malloc(len ? len : 1);
    CHECK(bytes != NULL, "%s: no memory for the text", what);
    if (!bytes) return;
    memcpy(bytes, text, len);
    refuses_len(bytes, len, type, why, what);
    free(bytes);
}

/* A failure stands where TypeScript's does: at the start of the token it
 * meets, a string, name or number in error among them, whose own error is
 * placed where it was found. Naming the character a token starts at once
 * scanned the text on to a NUL, past the end of text read at its length. */
static void test_where_failures_stand(void)
{
    const char *cases[2] = {"none", "some"};
    EastType *case_types[2] = {&east_null_type, &east_float_type};
    EastType *option = east_variant_type(cases, case_types, 2);
    refuses_exactly(".none\"", option, "expected null, got '\"' at .none (line 1, col 6)",
                    "a quote after a case of no value");
    refuses_exactly(".none 1e", option, "expected null, got '1' at .none (line 1, col 7)",
                    "an exponent of no digits after a case of no value");
    refuses_exactly(".none `ab", option, "expected null, got '`' at .none (line 1, col 7)",
                    "an unclosed name after a case of no value");
    east_type_release(option);

    refuses_exactly("5 \"abc", &east_integer_type,
                    "unexpected input after parsed value (line 1, col 3)",
                    "an unclosed string after a value");
    refuses_exactly("5 1e", &east_integer_type,
                    "unexpected input after parsed value (line 1, col 3)",
                    "an exponent of no digits after a value");
    EastType *ints = east_array_type(&east_integer_type);
    refuses_exactly("[1 \"abc", ints, "expected ',' or ']' after array element (line 1, col 4)",
                    "an unclosed string after an element");
    east_type_release(ints);
    const char *a[1] = {"a"};
    EastType *one[1] = {&east_integer_type};
    EastType *st = east_struct_type(a, one, 1);
    refuses_exactly("(`ab", st, "missing required field 'a' (line 1, col 2)",
                    "an unclosed field name");
    east_type_release(st);

    /* A string's own error stays where it is found */
    refuses_exactly("\"ab\ncd", &east_string_type,
                    "unterminated string (missing closing quote) (line 2, col 3)",
                    "a string the text ends in");
    refuses_exactly("\"a\\qb\"", &east_string_type,
                    "unexpected escape sequence in string (line 1, col 4)", "a bad escape");
}

/* A failure names the whole character it meets, once a byte of one, and a
 * column is a UTF-16 unit's, as JavaScript counts: an emoji is two. */
static void test_failures_past_ascii(void)
{
    refuses_exactly("\xC3\xA9", &east_integer_type,
                    "expected integer, got '\xC3\xA9' (line 1, col 1)", "a letter of two bytes");
    refuses_exactly("\xF0\x9F\x98\x80", &east_integer_type,
                    "expected integer, got '\xF0\x9F\x98\x80' (line 1, col 1)", "an emoji");
    EastType *strings = east_array_type(&east_string_type);
    refuses_exactly("[\"\xC3\xA9\", x]", strings, "expected '\"', got 'x' at [1] (line 1, col 7)",
                    "a value after a letter of two bytes");
    refuses_exactly("[\"\xF0\x9F\x98\x80\", x]", strings,
                    "expected '\"', got 'x' at [1] (line 1, col 8)", "a value after an emoji");
    refuses_exactly("[\"\xF0\x9F\x98\x80\\q\"]", strings,
                    "unexpected escape sequence in string at [0] (line 1, col 6)",
                    "a bad escape after an emoji");
    /* White space cut short by the end is no white space, and nothing past
     * the end is read to tell */
    refuses_exactly("1\xE3\x80", &east_integer_type,
                    "unexpected input after parsed value (line 1, col 2)",
                    "two bytes of a wide space's three");
    east_type_release(strings);
}

/* The printer finds a variant's case by its name in the type it prints as:
 * a value made as a narrower variant was once printed through the case at
 * its own index in the wider type. */
static void test_variant_by_name(void)
{
    const char *narrow_names[1] = {"b"};
    EastType *narrow_types[1] = {&east_integer_type};
    EastType *narrow = east_variant_type(narrow_names, narrow_types, 1);
    const char *wide_names[2] = {"a", "b"};
    EastType *wide_types[2] = {east_array_type(&east_integer_type), &east_integer_type};
    EastType *wide = east_variant_type(wide_names, wide_types, 2);
    EastValue *five = east_integer(5);
    EastValue *v = east_variant_new("b", five, narrow);
    char *text = east_print_value(v, wide);
    CHECK(text && strcmp(text, ".b 5") == 0, "a narrower variant prints as its case, got %s",
          text ? text : "(nothing)");
    free(text);
    east_value_release(v);
    east_value_release(five);
}

/* A Float element of a vector prints as a Float does, -0.0 among them, as
 * TypeScript prints it. */
static void test_vector_floats(void)
{
    EastType *vt = east_vector_type(&east_float_type);
    EastValue *v = east_vector_new(&east_float_type, 2);
    ((double *)v->data.vector.data)[0] = -0.0;
    ((double *)v->data.vector.data)[1] = 2.0;
    char *text = east_print_value(v, vt);
    CHECK(text && strcmp(text, "vec[-0.0, 2.0]") == 0, "a vector's -0.0 prints, got %s",
          text ? text : "(nothing)");
    free(text);
    east_value_release(v);
}

/* A paged collection prints as the collection it pages: it was once read as
 * an array's fields. */
static void test_paged(void)
{
    EastType *at = east_array_type(&east_integer_type);
    EastValue *arr = east_array_new(&east_integer_type);
    for (int64_t i = 1; i <= 3; i++) {
        EastValue *x = east_integer(i);
        east_array_push(arr, x);
        east_value_release(x);
    }
    ByteBuffer *blob = east_beast2_encode_paged(arr, at, EAST_BEAST2_CODEC_NONE);
    CHECK(blob != NULL, "the array encodes paged");
    if (blob) {
        uint8_t *data = blob->data;
        size_t len = blob->len;
        blob->data = NULL;
        byte_buffer_free(blob);
        EastValue *paged = east_beast2_open_paged(data, len, at);
        CHECK(paged && paged->kind == EAST_VAL_PAGED, "it opens paged");
        if (!paged) free(data);
        char *text = paged ? east_print_value(paged, at) : NULL;
        CHECK(text && strcmp(text, "[1, 2, 3]") == 0, "a paged array prints its elements, got %s",
              text ? text : "(nothing)");
        free(text);
        if (paged) east_value_release(paged);
    }
    east_value_release(arr);
}

/* Type text is read as TypeScript prints a type's value: each attribute once,
 * in order, and a Vector or Matrix of Floats, Integers or Booleans alone. */
static void test_type_text(void)
{
    const char *printed =
        ".Struct [(name=\"a\", type=.Array .Integer), (name=\"b c\", type=.Variant "
        "[(name=\"none\", "
        "type=.Null), (name=\"some\", type=.Float)]), (name=\"d\", type=.Dict (key=.String, "
        "value=.Vector .Boolean)), (name=\"f\", type=.Function (inputs=[.Integer, .String], "
        "output=.Matrix .Float))]";
    EastType *t = east_parse_type(printed);
    char *back = t ? east_print_type(t) : NULL;
    CHECK(back && strcmp(back, printed) == 0, "a printed type reads back, got %s",
          back ? back : "(nothing)");
    free(back);

    CHECK(east_parse_type(".Vector .Set .Integer") == NULL, "a Vector of Sets is refused");
    CHECK(east_parse_type(".Matrix .String") == NULL, "a Matrix of Strings is refused");
    CHECK(east_parse_type(".Dict (key=.String, key=.Integer, value=.Float)") == NULL,
          "a Dict's key given twice is refused");
    CHECK(east_parse_type(".Struct [(name=\"a\", name=\"b\", type=.Integer)]") == NULL,
          "a field's name given twice is refused");
    CHECK(east_parse_type(".Struct [(type=.Integer, name=\"a\")]") == NULL,
          "a field's attributes out of order are refused");

    /* Inputs given twice: once read into a fresh array as many as the first
     * held */
    static const char head[] = ".Function (inputs=[.Integer";
    static const char next[] = ", .Integer";
    static const char tail[] = "], inputs=[], output=.Null)";
    char fn[sizeof head + 19 * sizeof next + sizeof tail]; /* twenty inputs: room for each part */
    size_t at = sizeof head - 1;
    memcpy(fn, head, at);
    for (int i = 1; i < 20; i++) {
        memcpy(fn + at, next, sizeof next - 1);
        at += sizeof next - 1;
    }
    memcpy(fn + at, tail, sizeof tail); /* its NUL too */
    CHECK(east_parse_type(fn) == NULL, "a function's inputs given twice are refused");

    /* Text a type's tokens never close: a bad escape in a string, then one
     * at its end */
    CHECK(east_parse_type("\x19\x0fsome\"&`\\`\\?\\") == NULL, "text that is no type is refused");
}

/* East text spells a float's point '.', as JSON and CSV do, whatever
 * LC_NUMERIC the host has set — python sets one for a whole process. The C
 * library's strtod reads the host's point: under a comma locale it stops at
 * the '.', and 1.5 was once read as 1. */
static void test_float_locale(void)
{
    const char *locales[] = {"de_DE.UTF-8", "de_DE.utf8", "de_DE", "fr_FR.UTF-8", "de-DE"};
    const char *chosen = NULL;
    for (size_t i = 0; i < sizeof locales / sizeof *locales && !chosen; i++) {
        if (setlocale(LC_NUMERIC, locales[i])) chosen = locales[i];
    }
    if (!chosen || localeconv()->decimal_point[0] != ',') {
        setlocale(LC_NUMERIC, "C");
        printf(
            "east text gate: no comma-decimal locale on this host, the locale case is skipped\n");
        return;
    }

    struct {
        const char *text;
        double value;
    } floats[] = {{"1.5", 1.5}, {"-0.25", -0.25}, {"2.5e-3", 2.5e-3}, {"1e21", 1e21}};
    for (size_t i = 0; i < sizeof floats / sizeof *floats; i++) {
        EastValue *want = east_float(floats[i].value);
        char *err = NULL;
        EastValue *got = east_parse_value_with_error(floats[i].text, &east_float_type, &err);
        CHECK(got && east_value_equal(got, want), "under %s %s reads as itself: %s", chosen,
              floats[i].text, err ? err : "(another value)");
        if (got) east_value_release(got);
        free(err);
        /* ... and prints with the same point, so its text reads back */
        size_t len = 0;
        char *text = east_print_value_len(want, &east_float_type, &len);
        CHECK(text && memchr(text, ',', len) == NULL, "under %s %s prints with no comma, got %s",
              chosen, floats[i].text, text ? text : "(nothing)");
        EastValue *back = text ? east_parse_value_len(text, len, &east_float_type, NULL) : NULL;
        CHECK(back && east_value_equal(back, want), "under %s %s prints and reads back", chosen,
              floats[i].text);
        if (back) east_value_release(back);
        free(text);
        east_value_release(want);
    }

    /* A comma is the grammar's separator, never a point */
    EastType *floats_type = east_array_type(&east_float_type);
    EastValue *pair = east_array_new(&east_float_type);
    EastValue *one = east_float(1.0);
    EastValue *five = east_float(5.0);
    east_array_push(pair, one);
    east_array_push(pair, five);
    EastValue *read = east_parse_value("[1,5]", floats_type);
    CHECK(read && east_value_equal(read, pair), "under %s [1,5] is two floats", chosen);
    if (read) east_value_release(read);
    east_value_release(one);
    east_value_release(five);
    east_value_release(pair);
    east_type_release(floats_type);

    setlocale(LC_NUMERIC, "C");
}

/* A word of East text is ASCII letters, digits and `_`, as TypeScript's
 * pattern has it, whatever LC_CTYPE the host has set - python sets its
 * user's for a whole process, on Windows a code page of one byte a
 * character. The C library's isalnum asks that locale: there the first byte
 * of a no-break space is the letter A with a circumflex, so `null` before one
 * was once a longer word, and refused; and both bytes of a u with an acute
 * accent are letters, so a field of that name was once printed bare, which
 * no other runtime reads. */
static void test_word_locale(void)
{
    const char *locales[] = {".1252", "en_US.ISO-8859-1", "en_US.ISO8859-1", "de_DE.ISO-8859-1",
                             "de_DE.ISO8859-1"};
    const char *chosen = NULL;
    for (size_t i = 0; i < sizeof locales / sizeof *locales && !chosen; i++) {
        if (setlocale(LC_CTYPE, locales[i]) && isalpha(0xC2) && isalnum(0xBA)) chosen = locales[i];
    }
    if (!chosen) {
        setlocale(LC_CTYPE, "C");
        printf("east text gate: no one-byte locale on this host, the word case is skipped\n");
        return;
    }

    /* Every space whose first byte such a locale has for a letter */
    const char *nulls[] = {"null\xC2\xA0", "null\xE1\x9A\x80", "null\xE2\x80\xA8",
                           "null\xE3\x80\x80", "null\xEF\xBB\xBF"};
    for (size_t i = 0; i < sizeof nulls / sizeof *nulls; i++) {
        EastValue *v = parses(nulls[i], &east_null_type);
        if (v) east_value_release(v);
    }
    const char *names[2] = {"a", "b"};
    const char *cases[2] = {"no", "yes"};
    EastType *case_types[2] = {&east_null_type, &east_integer_type};
    EastType *vt = east_variant_type(cases, case_types, 2);
    EastType *types[2] = {&east_boolean_type, vt};
    EastType *st = east_struct_type(names, types, 2);
    EastValue *spaced = parses("(a\xC2\xA0=true\xC2\xA0, b=.no\xC2\xA0)", st);
    if (spaced) east_value_release(spaced);

    /* A name past ASCII is quoted, as a field, a case and in a path, and is
     * none unquoted */
    const char *accented[1] = {"men\xC3\xBA"};
    EastType *one[1] = {&east_integer_type};
    EastValue *n = east_integer(1);
    EastType *field = east_struct_type(accented, one, 1);
    EastValue *sv = east_struct_new(accented, &n, 1, field);
    const char field_text[] = "(`men\xC3\xBA`=1)";
    round_trips(sv, field, field_text, sizeof field_text - 1, "a field named past ASCII");
    refuses("(men\xC3\xBA=1)", field, "unknown field 'men'");
    refuses("(`men\xC3\xBA`=x)", field, "expected integer, got 'x' at .`men\xC3\xBA`");
    EastType *tag = east_variant_type(accented, one, 1);
    EastValue *vv = east_variant_new(accented[0], n, tag);
    const char case_text[] = ".`men\xC3\xBA` 1";
    round_trips(vv, tag, case_text, sizeof case_text - 1, "a case named past ASCII");
    refuses(".men\xC3\xBA 1", tag, "unknown variant case .men");

    east_value_release(vv);
    east_value_release(sv);
    east_value_release(n);
    east_type_release(tag);
    east_type_release(field);
    east_type_release(st);
    east_type_release(vt);
    setlocale(LC_CTYPE, "C");
}

int main(void)
{
    test_refusals();
    test_strings();
    test_identifiers();
    test_back_references();
    test_duplicate_keys();
    test_matrix_rows();
    test_nesting();
    test_names_whole();
    test_datetimes();
    test_string_errors();
    test_where_failures_stand();
    test_failures_past_ascii();
    test_variant_by_name();
    test_vector_floats();
    test_paged();
    test_type_text();
    test_float_locale();
    test_word_locale();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("east text gate: all checks passed\n");
    return 0;
}

/*
 * Writes the typed fuzz targets' seed inputs: one small value of every kind of
 * East value, built with the runtime's constructors and written by its own
 * codecs, so every seed is text the decoders read back.
 *
 * For each value, into <out>/ :
 *   <name>.type          the type line: the type's type value as East text,
 *                        which the typed targets read a recursive type from too
 *   <name>.beast2        the value as beast2 with its type (the current
 *                        version), which make_seeds.sh has the CLI read and
 *                        write again as beast2 and beast v1
 *   blobs/<name>.v4      the value as a beast2 v4 container
 *   blobs/<name>.v5      the value as beast2 v5, its frames uncompressed
 *   text/<name>          the text target's input: type line, newline, East text
 *   json/<name>          the JSON target's input: type line, newline, JSON
 * and csv/<name>, the CSV target's input, for each row type CSV can carry.
 *
 * Each seed is parsed back here before it is written: a seed that does not
 * decode teaches a fuzzer nothing. JSON the encoder writes and the decoder
 * then refuses is written all the same, with a warning: it reaches the
 * decoder's reference resolution, which is what it is there for.
 *
 *   seed_values <out dir>
 */
#include <east/compat.h>
#include <east/east.h>
#include <east/type_of_type.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *g_out;
static int g_failures = 0;

static EastValue *str(const char *s)
{
    return east_string(s);
}

/* Writes `len` bytes to <out>/<dir><name><suffix>, after `head` and a newline
 * when `head` is given. */
static void write_file(const char *dir, const char *name, const char *suffix, const char *head,
                       const char *bytes, size_t len)
{
    char path[1024];
    snprintf(path, sizeof path, "%s/%s%s%s", g_out, dir, name, suffix);
    FILE *f = east_fopen_write(path, "wb");
    if (!f) {
        fprintf(stderr, "cannot write %s\n", path);
        g_failures++;
        return;
    }
    if (head) fprintf(f, "%s\n", head);
    fwrite(bytes, 1, len, f);
    if (fclose(f) != 0) g_failures++;
}

/* The type line of `type`: its type value printed as East text. Allocated. */
static char *type_line(EastType *type)
{
    EastValue *tv = east_type_to_value(type);
    char *text = tv ? east_print_value(tv, east_type_type) : NULL;
    if (tv) east_value_release(tv);
    return text;
}

/* The type a type line names, read as the typed targets read it. */
static EastType *read_type_line(const char *line)
{
    char *err = NULL;
    EastValue *tv = east_parse_value_len(line, strlen(line), east_type_type, &err);
    EastType *type = tv ? east_type_from_value(tv) : NULL;
    if (tv) east_value_release(tv);
    free(err);
    return type;
}

/* Writes `buf`, a blob or NULL for one the encoder could not write, to
 * <out>/<dir><name><suffix>, and frees it. */
static void write_blob(const char *dir, const char *name, const char *suffix, ByteBuffer *buf)
{
    if (!buf) {
        char *why = east_builtin_get_error();
        fprintf(stderr, "%s: the %s%s blob cannot be written: %s\n", name, dir, suffix,
                why ? why : "");
        free(why);
        g_failures++;
        return;
    }
    write_file(dir, name, suffix, NULL, (const char *)buf->data, buf->len);
    byte_buffer_free(buf);
}

/* Whether `back` prints as the `len` bytes of `text`. Values are compared by
 * their text, which writes a value that holds itself as a back-reference
 * where a comparison of the values would follow it round forever. */
static bool prints_as(EastValue *back, EastType *type, const char *text, size_t len)
{
    size_t n = 0;
    char *again = back && text ? east_print_value_len(back, type, &n) : NULL;
    bool same = again && n == len && memcmp(again, text, len) == 0;
    free(again);
    return same;
}

/* Writes the seeds of `value` of `type` under `name`, after checking that the
 * type line, the East text and the JSON each read back. */
static void seed(const char *name, EastType *type, EastValue *value)
{
    char *type_text = type_line(type);
    EastType *reparsed = type_text ? read_type_line(type_text) : NULL;
    if (!reparsed || !east_type_equal(reparsed, type) || strchr(type_text, '\n')) {
        fprintf(stderr, "%s: the type line does not read back: %s\n", name,
                type_text ? type_text : "(none)");
        g_failures++;
    }
    size_t text_len = 0;
    char *text = east_print_value_len(value, type, &text_len);
    char *json = east_json_encode(value, type);
    char *err = NULL;
    EastValue *back = text ? east_parse_value_len(text, text_len, type, &err) : NULL;
    if (!prints_as(back, type, text, text_len)) {
        fprintf(stderr, "%s: the East text does not read back: %s\n", name, err ? err : "");
        g_failures++;
    }
    if (back) east_value_release(back);
    free(err);
    err = NULL;
    back = json ? east_json_decode_with_error(json, type, &err) : NULL;
    if (!prints_as(back, type, text, text_len))
        fprintf(stderr, "warning: %s: the JSON the encoder wrote does not read back: %s\n", name,
                err ? err : "");
    if (back) east_value_release(back);
    free(err);

    if (type_text && text && json) {
        write_file("", name, ".type", NULL, type_text, strlen(type_text));
        write_file("text/", name, "", type_text, text, text_len);
        write_file("json/", name, "", type_text, json, strlen(json));
        write_blob("", name, ".beast2", east_beast2_encode_full(value, type));
        write_blob("blobs/", name, ".v4", east_beast2_encode_v4(value, type));
        write_blob("blobs/", name, ".v5",
                   east_beast2_encode_v5(value, type, EAST_BEAST2_CODEC_NONE, false));
    }
    free(type_text);
    free(text);
    free(json);
    if (reparsed) east_type_release(reparsed);
    east_value_release(value);
}

/* Writes the CSV target's seed of `rows`, an Array of Structs. */
static void seed_csv(const char *name, EastType *type, EastValue *rows)
{
    char *type_text = type_line(type);
    char *csv = east_csv_encode(rows, type, NULL);
    char *err = NULL;
    EastValue *back =
        csv ? east_csv_decode_len_with_error(csv, strlen(csv), type, NULL, &err) : NULL;
    if (!back || !east_value_equal(back, rows)) {
        fprintf(stderr, "%s: the CSV does not read back: %s\n", name, err ? err : "");
        g_failures++;
    }
    if (back) east_value_release(back);
    free(err);
    if (type_text && csv) write_file("csv/", name, "", type_text, csv, strlen(csv));
    free(type_text);
    free(csv);
    east_value_release(rows);
}

static EastType *option_of(EastType *t)
{
    const char *names[2] = {"none", "some"};
    EastType *types[2] = {&east_null_type, t};
    return east_variant_type(names, types, 2);
}

static EastValue *ints(int64_t a, int64_t b, int64_t c)
{
    EastValue *arr = east_array_new(&east_integer_type);
    int64_t items[3] = {a, b, c};
    for (size_t i = 0; i < 3; i++) {
        EastValue *v = east_integer(items[i]);
        east_array_push(arr, v);
        east_value_release(v);
    }
    return arr;
}

static void scalars(void)
{
    seed("null", &east_null_type, east_null());
    seed("boolean", &east_boolean_type, east_boolean(true));
    seed("integer", &east_integer_type, east_integer(-42));
    seed("float", &east_float_type, east_float(2.5));
    seed("string", &east_string_type, str("h\xC3\xA9llo \"quoted\"\n\\"));
    seed("datetime", &east_datetime_type, east_datetime(1704164645678LL));
    seed("blob", &east_blob_type, east_blob((const uint8_t *)"\x00\xff\x10", 3));
}

static void collections(void)
{
    seed("array", east_array_type(&east_integer_type), ints(1, 2, 3));

    EastValue *set = east_set_new(&east_string_type);
    EastValue *a = str("a"), *b = str("b");
    east_set_insert(set, a);
    east_set_insert(set, b);
    seed("set", east_set_type(&east_string_type), set);

    EastValue *dict = east_dict_new(&east_string_type, &east_float_type);
    EastValue *x = east_float(1.5), *y = east_float(-0.25);
    east_dict_set(dict, a, x);
    east_dict_set(dict, b, y);
    east_value_release(x);
    east_value_release(y);
    seed("dict", east_dict_type(&east_string_type, &east_float_type), dict);

    /* Dict<String, Dict<Integer, Set<String>>> */
    EastType *inner_set = east_set_type(&east_string_type);
    EastType *inner_dict = east_dict_type(&east_integer_type, inner_set);
    EastType *nested_type = east_dict_type(&east_string_type, inner_dict);
    EastValue *names = east_set_new(&east_string_type);
    east_set_insert(names, a);
    east_set_insert(names, b);
    EastValue *by_number = east_dict_new(&east_integer_type, inner_set);
    EastValue *one = east_integer(1);
    east_dict_set(by_number, one, names);
    EastValue *nested = east_dict_new(&east_string_type, inner_dict);
    east_dict_set(nested, a, by_number);
    east_value_release(one);
    east_value_release(names);
    east_value_release(by_number);
    seed("nested_dict_set", nested_type, nested);
    east_value_release(a);
    east_value_release(b);
}

static void structured(void)
{
    const char *fields[2] = {"a", "b"};
    EastType *field_types[2] = {&east_integer_type, &east_string_type};
    EastType *pair = east_struct_type(fields, field_types, 2);
    EastValue *values[2] = {east_integer(7), str("seven")};
    seed("struct", pair, east_struct_new_owned(fields, values, 2, pair));

    /* A Variant of three cases, one of each payload kind. */
    const char *cases[3] = {"none", "number", "text"};
    EastType *case_types[3] = {&east_null_type, &east_integer_type, &east_string_type};
    EastType *variant = east_variant_type(cases, case_types, 3);
    EastValue *n = east_integer(3);
    seed("variant", variant, east_variant_new("number", n, variant));
    east_value_release(n);
    EastType *opt = option_of(&east_float_type);
    seed("option", opt, east_variant_new("none", east_null(), opt));

    EastValue *seven = east_integer(7);
    seed("ref", east_ref_type(&east_integer_type), east_ref_new(seven));
    east_value_release(seven);
    EastValue *arr = ints(4, 5, 6);
    seed("ref_array", east_ref_type(east_array_type(&east_integer_type)), east_ref_new(arr));
    east_value_release(arr);
}

static void numeric(void)
{
    EastValue *vf = east_vector_new(&east_float_type, 3);
    double *df = vf->data.vector.data;
    df[0] = 1.5;
    df[1] = -2.25;
    df[2] = 1e300;
    seed("vector_float", east_vector_type(&east_float_type), vf);

    EastValue *vi = east_vector_new(&east_integer_type, 2);
    int64_t *di = vi->data.vector.data;
    di[0] = -1;
    di[1] = 9007199254740993LL;
    seed("vector_integer", east_vector_type(&east_integer_type), vi);

    /* Three rows of two. */
    EastValue *mf = east_matrix_new(&east_float_type, 3, 2);
    double *mfd = mf->data.matrix.data;
    for (size_t i = 0; i < 6; i++)
        mfd[i] = (double)i + 0.5;
    seed("matrix_float", east_matrix_type(&east_float_type), mf);

    EastValue *mb = east_matrix_new(&east_boolean_type, 2, 3);
    bool *mbd = mb->data.matrix.data;
    for (size_t i = 0; i < 6; i++)
        mbd[i] = i % 2 == 0;
    seed("matrix_boolean", east_matrix_type(&east_boolean_type), mb);
}

static void recursive(void)
{
    /* Node = Struct{value: Integer, children: Array<Node>}, two levels. */
    EastType *rec = east_recursive_type_new();
    const char *fields[2] = {"value", "children"};
    EastType *field_types[2] = {&east_integer_type, east_array_type(rec)};
    east_recursive_type_set(rec, east_struct_type(fields, field_types, 2));
    EastType *node = east_recursive_type_intern(rec);
    EastValue *leaf_children = east_array_new(node);
    EastValue *leaf_values[2] = {east_integer(2), leaf_children};
    EastValue *leaf = east_struct_new_owned(fields, leaf_values, 2, node);
    EastValue *children = east_array_new(node);
    east_array_push(children, leaf);
    east_value_release(leaf);
    EastValue *root_values[2] = {east_integer(1), children};
    seed("recursive_tree", node, east_struct_new_owned(fields, root_values, 2, node));

    /* Node = Ref<Array<Node>>, holding itself: the text's `&[2#]`. */
    EastType *loop = east_recursive_type_new();
    east_recursive_type_set(loop, east_ref_type(east_array_type(loop)));
    EastType *ring = east_recursive_type_intern(loop);
    EastValue *items = east_array_new(ring);
    EastValue *r = east_ref_new(items);
    east_array_push(items, r);
    east_value_release(items);
    /* seed() releases the value it is given; the cycle is cut first so the
     * Ref and its array go with it. */
    east_value_retain(r);
    seed("recursive_ref_cycle", ring, r);
    east_ref_set(r, east_null());
    east_value_release(r);
}

static void shared(void)
{
    /* One array held by two fields: JSON writes the second as {"$ref"},
     * East text as a back-reference. */
    const char *fields[2] = {"a", "b"};
    EastType *strings = east_array_type(&east_string_type);
    EastType *field_types[2] = {strings, strings};
    EastType *pair = east_struct_type(fields, field_types, 2);
    EastValue *held = east_array_new(&east_string_type);
    EastValue *x = str("x");
    east_array_push(held, x);
    east_value_release(x);
    EastValue *values[2] = {held, held};
    seed("shared_array", pair, east_struct_new(fields, values, 2, pair));

    /* A Ref's content held again beside it. */
    EastType *ints_type = east_array_type(&east_integer_type);
    const char *ref_fields[2] = {"r", "x"};
    EastType *ref_types[2] = {east_ref_type(ints_type), ints_type};
    EastType *ref_pair = east_struct_type(ref_fields, ref_types, 2);
    EastValue *content = ints(1, 2, 3);
    EastValue *ref_values[2] = {east_ref_new(content), content};
    seed("shared_ref_content", ref_pair,
         east_struct_new_owned(ref_fields, ref_values, 2, ref_pair));
    east_value_release(held);
}

static void csv(void)
{
    const char *fields[7] = {"id", "name", "price", "active", "seen", "note", "nothing"};
    EastType *types[7] = {&east_integer_type, &east_string_type,   &east_float_type,
                          &east_boolean_type, &east_datetime_type, option_of(&east_integer_type),
                          &east_null_type};
    EastType *row = east_struct_type(fields, types, 7);
    EastType *rows_type = east_array_type(row);
    EastValue *rows = east_array_new(row);
    for (int64_t i = 0; i < 3; i++) {
        char name[32];
        snprintf(name, sizeof name, "row, \"%lld\"", (long long)i);
        EastValue *note = east_integer(i * 10);
        EastValue *values[7] = {east_integer(i),
                                str(name),
                                east_float((double)i * 1.25),
                                east_boolean(i % 2 == 0),
                                east_datetime(1704164645678LL + i),
                                east_variant_new("some", note, types[5]),
                                east_null()};
        east_value_release(note);
        EastValue *r = east_struct_new_owned(fields, values, 7, row);
        east_array_push(rows, r);
        east_value_release(r);
    }
    seed_csv("rows", rows_type, rows);
}

int main(int argc, char **argv)
{
    if (argc != 2) {
        fprintf(stderr, "usage: %s <out dir>\n", argv[0]);
        return 2;
    }
    g_out = argv[1];
    east_type_of_type_init();
    scalars();
    collections();
    structured();
    numeric();
    recursive();
    shared();
    csv();
    east_type_registry_clear();
    if (g_failures) {
        fprintf(stderr, "%d seed(s) failed\n", g_failures);
        return 1;
    }
    return 0;
}

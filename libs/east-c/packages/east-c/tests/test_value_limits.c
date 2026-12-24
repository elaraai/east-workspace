/*
 * Value limits gate: what the value core does at the edges of what it can
 * represent, where it used to wrap, read past a buffer, keep a pointer it did
 * not own, or loop.
 *
 *   - Vector and matrix constructors refuse an element count or byte size
 *     that does not fit a size_t, and a matrix dimension past INT64_MAX / 16
 *     even beside a zero one; a valid empty matrix still builds.
 *   - Equality and order of vectors and matrices read both operands by their
 *     own element kind and length: two kinds are unequal and ordered by kind,
 *     never compared by one side's size.
 *   - A string length no size holds one more than is refused, not wrapped to
 *     an allocation of nothing.
 *   - A Boolean byte that is neither 0 nor 1 (a host filling a Boolean
 *     vector's buffer itself can store one) is true: equal to every other
 *     true, ordered after false, so the order stays total.
 *   - A typed variant takes only a case of its type, keeping the type's own
 *     copy of the name; the JSON decoder's unknown case is therefore refused.
 *   - A Recursive wrapper chain that closes on itself stands for no type:
 *     constructors given one answer instead of looping.
 *   - The double formatter, the value printer and the type printer never
 *     write past their buffers and never report more than they wrote.
 *   - A double's text is the shortest that reads back as it, whatever its
 *     size: checked against its definition, over every kind of double.
 *   - A paged range held by 257 others is still held when one lets go: its
 *     owner chain is not cut as if it were the last holder.
 */
#include <east/compat.h>
#include <east/serialization.h>
#include <east/types.h>
#include <east/values.h>

#include <math.h>
#include <stdint.h>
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

static void release_if(EastValue *v)
{
    if (v) east_value_release(v);
}

static void test_vector_matrix_sizes(void)
{
    if (sizeof(size_t) >= 8) {
        /* 2^61 Integers are 2^64 bytes: the product wraps to 0. */
        size_t wraps = (size_t)1 << (sizeof(size_t) * 8 - 3);
        EastValue *v = east_vector_new_uninit(&east_integer_type, wraps);
        CHECK(v == NULL, "a vector whose byte size wraps is refused (uninit)");
        release_if(v);
        v = east_vector_new(&east_integer_type, wraps);
        CHECK(v == NULL, "a vector whose byte size wraps is refused (zeroed)");
        release_if(v);

        /* 8 x 2^58 Integers: each dimension within bounds, the bytes wrap. */
        size_t cols = (size_t)1 << (sizeof(size_t) * 8 - 6);
        EastValue *m = east_matrix_new_uninit(&east_integer_type, 8, cols);
        CHECK(m == NULL, "a matrix whose byte size wraps is refused (uninit)");
        release_if(m);
        m = east_matrix_new(&east_integer_type, 8, cols);
        CHECK(m == NULL, "a matrix whose byte size wraps is refused (zeroed)");
        release_if(m);
    }

    /* A zero dimension beside an enormous one: an empty buffer, but a
     * dimension no index could reach. */
    EastValue *m = east_matrix_new(&east_float_type, SIZE_MAX, 0);
    CHECK(m == NULL, "SIZE_MAX x 0 is refused");
    release_if(m);
    m = east_matrix_new_uninit(&east_float_type, 0, SIZE_MAX);
    CHECK(m == NULL, "0 x SIZE_MAX is refused");
    release_if(m);
    m = east_matrix_new(&east_float_type, SIZE_MAX, SIZE_MAX);
    CHECK(m == NULL, "SIZE_MAX x SIZE_MAX is refused");
    release_if(m);

    /* The ordinary shapes still build. */
    m = east_matrix_new(&east_float_type, 0, 5);
    CHECK(m && m->data.matrix.rows == 0 && m->data.matrix.cols == 5, "0 x 5 builds");
    release_if(m);
    m = east_matrix_new(&east_float_type, 7, 0);
    CHECK(m && m->data.matrix.rows == 7 && m->data.matrix.cols == 0, "7 x 0 builds");
    release_if(m);
    m = east_matrix_new_uninit(&east_integer_type, 3, 4);
    CHECK(m && m->data.matrix.data != NULL, "3 x 4 builds");
    release_if(m);
    EastValue *v = east_vector_new(&east_boolean_type, 0);
    CHECK(v && v->data.vector.len == 0, "an empty vector builds");
    release_if(v);
}

static void test_string_sizes(void)
{
    /* SIZE_MAX bytes and a terminator: the sum wraps to 0. */
    EastValue *s = east_string_len("abc", SIZE_MAX);
    CHECK(s == NULL, "a string whose length and terminator wrap is refused");
    release_if(s);

    /* A string past the inline bytes still builds, terminated. */
    char text[200];
    memset(text, 'x', sizeof text);
    s = east_string_len(text, sizeof text);
    CHECK(s && s->data.string.len == sizeof text && s->data.string.data[sizeof text] == '\0',
          "a long string builds, terminated");
    release_if(s);
}

static void test_vector_kinds(void)
{
    /* Four Boolean bytes 01 01 01 01, and four Integers whose first bytes
     * spell the same: compared by the Boolean's size they looked equal. */
    EastValue *bools = east_vector_new(&east_boolean_type, 4);
    EastValue *ints = east_vector_new(&east_integer_type, 4);
    EastValue *floats = east_vector_new(&east_float_type, 4);
    if (!bools || !ints || !floats) {
        CHECK(false, "vectors build");
        return;
    }
    memset(bools->data.vector.data, 1, 4);
    ((int64_t *)ints->data.vector.data)[0] = 0x01010101;

    CHECK(!east_value_equal(bools, ints) && !east_value_equal(ints, bools),
          "a Boolean and an Integer vector are never equal");
    CHECK(!east_value_equal(floats, bools) && !east_value_equal(bools, floats),
          "a Float and a Boolean vector are never equal");
    int c1 = east_value_compare(bools, ints);
    int c2 = east_value_compare(ints, bools);
    CHECK(c1 != 0 && c1 == -c2, "they are ordered, both ways alike (%d, %d)", c1, c2);
    c1 = east_value_compare(bools, floats);
    c2 = east_value_compare(floats, bools);
    CHECK(c1 < 0 && c2 > 0, "Boolean before Float (%d, %d)", c1, c2);
    c1 = east_value_compare(ints, floats);
    c2 = east_value_compare(floats, ints);
    CHECK(c1 < 0 && c2 > 0, "Integer before Float (%d, %d)", c1, c2);

    EastValue *shorter = east_vector_new(&east_integer_type, 3);
    if (shorter) {
        c1 = east_value_compare(shorter, ints);
        c2 = east_value_compare(ints, shorter);
        CHECK(c1 < 0 && c2 > 0, "[0, 0, 0] before [0x01010101, 0, 0, 0] (%d, %d)", c1, c2);
        CHECK(!east_value_equal(shorter, ints), "lengths differ: unequal");
    }
    release_if(shorter);

    EastValue *mb = east_matrix_new(&east_boolean_type, 2, 2);
    EastValue *mi = east_matrix_new(&east_integer_type, 2, 2);
    if (mb && mi) {
        memset(mb->data.matrix.data, 1, 4);
        ((int64_t *)mi->data.matrix.data)[0] = 0x01010101;
        CHECK(!east_value_equal(mb, mi) && !east_value_equal(mi, mb),
              "a Boolean and an Integer matrix are never equal");
        c1 = east_value_compare(mb, mi);
        c2 = east_value_compare(mi, mb);
        CHECK(c1 != 0 && c1 == -c2, "matrices of two kinds are ordered both ways alike");
    } else {
        CHECK(false, "matrices build");
    }
    release_if(mb);
    release_if(mi);

    east_value_release(bools);
    east_value_release(ints);
    east_value_release(floats);
}

/* Stores `byte` in a Boolean's storage, as a host filling a buffer can. */
static void poke(bool *b, unsigned char byte)
{
    *(unsigned char *)b = byte;
}

static void test_boolean_bytes(void)
{
    EastValue *two = east_boolean(true);
    EastValue *one = east_boolean(true);
    EastValue *zero = east_boolean(false);
    if (!two || !one || !zero) {
        CHECK(false, "booleans build");
        return;
    }
    poke(&two->data.boolean, 2);
    CHECK(east_value_equal(two, one) && east_value_equal(one, two), "byte 2 equals true");
    CHECK(east_value_compare(two, one) == 0 && east_value_compare(one, two) == 0,
          "byte 2 orders as true, both ways (%d, %d)", east_value_compare(two, one),
          east_value_compare(one, two));
    CHECK(east_value_compare(two, zero) > 0 && east_value_compare(zero, two) < 0,
          "byte 2 orders after false");

    EastValue *va = east_vector_new(&east_boolean_type, 3);
    EastValue *vb = east_vector_new(&east_boolean_type, 3);
    EastValue *vc = east_vector_new(&east_boolean_type, 3);
    if (va && vb && vc) {
        unsigned char *a = va->data.vector.data;
        unsigned char *b = vb->data.vector.data;
        unsigned char *c = vc->data.vector.data;
        a[0] = 2, a[1] = 0, a[2] = 7;
        b[0] = 1, b[1] = 0, b[2] = 1;
        c[0] = 1, c[1] = 1, c[2] = 0;
        CHECK(east_value_equal(va, vb) && east_value_equal(vb, va),
              "[2, 0, 7] equals [true, false, true]");
        CHECK(east_value_compare(va, vb) == 0 && east_value_compare(vb, va) == 0,
              "and orders level with it");
        CHECK(east_value_compare(va, vc) < 0 && east_value_compare(vc, va) > 0,
              "[2, 0, 7] before [true, true, false]");
        char buf[64];
        east_value_print(va, buf, sizeof buf);
        CHECK(strcmp(buf, "[true, false, true]") == 0, "prints as true (%s)", buf);
    } else {
        CHECK(false, "Boolean vectors build");
    }
    release_if(va);
    release_if(vb);
    release_if(vc);

    /* Long enough to be read a block at a time: a byte that differs only in
     * which true it holds, in a block otherwise equal, and the first truth
     * that differs past it, in the next block. */
    enum { LONG = 75 };
    EastValue *la = east_vector_new(&east_boolean_type, LONG);
    EastValue *lb = east_vector_new(&east_boolean_type, LONG);
    if (la && lb) {
        unsigned char *a = la->data.vector.data;
        unsigned char *b = lb->data.vector.data;
        for (size_t i = 0; i < LONG; i++)
            a[i] = b[i] = (unsigned char)(i % 3 == 0);
        a[9] = 200; /* true in both */
        CHECK(east_value_equal(la, lb) && east_value_compare(la, lb) == 0,
              "a long vector differing only in which true it holds is level");
        a[40] = 0;
        b[40] = 5; /* false before true */
        a[41] = 1;
        b[41] = 0; /* past the first difference: never read */
        CHECK(!east_value_equal(la, lb), "a truth that differs makes them unequal");
        CHECK(east_value_compare(la, lb) < 0 && east_value_compare(lb, la) > 0,
              "ordered by the first truth that differs");
        a[40] = 9;
        a[41] = 0;
        b[41] = 0;
        a[74] = 0;
        b[74] = 3; /* in the tail past the last whole block */
        CHECK(east_value_compare(la, lb) < 0 && east_value_compare(lb, la) > 0,
              "the tail past the last block is read too");
    } else {
        CHECK(false, "long Boolean vectors build");
    }
    release_if(la);
    release_if(lb);
    east_value_release(two);
    east_value_release(one);
    east_value_release(zero);
}

static void test_variant_cases(void)
{
    const char *names[] = {"left", "right"};
    EastType *types[] = {&east_integer_type, &east_null_type};
    EastType *vt = east_variant_type(names, types, 2);
    if (!vt) {
        CHECK(false, "the variant type builds");
        return;
    }

    /* A name in a buffer the caller frees: the value keeps the type's copy. */
    char *name = malloc(8);
    if (!name) return;
    memcpy(name, "left", sizeof "left");
    EastValue *payload = east_integer(5);
    EastValue *left = east_variant_new(name, payload, vt);
    memset(name, 'x', 4);
    free(name);
    CHECK(left && strcmp(east_variant_case_name(left), "left") == 0,
          "a known case keeps the type's copy of its name");
    CHECK(left && left->data.variant.case_idx == 0, "and its index");

    EastValue *unknown = east_variant_new("middle", payload, vt);
    CHECK(unknown == NULL, "a case the type does not have is refused");
    release_if(unknown);
    CHECK(payload->ref_count == 2, "and the payload is left the caller's (refs %d)",
          payload->ref_count);
    CHECK(east_variant_new(NULL, payload, vt) == NULL, "a typed variant with no name is refused");
    CHECK(east_variant_new("left", payload, &east_integer_type) == NULL,
          "a type that is no Variant is refused");

    EastValue *untyped = east_variant_new("anything", payload, NULL);
    CHECK(untyped && strcmp(east_variant_case_name(untyped), "anything") == 0,
          "an untyped variant keeps the name it is given");
    release_if(untyped);

    EastValue *right = east_variant_new("right", east_null(), vt);
    CHECK(right && right->ref_count < 0, "a nullary case is still the shared value");
    release_if(right);

    /* The JSON decoder, which frees the case name it reads, on an unknown
     * case: refused rather than kept with a name already freed. */
    EastValue *decoded = east_json_decode("{\"type\":\"middle\",\"value\":null}", vt);
    CHECK(decoded == NULL, "JSON naming an unknown case does not decode");
    release_if(decoded);
    decoded = east_json_decode("{\"type\":\"right\",\"value\":null}", vt);
    CHECK(decoded && strcmp(east_variant_case_name(decoded), "right") == 0,
          "JSON naming a known case decodes");
    release_if(decoded);
    char *json = left ? east_json_encode(left, vt) : NULL;
    decoded = json ? east_json_decode(json, vt) : NULL;
    CHECK(decoded && east_value_equal(decoded, left), "a variant round-trips through JSON (%s)",
          json ? json : "no text");
    release_if(decoded);
    free(json);

    release_if(left);
    east_value_release(payload);
}

static void test_recursive_cycles(void)
{
    /* A wrapper whose node is itself — what a decoded type value can spell. */
    EastType *self = east_recursive_type_new();
    if (!self) {
        CHECK(false, "a wrapper builds");
        return;
    }
    east_recursive_type_set(self, self);
    CHECK(east_type_unwrap_recursive(self) == NULL, "a wrapper whose node is itself is no type");

    /* Two wrappers naming each other. */
    EastType *a = east_recursive_type_new();
    EastType *b = east_recursive_type_new();
    if (a && b) {
        east_recursive_type_set(a, b);
        east_recursive_type_set(b, a);
        CHECK(east_type_unwrap_recursive(a) == NULL && east_type_unwrap_recursive(b) == NULL,
              "two wrappers naming each other are no type");
    }

    /* A wrapper over a struct, and one over that: both unwrap to the struct. */
    EastType *wrapped = east_recursive_type_new();
    EastType *outer = east_recursive_type_new();
    const char *fname[] = {"x"};
    EastType *ftype[] = {&east_integer_type};
    EastType *st = east_struct_type(fname, ftype, 1);
    if (wrapped && outer && st) {
        east_recursive_type_set(wrapped, st);
        east_recursive_type_set(outer, wrapped);
        CHECK(east_type_unwrap_recursive(wrapped) == st, "one wrapper unwraps to its node");
        CHECK(east_type_unwrap_recursive(outer) == st, "a chain of two unwraps to the node");
        CHECK(east_type_unwrap_recursive(st) == st, "a plain type is itself");
    }

    /* Constructors given the cycle answer rather than loop. */
    EastValue *v = east_variant_new("a", east_null(), self);
    CHECK(v == NULL, "a variant of a cyclic wrapper is refused");
    release_if(v);
    v = east_variant_new_idx(0, east_null(), self);
    CHECK(v && strcmp(east_variant_case_name(v), "") == 0, "by index, it has no case name");
    release_if(v);
    EastValue *one = east_integer(1);
    const char *names[] = {"x"};
    EastValue *s = east_struct_new(names, &one, 1, self);
    CHECK(s && s->data.struct_.field_names != NULL,
          "a struct of a cyclic wrapper copies its names");
    CHECK(s && strcmp(east_struct_field_name(s, 0), "x") == 0, "and reads them");
    release_if(s);
    east_value_release(one);
}

/* Bytes past a buffer that must never change. */
typedef struct {
    char buf[12];
    char canary[32];
} Guarded;

static void guard(Guarded *g)
{
    memset(g, '#', sizeof *g);
}

static bool intact(const Guarded *g)
{
    for (size_t i = 0; i < sizeof g->canary; i++)
        if (g->canary[i] != '#') return false;
    return true;
}

static void test_printers(void)
{
    Guarded g;
    char full[64];

    /* The longest double texts, into a buffer too short for them. */
    const double longest[] = {-1.2345678901234567e-7, -1.2345678901234567e+300,
                              -0.0000012345678901234567, 1.7976931348623157e308};
    for (size_t i = 0; i < sizeof longest / sizeof longest[0]; i++) {
        guard(&g);
        int whole = east_fmt_double(full, sizeof full, longest[i]);
        int len = east_fmt_double(g.buf, sizeof g.buf, longest[i]);
        CHECK(intact(&g), "%s: nothing past the buffer", full);
        CHECK(len == whole && (size_t)whole == strlen(full),
              "%s: the whole length is reported (%d, %d)", full, len, whole);
        CHECK(strlen(g.buf) == sizeof g.buf - 1 && strncmp(g.buf, full, sizeof g.buf - 1) == 0,
              "%s: cut short and terminated (%s)", full, g.buf);
    }
    CHECK(east_fmt_double(NULL, 0, 2.5) == 3, "a zero size writes nothing and measures");

    /* A value far longer than the buffer. */
    EastValue *arr = east_array_new(&east_integer_type);
    for (int i = 0; i < 1000; i++) {
        EastValue *n = east_integer(123456789);
        east_array_push(arr, n);
        east_value_release(n);
    }
    guard(&g);
    int written = east_value_print(arr, g.buf, sizeof g.buf);
    CHECK(intact(&g), "the value printer writes nothing past the buffer");
    CHECK(written == (int)sizeof g.buf - 1 && strlen(g.buf) == (size_t)written,
          "it reports what it wrote (%d)", written);
    CHECK(strncmp(g.buf, "[123456789, ", sizeof g.buf - 1) == 0, "the text it starts with (%s)",
          g.buf);
    char one_byte[1] = {'q'};
    CHECK(east_value_print(arr, one_byte, 1) == 0 && one_byte[0] == '\0',
          "a one-byte buffer holds the terminator");
    CHECK(east_value_print(arr, NULL, 0) == 0, "no buffer, nothing written");
    east_value_release(arr);

    EastValue *fits = east_integer(-42);
    char ok[16];
    CHECK(east_value_print(fits, ok, sizeof ok) == 3 && strcmp(ok, "-42") == 0,
          "a value that fits prints whole");
    east_value_release(fits);

    /* A type far longer than the buffer, nested past the old part buffers. */
    const char *fnames[] = {"a_long_field_name", "another_long_field_name"};
    EastType *ftypes[] = {&east_integer_type, &east_string_type};
    EastType *st = east_struct_type(fnames, ftypes, 2);
    EastType *deep = east_dict_type(&east_string_type, east_array_type(st));
    guard(&g);
    written = east_type_print(deep, g.buf, sizeof g.buf);
    CHECK(intact(&g), "the type printer writes nothing past the buffer");
    CHECK(written == (int)sizeof g.buf - 1 && strlen(g.buf) == (size_t)written,
          "it reports what it wrote (%d)", written);
    char whole_type[256];
    written = east_type_print(deep, whole_type, sizeof whole_type);
    CHECK(strcmp(whole_type, "Dict<String, Array<Struct { a_long_field_name: Integer, "
                             "another_long_field_name: String }>>") == 0,
          "a type that fits prints whole (%s)", whole_type);
    CHECK(written == (int)strlen(whole_type), "and reports its length");
    CHECK(east_type_print(deep, NULL, 0) == 0, "no buffer, nothing written");
}

/* The significant digits of a number's text, with no zeros either side. */
static size_t digits_of(const char *text, char *digits)
{
    size_t n = 0;
    for (; *text && *text != 'e'; text++)
        if (*text >= '0' && *text <= '9' && (n > 0 || *text != '0')) digits[n++] = *text;
    while (n > 0 && digits[n - 1] == '0')
        n--;
    digits[n] = '\0';
    return n;
}

/* `val`'s text reads back as `val`, no text of fewer digits does, and its
 * digits are the nearest of that many. */
static void check_shortest(double val)
{
    char text[64];
    char digits[64];
    char rounded[64];
    char nearest[64];
    east_fmt_double(text, sizeof text, val);
    size_t k = digits_of(text, digits);
    CHECK(east_strtod_c(text, NULL) == val, "%a: %s does not read back", val, text);
    if (k == 0) return;
    snprintf(rounded, sizeof rounded, "%.*e", (int)k - 1, val);
    digits_of(rounded, nearest);
    CHECK(strcmp(digits, nearest) == 0, "%a: %s is not the nearest, %s", val, text, rounded);
    if (k < 2) return;
    snprintf(rounded, sizeof rounded, "%.*e", (int)k - 2, val);
    CHECK(east_strtod_c(rounded, NULL) != val, "%a: %s, where %s is shorter", val, text, rounded);
}

static void test_shortest_doubles(void)
{
    uint64_t bits = 88172645463325252u; /* xorshift64 */
    for (int i = 0; i < 40000; i++) {
        bits ^= bits << 13;
        bits ^= bits >> 7;
        bits ^= bits << 17;
        double any;
        memcpy(&any, &bits, sizeof any);
        if (isfinite(any)) check_shortest(any);
        /* A subnormal of every width; a decimal of a few digits, as data
         * has; a whole number. */
        uint64_t small = (bits & 0xfffffffffffffu) >> (i % 52);
        double subnormal;
        memcpy(&subnormal, &small, sizeof subnormal);
        check_shortest(subnormal);
        check_shortest((double)(bits % 10000000) / 1000.0);
        check_shortest((double)(bits >> (i % 64)));
    }
    for (int e = -1074; e < 1024; e++)
        check_shortest(ldexp(1.0, e));
}

/* A paged Set of `n` Integers, opened lazily over bytes it owns. */
static EastValue *paged_set(EastType *type, int n)
{
    EastValue *set = east_set_new(&east_integer_type);
    for (int i = 0; i < n; i++) {
        EastValue *k = east_integer(i);
        east_set_insert(set, k);
        east_value_release(k);
    }
    ByteBuffer *blob = east_beast2_encode_paged(set, type, EAST_BEAST2_CODEC_NONE);
    east_value_release(set);
    if (!blob) return NULL;
    uint8_t *data = malloc(blob->len);
    EastValue *paged = NULL;
    if (data) {
        memcpy(data, blob->data, blob->len);
        paged = east_beast2_open_paged(data, blob->len, type);
        if (!paged) free(data);
    }
    byte_buffer_free(blob);
    return paged;
}

static void test_shared_paged_owner(void)
{
    enum { HOLDERS = 256, ROWS = 1000 };
    EastType *type = east_set_type(&east_integer_type);
    EastValue *source = paged_set(type, ROWS);
    if (!source) {
        CHECK(false, "the paged source opens");
        return;
    }
    /* A range of the source, and 256 ranges of that range: each holds it.
     * Both ends open, so nothing is placed and every owner stands. */
    EastType *key = &east_integer_type;
    EastValue *range = east_beast2_open_paged_range(source, NULL, key, false, NULL, key, false);
    if (!range) {
        CHECK(false, "a range of the source opens");
        east_value_release(source);
        return;
    }
    EastValue *holders[HOLDERS];
    size_t held = 0;
    for (; held < HOLDERS; held++) {
        holders[held] = east_beast2_open_paged_range(range, NULL, key, false, NULL, key, false);
        if (!holders[held]) break;
    }
    CHECK(held == HOLDERS, "256 ranges of the range open (%zu)", held);
    CHECK(range->ref_count == (int)held + 1, "the range is held 257 times (%d)", range->ref_count);
    CHECK(range->data.paged.owner == source, "the range's owner is the source");

    /* One holder lets go. 257 is 0x101: read by its low byte alone, the
     * range looked held once, and its owner was cut from it and released. */
    if (held > 0) east_value_release(holders[--held]);
    CHECK(range->ref_count == (int)held + 1, "the range is held once less (%d)", range->ref_count);
    CHECK(range->data.paged.owner == source, "and still owns the source");

    /* With the source's own reference gone, the range still reads it. */
    east_value_release(source);
    CHECK(east_set_len(range) == ROWS, "the range reads its source (%zu rows)",
          east_set_len(range));

    while (held > 0)
        east_value_release(holders[--held]);
    east_value_release(range);
}

int main(void)
{
    test_vector_matrix_sizes();
    test_string_sizes();
    test_vector_kinds();
    test_boolean_bytes();
    test_variant_cases();
    test_recursive_cycles();
    test_printers();
    test_shortest_doubles();
    test_shared_paged_owner();
    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("value limits gate: all checks passed\n");
    return 0;
}

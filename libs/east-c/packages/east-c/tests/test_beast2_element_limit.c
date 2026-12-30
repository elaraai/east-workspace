/*
 * How long an element of a collection may be (v5/SPEC.md, "Segmentation
 * rules"), wherever one is made: EAST_BEAST2_ELEMENT_MAX_BYTES of canonical
 * bytes, a Dict's pair with its key. TypeScript's stream.spec.ts, runs.spec.ts,
 * merge.spec.ts, recut.spec.ts, patch.spec.ts and intake.spec.ts hold the same
 * cases, in the same words.
 *
 *   - the element writer and the run sorter — its open run and its fold table —
 *     take one of the limit, refuse one a byte longer by its key, and go on as
 *     if they had not been given it; one made for any length takes it;
 *   - a run and a merge refuse an entry their fold made too long;
 *   - a re-cut refuses one it is given, and moves one a segment holds;
 *   - a patch over a collection that holds a longer one writes what the Writer
 *     writes, for an operation at each key of its segment and of the one before,
 *     one that removes it and one that makes it short among them, and refuses
 *     one that makes a longer one;
 *   - an intake reads a segment as long as the cut rule makes one of such
 *     elements, and refuses one a byte longer before it reads it.
 */

#include <east/compat.h>
#include <east/east.h>
#include <east/type_of_type.h>

/* Private to the library, as test_beast2_recut.c takes them: a re-cut, a patch
 * and the switch that lets a writer take any length. */
#include "../src/serialization/beast2/v5/recut.h"
#include "../src/unit_files.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define LIMIT ((size_t)EAST_BEAST2_ELEMENT_MAX_BYTES)
#define LONGER (LIMIT + 1)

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

static void *must(void *p)
{
    if (!p) {
        fprintf(stderr, "out of memory\n");
        exit(2);
    }
    return p;
}

/* The message a failure posted, for a CHECK to print; never NULL. Static: one
 * at a time. */
static const char *posted(void)
{
    static char kept[1024];
    char *err = east_builtin_get_error();
    snprintf(kept, sizeof(kept), "%s", err ? err : "(no message)");
    free(err);
    return kept;
}

/* ----- elements of a chosen length ----------------------------------------- */

static size_t varint_len(size_t n)
{
    size_t width = 1;
    for (; n >= 128; n >>= 7)
        width++;
    return width;
}

/* A Blob that is `bytes` long in its canonical bytes: its length's varint, then
 * its own. */
static EastValue *blob_of(size_t bytes, uint8_t fill)
{
    size_t len = bytes - 1;
    while (varint_len(len) + len > bytes)
        len--;
    CHECK(varint_len(len) + len == bytes, "no Blob is %zu canonical bytes long", bytes);
    uint8_t *data = must(malloc(len > 0 ? len : 1));
    memset(data, fill, len);
    EastValue *blob = must(east_blob(data, len));
    free(data);
    return blob;
}

/* An Array's or a Set's element, or a Dict's key and its value. */
typedef struct {
    EastValue *head;
    EastValue *value;
} Elem;

/* Element `i`, from 0 to 254, of a collection of Blobs — a Dict's by a key of
 * five canonical bytes — exactly `bytes` long. The elements ascend with `i`,
 * whatever their lengths. */
static Elem elem_at(EastType *type, unsigned i, size_t bytes)
{
    Elem e = {NULL, NULL};
    if (type->kind != EAST_TYPE_DICT) {
        e.head = blob_of(bytes, (uint8_t)(i + 1));
        return e;
    }
    char key[16];
    snprintf(key, sizeof(key), "k%03u", i);
    e.head = must(east_string(key));
    e.value = blob_of(bytes - 5, (uint8_t)(i + 1));
    return e;
}

static void elem_free(Elem *e)
{
    if (e->head) east_value_release(e->head);
    if (e->value) east_value_release(e->value);
    *e = (Elem){NULL, NULL};
}

/* An element's canonical bytes, and its key's length: nothing in it is shared,
 * so a pair's are its key's and then its value's. */
static ByteBuffer *elem_bytes(EastType *type, const Elem *e, size_t *key_len)
{
    EastType *head = type->kind == EAST_TYPE_DICT ? type->data.dict.key : type->data.element;
    ByteBuffer *out = must(east_beast2_encode_fence(e->head, head));
    *key_len = type->kind == EAST_TYPE_ARRAY ? 0 : out->len;
    if (e->value) {
        ByteBuffer *value = must(east_beast2_encode_fence(e->value, type->data.dict.value));
        byte_buffer_write_bytes(out, value->data, value->len);
        byte_buffer_free(value);
    }
    return out;
}

/* Holds a refusal to its words: `named` holds `bytes` bytes. */
static void refused_as(bool ok, const char *named, size_t bytes, const char *what)
{
    char expected[512];
    snprintf(expected, sizeof(expected),
             "beast2: %s holds %zu bytes, more than the 67108864 one may", named, bytes);
    const char *err = posted();
    CHECK(!ok && strcmp(err, expected) == 0, "%s: %s, not \"%s\"", what, ok ? "taken" : err,
          expected);
}

/* The same of element `i` of a collection. */
static void refused(bool ok, EastType *type, unsigned i, size_t bytes, const char *what)
{
    char named[64] = "an element";
    if (type->kind == EAST_TYPE_DICT)
        snprintf(named, sizeof(named), "the element at key \"k%03u\"", i);
    refused_as(ok, named, bytes, what);
}

/* ----- segments -------------------------------------------------------------- */

typedef struct {
    ByteBuffer *blob;
    size_t count;
    ByteBuffer *fence;
} Seg;

typedef struct {
    Seg items[40];
    size_t n;
} Segs;

static ByteBuffer *copy_of(const uint8_t *bytes, size_t len)
{
    ByteBuffer *copy = must(byte_buffer_new(len > 0 ? len : 1));
    byte_buffer_write_bytes(copy, bytes, len);
    return copy;
}

static bool keep_segment(void *ctx, const uint8_t *blob, size_t len, size_t count,
                         const uint8_t *fence, size_t fence_len)
{
    Segs *s = ctx;
    if (s->n == sizeof s->items / sizeof s->items[0]) {
        east_builtin_error("test: too many segments");
        return false;
    }
    s->items[s->n++] = (Seg){copy_of(blob, len), count, copy_of(fence, fence_len)};
    return true;
}

static void segs_free(Segs *s)
{
    for (size_t i = 0; i < s->n; i++) {
        byte_buffer_free(s->items[i].blob);
        byte_buffer_free(s->items[i].fence);
    }
    s->n = 0;
}

static bool same_bytes(const ByteBuffer *a, const ByteBuffer *b)
{
    return a && b && a->len == b->len && (a->len == 0 || memcmp(a->data, b->data, a->len) == 0);
}

static bool same_segs(const Segs *a, const Segs *b)
{
    bool same = a->n == b->n;
    for (size_t i = 0; same && i < a->n; i++)
        same = a->items[i].count == b->items[i].count &&
               same_bytes(a->items[i].blob, b->items[i].blob) &&
               same_bytes(a->items[i].fence, b->items[i].fence);
    return same;
}

/* ----- the element writer ----------------------------------------------------- */

/* Gives a writer an element, as a value or in its canonical bytes. */
static bool give(Beast2ElementWriter *w, EastType *type, const Elem *e, bool encoded)
{
    if (!encoded)
        return type->kind == EAST_TYPE_DICT
                   ? east_beast2_element_writer_add_pair(w, e->head, e->value)
                   : east_beast2_element_writer_add(w, e->head);
    size_t key_len = 0;
    ByteBuffer *bytes = elem_bytes(type, e, &key_len);
    bool ok = east_beast2_element_writer_add_encoded(w, bytes->data, bytes->len, key_len);
    byte_buffer_free(bytes);
    return ok;
}

static Beast2ElementWriter *segment_writer(EastType *type, int32_t codec, bool any_length,
                                           Segs *out)
{
    out->n = 0;
    Beast2SegmentSink sink = {out, keep_segment};
    Beast2ElementWriter *w = must(east_beast2_element_writer_new_segments(type, codec, &sink));
    b2v5_element_writer_set_any_length(w, any_length);
    return w;
}

/* Every segment the Writer writes of `n` elements, of any length. */
static void written(EastType *type, int32_t codec, const Elem *const *elems, size_t n, Segs *out)
{
    Beast2ElementWriter *w = segment_writer(type, codec, true, out);
    bool ok = true;
    for (size_t i = 0; ok && i < n; i++)
        ok = give(w, type, elems[i], false);
    ok = ok && east_beast2_element_writer_finish(w);
    CHECK(ok, "the Writer refused a collection: %s", posted());
    east_beast2_element_writer_free(w);
}

static void test_writer(const char *name, EastType *type, bool encoded)
{
    Elem first = elem_at(type, 0, 8), last = elem_at(type, 2, 8);
    Elem limit = elem_at(type, 1, LIMIT), longer = elem_at(type, 1, LONGER);
    Elem small = elem_at(type, 1, 200);
    Segs out, expected;

    /* The wide one joins the segment that is open, and closes it. */
    const Elem *taken[2] = {&limit, &longer};
    for (int any = 0; any < 2; any++) {
        Beast2ElementWriter *w = segment_writer(type, EAST_BEAST2_CODEC_NONE, any == 1, &out);
        bool ok = give(w, type, &first, encoded) && give(w, type, taken[any], encoded) &&
                  give(w, type, &last, encoded) && east_beast2_element_writer_finish(w);
        CHECK(ok && out.n == 2 && out.items[0].count == 2 && out.items[1].count == 1,
              "%s: %s was not written: %s", name, any ? "one made for any length" : "the limit",
              ok ? "cut otherwise" : posted());
        east_beast2_element_writer_free(w);
        segs_free(&out);
    }

    Beast2ElementWriter *w = segment_writer(type, EAST_BEAST2_CODEC_NONE, false, &out);
    refused(give(w, type, &longer, encoded), type, 1, LONGER, name);
    CHECK(give(w, type, &first, encoded), "%s: refused after a refusal: %s", name, posted());
    refused(give(w, type, &longer, encoded), type, 1, LONGER, name);
    refused(give(w, type, &longer, encoded), type, 1, LONGER, name);
    bool ok = give(w, type, &small, encoded) && give(w, type, &last, encoded) &&
              east_beast2_element_writer_finish(w);
    const Elem *kept[3] = {&first, &small, &last};
    written(type, EAST_BEAST2_CODEC_NONE, kept, 3, &expected);
    CHECK(ok && same_segs(&out, &expected),
          "%s: a writer that refused an element does not write what it would have without it",
          name);
    east_beast2_element_writer_free(w);
    segs_free(&out);
    segs_free(&expected);

    elem_free(&first);
    elem_free(&last);
    elem_free(&limit);
    elem_free(&longer);
    elem_free(&small);
}

/* A pair a byte longer than one may be, whose key is `key`: its refusal. */
static void refused_key(EastType *key_type, EastValue *key, const char *named)
{
    EastType *type = east_dict_type(key_type, &east_blob_type);
    ByteBuffer *fence = must(east_beast2_encode_fence(key, key_type));
    uint8_t *pair = must(calloc(LONGER, 1));
    memcpy(pair, fence->data, fence->len);
    Segs out;
    Beast2ElementWriter *w = segment_writer(type, EAST_BEAST2_CODEC_NONE, false, &out);
    refused_as(east_beast2_element_writer_add_encoded(w, pair, LONGER, fence->len), named, LONGER,
               "a pair by its key");
    east_beast2_element_writer_free(w);
    segs_free(&out);
    free(pair);
    byte_buffer_free(fence);
    east_value_release(key);
    east_type_release(type);
}

/* A Dict's pair is named by a key of at most 200 bytes, as East prints it; a
 * longer key is left out. */
static void test_words(void)
{
    char text[200], named[256];
    memset(text, 'x', sizeof(text));
    snprintf(named, sizeof(named), "the element at key \"%.198s\"", text);
    refused_key(&east_string_type, must(east_string_len(text, 198)), named);
    refused_key(&east_string_type, must(east_string_len(text, 199)), "an element");
    refused_key(&east_integer_type, must(east_integer(-42)), "the element at key -42");
    refused_key(&east_string_type, must(east_string("a \"quoted\" key")),
                "the element at key \"a \\\"quoted\\\" key\"");
    const char *names[2] = {"source", "id"};
    EastType *types[2] = {&east_string_type, &east_integer_type};
    EastType *row = east_struct_type(names, types, 2);
    EastValue *fields[2] = {must(east_string("own")), must(east_integer(7))};
    refused_key(row, must(east_struct_new_owned(names, fields, 2, row)),
                "the element at key (source=\"own\", id=7)");
    east_type_release(row);
}

/* A whole collection that holds a longer element is refused; one whose caller
 * cuts the segments is not asked, and decodes whole. */
static void test_whole(void)
{
    EastType *type = east_array_type(&east_blob_type);
    Elem longer = elem_at(type, 0, LONGER);
    EastValue *array = must(east_array_new(&east_blob_type));
    east_array_push(array, longer.head);
    ByteBuffer *paged = east_beast2_encode_paged(array, type, EAST_BEAST2_CODEC_NONE);
    refused(paged != NULL, type, 0, LONGER, "a paged encode");
    byte_buffer_free(paged);

    Beast2StreamWriter *w = must(east_beast2_writer_new(type, EAST_BEAST2_CODEC_NONE, true, true));
    bool ok = east_beast2_writer_write(w, array) && east_beast2_writer_finish(w);
    ByteBuffer *blob = ok ? east_beast2_writer_take(w) : NULL;
    EastValue *read = blob ? east_beast2_decode_full(blob->data, blob->len, type) : NULL;
    CHECK(read && east_value_equal(read, array), "a segment cut by its caller: %s", posted());
    if (read) east_value_release(read);
    byte_buffer_free(blob);
    east_beast2_writer_free(w);
    east_value_release(array);
    elem_free(&longer);
    east_type_release(type);
}

/* ----- the run sorter ---------------------------------------------------------- */

typedef struct {
    ByteBuffer *items[4];
    size_t n;
} Runs;

static bool runs_open(void *ctx, size_t run)
{
    Runs *r = ctx;
    if (run != r->n || r->n == sizeof r->items / sizeof r->items[0]) {
        east_builtin_error("test: a run no case has");
        return false;
    }
    r->items[r->n++] = must(byte_buffer_new(1024));
    return true;
}

static bool runs_write(void *ctx, const uint8_t *bytes, size_t len)
{
    Runs *r = ctx;
    byte_buffer_write_bytes(r->items[r->n - 1], bytes, len);
    return true;
}

static bool runs_close(void *ctx)
{
    (void)ctx;
    return true;
}

static void runs_free(Runs *r)
{
    for (size_t i = 0; i < r->n; i++)
        byte_buffer_free(r->items[i]);
    r->n = 0;
}

static bool same_runs(const Runs *a, const Runs *b)
{
    bool same = a->n == b->n;
    for (size_t i = 0; same && i < a->n; i++)
        same = same_bytes(a->items[i], b->items[i]);
    return same;
}

/* How many elements a run holds. */
static size_t run_count(const Runs *r, size_t i, EastType *type)
{
    if (i >= r->n) return SIZE_MAX;
    Beast2Pages *pages = east_beast2_pages_new(r->items[i]->data, r->items[i]->len, type);
    size_t n = pages ? east_beast2_pages_element_count(pages) : SIZE_MAX;
    east_beast2_pages_free(pages);
    return n;
}

/* A sorter whose runs go to `out`; its fold, a Dict's `merge`, or a Set's union
 * where `folds` says so and there is none. */
static Beast2RunSorter *sorting(EastType *type, EastValue *merge, bool folds, bool any_length,
                                Runs *out)
{
    out->n = 0;
    Beast2RunSink sink = {out, runs_open, runs_write, runs_close};
    Beast2RunSorter *s = must(east_beast2_run_sorter_new(
        type, EAST_BEAST2_CODEC_NONE, &sink, merge ? merge->data.function.compiled : NULL,
        folds && type->kind == EAST_TYPE_SET));
    b2v5_run_sorter_set_any_length(s, any_length);
    return s;
}

static bool sort_in(Beast2RunSorter *s, const Elem *e)
{
    return e->value ? east_beast2_run_sorter_add_pair(s, e->head, e->value)
                    : east_beast2_run_sorter_add(s, e->head);
}

/* The runs of three elements, or fewer: an element with no head is none. */
static void sorted(EastType *type, EastValue *merge, bool folds, bool any_length, const Elem *a,
                   const Elem *b, const Elem *c, Runs *out)
{
    Beast2RunSorter *s = sorting(type, merge, folds, any_length, out);
    const Elem *elems[3] = {a, b, c};
    bool ok = true;
    for (size_t i = 0; ok && i < 3; i++)
        ok = !elems[i] || sort_in(s, elems[i]);
    ok = ok && east_beast2_run_sorter_finish(s);
    CHECK(ok, "the sorter refused: %s", posted());
    east_beast2_run_sorter_free(s);
}

static void test_open_run(const char *name, EastType *type)
{
    Elem last = elem_at(type, 2, 8), first = elem_at(type, 0, 8);
    Elem limit = elem_at(type, 1, LIMIT), longer = elem_at(type, 1, LONGER);
    Elem small = elem_at(type, 1, 200);
    Runs out, expected;

    /* The element that takes a run to its cap is the run's last. */
    for (int any = 0; any < 2; any++) {
        sorted(type, NULL, false, any == 1, &last, any ? &longer : &limit, &first, &out);
        CHECK(out.n == 2 && run_count(&out, 0, type) == 2 && run_count(&out, 1, type) == 1,
              "%s: %s is not in its run", name, any ? "one made for any length" : "the limit");
        runs_free(&out);
    }

    Beast2RunSorter *s = sorting(type, NULL, false, false, &out);
    CHECK(!east_beast2_run_sorter_fold_table(s, NULL, NULL), "%s: a fold table is on", name);
    refused(sort_in(s, &longer), type, 1, LONGER, name);
    CHECK(sort_in(s, &last), "%s: refused after a refusal: %s", name, posted());
    refused(sort_in(s, &longer), type, 1, LONGER, name);
    refused(sort_in(s, &longer), type, 1, LONGER, name);
    bool ok = sort_in(s, &small) && sort_in(s, &first) && east_beast2_run_sorter_finish(s);
    sorted(type, NULL, false, false, &last, &small, &first, &expected);
    CHECK(ok && same_runs(&out, &expected),
          "%s: a sorter that refused an element does not write what it would have without it",
          name);
    east_beast2_run_sorter_free(s);
    runs_free(&out);
    runs_free(&expected);

    elem_free(&last);
    elem_free(&first);
    elem_free(&limit);
    elem_free(&longer);
    elem_free(&small);
}

static EvalResult sum_invoke(EastCompiledFn *self, EastValue **args, size_t n)
{
    (void)self;
    if (n != 3) return eval_error("sum: wrong arity");
    return eval_ok(east_integer(args[1]->data.integer + args[2]->data.integer));
}

/* The value it was made with, whatever it folds. */
static EvalResult answer_invoke(EastCompiledFn *self, EastValue **args, size_t n)
{
    (void)args;
    if (n != 3) return eval_error("answer: wrong arity");
    EastValue *answer = self->invoke_userdata;
    east_value_retain(answer);
    return eval_ok(answer);
}

/* A foreign `(K, V, V) -> V` over a Dict type's own. */
static EastValue *fold_fn(EastInvokeFn invoke, void *userdata, EastType *dict)
{
    EastType *value = dict->data.dict.value;
    EastType *inputs[3] = {dict->data.dict.key, value, value};
    return must(
        east_foreign_function(invoke, userdata, NULL, east_function_type(inputs, 3, value)));
}

/* A String of `len` characters: a Set's element, or a Dict's key with 1. */
static Elem key_elem(EastType *type, char fill, size_t len)
{
    char *text = must(malloc(len + 1));
    memset(text, fill, len);
    text[len] = '\0';
    Elem e = {must(east_string_len(text, len)), NULL};
    free(text);
    if (type->kind == EAST_TYPE_DICT) e.value = must(east_integer(1));
    return e;
}

/* What the fold table holds is short but for its key, so a longer element there
 * is a longer key: four bytes for its length and, in a Dict, one for its value. */
static void test_fold_table(const char *name, EastType *type, EastValue *merge)
{
    size_t beside = merge ? 5 : 4;
    Elem limit = key_elem(type, 'b', LIMIT - beside), longer = key_elem(type, 'b', LONGER - beside);
    Elem a = key_elem(type, 'a', 1), c = key_elem(type, 'c', 1);
    Runs out, expected;
    size_t keys = 0, key_bytes = 0;

    Beast2RunSorter *s = sorting(type, merge, true, false, &out);
    bool ok = sort_in(s, &limit);
    /* The same again, which folds into it. */
    ok = ok && sort_in(s, &limit) && east_beast2_run_sorter_fold_table(s, &keys, NULL) &&
         keys == 1 && east_beast2_run_sorter_finish(s);
    CHECK(ok && out.n == 1 && run_count(&out, 0, type) == 1, "%s: the limit was not taken: %s",
          name, posted());
    east_beast2_run_sorter_free(s);
    runs_free(&out);

    s = sorting(type, merge, true, false, &out);
    refused_as(sort_in(s, &longer), "an element", LONGER, name);
    CHECK(east_beast2_run_sorter_fold_table(s, &keys, &key_bytes) && keys == 0 && key_bytes == 0,
          "%s: a refused element is in the table", name);
    ok = sort_in(s, &c);
    refused_as(sort_in(s, &longer), "an element", LONGER, name);
    refused_as(sort_in(s, &longer), "an element", LONGER, name);
    CHECK(east_beast2_run_sorter_fold_table(s, &keys, &key_bytes) && keys == 1 && key_bytes == 2,
          "%s: a refused element changed the table", name);
    ok = ok && sort_in(s, &a) && sort_in(s, &c) && east_beast2_run_sorter_finish(s);
    sorted(type, merge, true, false, &c, &a, &c, &expected);
    CHECK(ok && same_runs(&out, &expected),
          "%s: a table that refused an element does not write what it would have without it", name);
    east_beast2_run_sorter_free(s);
    runs_free(&out);
    runs_free(&expected);

    sorted(type, merge, true, true, &longer, NULL, NULL, &out);
    CHECK(out.n == 1 && run_count(&out, 0, type) == 1, "%s: one made for any length", name);
    runs_free(&out);

    elem_free(&limit);
    elem_free(&longer);
    elem_free(&a);
    elem_free(&c);
}

/* An entry the merge made too long is refused as its run is written, and the
 * sorter fails; one made for any length writes it. */
static void test_folded_run(EastType *type)
{
    Elem small = elem_at(type, 1, 8), longer = elem_at(type, 1, LONGER);
    EastValue *merge = fold_fn(answer_invoke, longer.value, type);
    Runs out;
    Beast2RunSorter *s = sorting(type, merge, true, false, &out);
    CHECK(sort_in(s, &small) && sort_in(s, &small), "two short entries: %s", posted());
    refused(east_beast2_run_sorter_finish(s), type, 1, LONGER, "a run's fold");
    CHECK(!east_beast2_run_sorter_finish(s), "a sorter whose run failed finished");
    east_beast2_run_sorter_free(s);
    runs_free(&out);

    sorted(type, merge, true, true, &small, &small, NULL, &out);
    CHECK(out.n == 1 && run_count(&out, 0, type) == 1, "a run's fold, made for any length");
    runs_free(&out);
    east_value_release(merge);
    elem_free(&small);
    elem_free(&longer);
}

/* ----- files ------------------------------------------------------------------- */

static ByteBuffer *read_file(const char *path)
{
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    ByteBuffer *buf = must(byte_buffer_new(len > 0 ? (size_t)len : 1));
    buf->len = fread(buf->data, 1, len > 0 ? (size_t)len : 0, f);
    fclose(f);
    return buf;
}

/* Removes a manifest directory: the manifest, and its objects beside it. */
static void remove_dir(const char *path)
{
    char objects[128];
    snprintf(objects, sizeof(objects), "%s.segments", path);
    east_unit_remove(path);
    east_unit_remove(objects);
}

/* ----- the merge ----------------------------------------------------------------- */

/* Writes the blob of two elements of any length to `path`. */
static void write_input(EastType *type, const Elem *a, const Elem *b, const char *path)
{
    Beast2ElementWriter *w = must(east_beast2_element_writer_new(type, EAST_BEAST2_CODEC_NONE));
    b2v5_element_writer_set_any_length(w, true);
    bool ok = give(w, type, a, false) && (!b || give(w, type, b, false)) &&
              east_beast2_element_writer_finish(w);
    ByteBuffer *bytes = ok ? east_beast2_element_writer_take(w) : NULL;
    FILE *f = east_fopen_write(path, "wb");
    ok = bytes && f && fwrite(bytes->data, 1, bytes->len, f) == bytes->len;
    if (f) ok = fclose(f) == 0 && ok;
    CHECK(ok, "an input was not written: %s", posted());
    byte_buffer_free(bytes);
    east_beast2_element_writer_free(w);
}

/* An entry an input holds, or that the fold makes, is refused as it is written —
 * to a blob and to a manifest directory — unless the merge takes any length. */
static void test_merge(EastType *type)
{
    static const char *const paths[2] = {"limit_gate_a.beast2", "limit_gate_b.beast2"};
    static const char *const output = "limit_gate_merged.beast2";
    Elem e0 = elem_at(type, 0, 8), e1 = elem_at(type, 1, 8), e2 = elem_at(type, 2, 8);
    Elem longer = elem_at(type, 1, LONGER);
    EastValue *merge = fold_fn(answer_invoke, longer.value, type);
    for (int folded = 0; folded < 2; folded++) {
        write_input(type, &e0, folded ? &e1 : &e2, paths[0]);
        write_input(type, folded ? &e1 : &longer, folded ? &e2 : NULL, paths[1]);
        for (int manifest = 0; manifest < 2; manifest++) {
            char what[64];
            snprintf(what, sizeof(what), "a merge that %s one, into a %s",
                     folded ? "makes" : "holds", manifest ? "directory" : "blob");
            EastMergeConfig cfg = {.input_paths = paths,
                                   .num_inputs = 2,
                                   .output_path = output,
                                   .output_manifest = manifest == 1,
                                   .merge_fn = folded ? merge->data.function.compiled : NULL};
            EastMergeStats stats;
            refused(east_merge_blobs(&cfg, &stats), type, 1, LONGER, what);
            remove_dir(output);
            cfg.any_length = true;
            CHECK(east_merge_blobs(&cfg, &stats) && stats.entries == 3, "%s, of any length: %s",
                  what, posted());
            remove_dir(output);
        }
    }
    remove(paths[0]);
    remove(paths[1]);
    east_value_release(merge);
    elem_free(&e0);
    elem_free(&e1);
    elem_free(&e2);
    elem_free(&longer);
}

/* ----- the re-cut ------------------------------------------------------------------ */

/* Where a re-cut or a patch reads from and writes to: a reference's handle is
 * the Seg it names, and what comes out is kept in order. */
typedef struct {
    Segs out;
    size_t carried;
    size_t written;
} Sink;

static bool sink_read(void *ctx, const B2V5SegmentRef *ref, const uint8_t **data, size_t *len)
{
    (void)ctx;
    const Seg *seg = ref->handle;
    *data = seg->blob->data;
    *len = seg->blob->len;
    return true;
}

static bool sink_written(void *ctx, const uint8_t *blob, size_t len, size_t count,
                         const uint8_t *fence, size_t fence_len)
{
    Sink *s = ctx;
    s->written++;
    return keep_segment(&s->out, blob, len, count, fence, fence_len);
}

static bool sink_carried(void *ctx, const B2V5SegmentRef *ref)
{
    Sink *s = ctx;
    s->carried++;
    const Seg *seg = ref->handle;
    return keep_segment(&s->out, seg->blob->data, seg->blob->len, seg->count, seg->fence->data,
                        seg->fence->len);
}

static B2V5RecutSink sink_of(Sink *s)
{
    B2V5RecutSink io = {s, sink_read, NULL, sink_written, sink_carried};
    return io;
}

/* References to a list's segments, each its count and its fence alone. */
static void refs_of(Segs *s, B2V5SegmentRef *refs)
{
    memset(refs, 0, s->n * sizeof(*refs));
    for (size_t i = 0; i < s->n; i++) {
        refs[i].count = s->items[i].count;
        refs[i].fence = s->items[i].fence->data;
        refs[i].fence_len = s->items[i].fence->len;
        refs[i].handle = &s->items[i];
    }
}

static B2V5RecutStatus recut_give(B2V5Recutter *r, const Elem *e)
{
    return b2v5_recutter_element(r, e->head, e->value);
}

static void test_recut(const char *name, EastType *type)
{
    Elem e0 = elem_at(type, 0, 8), e2 = elem_at(type, 2, 8), e3 = elem_at(type, 3, 8);
    Elem limit = elem_at(type, 1, LIMIT), longer = elem_at(type, 1, LONGER);
    Elem small = elem_at(type, 1, 200);
    Segs expected;

    /* Given one of the limit, and then one a byte longer: it goes on. */
    for (int wide = 0; wide < 2; wide++) {
        const Elem *mid = wide ? &limit : &small;
        Sink sink = {0};
        B2V5RecutSink io = sink_of(&sink);
        B2V5Recutter *r = must(b2v5_recutter_new(type, &io, false));
        refused(recut_give(r, &longer) == B2V5_RECUT_OK, type, 1, LONGER, name);
        bool ok = recut_give(r, &e0) == B2V5_RECUT_OK;
        refused(recut_give(r, &longer) == B2V5_RECUT_OK, type, 1, LONGER, name);
        refused(recut_give(r, &longer) == B2V5_RECUT_OK, type, 1, LONGER, name);
        ok = ok && recut_give(r, mid) == B2V5_RECUT_OK && recut_give(r, &e2) == B2V5_RECUT_OK &&
             b2v5_recutter_finish(r, NULL) == B2V5_RECUT_OK;
        const Elem *whole[3] = {&e0, mid, &e2};
        written(type, EAST_BEAST2_CODEC_DEFLATE, whole, 3, &expected);
        CHECK(ok && same_segs(&sink.out, &expected), "%s: a re-cut that refused an element: %s",
              name, ok ? "is not the Writer's" : posted());
        b2v5_recutter_free(r);
        segs_free(&sink.out);
        segs_free(&expected);
    }

    /* A longer one that a segment holds is moved, the segment cut again with the
     * element before it. */
    Segs held;
    const Elem *stored[3] = {&longer, &e2, &e3};
    written(type, EAST_BEAST2_CODEC_DEFLATE, stored, 3, &held);
    B2V5SegmentRef refs[40];
    refs_of(&held, refs);
    EastValue *before = type->kind == EAST_TYPE_ARRAY ? must(east_array_new(type->data.element))
                        : type->kind == EAST_TYPE_SET
                            ? must(east_set_new(type->data.element))
                            : must(east_dict_new(type->data.dict.key, type->data.dict.value));
    if (type->kind == EAST_TYPE_ARRAY)
        east_array_push(before, e0.head);
    else if (type->kind == EAST_TYPE_SET)
        east_set_insert(before, e0.head);
    else
        east_dict_set(before, e0.head, e0.value);
    B2V5RecutPiece pieces[2] = {{NULL, 0, before}, {refs, held.n, NULL}};
    Sink sink = {0};
    B2V5RecutSink io = sink_of(&sink);
    B2V5RecutStatus status = b2v5_recut(type, pieces, 2, &io, false, NULL);
    const Elem *whole[4] = {&e0, &longer, &e2, &e3};
    written(type, EAST_BEAST2_CODEC_DEFLATE, whole, 4, &expected);
    CHECK(status == B2V5_RECUT_OK && same_segs(&sink.out, &expected),
          "%s: a longer element a segment holds was not moved: %s", name, posted());
    CHECK(sink.written == 1 && sink.carried == held.n - 1, "%s: %zu written and %zu carried", name,
          sink.written, sink.carried);
    segs_free(&sink.out);
    segs_free(&expected);
    segs_free(&held);
    east_value_release(before);

    elem_free(&e0);
    elem_free(&e2);
    elem_free(&e3);
    elem_free(&limit);
    elem_free(&longer);
    elem_free(&small);
}

/* ----- the patch --------------------------------------------------------------------- */

/* A collection of seventeen elements of 200 KiB, at every other place, the tenth
 * of them longer than one may be; and its segments. */
#define HELD 17
#define LONG_AT 9
#define WIDE ((size_t)200 * 1024)

typedef struct {
    EastType *type;
    bool dict;
    Elem held[HELD];
    Segs segs;
    B2V5SegmentRef refs[40];
    EastType *ops_type;
    EastType *value_patch; /* a Dict's value's patch */
} Stored;

static void stored_make(EastType *type, Stored *s)
{
    s->type = type;
    s->dict = type->kind == EAST_TYPE_DICT;
    const Elem *elems[HELD];
    for (unsigned i = 0; i < HELD; i++) {
        s->held[i] = elem_at(type, 2 * i, i == LONG_AT ? LONGER : WIDE);
        elems[i] = &s->held[i];
    }
    written(type, EAST_BEAST2_CODEC_DEFLATE, elems, HELD, &s->segs);
    refs_of(&s->segs, s->refs);
    s->ops_type = s->dict ? east_dict_patch_ops_type(type->data.dict.value)
                          : east_set_patch_ops_type(type->data.element);
    s->value_patch = s->dict ? east_patch_type(type->data.dict.value) : NULL;
}

static void stored_free(Stored *s)
{
    for (size_t i = 0; i < HELD; i++)
        elem_free(&s->held[i]);
    segs_free(&s->segs);
}

/* An operation at one element: `delete` or `insert` it. */
static EastValue *op_of(const Stored *s, const char *name, const Elem *e)
{
    return must(east_variant_new(name, s->dict ? e->value : east_null(), s->ops_type));
}

/* A Dict's `update` of a pair to another value. */
static EastValue *update_of(const Stored *s, const Elem *from, const Elem *to)
{
    EastType *patch = s->value_patch;
    EastType *both = patch->data.variant.cases[east_variant_type_case_idx(patch, "replace")].type;
    const char *names[2];
    EastValue *fields[2];
    for (size_t i = 0; i < 2; i++) {
        names[i] = both->data.struct_.fields[i].name;
        fields[i] = strcmp(names[i], "before") == 0 ? from->value : to->value;
    }
    EastValue *values = must(east_struct_new(names, fields, 2, both));
    EastValue *replace = must(east_variant_new("replace", values, patch));
    EastValue *op = must(east_variant_new("update", replace, s->ops_type));
    east_value_release(replace);
    east_value_release(values);
    return op;
}

/* The one operation of a patch. */
typedef struct {
    EastValue *key;
    EastValue *op;
    bool given;
} One;

static bool one_next(void *ctx, EastValue **key, EastValue **op, bool *done)
{
    One *one = ctx;
    *done = one->given;
    if (one->given) return true;
    one->given = true;
    *key = one->key;
    *op = one->op;
    return true;
}

/* Applies one operation, consumed, at `key`. */
static B2V5RecutStatus patch_one(const Stored *s, EastValue *key, EastValue *op,
                                 const B2V5PatchFold *fold, Sink *sink)
{
    One one = {key, op, false};
    B2V5PatchOps ops = {&one, one_next};
    memset(sink, 0, sizeof(*sink));
    B2V5RecutSink io = sink_of(sink);
    B2V5PatchStats stats;
    B2V5RecutStatus status =
        b2v5_patch(s->type, s->refs, s->segs.n, &ops, fold, &io, false, &stats);
    east_value_release(op);
    return status;
}

/* The same, held to the Writer over the collection with element `at` replaced by
 * `with`, or taken out when it is NULL, and `after` put behind it when given. */
static void patched_is_writers(const Stored *s, size_t at, const Elem *with, const Elem *after,
                               EastValue *key, EastValue *op, const char *what)
{
    const Elem *elems[HELD + 1];
    size_t n = 0;
    for (size_t i = 0; i < HELD; i++) {
        const Elem *e = i == at ? with : &s->held[i];
        if (e) elems[n++] = e;
        if (i == at && after) elems[n++] = after;
    }
    Segs expected;
    written(s->type, EAST_BEAST2_CODEC_DEFLATE, elems, n, &expected);
    Sink sink;
    B2V5RecutStatus status = patch_one(s, key, op, NULL, &sink);
    CHECK(status == B2V5_RECUT_OK && same_segs(&sink.out, &expected), "element %zu of %d, %s: %s",
          at, HELD, what, status == B2V5_RECUT_OK ? "is not the Writer's" : posted());
    segs_free(&sink.out);
    segs_free(&expected);
}

/* One operation at each key of the longer element's segment and of the one
 * before. */
static void test_patch_beside(const Stored *s)
{
    size_t at = 0, start = 0, before = 0; /* its segment, and the first elements of both */
    while (at < s->segs.n && start + s->segs.items[at].count <= LONG_AT) {
        before = start;
        start += s->segs.items[at++].count;
    }
    CHECK(at >= 1 && at + 1 < s->segs.n && s->segs.items[at].count >= 2 &&
              start + s->segs.items[at].count == LONG_AT + 1,
          "the longer element is not its segment's last, with one beside it, one segment before "
          "it and one after: segment %zu of %zu, from %zu",
          at, s->segs.n, start);
    for (size_t i = before; i <= LONG_AT; i++) {
        const Elem *e = &s->held[i];
        patched_is_writers(s, i, NULL, NULL, e->head, op_of(s, "delete", e), "removed");
        Elem after = elem_at(s->type, (unsigned)(2 * i + 1), 300);
        patched_is_writers(s, i, e, &after, after.head, op_of(s, "insert", &after),
                           "one put after it");
        elem_free(&after);
        if (!s->dict) continue;
        Elem small = elem_at(s->type, (unsigned)(2 * i), 300);
        patched_is_writers(s, i, &small, NULL, e->head, update_of(s, e, &small), "made short");
        elem_free(&small);
    }
}

static EastType *g_option;

/* A fold that answers with the value it was made with. */
static B2V5RecutStatus fold_answer(void *ctx, EastValue *key, EastValue *held, EastValue *change,
                                   EastValue **after)
{
    (void)key, (void)held, (void)change;
    *after = must(east_variant_new("some", ctx, g_option));
    return B2V5_RECUT_OK;
}

/* An operation that makes a longer element, by its key: one put in, one made
 * longer, and one that was longer already. */
static void test_patch_makes(const Stored *s)
{
    Sink sink;
    static const unsigned places[4] = {1, 2 * LONG_AT - 1, 2 * LONG_AT + 1, 2 * HELD - 1};
    for (size_t p = 0; p < 4; p++) {
        Elem e = elem_at(s->type, places[p], LONGER);
        B2V5RecutStatus status = patch_one(s, e.head, op_of(s, "insert", &e), NULL, &sink);
        CHECK(status == B2V5_RECUT_FAILED, "an insert ends %d", (int)status);
        refused(status == B2V5_RECUT_OK, s->type, places[p], LONGER, "an insert");
        segs_free(&sink.out);
        elem_free(&e);
    }
    static const size_t changed[2] = {3, LONG_AT};
    for (size_t c = 0; s->dict && c < 2; c++) {
        const Elem *from = &s->held[changed[c]];
        unsigned at = (unsigned)(2 * changed[c]);
        size_t bytes = changed[c] == LONG_AT ? LONGER + 1 : LONGER;
        Elem to = elem_at(s->type, at, bytes);
        B2V5RecutStatus status = patch_one(s, from->head, update_of(s, from, &to), NULL, &sink);
        refused(status == B2V5_RECUT_OK, s->type, at, bytes, "an update");
        segs_free(&sink.out);

        /* A fold that makes the same. */
        B2V5PatchFold fold = {to.value, fold_answer};
        status = patch_one(s, from->head, east_null(), &fold, &sink);
        refused(status == B2V5_RECUT_OK, s->type, at, bytes, "a fold");
        segs_free(&sink.out);
        elem_free(&to);
    }
    Elem limit = elem_at(s->type, 1, LIMIT);
    patched_is_writers(s, 0, &s->held[0], &limit, limit.head, op_of(s, "insert", &limit),
                       "one of the limit put after it");
    elem_free(&limit);
}

static void test_patch(EastType *type)
{
    Stored s;
    stored_make(type, &s);
    test_patch_beside(&s);
    test_patch_makes(&s);
    stored_free(&s);
}

/* ----- the intake ----------------------------------------------------------------------- */

/* A delivery of one segment, its caller's: `n` elements. */
static ByteBuffer *delivery_of(EastType *type, const Elem *elems, size_t n)
{
    ByteBuffer *rows = must(byte_buffer_new(1024));
    for (size_t i = 0; i < n; i++) {
        size_t key_len;
        ByteBuffer *bytes = elem_bytes(type, &elems[i], &key_len);
        byte_buffer_write_bytes(rows, bytes->data, bytes->len);
        byte_buffer_free(bytes);
    }
    Beast2StreamWriter *w = must(east_beast2_writer_new(type, EAST_BEAST2_CODEC_NONE, true, true));
    bool ok = east_beast2_writer_write_encoded(w, n, rows->data, rows->len) &&
              east_beast2_writer_finish(w);
    CHECK(ok, "a delivery was not written: %s", posted());
    byte_buffer_free(rows);
    ByteBuffer *blob = must(east_beast2_writer_take(w));
    east_beast2_writer_free(w);
    return blob;
}

#define TAKEN "limit_gate_taken"
#define WRITTEN "limit_gate_written"

static bool take_in(EastType *type, const ByteBuffer *delivery, EastBeast2IntakeStats *stats)
{
    remove_dir(TAKEN);
    return east_beast2_intake(delivery->data, delivery->len, type, false, 0, 0, TAKEN, false,
                              stats);
}

/* The elements of a segment as long as the cut rule lets one be, with a last
 * element of `last` bytes: one byte fewer than EAST_BEAST2_SEGMENT_MAX_BYTES
 * before it. There are 128, the fewest whose count takes two bytes. */
#define LONGEST 128

static void longest_make(EastType *type, size_t last, Elem *elems)
{
    for (unsigned i = 0; i < LONGEST - 2; i++)
        elems[i] = elem_at(type, i, 8);
    size_t so_far = (size_t)(LONGEST - 2) * 8;
    elems[LONGEST - 2] = elem_at(type, LONGEST - 2, EAST_BEAST2_SEGMENT_MAX_BYTES - 1 - so_far);
    elems[LONGEST - 1] = elem_at(type, LONGEST - 1, last);
}

static void test_intake(const char *name, EastType *type)
{
    Elem elems[LONGEST];
    EastBeast2IntakeStats stats;
    longest_make(type, LIMIT, elems);
    ByteBuffer *delivery = delivery_of(type, elems, LONGEST);
    bool ok = take_in(type, delivery, &stats);
    CHECK(ok && stats.rows == LONGEST && stats.segments == 1 && stats.rewritten == 0,
          "%s: the longest segment was not taken in as it stands: %s", name, posted());
    byte_buffer_free(delivery);

    /* The manifest names each object by its hash, so equal ones are of equal
     * directories. */
    remove_dir(WRITTEN);
    Beast2ManifestWriter *w =
        must(east_beast2_manifest_writer_new_dir(type, EAST_BEAST2_CODEC_DEFLATE, WRITTEN));
    ok = true;
    for (size_t i = 0; ok && i < LONGEST; i++)
        ok = type->kind == EAST_TYPE_DICT
                 ? east_beast2_manifest_writer_add_pair(w, elems[i].head, elems[i].value)
                 : east_beast2_manifest_writer_add(w, elems[i].head);
    CHECK(ok && east_beast2_manifest_writer_finish(w), "%s: the Writer refused: %s", name,
          posted());
    east_beast2_manifest_writer_free(w);
    ByteBuffer *taken = read_file(TAKEN), *manifest = read_file(WRITTEN);
    CHECK(same_bytes(taken, manifest), "%s: what was taken in is not the Writer's", name);
    byte_buffer_free(taken);
    byte_buffer_free(manifest);
    remove_dir(WRITTEN);
    elem_free(&elems[LONGEST - 1]);

    /* One byte longer: refused before it is read. */
    elems[LONGEST - 1] = elem_at(type, LONGEST - 1, LONGER);
    delivery = delivery_of(type, elems, LONGEST);
    Beast2SpliceExtents *extents = must(east_beast2_splice_extents(delivery->data, delivery->len));
    char expected[512];
    snprintf(expected, sizeof(expected),
             "intake: segment 0 of the delivery, at offset %zu, holds 75497474 bytes, more than "
             "the 75497473 a segment is read in — it was encoded whole, or cut by an older Writer "
             "that bounded a segment by its element count alone: write it again with a current "
             "Writer. Or an element in it holds more than the 67108864 bytes one may",
             extents->offsets[0]);
    east_beast2_splice_extents_free(extents);
    ok = take_in(type, delivery, &stats);
    const char *err = posted();
    CHECK(!ok && strcmp(err, expected) == 0, "%s: %s", name, ok ? "taken in" : err);
    byte_buffer_free(delivery);
    for (size_t i = 0; i < LONGEST; i++)
        elem_free(&elems[i]);

    /* A longer element in a segment that is read is refused as the Writer
     * refuses it, and leaves no manifest. */
    Elem three[3] = {elem_at(type, 0, 8), elem_at(type, 1, LONGER), elem_at(type, 2, 8)};
    delivery = delivery_of(type, three, 3);
    refused(take_in(type, delivery, &stats), type, 1, LONGER, name);
    taken = read_file(TAKEN);
    CHECK(!taken, "%s: a refused delivery left a manifest", name);
    byte_buffer_free(taken);
    byte_buffer_free(delivery);
    remove_dir(TAKEN);
    for (size_t i = 0; i < 3; i++)
        elem_free(&three[i]);
}

int main(void)
{
    east_type_of_type_init();
    BuiltinRegistry *builtins = builtin_registry_new();
    east_register_all_builtins(builtins);
    PlatformRegistry *platform = platform_registry_new();
    east_set_thread_context(platform, builtins);

    static const char *const names[3] = {"an Array's element", "a Set's element", "a Dict's pair"};
    EastType *types[3] = {east_array_type(&east_blob_type), east_set_type(&east_blob_type),
                          east_dict_type(&east_string_type, &east_blob_type)};
    const char *option_names[2] = {"none", "some"};
    EastType *option_types[2] = {&east_null_type, &east_blob_type};
    g_option = east_variant_type(option_names, option_types, 2);

    test_words();
    test_whole();
    for (size_t i = 0; i < 3; i++) {
        test_writer(names[i], types[i], false);
        test_writer(names[i], types[i], true);
        test_recut(names[i], types[i]);
        test_intake(names[i], types[i]);
        if (types[i]->kind == EAST_TYPE_ARRAY) continue;
        test_open_run(names[i], types[i]);
        test_patch(types[i]);
    }
    EastType *counted = east_dict_type(&east_string_type, &east_integer_type);
    EastType *strings = east_set_type(&east_string_type);
    EastValue *sum = fold_fn(sum_invoke, NULL, counted);
    test_fold_table("a Set's fold table", strings, NULL);
    test_fold_table("a Dict's fold table", counted, sum);
    test_folded_run(types[2]);
    test_merge(types[2]);
    east_value_release(sum);
    east_type_release(strings);
    east_type_release(counted);
    east_type_release(g_option);
    for (size_t i = 0; i < 3; i++)
        east_type_release(types[i]);

    platform_registry_free(platform);
    builtin_registry_free(builtins);
    if (failures > 0) {
        fprintf(stderr, "%d check(s) failed\n", failures);
        return 1;
    }
    printf("beast2 element limit: all checks passed\n");
    return 0;
}

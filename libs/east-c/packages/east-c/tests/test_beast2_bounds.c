/*
 * How far a beast2 reader goes before it refuses an input, and what it holds
 * an input's bytes to — the whole-value decoders, the projected reader, the
 * type table and intake.
 *
 * Counts: a container's elements each cost a byte, except elements that
 * encode to no bytes at all (Null, a struct of Nulls), which are bounded by
 * BEAST2_MAX_ZERO_WIDTH_ELEMS across the whole container, as every reader
 * bounds them. Their content is run headers alone, so a reader reads those
 * whole before it builds a single element: an input that claims hundreds of
 * millions of them and is cut short, or claims more than the bound, is
 * refused having built nothing. The checks that say so measure the process's
 * peak resident memory around the read, and run first, so what a read adds
 * to the peak is what it held. A v4 value table's row of such elements takes
 * none of its entry, which ends with the row's header or is refused before
 * an element is built; and a Set or Dict row of them, whose elements are all
 * one value, is read once however many times its count names it.
 *
 * Depth and type tables: a type table nests no deeper than BEAST2_MAX_DEPTH;
 * whether a type encodes to nothing is answered once per type, however its
 * structs share members; a chain of Recursive wrappers costs time in
 * proportion to the table; and intake walks a delivery no deeper than a
 * decode of it goes. A value that nests past what the thread's stack holds —
 * a Struct that holds itself nests at no cost in bytes — is refused by the v5
 * and the v4 decoder and by intake's walk, on a small stack as on the main
 * thread, while a value nested a hundred deep still reads on the small stack.
 *
 * Bytes: a Boolean in a Vector or Matrix reads as 0 or 1 whatever byte it was
 * written as; an index's offsets lie before the index and its counts add up,
 * as a manifest's counts do;
 * a source-map stack cut short leaves nothing behind (the leak checker is the
 * oracle under ASan/LSan); a projection's refusal names the wire's fields
 * within its buffer; and a segment with no elements yet answers the cut rule
 * as TypeScript's does.
 *
 * Every input is a small byte array, or bytes a few lines here build from
 * the header the encoder writes for the type.
 */

#include <east/compat.h>
#include <east/east.h>
#include <east/serialization.h>
#include <east/type_of_type.h>

#include <stdbool.h>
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

/* Drops any message a previous step left, so the next one read is this
 * step's own. */
static void clear_error(void)
{
    free(east_builtin_get_error());
}

/* `got` must be no value, with a message holding `words`. */
static void check_refused(EastValue *got, const char *words, const char *what)
{
    char *err = east_builtin_get_error();
    CHECK(got == NULL, "%s: read, where it must be refused", what);
    CHECK(err && strstr(err, words), "%s: refused with \"%s\", expected it to say \"%s\"", what,
          err ? err : "(no message)", words);
    free(err);
    if (got) east_value_release(got);
}

/* A read refused after bounded work holds next to nothing; the inputs below
 * claim their elements by the hundred million, at 8 bytes each. */
#define HELD_AT_MOST_KB (64L * 1024L)

static void check_held_little(long peak_before_kb, const char *what)
{
    long grown = east_peak_rss_kb() - peak_before_kb;
    CHECK(grown < HELD_AT_MOST_KB, "%s: the peak resident memory grew by %ld KB", what, grown);
}

/* ------------------------------------------------------------------ */
/*  Building inputs                                                    */
/* ------------------------------------------------------------------ */

static const uint8_t MAGIC_V5[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05};
/* 2^27 and 2^28 as varints. */
#define RUN_2_27 0x80, 0x80, 0x80, 0x40
#define RUN_2_28 0x80, 0x80, 0x80, 0x80, 0x01

static void put_varint(ByteBuffer *b, uint64_t v)
{
    do {
        uint8_t byte = (uint8_t)(v & 0x7f);
        v >>= 7;
        if (v) byte |= 0x80;
        byte_buffer_write_u8(b, byte);
    } while (v);
}

/* One uncompressed frame holding `payload`. */
static void put_frame(ByteBuffer *b, const uint8_t *payload, size_t n)
{
    byte_buffer_write_u8(b, (uint8_t)EAST_BEAST2_CODEC_NONE);
    put_varint(b, n);
    put_varint(b, n);
    byte_buffer_write_bytes(b, payload, n);
}

/* The header an Array of `type`'s is written under: the encoder's blob of an
 * empty one, its one frame (NEW, then the terminator) dropped. */
static ByteBuffer *header_of(EastType *type)
{
    static const uint8_t empty_frame[] = {0x00, 0x02, 0x02, 0x00, 0x00};
    EastValue *empty = east_array_new(type->data.element);
    ByteBuffer *blob = east_beast2_encode_v5(empty, type, EAST_BEAST2_CODEC_NONE, false);
    east_value_release(empty);
    bool ends = blob && blob->len > sizeof empty_frame;
    if (ends) {
        size_t at = blob->len - sizeof empty_frame;
        ends = memcmp(&blob->data[at], empty_frame, sizeof empty_frame) == 0;
    }
    CHECK(ends, "an empty Array does not end in the one empty frame");
    if (!ends) {
        byte_buffer_free(blob);
        return NULL;
    }
    blob->len -= sizeof empty_frame;
    return blob;
}

/* `type`'s header followed by one frame per payload. */
static ByteBuffer *blob_of(EastType *type, const uint8_t *const *payloads, const size_t *lens,
                           size_t n)
{
    ByteBuffer *b = header_of(type);
    for (size_t i = 0; b && i < n; i++)
        put_frame(b, payloads[i], lens[i]);
    return b;
}

static ByteBuffer *blob_of_one(EastType *type, const uint8_t *payload, size_t n)
{
    return blob_of(type, &payload, &n, 1);
}

/* A v5 blob whose type section is the table `entries` spells (`count`
 * entries, the root at `root`), with one frame holding `payload`. */
static ByteBuffer *blob_with_table(const ByteBuffer *entries, uint64_t root, uint64_t count,
                                   const uint8_t *payload, size_t n)
{
    ByteBuffer *table = byte_buffer_new(entries->len + 16);
    ByteBuffer *b = byte_buffer_new(entries->len + 64);
    put_varint(table, root);
    put_varint(table, count);
    byte_buffer_write_bytes(table, entries->data, entries->len);
    byte_buffer_write_bytes(b, MAGIC_V5, sizeof MAGIC_V5);
    byte_buffer_write_u8(b, 0x00); /* a structural type section */
    put_varint(b, table->len);
    byte_buffer_write_bytes(b, table->data, table->len);
    static const uint8_t no_stacks[] = {0x01, 0x00};
    byte_buffer_write_bytes(b, no_stacks, sizeof no_stacks);
    put_frame(b, payload, n);
    byte_buffer_free(table);
    return b;
}

static EastType *struct_of(const char *a, EastType *ta, const char *b, EastType *tb)
{
    const char *names[] = {a, b};
    EastType *types[] = {ta, tb};
    return east_struct_type(names, types, b ? 2 : 1);
}

/* ------------------------------------------------------------------ */
/*  Zero-width elements: run headers read whole first                  */
/* ------------------------------------------------------------------ */

/* An Array<Null> root whose runs claim 4,487 and then 262,259,591
 * elements, the next run's header cut short by the end of its frame. (Found
 * with seven bytes after its type table in the type section, which is now
 * refused there; they are dropped, so the runs are what is read.) */
static const uint8_t ROOT_RUNS_CUT_SHORT[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05, 0x00, 0x07, 0x03, 0x04, 0x02, 0x01, 0x00,
    0x0a, 0x02, 0x02, 0x01, 0x00, 0x00, 0x01, 0x01, 0x00, 0x00, 0x0a, 0x0a, 0x87, 0x23, 0x87,
    0x87, 0x87, 0x7d, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0xa9, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0x01, 0x36, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x41, 0xf5};

/* A Dict<Null, Struct{xw: Array<Null>}> whose first value's array claims runs
 * of 1, 1,918, 98,549,617 and 118 elements, its terminator cut short by the
 * end of its frame. */
static const uint8_t NESTED_RUNS_CUT_SHORT[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05, 0x00, 0x0e, 0x03, 0x04, 0x00, 0x0a,
    0x00, 0x09, 0x01, 0x02, 0x78, 0x77, 0x01, 0x0b, 0x00, 0x02, 0x01, 0x00, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x0a, 0x0a, 0x02, 0x00, 0x01, 0xfe, 0x0e, 0xf1, 0xfe, 0xfe, 0x2e,
    0x76, 0xbd, 0x61, 0xff, 0x0e, 0x0d, 0x0a, 0x04, 0x1d, 0x02, 0x05, 0x05, 0x01, 0x11,
    0x01, 0x03, 0x40, 0xd4, 0x0f, 0xe1, 0xc6, 0x0d, 0x0a, 0x7e, 0xf5, 0x5c};

static void test_runs_cut_short(void)
{
    long before = east_peak_rss_kb();
    clear_error();
    check_refused(east_beast2_decode_auto(ROOT_RUNS_CUT_SHORT, sizeof ROOT_RUNS_CUT_SHORT),
                  "malformed value stream", "root runs cut short");
    check_held_little(before, "root runs cut short");

    before = east_peak_rss_kb();
    clear_error();
    check_refused(east_beast2_decode_auto(NESTED_RUNS_CUT_SHORT, sizeof NESTED_RUNS_CUT_SHORT),
                  "malformed value stream", "nested runs cut short");
    check_held_little(before, "nested runs cut short");
}

/* Struct{xw: Array<Null>}'s header. */
static const uint8_t HEADER_XW[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05,
                                    0x00, 0x0b, 0x02, 0x03, 0x00, 0x0a, 0x00, 0x09,
                                    0x01, 0x02, 0x78, 0x77, 0x01, 0x01, 0x00};

static ByteBuffer *xw_blob(const uint8_t *payload, size_t n)
{
    ByteBuffer *b = byte_buffer_new(64);
    byte_buffer_write_bytes(b, HEADER_XW, sizeof HEADER_XW);
    put_frame(b, payload, n);
    return b;
}

static void test_nested_runs_total(void)
{
    EastType *an = east_array_type(&east_null_type);
    EastType *type = struct_of("xw", an, NULL, NULL);

    /* Runs of 1 and 2: three Nulls. */
    static const uint8_t three[] = {0x00, 0x01, 0x02, 0x00};
    ByteBuffer *b = xw_blob(three, sizeof three);
    clear_error();
    EastValue *v = east_beast2_decode_full(b->data, b->len, type);
    EastValue *xw = v ? east_struct_get_field_idx(v, 0) : NULL;
    CHECK(xw && xw->kind == EAST_VAL_ARRAY && xw->data.array.len == 3,
          "runs of 1 and 2 Nulls do not read as three");
    if (v) east_value_release(v);
    byte_buffer_free(b);

    /* Runs of 2^27, 2^27 and 1: one past the bound, though no run is. */
    static const uint8_t past[] = {0x00, RUN_2_27, RUN_2_27, 0x01, 0x00};
    b = xw_blob(past, sizeof past);
    long before = east_peak_rss_kb();
    clear_error();
    check_refused(east_beast2_decode_full(b->data, b->len, type),
                  "an Array holds more elements than a reader takes", "nested runs past the bound");
    check_held_little(before, "nested runs past the bound");
    byte_buffer_free(b);
}

static void test_root_runs_total(void)
{
    EastType *type = east_array_type(&east_null_type);

    /* Runs of 2^27, 2^27 and 1 in one frame. */
    static const uint8_t past[] = {0x00, RUN_2_27, RUN_2_27, 0x01, 0x00};
    ByteBuffer *b = blob_of_one(type, past, sizeof past);
    long before = east_peak_rss_kb();
    clear_error();
    if (b)
        check_refused(east_beast2_decode_auto(b->data, b->len),
                      "an Array holds more elements than a reader takes",
                      "root runs past the bound");
    check_held_little(before, "root runs past the bound");
    byte_buffer_free(b);

    /* A run of 1, then in the next frame a run of 2^28: the total counts
     * across frames, and the first frame's element is not built either. */
    static const uint8_t opens[] = {0x00, 0x01};
    static const uint8_t bound[] = {RUN_2_28};
    static const uint8_t ends[] = {0x00};
    const uint8_t *frames[] = {opens, bound, ends};
    const size_t lens[] = {sizeof opens, sizeof bound, sizeof ends};
    b = blob_of(type, frames, lens, 3);
    before = east_peak_rss_kb();
    clear_error();
    if (b)
        check_refused(east_beast2_decode_auto(b->data, b->len),
                      "an Array holds more elements than a reader takes",
                      "root runs past the bound across frames");
    check_held_little(before, "root runs past the bound across frames");
    byte_buffer_free(b);

    /* Runs of 1 and 2 in two frames: three Nulls. */
    static const uint8_t two[] = {0x02};
    const uint8_t *fine[] = {opens, two, ends};
    const size_t fine_lens[] = {sizeof opens, sizeof two, sizeof ends};
    b = blob_of(type, fine, fine_lens, 3);
    clear_error();
    EastValue *v = b ? east_beast2_decode_auto(b->data, b->len) : NULL;
    CHECK(v && v->kind == EAST_VAL_ARRAY && v->data.array.len == 3,
          "runs of 1 and 2 Nulls across frames do not read as three");
    if (v) east_value_release(v);
    byte_buffer_free(b);
}

/* One row {a: 1, <field>: [...]} whose field's runs are `runs`, read through
 * the sequential reader projected to `proj`. */
static EastValue *read_projected(EastType *wire, EastType *proj, const uint8_t *runs, size_t n)
{
    ByteBuffer *payload = byte_buffer_new(32);
    static const uint8_t row[] = {0x00, 0x01, 0x02, 0x00}; /* NEW, one row, a = 1, NEW */
    byte_buffer_write_bytes(payload, row, sizeof row);
    byte_buffer_write_bytes(payload, runs, n);
    byte_buffer_write_u8(payload, 0x00); /* the root's terminator */
    ByteBuffer *b = blob_of_one(wire, payload->data, payload->len);
    byte_buffer_free(payload);
    if (!b) return NULL;
    EastValue *v = NULL;
    Beast2SegmentReader *r = east_beast2_reader_new(b->data, b->len, wire);
    Beast2Projection *pr = east_beast2_projection_new(wire, proj);
    CHECK(r && pr, "the reader or the projection does not open");
    if (r && pr) {
        east_beast2_reader_set_projection(r, pr);
        v = east_beast2_reader_next(r);
    }
    east_beast2_reader_free(r);
    east_beast2_projection_free(pr);
    byte_buffer_free(b);
    return v;
}

static void test_projected_runs_total(void)
{
    static const uint8_t three[] = {0x01, 0x02, 0x00};
    static const uint8_t past[] = {RUN_2_27, RUN_2_27, 0x01, 0x00};

    /* A field projected away: its runs are skipped, to the same bound. */
    EastType *an = east_array_type(&east_null_type);
    EastType *wire = east_array_type(struct_of("a", &east_integer_type, "xs", an));
    EastType *proj = east_array_type(struct_of("a", &east_integer_type, NULL, NULL));
    clear_error();
    EastValue *v = read_projected(wire, proj, three, sizeof three);
    CHECK(v && v->kind == EAST_VAL_ARRAY && v->data.array.len == 1,
          "a row whose skipped field holds three Nulls does not read");
    if (v) east_value_release(v);
    long before = east_peak_rss_kb();
    clear_error();
    check_refused(read_projected(wire, proj, past, sizeof past),
                  "an Array holds more elements than a reader takes",
                  "skipped runs past the bound");
    check_held_little(before, "skipped runs past the bound");

    /* A field whose elements are narrowed: built to the same bound. */
    EastType *mn = east_array_type(struct_of("m", &east_null_type, "n", &east_null_type));
    EastType *n_only = east_array_type(struct_of("n", &east_null_type, NULL, NULL));
    EastType *wire2 = east_array_type(struct_of("a", &east_integer_type, "ys", mn));
    EastType *proj2 = east_array_type(struct_of("ys", n_only, NULL, NULL));
    clear_error();
    v = read_projected(wire2, proj2, three, sizeof three);
    EastValue *row = v && v->kind == EAST_VAL_ARRAY ? east_array_get(v, 0) : NULL;
    EastValue *ys = row ? east_struct_get_field_idx(row, 0) : NULL;
    CHECK(ys && ys->kind == EAST_VAL_ARRAY && ys->data.array.len == 3,
          "a row whose narrowed field holds three structs does not read");
    if (v) east_value_release(v);
    before = east_peak_rss_kb();
    clear_error();
    check_refused(read_projected(wire2, proj2, past, sizeof past),
                  "an Array holds more elements than a reader takes",
                  "narrowed runs past the bound");
    check_held_little(before, "narrowed runs past the bound");
}

/* ------------------------------------------------------------------ */
/*  v4 value table rows of elements that take no bytes                 */
/* ------------------------------------------------------------------ */

static const uint8_t MAGIC_V4[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04};

/* A v4 blob whose type table is Null, Array<Null>, Set<Null> and Dict<Null,
 * Null> (entries 0 to 3, the root at `root`), with no strings or stacks, a
 * value table of the `n` rows `rows` spell (each its kind and what follows,
 * `lens[i]` bytes), and the value stream `stream`. */
static ByteBuffer *v4_blob_of_rows(uint8_t root, const uint8_t *const *rows, const size_t *lens,
                                   size_t n, const uint8_t *stream, size_t stream_len)
{
    static const uint8_t types[] = {0x00, 0x0a, 0x00, 0x0c, 0x00, 0x0b, 0x00, 0x00};
    static const uint8_t no_strings_or_stacks[] = {0x01, 0x00, 0x01, 0x00};
    ByteBuffer *section = byte_buffer_new(64);
    put_varint(section, n);
    for (size_t i = 0; i < n; i++) {
        put_varint(section, lens[i]);
        byte_buffer_write_bytes(section, rows[i], lens[i]);
    }
    ByteBuffer *b = byte_buffer_new(section->len + 64);
    byte_buffer_write_bytes(b, MAGIC_V4, sizeof MAGIC_V4);
    put_varint(b, 2 + sizeof types);
    byte_buffer_write_u8(b, root);
    byte_buffer_write_u8(b, 4);
    byte_buffer_write_bytes(b, types, sizeof types);
    byte_buffer_write_bytes(b, no_strings_or_stacks, sizeof no_strings_or_stacks);
    put_varint(b, section->len);
    byte_buffer_write_bytes(b, section->data, section->len);
    byte_buffer_write_bytes(b, stream, stream_len);
    byte_buffer_free(section);
    return b;
}

static ByteBuffer *v4_blob_of_one_row(uint8_t root, const uint8_t *row, size_t len,
                                      const uint8_t *stream, size_t stream_len)
{
    return v4_blob_of_rows(root, &row, &len, 1, stream, stream_len);
}

/* The value stream of a root that names row 0. */
static const uint8_t NAMES_ROW_0[] = {0x00};

/* A row of Nulls whose entry holds bytes after its header: they cannot be its
 * elements, which take none, so it is refused before one is built — the
 * Array's 2^28 - 1 Nulls are never made (peak resident memory), and the
 * Dict's 266,338,166 pairs, which would hold nothing, are never read. */
static void test_v4_rows_longer_than_their_elements(void)
{
    /* Array<Null>: 2^28 - 1 Nulls, then a byte; the root names it. */
    static const uint8_t array_row[] = {0x0a, 0x00, 0xff, 0xff, 0xff, 0x7f, 0x00};
    ByteBuffer *b =
        v4_blob_of_one_row(1, array_row, sizeof array_row, NAMES_ROW_0, sizeof NAMES_ROW_0);
    long before = east_peak_rss_kb();
    clear_error();
    check_refused(east_beast2_decode_auto(b->data, b->len),
                  "the value table's row 0 has bytes after its elements",
                  "an Array of Nulls with bytes after its header");
    check_held_little(before, "an Array of Nulls with bytes after its header");
    byte_buffer_free(b);

    /* Dict<Null, Null>: 266,338,166 pairs, then fourteen bytes, under a Null
     * root — a row that came behind a type table short of its section, here
     * behind a whole one. */
    static const uint8_t dict_row[] = {0x0b, 0x00, 0x00, 0xf6, 0xfe, 0xff, 0xfe, 0x00,
                                       0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                                       0x80, 0x39, 0x39, 0x36, 0x32, 0x01};
    b = v4_blob_of_one_row(0, dict_row, sizeof dict_row, NULL, 0);
    clear_error();
    check_refused(east_beast2_decode_auto(b->data, b->len),
                  "the value table's row 0 has bytes after its elements",
                  "a Dict of Nulls with bytes after its header");
    byte_buffer_free(b);
}

/* Rows of Nulls whose count names them more than once. An Array holds each;
 * a Set holds its one element once and a Dict its one pair, however many
 * times the count names it — as TypeScript's reader, adding each, ends up
 * with — and such a row is read in time that does not grow with its count:
 * 256 rows each naming their element 2^28 times read at once, where one at
 * a time they would take far past the suite's timeout. */
static void test_v4_rows_of_one_value(void)
{
    static const uint8_t array_of_three[] = {0x0a, 0x00, 0x03};
    ByteBuffer *b = v4_blob_of_one_row(1, array_of_three, sizeof array_of_three, NAMES_ROW_0,
                                       sizeof NAMES_ROW_0);
    clear_error();
    EastValue *v = east_beast2_decode_auto(b->data, b->len);
    CHECK(v && v->kind == EAST_VAL_ARRAY && v->data.array.len == 3,
          "an Array of three Nulls does not read as three");
    if (v) east_value_release(v);
    byte_buffer_free(b);

    static const uint8_t set_of_three[] = {0x0c, 0x00, 0x03};
    b = v4_blob_of_one_row(2, set_of_three, sizeof set_of_three, NAMES_ROW_0, sizeof NAMES_ROW_0);
    clear_error();
    v = east_beast2_decode_auto(b->data, b->len);
    CHECK(v && v->kind == EAST_VAL_SET && v->data.set.len == 1,
          "a Set naming its Null three times does not read as one Null");
    if (v) east_value_release(v);
    byte_buffer_free(b);

    static const uint8_t dict_of_two[] = {0x0b, 0x00, 0x00, 0x02};
    b = v4_blob_of_one_row(3, dict_of_two, sizeof dict_of_two, NAMES_ROW_0, sizeof NAMES_ROW_0);
    clear_error();
    v = east_beast2_decode_auto(b->data, b->len);
    CHECK(v && v->kind == EAST_VAL_DICT && v->data.dict.len == 1,
          "a Dict naming its pair twice does not read as one pair");
    if (v) east_value_release(v);
    byte_buffer_free(b);

    /* 256 rows, Sets and Dicts by turns, each naming its one element 2^28
     * times; the root, a Set, names the first. */
    enum { ROWS = 256 };
    static const uint8_t set_row[] = {0x0c, 0x00, RUN_2_28};
    static const uint8_t dict_row[] = {0x0b, 0x00, 0x00, RUN_2_28};
    const uint8_t *rows[ROWS];
    size_t lens[ROWS];
    for (size_t i = 0; i < ROWS; i++) {
        rows[i] = i % 2 ? dict_row : set_row;
        lens[i] = i % 2 ? sizeof dict_row : sizeof set_row;
    }
    b = v4_blob_of_rows(2, rows, lens, ROWS, NAMES_ROW_0, sizeof NAMES_ROW_0);
    clear_error();
    v = east_beast2_decode_auto(b->data, b->len);
    char *err = v ? NULL : east_builtin_get_error();
    CHECK(v && v->kind == EAST_VAL_SET && v->data.set.len == 1,
          "256 rows naming their Null 2^28 times each do not read: %s",
          err ? err : "(not one Null)");
    free(err);
    if (v) east_value_release(v);
    byte_buffer_free(b);
}

/* ------------------------------------------------------------------ */
/*  Intake                                                             */
/* ------------------------------------------------------------------ */

static ByteBuffer *read_file(const char *path)
{
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    ByteBuffer *b = byte_buffer_new(4096);
    uint8_t chunk[4096];
    size_t n;
    while ((n = fread(chunk, 1, sizeof chunk, f)) > 0)
        byte_buffer_write_bytes(b, chunk, n);
    fclose(f);
    return b;
}

static void remove_object(const char *path, EastValue *hash)
{
    char object[512];
    snprintf(object, sizeof object, "%s.segments/%.*s.beast2", path, (int)hash->data.string.len,
             hash->data.string.data);
    remove(object);
}

/* Removes the manifest directory intake wrote at `path`. */
static void remove_manifest_dir(const char *path)
{
    ByteBuffer *bytes = read_file(path);
    EastValue *manifest = NULL;
    if (bytes && east_beast2_read_manifest(bytes->data, bytes->len, &manifest) == 1) {
        remove_object(path, east_struct_get_field_idx(manifest, 4));
        EastValue *entries = east_struct_get_field_idx(manifest, 5);
        for (size_t i = 0; i < entries->data.array.len; i++)
            remove_object(path, east_struct_get_field_idx(entries->data.array.items[i], 0));
        east_value_release(manifest);
    }
    byte_buffer_free(bytes);
    char dir[512];
    snprintf(dir, sizeof dir, "%s.segments", path);
    rmdir(dir);
    remove(path);
}

/* A delivery of 2^22 Nulls in one segment: every row is empty, and is taken
 * in as such, with nothing held per row. */
static void test_intake_empty_rows(void)
{
    const char *out = "bounds_intake_rows.beast2";
    EastType *type = east_array_type(&east_null_type);
    ByteBuffer *payload = byte_buffer_new(16);
    byte_buffer_write_u8(payload, 0x00);
    put_varint(payload, (uint64_t)1 << 22);
    byte_buffer_write_u8(payload, 0x00);
    ByteBuffer *b = blob_of_one(type, payload->data, payload->len);
    byte_buffer_free(payload);
    if (!b) return;

    long before = east_peak_rss_kb();
    clear_error();
    EastBeast2IntakeStats stats;
    bool ok = east_beast2_intake(b->data, b->len, type, false, 0, 0, out, false, &stats);
    char *err = ok ? NULL : east_builtin_get_error();
    CHECK(ok && stats.rows == ((size_t)1 << 22), "2^22 Nulls are not taken in: %s",
          err ? err : "(wrong count)");
    free(err);
    check_held_little(before, "2^22 Nulls taken in");
    if (ok) remove_manifest_dir(out);
    byte_buffer_free(b);
}

/* A delivery of one list, `depth` levels deep, of
 * Recursive(Variant{cons: self, nil: Null}). */
static ByteBuffer *list_delivery(EastType *type, size_t depth)
{
    ByteBuffer *payload = byte_buffer_new(depth + 8);
    static const uint8_t opens[] = {0x00, 0x01}; /* NEW, one row */
    byte_buffer_write_bytes(payload, opens, sizeof opens);
    for (size_t i = 0; i < depth; i++)
        byte_buffer_write_u8(payload, 0x00);    /* cons */
    static const uint8_t ends[] = {0x01, 0x00}; /* nil, the root's terminator */
    byte_buffer_write_bytes(payload, ends, sizeof ends);
    ByteBuffer *b = blob_of_one(type, payload->data, payload->len);
    byte_buffer_free(payload);
    return b;
}

static void test_intake_depth(void)
{
    EastType *self = east_recursive_type_new();
    const char *names[] = {"cons", "nil"};
    EastType *cases[] = {self, &east_null_type};
    east_recursive_type_set(self, east_variant_type(names, cases, 2));
    EastType *list = east_recursive_type_intern(self);
    EastType *type = east_array_type(list);

    /* As deep as a decode of it goes: taken in. */
    const char *out = "bounds_intake_list.beast2";
    ByteBuffer *b = list_delivery(type, 1000);
    clear_error();
    bool ok = b && east_beast2_intake(b->data, b->len, type, false, 0, 0, out, false, NULL);
    char *err = ok ? NULL : east_builtin_get_error();
    CHECK(ok, "a list 1,000 deep is not taken in: %s", err ? err : "(no message)");
    free(err);
    if (ok) remove_manifest_dir(out);
    byte_buffer_free(b);

    /* Deeper than any reader decodes: refused, with nothing written. */
    const char *deep_out = "bounds_intake_deep.beast2";
    b = list_delivery(type, 9000);
    clear_error();
    ok = b && east_beast2_intake(b->data, b->len, type, false, 0, 0, deep_out, false, NULL);
    err = east_builtin_get_error();
    CHECK(!ok, "a list 9,000 deep is taken in");
    CHECK(err && strstr(err, "deeper than"), "a list 9,000 deep is refused with \"%s\"",
          err ? err : "(no message)");
    free(err);
    FILE *written = fopen(deep_out, "rb");
    CHECK(written == NULL, "a refused delivery left a manifest");
    if (written) fclose(written);
    if (ok) remove_manifest_dir(deep_out);
    byte_buffer_free(b);
}

/* ------------------------------------------------------------------ */
/*  Type tables                                                        */
/* ------------------------------------------------------------------ */

/* Structs that each hold the one before twice, 64 deep, all of Null: whether
 * their elements encode to nothing is answered once per struct. The run that
 * follows is past the bound, so nothing is decoded. */
static void test_shared_structs_answered_once(void)
{
    ByteBuffer *entries = byte_buffer_new(1024);
    byte_buffer_write_u8(entries, 0x00); /* 0: Null */
    for (uint8_t k = 1; k <= 64; k++) {
        const uint8_t s[] = {0x09, 0x02, 0x01, 'a', (uint8_t)(k - 1), 0x01, 'b', (uint8_t)(k - 1)};
        byte_buffer_write_bytes(entries, s, sizeof s);
    }
    static const uint8_t array_of_last[] = {0x0a, 0x40}; /* 65: Array of 64 */
    byte_buffer_write_bytes(entries, array_of_last, sizeof array_of_last);
    static const uint8_t payload[] = {0x00, 0x80, 0x80, 0x80, 0x80, 0x02}; /* NEW, 2^29 */
    ByteBuffer *b = blob_with_table(entries, 65, 66, payload, sizeof payload);
    clear_error();
    check_refused(east_beast2_decode_auto(b->data, b->len),
                  "an Array holds more elements than a reader takes",
                  "an Array of 64 levels of shared structs");
    byte_buffer_free(b);
    byte_buffer_free(entries);
}

/* An empty Array of a chain of `n` Recursive wrappers ending at a Null: with
 * `forward`, each wrapper's node the entry after it, as a writer writes
 * RecursiveType(self => RecursiveType(...)); otherwise each the entry before
 * it. Read in time in proportion to the table either way. */
static void check_wrapper_chain(size_t n, bool forward)
{
    ByteBuffer *entries = byte_buffer_new(4 * n + 8);
    size_t head = forward ? 0 : n;                     /* the wrapper the Array holds */
    if (!forward) byte_buffer_write_u8(entries, 0x00); /* 0: Null */
    for (size_t i = 0; i < n; i++) {
        byte_buffer_write_u8(entries, 0x12);
        put_varint(entries, forward ? i + 1 : i);
    }
    if (forward) byte_buffer_write_u8(entries, 0x00); /* n: Null */
    byte_buffer_write_u8(entries, 0x0a);              /* n + 1: Array of the chain's head */
    put_varint(entries, head);
    static const uint8_t empty[] = {0x00, 0x00};
    ByteBuffer *b = blob_with_table(entries, n + 1, n + 2, empty, sizeof empty);
    clear_error();
    EastValue *v = east_beast2_decode_auto(b->data, b->len);
    CHECK(v && v->kind == EAST_VAL_ARRAY && v->data.array.len == 0,
          "an empty Array of a %s chain of %zu wrappers does not read",
          forward ? "forward" : "backward", n);
    if (v) east_value_release(v);
    byte_buffer_free(b);
    byte_buffer_free(entries);
}

static void test_wrapper_chain(void)
{
    check_wrapper_chain(2000, true);
    check_wrapper_chain(2000, false);
}

/* Arrays nested `levels` deep around a Null. */
static ByteBuffer *nested_arrays(size_t levels)
{
    ByteBuffer *entries = byte_buffer_new(3 * levels + 1);
    byte_buffer_write_u8(entries, 0x00);
    for (size_t k = 1; k <= levels; k++) {
        byte_buffer_write_u8(entries, 0x0a);
        put_varint(entries, k - 1);
    }
    static const uint8_t empty[] = {0x00, 0x00};
    ByteBuffer *b = blob_with_table(entries, levels, levels + 1, empty, sizeof empty);
    byte_buffer_free(entries);
    return b;
}

static void test_type_nesting(void)
{
    ByteBuffer *b = nested_arrays(100);
    clear_error();
    EastValue *v = east_beast2_decode_auto(b->data, b->len);
    CHECK(v != NULL, "Arrays nested 100 deep do not read");
    if (v) east_value_release(v);
    byte_buffer_free(b);

    b = nested_arrays(9000);
    clear_error();
    check_refused(east_beast2_decode_auto(b->data, b->len), "nest deeper than 8192",
                  "Arrays nested 9,000 deep");
    byte_buffer_free(b);
}

/* The Integer 5 in v4, its type table holding no entry. */
static const uint8_t V4_NO_TYPES[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x02,
                                      0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00, 0x0a};

static void test_empty_type_table(void)
{
    clear_error();
    EastValue *v = east_beast2_decode_full(V4_NO_TYPES, sizeof V4_NO_TYPES, &east_integer_type);
    CHECK(v == NULL, "a v4 blob whose type table is empty reads as an Integer");
    if (v) east_value_release(v);
}

/* ------------------------------------------------------------------ */
/*  Nesting past the stack                                             */
/* ------------------------------------------------------------------ */

/* A v5 blob of Recursive(Struct{a: self}) at its root: every value of the
 * type holds itself, at no cost in bytes, so a decode of one recurses until
 * it is refused. */
static ByteBuffer *struct_holding_itself(void)
{
    static const uint8_t table[] = {0x12, 0x01,                   /* 0: Recursive of 1 */
                                    0x09, 0x01, 0x01, 'a', 0x00}; /* 1: Struct{a: 0} */
    ByteBuffer *entries = byte_buffer_new(sizeof table);
    byte_buffer_write_bytes(entries, table, sizeof table);
    static const uint8_t payload[] = {0x00};
    ByteBuffer *b = blob_with_table(entries, 0, 2, payload, sizeof payload);
    byte_buffer_free(entries);
    return b;
}

/* Runs `fn(arg)` on a thread of a `kib` KiB stack, which BEAST2_MAX_DEPTH
 * levels overrun — on Windows on the main thread, as test_stack_guard.c runs
 * there, whose reserve the guard's budget caps. */
static void run_on_stack(void *(*fn)(void *), void *arg, size_t kib)
{
#ifdef _WIN32
    (void)kib;
    fn(arg);
#else
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstacksize(&attr, kib * 1024);
    pthread_t t;
    if (pthread_create(&t, &attr, fn, arg) != 0)
        CHECK(false, "cannot start a thread with a %zu KiB stack", kib);
    else
        pthread_join(t, NULL);
    pthread_attr_destroy(&attr);
#endif
}

/* A decode, run where its stack is chosen. */
typedef struct {
    const ByteBuffer *bytes;
    /* The type the v4 decoder reads `bytes` as, with no header; NULL for a
     * v5 blob read by its own header. */
    EastType *headerless;
    EastValue *got;
    char *err; /* the message the decode left, read on its own thread */
} Decode;

static void *run_decode(void *arg)
{
    Decode *d = arg;
    clear_error();
    d->got = d->headerless ? east_beast2_decode(d->bytes->data, d->bytes->len, d->headerless)
                           : east_beast2_decode_auto(d->bytes->data, d->bytes->len);
    d->err = east_builtin_get_error();
    return NULL;
}

static void check_too_deep(Decode *d, const char *what)
{
    CHECK(d->got == NULL, "%s: read, where it must be refused", what);
    CHECK(d->err && strstr(d->err, "nested too deeply"),
          "%s: refused with \"%s\", expected it to say \"nested too deeply\"", what,
          d->err ? d->err : "(no message)");
    if (d->got) east_value_release(d->got);
    free(d->err);
}

/* An intake, run where its stack is chosen. */
typedef struct {
    const ByteBuffer *delivery;
    EastType *type;
    const char *out;
    bool ok;
    char *err; /* the message the intake left, read on its own thread */
} IntakeRun;

static void *run_intake(void *arg)
{
    IntakeRun *r = arg;
    clear_error();
    r->ok = east_beast2_intake(r->delivery->data, r->delivery->len, r->type, false, 0, 0, r->out,
                               false, NULL);
    r->err = east_builtin_get_error();
    return NULL;
}

static void check_intake_too_deep(IntakeRun *r, const char *what)
{
    CHECK(!r->ok, "%s: taken in, where it must be refused", what);
    CHECK(r->err && strstr(r->err, "nests deeper than"),
          "%s: refused with \"%s\", expected it to say \"nests deeper than\"", what,
          r->err ? r->err : "(no message)");
    free(r->err);
    FILE *written = fopen(r->out, "rb");
    CHECK(written == NULL, "%s: a refused delivery left a manifest", what);
    if (written) fclose(written);
    if (r->ok) remove_manifest_dir(r->out);
}

static void test_nesting_past_the_stack(void)
{
    ByteBuffer *v5 = struct_holding_itself();
    Decode d = {v5, NULL, NULL, NULL};
    run_on_stack(run_decode, &d, 1024);
    check_too_deep(&d, "a v5 Struct holding itself, on a 1 MiB stack");
    d = (Decode){v5, NULL, NULL, NULL};
    run_decode(&d);
    check_too_deep(&d, "a v5 Struct holding itself");
    byte_buffer_free(v5);

    EastType *self = east_recursive_type_new();
    east_recursive_type_set(self, struct_of("a", self, NULL, NULL));
    EastType *type = east_recursive_type_intern(self);
    ByteBuffer *v4 = byte_buffer_new(1);
    byte_buffer_write_u8(v4, 0x00);
    d = (Decode){v4, type, NULL, NULL};
    run_on_stack(run_decode, &d, 1024);
    check_too_deep(&d, "v4 bytes of a Struct holding itself, on a 1 MiB stack");
    d = (Decode){v4, type, NULL, NULL};
    run_decode(&d);
    check_too_deep(&d, "v4 bytes of a Struct holding itself");
    byte_buffer_free(v4);

    /* A delivery of one such Struct, walked by intake: its frames are small,
     * so its stack is smaller still. NEW, one row of no bytes, the end. */
    static const uint8_t one_row[] = {0x00, 0x01, 0x00};
    EastType *rows = east_array_type(type);
    ByteBuffer *delivery = blob_of_one(rows, one_row, sizeof one_row);
    if (delivery) {
        IntakeRun r = {delivery, rows, "bounds_intake_itself.beast2", false, NULL};
        run_on_stack(run_intake, &r, 256);
        check_intake_too_deep(&r, "a delivery of a Struct holding itself, on a 256 KiB stack");
        r = (IntakeRun){delivery, rows, "bounds_intake_itself.beast2", false, NULL};
        run_intake(&r);
        check_intake_too_deep(&r, "a delivery of a Struct holding itself");
    }
    byte_buffer_free(delivery);

    /* A list a hundred deep reads on the small stack. */
    EastType *node = east_recursive_type_new();
    const char *names[] = {"cons", "nil"};
    EastType *cases[] = {node, &east_null_type};
    east_recursive_type_set(node, east_variant_type(names, cases, 2));
    EastType *list = east_recursive_type_intern(node);
    EastValue *v = east_variant_new_idx(1, east_null(), list);
    for (int i = 0; i < 100; i++) {
        EastValue *cons = east_variant_new_idx(0, v, list);
        east_value_release(v);
        v = cons;
    }
    ByteBuffer *b = east_beast2_encode_v5(v, list, EAST_BEAST2_CODEC_NONE, false);
    CHECK(b != NULL, "a list a hundred deep does not encode");
    if (b) {
        d = (Decode){b, NULL, NULL, NULL};
        run_on_stack(run_decode, &d, 1024);
        CHECK(d.got && east_value_compare(d.got, v) == 0,
              "a list a hundred deep does not read on a 1 MiB stack: %s",
              d.err ? d.err : "(no message)");
        if (d.got) east_value_release(d.got);
        free(d.err);
    }
    byte_buffer_free(b);
    east_value_release(v);
}

/* ------------------------------------------------------------------ */
/*  Bytes                                                              */
/* ------------------------------------------------------------------ */

/* [true, false] as Vector<Boolean> (v5, v4) and as a 1x2 Matrix<Boolean>
 * (v5), the true written as the byte 2. */
static const uint8_t V5_VECTOR_TWO[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05,
                                        0x00, 0x05, 0x01, 0x02, 0x04, 0x0e, 0x00, 0x01,
                                        0x00, 0x00, 0x03, 0x03, 0x02, 0x02, 0x00};
static const uint8_t V4_VECTOR_TWO[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04,
                                        0x05, 0x01, 0x02, 0x04, 0x0e, 0x00, 0x01, 0x00,
                                        0x01, 0x00, 0x01, 0x00, 0x02, 0x02, 0x00};
static const uint8_t V5_MATRIX_TWO[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05,
                                        0x00, 0x05, 0x01, 0x02, 0x04, 0x0f, 0x00, 0x01,
                                        0x00, 0x00, 0x04, 0x04, 0x01, 0x02, 0x02, 0x00};

static void check_booleans(EastValue *v, const void *data, const char *what)
{
    CHECK(v != NULL, "%s does not read", what);
    if (!v) return;
    const unsigned char *bytes = data;
    CHECK(bytes[0] == 1 && bytes[1] == 0, "%s reads as the bytes %u, %u, not 1, 0", what, bytes[0],
          bytes[1]);
    east_value_release(v);
}

static void test_boolean_bytes(void)
{
    EastType *vb = east_vector_type(&east_boolean_type);
    EastType *mb = east_matrix_type(&east_boolean_type);
    EastValue *v = east_beast2_decode_full(V5_VECTOR_TWO, sizeof V5_VECTOR_TWO, vb);
    check_booleans(v, v ? v->data.vector.data : NULL, "v5 Vector<Boolean>");
    v = east_beast2_decode_full(V4_VECTOR_TWO, sizeof V4_VECTOR_TWO, vb);
    check_booleans(v, v ? v->data.vector.data : NULL, "v4 Vector<Boolean>");
    v = east_beast2_decode_full(V5_MATRIX_TWO, sizeof V5_MATRIX_TWO, mb);
    check_booleans(v, v ? v->data.matrix.data : NULL, "v5 Matrix<Boolean>");
}

/* [0, 1] and [10, 11], one segment each, indexed: the index at 37 holds the
 * flags, the count and two (offset delta, count) pairs. */
static const uint8_t TWO_SEGMENTS[] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05, 0x00, 0x05,
                                       0x01, 0x02, 0x02, 0x0a, 0x00, 0x01, 0x00, 0x00, 0x01, 0x01,
                                       0x00, 0x00, 0x03, 0x03, 0x02, 0x00, 0x02, 0x00, 0x03, 0x03,
                                       0x02, 0x14, 0x16, 0x00, 0x01, 0x01, 0x00};
static const uint8_t TWO_SEGMENTS_FOOTER[] = {0x25, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                                              0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0xf5};

/* The two segments under an index of (delta, count) pairs. */
static ByteBuffer *two_segments(uint64_t d0, uint64_t c0, uint64_t d1, uint64_t c1)
{
    ByteBuffer *b = byte_buffer_new(96);
    byte_buffer_write_bytes(b, TWO_SEGMENTS, sizeof TWO_SEGMENTS);
    put_varint(b, 1); /* self-contained */
    put_varint(b, 2);
    put_varint(b, d0);
    put_varint(b, c0);
    put_varint(b, d1);
    put_varint(b, c1);
    byte_buffer_write_bytes(b, TWO_SEGMENTS_FOOTER, sizeof TWO_SEGMENTS_FOOTER);
    return b;
}

static void test_index_offsets_and_counts(void)
{
    EastType *type = east_array_type(&east_integer_type);

    ByteBuffer *b = two_segments(21, 2, 6, 2);
    Beast2Pages *p = east_beast2_pages_new(b->data, b->len, type);
    CHECK(p && east_beast2_pages_element_count(p) == 4, "the two segments do not page");
    east_beast2_pages_free(p);
    byte_buffer_free(b);

    /* The second delta wraps past 2^64 back to the start of the blob. */
    b = two_segments(21, 2, UINT64_MAX - 20, 2);
    clear_error();
    p = east_beast2_pages_new(b->data, b->len, type);
    CHECK(p == NULL, "an index whose offset wraps round is taken");
    east_beast2_pages_free(p);
    byte_buffer_free(b);

    /* The counts add up past what a length can be. */
    b = two_segments(21, UINT64_MAX, 6, 2);
    clear_error();
    p = east_beast2_pages_new(b->data, b->len, type);
    CHECK(p == NULL, "an index whose counts add up past 2^64 is taken");
    east_beast2_pages_free(p);
    byte_buffer_free(b);
}

/* The manifest of an Array<Integer> whose entries give `counts`, one each;
 * reading a manifest opens none of the segments it names. */
static ByteBuffer *manifest_of_counts(const int64_t *counts, size_t n)
{
    static const char *names[] = {"kind", "level", "type", "rule", "header", "entries"};
    static const char *entry_names[] = {"hash", "fence", "count", "bytes"};
    static const char hash[] = "0000000000000000000000000000000000000000000000000000000000000000";
    static const uint8_t no_fence[1] = {0};
    EastType *manifest_type = east_beast2_manifest_type();
    EastType *entry_type = manifest_type->data.struct_.fields[5].type->data.element;
    EastValue *entries = east_array_new(entry_type);
    for (size_t i = 0; i < n; i++) {
        EastValue *fields[] = {east_string(hash), east_blob(no_fence, 0), east_integer(counts[i]),
                               east_integer(1)};
        EastValue *entry = east_struct_new_owned(entry_names, fields, 4, entry_type);
        east_array_push(entries, entry);
        east_value_release(entry);
    }
    EastValue *fields[] = {east_string(EAST_BEAST2_MANIFEST_KIND),
                           east_integer(0),
                           east_type_to_value(east_array_type(&east_integer_type)),
                           east_string(EAST_BEAST2_SEGMENT_RULE_ARRAY),
                           east_string(hash),
                           entries};
    EastValue *manifest = east_struct_new_owned(names, fields, 6, manifest_type);
    ByteBuffer *bytes = manifest ? east_beast2_encode_full(manifest, manifest_type) : NULL;
    if (manifest) east_value_release(manifest);
    return bytes;
}

/* A manifest's counts are a collection's length too: three of 2^63 - 1 add
 * up past what a length can be, and such a manifest is refused where it is
 * read, before a pager adds them up. */
static void test_manifest_counts(void)
{
    const int64_t two_of_two[] = {2, 2};
    ByteBuffer *b = manifest_of_counts(two_of_two, 2);
    EastValue *manifest = NULL;
    clear_error();
    CHECK(b && east_beast2_read_manifest(b->data, b->len, &manifest) == 1,
          "a manifest of two segments of two elements does not read");
    if (manifest) east_value_release(manifest);
    byte_buffer_free(b);

    const int64_t past[] = {INT64_MAX, INT64_MAX, INT64_MAX};
    b = manifest_of_counts(past, 3);
    manifest = NULL;
    clear_error();
    int found = b ? east_beast2_read_manifest(b->data, b->len, &manifest) : 0;
    char *err = east_builtin_get_error();
    CHECK(found == -1 && manifest == NULL, "a manifest whose counts add up past 2^64 is taken");
    CHECK(err && strstr(err, "element counts add up past"), "the manifest is refused with \"%s\"",
          err ? err : "(no message)");
    free(err);
    if (manifest) east_value_release(manifest);
    byte_buffer_free(b);
}

static void test_segment_with_no_elements(void)
{
    /* TypeScript's threshold with no elements is infinite when there are
     * bytes — every hash is under it — and none at all without. */
    CHECK(east_beast2_segment_is_boundary(0u, 0, 0) == false,
          "an empty segment with no bytes starts a segment");
    CHECK(east_beast2_segment_is_boundary(0xffffffffu, 0, 1) == true,
          "an empty segment with bytes does not start a segment");
}

/* An Array<String> header whose one stack's frame names a file longer than
 * the section holds. */
static const uint8_t STACK_CUT_SHORT[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05, 0x00, 0x0e, 0x03, 0x04, 0x02,
    0x0a, 0x00, 0x09, 0x01, 0x02, 0x78, 0x73, 0x01, 0x10, 0x00, 0x02, 0x0a, 0x02,
    0x02, 0xe7, 0x00, 0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0xf5};

static void test_stack_cut_short(void)
{
    clear_error();
    EastValue *v = east_beast2_decode_auto(STACK_CUT_SHORT, sizeof STACK_CUT_SHORT);
    CHECK(v == NULL, "a header whose stack is cut short reads");
    if (v) east_value_release(v);
}

static void test_projection_refusal_names_long_fields(void)
{
    char long_a[301], long_b[301];
    memset(long_a, 'f', 300);
    memset(long_b, 'g', 300);
    long_a[300] = long_b[300] = '\0';
    EastType *wire = struct_of(long_a, &east_integer_type, long_b, &east_integer_type);
    EastType *proj = struct_of("missing", &east_integer_type, NULL, NULL);
    clear_error();
    Beast2Projection *pr = east_beast2_projection_new(wire, proj);
    char *err = east_builtin_get_error();
    CHECK(pr == NULL, "a projection naming a field the wire lacks is made");
    CHECK(err && strstr(err, "field 'missing' is not in the wire type") && strstr(err, ", ..."),
          "the refusal reads \"%s\"", err ? err : "(no message)");
    free(err);
    east_beast2_projection_free(pr);
}

int main(void)
{
    east_type_of_type_init();

    /* The checks that measure memory first: see check_held_little. */
    test_runs_cut_short();
    test_nested_runs_total();
    test_root_runs_total();
    test_projected_runs_total();
    test_v4_rows_longer_than_their_elements();
    test_intake_empty_rows();

    test_v4_rows_of_one_value();
    test_intake_depth();
    test_shared_structs_answered_once();
    test_wrapper_chain();
    test_type_nesting();
    test_empty_type_table();
    test_nesting_past_the_stack();
    test_boolean_bytes();
    test_index_offsets_and_counts();
    test_manifest_counts();
    test_segment_with_no_elements();
    test_stack_cut_short();
    test_projection_refusal_names_long_fields();

    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d check(s) failed\n", failures);
        return 1;
    }
    printf("beast2 bounds: all checks passed\n");
    return 0;
}

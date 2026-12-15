/*
 * A fuzz target for what a patch unit reads: a stored collection's segments,
 * its manifest and a patch's operations are data, and a unit takes them from
 * wherever its host staged them. Whatever the bytes are, the code that reads
 * them must end in an answer — the work done, or a refusal with its message —
 * with no read or write out of bounds, no allocation sized by a count the bytes
 * only claim, and nothing left held.
 *
 * One input drives one of three targets over one of a few collection types:
 *
 *   the segment reader   a blob read as one segment of the collection, under a
 *                        reference whose count and fence the input gives,
 *                        walked element by element, and each element's key
 *                        and value decoded (v5/recut.c, v5/canonical.c);
 *   the patcher          that segment standing in a collection among the
 *                        Writer's own, patched with the input's operations,
 *                        with and without a fold, and re-cut piece by piece
 *                        (v5/segment_patch.c, v5/recut.c);
 *   the unit             a patch unit's files staged in a directory — the
 *                        collection's manifest naming the input's segment by
 *                        its true hash, so the unit reads it, or the input's
 *                        own bytes as the manifest; and the input's operations
 *                        as the ops file — and the unit run (unit_patch.c).
 *
 * The types are a Dict of scalars, a Set, a Dict of structs holding arrays, a
 * Dict of a recursive type — whose values nest as deep as the bytes say — and
 * an Array, which a re-cut takes and a patch refuses.
 *
 * Built two ways from this one file:
 *
 *   fuzz_patch          with clang's libFuzzer (`make fuzz`): coverage-guided,
 *                       under AddressSanitizer.
 *   fuzz_patch_replay   with any compiler (EAST_FUZZ_STANDALONE): replays the
 *                       inputs it is given, writes the seed inputs a fuzzer
 *                       starts from (--write-seeds <dir>), and runs a fixed,
 *                       seeded set of mutations of them (--self-test), which
 *                       is a ctest gate and so runs under ASan/LSan with the
 *                       others.
 *
 * An input is: a byte choosing the target and the type; a byte of flags; a
 * count, two bytes; then four chunks, each three bytes of length and that many
 * bytes — a segment, operations, a fence and a manifest. A chunk left empty is
 * the Writer's own, so the input of two zero bytes after its first is a patch
 * that applies.
 */

#include <east/compat.h>
#include <east/east.h>
#include <east/sha256.h>
#include <east/type_of_type.h>
#include <east/unit.h>

/* Private to the library, as tests/test_beast2_recut.c includes it. */
#include "../src/serialization/beast2/v5/recut.h"

#ifndef _WIN32
#include <dirent.h>
#endif
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size);

/* ----- the input ------------------------------------------------------------ */

/* The input's flags. */
#define FLAG_COUNT 0x01    /* the reference says the input's count, not the segment's own */
#define FLAG_FENCE 0x02    /* the reference's fence is the input's, not the segment's own */
#define FLAG_MANIFEST 0x04 /* the unit's base manifest is the input's bytes */
#define FLAG_BYTES 0x08    /* the manifest entry says another size than the segment's */
#define FLAG_PARALLEL 0x10 /* segments are framed on a pool */

enum { TARGET_READER = 0, TARGET_PATCHER = 1, TARGET_UNIT = 2, NUM_TARGETS = 3 };

/* What is left of an input. Reads past its end give zeros and empty chunks. */
typedef struct {
    const uint8_t *at;
    size_t left;
} Input;

static uint8_t input_byte(Input *in)
{
    if (in->left == 0) return 0;
    in->left--;
    return *in->at++;
}

static void input_chunk(Input *in, const uint8_t **data, size_t *len)
{
    size_t n = (size_t)input_byte(in);
    n |= (size_t)input_byte(in) << 8;
    n |= (size_t)input_byte(in) << 16;
    if (n > in->left) n = in->left;
    *data = in->at;
    *len = n;
    in->at += n;
    in->left -= n;
}

/* ----- the collections ------------------------------------------------------ */

/* One segment as the Writer hands it over. */
typedef struct {
    uint8_t *blob;
    size_t len;
    size_t count;
    uint8_t *fence;
    size_t fence_len;
} Seg;

enum { KIND_INTS, KIND_NAMES, KIND_ROWS, KIND_TREES, KIND_LIST, NUM_KINDS };

/* The rows each collection holds: enough for several segments. Row j has an
 * even number, so the key of an odd one is a key the collection lacks. */
#define ROWS 6000

/* A collection the targets run over: the Writer's segments of it, the
 * operations of a patch that applies, and a patch unit's files staged in a
 * directory of its own. */
typedef struct {
    bool built;
    EastType *type;
    EastType *key_type;   /* NULL for the Array */
    EastType *value_type; /* a Dict's */
    EastType *ops_type;   /* the Dict a patch's operations are: by key, one each */
    Seg *segs;
    size_t num_segs;
    size_t mid; /* the segment an input's stands in for */
    uint8_t *ops;
    size_t ops_len;
    EastValue *manifest; /* the collection's, decoded */
    char dir[512];       /* the unit's files */
    char mid_hash[EAST_SHA256_HEX_SIZE];
} Kind;

static Kind g_kinds[NUM_KINDS];
static char g_root[400]; /* the directory every kind's is in; empty until made */
static BuiltinRegistry *g_builtins;
static PlatformRegistry *g_platform;

static void *must(void *p)
{
    if (!p) {
        fprintf(stderr, "fuzz_patch: out of memory, or a collection could not be built: ");
        char *err = east_builtin_get_error();
        fprintf(stderr, "%s\n", err ? err : "no message");
        free(err);
        abort();
    }
    return p;
}

static void require(bool ok, const char *what)
{
    if (ok) return;
    char *err = east_builtin_get_error();
    fprintf(stderr, "fuzz_patch: %s: %s\n", what, err ? err : "no message");
    free(err);
    abort();
}

/* Drops whatever message a refusal posted: a refusal is an answer. */
static void forget_error(void)
{
    free(east_builtin_get_error());
}

static uint8_t *copy_bytes(const uint8_t *bytes, size_t len)
{
    uint8_t *copy = must(malloc(len > 0 ? len : 1));
    if (len > 0) memcpy(copy, bytes, len);
    return copy;
}

/* Struct{at: DateTime, qty: Integer, tags: Array<String>} */
static EastType *row_type(void)
{
    const char *names[3] = {"at", "qty", "tags"};
    EastType *types[3] = {&east_datetime_type, &east_integer_type,
                          east_array_type(&east_string_type)};
    return east_struct_type(names, types, 3);
}

/* Tree = Recursive(self => Struct{children: Array<self>, name: String}): the
 * wrapper, and its struct in *node. Built once. */
static EastType *tree_type(EastType **node)
{
    static EastType *tree = NULL;
    static EastType *tree_node = NULL;
    if (!tree) {
        EastType *rec = east_recursive_type_new();
        const char *names[2] = {"children", "name"};
        EastType *types[2] = {east_array_type(rec), &east_string_type};
        tree_node = east_struct_type(names, types, 2);
        east_recursive_type_set(rec, tree_node);
        tree = east_recursive_type_intern(rec);
    }
    *node = tree_node;
    return tree;
}

static EastValue *tree_value(EastType *tree, EastType *node, const char *name, EastValue *child)
{
    EastValue *children = must(east_array_new(tree));
    if (child) east_array_push(children, child);
    EastValue *label = must(east_string(name));
    const char *names[2] = {"children", "name"};
    EastValue *fields[2] = {children, label};
    EastValue *value = must(east_struct_new(names, fields, 2, node));
    east_value_release(children);
    east_value_release(label);
    return value;
}

/* Row j's key: a Set's element, a Dict's key, or the Array's element. */
static EastValue *kind_key(int kind, size_t j)
{
    char text[48];
    if (kind == KIND_INTS) return must(east_integer((int64_t)j));
    snprintf(text, sizeof(text), kind == KIND_LIST ? "row %zu of the list" : "k%07zu", j);
    return must(east_string(text));
}

/* Row j's value; NULL for a Set and the Array. */
static EastValue *kind_value(int kind, size_t j)
{
    char text[48];
    if (kind == KIND_INTS) {
        snprintf(text, sizeof(text), "value %zu", j);
        return must(east_string(text));
    }
    if (kind == KIND_ROWS) {
        EastValue *at = must(east_datetime((int64_t)j * 86400000));
        EastValue *qty = must(east_integer((int64_t)j - 3000));
        EastValue *tags = must(east_array_new(&east_string_type));
        for (size_t t = 0; t < j % 4; t++) {
            snprintf(text, sizeof(text), "tag %zu", t);
            EastValue *tag = must(east_string(text));
            east_array_push(tags, tag);
            east_value_release(tag);
        }
        const char *names[3] = {"at", "qty", "tags"};
        EastValue *fields[3] = {at, qty, tags};
        EastValue *value = must(east_struct_new(names, fields, 3, g_kinds[kind].value_type));
        east_value_release(at);
        east_value_release(qty);
        east_value_release(tags);
        return value;
    }
    if (kind == KIND_TREES) {
        EastType *node = NULL;
        EastType *tree = tree_type(&node);
        snprintf(text, sizeof(text), "node %zu", j);
        EastValue *leaf = tree_value(tree, node, "leaf", NULL);
        EastValue *branch = tree_value(tree, node, "branch", j % 3 ? leaf : NULL);
        EastValue *value = tree_value(tree, node, text, branch);
        east_value_release(leaf);
        east_value_release(branch);
        return value;
    }
    return NULL;
}

static bool keep_segment(void *ctx, const uint8_t *blob, size_t len, size_t count,
                         const uint8_t *fence, size_t fence_len)
{
    Kind *k = ctx;
    k->segs = must(realloc(k->segs, (k->num_segs + 1) * sizeof(*k->segs)));
    Seg *seg = &k->segs[k->num_segs++];
    seg->blob = copy_bytes(blob, len);
    seg->len = len;
    seg->count = count;
    seg->fence = copy_bytes(fence, fence_len);
    seg->fence_len = fence_len;
    return true;
}

static void write_file(const char *path, const uint8_t *data, size_t len)
{
    FILE *f = fopen(path, "wb");
    require(f != NULL, path);
    bool ok = len == 0 || fwrite(data, 1, len, f) == len;
    ok = fclose(f) == 0 && ok;
    require(ok, path);
}

static uint8_t *read_file(const char *path, size_t *len)
{
    FILE *f = fopen(path, "rb");
    require(f != NULL, path);
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *data = must(malloc(size > 0 ? (size_t)size : 1));
    *len = fread(data, 1, size > 0 ? (size_t)size : 0, f);
    fclose(f);
    return data;
}

/* Removes every file in a directory, and the directory. */
static void remove_dir(const char *dir)
{
    DIR *d = opendir(dir);
    if (!d) return;
    struct dirent *entry;
    while ((entry = readdir(d)) != NULL) {
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
        char path[1024];
        snprintf(path, sizeof(path), "%s/%s", dir, entry->d_name);
        unlink(path);
    }
    closedir(d);
    rmdir(dir);
}

static void kind_path(const Kind *k, const char *name, char *out, size_t cap)
{
    snprintf(out, cap, "%s/%s", k->dir, name);
}

/* Builds a kind at its first use: its types, the Writer's segments of its
 * rows, a patch that applies to it, and its unit's files. */
static Kind *kind_get(int kind)
{
    Kind *k = &g_kinds[kind];
    if (k->built) return k;

    if (!g_builtins) {
        east_type_of_type_init();
        g_builtins = builtin_registry_new();
        east_register_all_builtins(g_builtins);
        g_platform = platform_registry_new();
        east_set_thread_context(g_platform, g_builtins);
    }

    EastType *node = NULL;
    switch (kind) {
    case KIND_INTS:
        k->key_type = &east_integer_type;
        k->value_type = &east_string_type;
        break;
    case KIND_NAMES:
        k->key_type = &east_string_type;
        break;
    case KIND_ROWS:
        k->key_type = &east_string_type;
        k->value_type = row_type();
        break;
    case KIND_TREES:
        k->key_type = &east_string_type;
        k->value_type = tree_type(&node);
        break;
    default:
        break;
    }
    if (kind == KIND_LIST) {
        k->type = east_array_type(&east_string_type);
    } else if (k->value_type) {
        k->type = east_dict_type(k->key_type, k->value_type);
        k->ops_type = east_dict_type(k->key_type, east_dict_patch_ops_type(k->value_type));
    } else {
        k->type = east_set_type(k->key_type);
        k->ops_type = east_dict_type(k->key_type, east_set_patch_ops_type(k->key_type));
    }

    /* The collection, through the Writer. */
    Beast2SegmentSink sink = {k, keep_segment};
    Beast2ElementWriter *w =
        must(east_beast2_element_writer_new_segments(k->type, EAST_BEAST2_CODEC_DEFLATE, &sink));
    EastValue *whole = kind == KIND_LIST ? must(east_array_new(&east_string_type))
                       : k->value_type   ? must(east_dict_new(k->key_type, k->value_type))
                                         : must(east_set_new(k->key_type));
    for (size_t i = 0; i < ROWS; i++) {
        EastValue *key = kind_key(kind, 2 * i);
        EastValue *value = kind_value(kind, 2 * i);
        require(value ? east_beast2_element_writer_add_pair(w, key, value)
                      : east_beast2_element_writer_add(w, key),
                "the Writer refused a row");
        if (kind == KIND_LIST)
            east_array_push(whole, key);
        else if (value)
            east_dict_set(whole, key, value);
        else
            east_set_insert(whole, key);
        east_value_release(key);
        if (value) east_value_release(value);
    }
    require(east_beast2_element_writer_finish(w), "the Writer did not finish");
    east_beast2_element_writer_free(w);
    require(k->num_segs >= 1, "a collection of no segment");
    k->mid = k->num_segs / 2;

    /* A patch that applies: a row of the middle segment deleted, and a row
     * the collection lacks inserted beside it. */
    if (k->ops_type) {
        size_t first = 0;
        for (size_t i = 0; i < k->mid; i++)
            first += k->segs[i].count;
        size_t row = first + (k->segs[k->mid].count > 2 ? 2 : 0);
        EastType *op_type = k->ops_type->data.dict.value;
        EastValue *ops = must(east_dict_new(k->key_type, op_type));
        EastValue *held_key = kind_key(kind, 2 * row);
        EastValue *held = kind_value(kind, 2 * row);
        EastValue *gone = must(east_variant_new("delete", held ? held : east_null(), op_type));
        EastValue *new_key = kind_key(kind, 2 * row + 1);
        EastValue *made = kind_value(kind, 2 * row + 1);
        EastValue *put = must(east_variant_new("insert", made ? made : east_null(), op_type));
        east_dict_set(ops, held_key, gone);
        east_dict_set(ops, new_key, put);
        ByteBuffer *encoded = must(east_beast2_encode_full(ops, k->ops_type));
        k->ops = copy_bytes(encoded->data, encoded->len);
        k->ops_len = encoded->len;
        byte_buffer_free(encoded);
        east_value_release(put);
        east_value_release(gone);
        if (made) east_value_release(made);
        if (held) east_value_release(held);
        east_value_release(new_key);
        east_value_release(held_key);
        east_value_release(ops);
    }

    /* A patch unit's files. */
    if (g_root[0] == '\0') {
        const char *tmp = getenv("TMPDIR");
        snprintf(g_root, sizeof(g_root), "%s/east-fuzz-patch-XXXXXX", tmp && *tmp ? tmp : "/tmp");
        require(mkdtemp(g_root) != NULL, "no temporary directory");
    }
    snprintf(k->dir, sizeof(k->dir), "%s/kind-%d", g_root, kind);
    east_mkdir(k->dir);
    char path[1024];
    kind_path(k, "base.beast2", path, sizeof(path));
    require(east_beast2_write_manifest_dir(whole, k->type, EAST_BEAST2_CODEC_DEFLATE, path),
            "the collection's manifest directory was not written");
    size_t len = 0;
    uint8_t *bytes = read_file(path, &len);
    require(east_beast2_read_manifest(bytes, len, &k->manifest) == 1, "the manifest does not read");
    free(bytes);
    east_sha256_hex(k->segs[k->mid].blob, k->segs[k->mid].len, k->mid_hash);
    east_value_release(whole);
    k->built = true;
    return k;
}

/* ----- a reader and a sink ---------------------------------------------------- */

/* What a run held: every segment handed over is taken back. */
typedef struct {
    size_t held;
} Held;

static bool sink_read(void *ctx, const B2V5SegmentRef *ref, const uint8_t **data, size_t *len)
{
    Held *held = ctx;
    const Seg *seg = ref->handle;
    *data = seg->blob;
    *len = seg->len;
    held->held++;
    return true;
}

static void sink_release(void *ctx, const B2V5SegmentRef *ref, const uint8_t *data, size_t len)
{
    (void)ref, (void)data, (void)len;
    Held *held = ctx;
    held->held--;
}

static bool sink_written(void *ctx, const uint8_t *blob, size_t len, size_t count,
                         const uint8_t *fence, size_t fence_len)
{
    (void)ctx, (void)blob, (void)len, (void)count, (void)fence, (void)fence_len;
    return true;
}

static bool sink_carried(void *ctx, const B2V5SegmentRef *ref)
{
    (void)ctx, (void)ref;
    return true;
}

/* How many runs did their work, and how many were refused, by target: what a
 * replay says of its inputs, and what holds the seeds to being inputs whose
 * work is done. */
static size_t g_done[NUM_TARGETS];
static size_t g_refused[NUM_TARGETS];

/* A run that leaves a segment held, or ends in a refusal with no message, is
 * a defect: stop where a fuzzer sees it. */
static void ended(const Held *held, B2V5RecutStatus status, const char *what)
{
    char *err = east_builtin_get_error();
    if (held->held != 0 || (status != B2V5_RECUT_OK && !err)) {
        fprintf(stderr, "fuzz_patch: %s ended %d with %zu segments held and %s\n", what,
                (int)status, held->held, err ? "a message" : "no message");
        abort();
    }
    free(err);
}

/* ----- what an input says ----------------------------------------------------- */

typedef struct {
    int target;
    int kind;
    uint8_t flags;
    size_t count;
    Seg seg; /* the input's segment under the input's reference; borrowed */
    const uint8_t *ops;
    size_t ops_len;
    const uint8_t *manifest;
    size_t manifest_len;
} Case;

static void case_read(const uint8_t *data, size_t size, Case *c)
{
    Input in = {data, size};
    uint8_t head = input_byte(&in);
    c->target = head % NUM_TARGETS;
    c->kind = (head / NUM_TARGETS) % NUM_KINDS;
    c->flags = input_byte(&in);
    c->count = (size_t)input_byte(&in);
    c->count |= (size_t)input_byte(&in) << 8;

    const Kind *k = kind_get(c->kind);
    const Seg *own = &k->segs[k->mid];
    const uint8_t *chunk = NULL;
    size_t len = 0;
    input_chunk(&in, &chunk, &len);
    c->seg = *own;
    if (len > 0) {
        c->seg.blob = (uint8_t *)chunk;
        c->seg.len = len;
    }
    input_chunk(&in, &c->ops, &c->ops_len);
    if (c->ops_len == 0) {
        c->ops = k->ops;
        c->ops_len = k->ops_len;
    }
    input_chunk(&in, &chunk, &len);
    if (c->flags & FLAG_FENCE) {
        c->seg.fence = (uint8_t *)chunk;
        c->seg.fence_len = len;
    }
    if (c->flags & FLAG_COUNT) c->seg.count = c->count;
    input_chunk(&in, &c->manifest, &c->manifest_len);
}

static B2V5SegmentRef ref_of(const Seg *seg)
{
    B2V5SegmentRef ref;
    memset(&ref, 0, sizeof(ref));
    ref.count = seg->count;
    ref.fence = seg->fence;
    ref.fence_len = seg->fence_len;
    ref.handle = (void *)seg;
    return ref;
}

/* ----- the segment reader ----------------------------------------------------- */

static void run_reader(const Kind *k, const Case *c)
{
    for (int frozen = 0; frozen < 2; frozen++) {
        Held held = {0};
        B2V5RecutSink io = {&held, sink_read, sink_release, sink_written, sink_carried};
        B2V5SegmentRef ref = ref_of(&c->seg);
        B2V5SegmentContent *content = NULL;
        B2V5RecutStatus status =
            b2v5_segment_content_read(&io, &ref, k->type, frozen != 0, "patch", &content);
        /* Stepped over, as a re-cut reads it; and with what a patch decodes
         * of an element, its key and its value. */
        for (int decode = 1; status == B2V5_RECUT_OK && decode >= 0; decode--) {
            b2v5_segment_content_rewind(content);
            (void)b2v5_segment_content_logical_bytes(content);
            bool done = false;
            while (status == B2V5_RECUT_OK && !done) {
                B2V5SegmentElement element;
                status = b2v5_segment_content_next(content, &element, &done);
                if (status != B2V5_RECUT_OK || done || !decode) continue;
                EastValue *key = NULL;
                EastValue *value = NULL;
                if (k->key_type) status = b2v5_segment_content_key(content, &element, &key);
                if (status == B2V5_RECUT_OK && (k->value_type || !k->key_type))
                    status = b2v5_segment_content_value(content, &element, &value);
                if (key) east_value_release(key);
                if (value) east_value_release(value);
            }
        }
        b2v5_segment_content_free(content);
        ended(&held, status, "a segment read");
        if (frozen) (status == B2V5_RECUT_OK ? g_done : g_refused)[TARGET_READER]++;
    }
    if (k->key_type) {
        EastValue *key = NULL;
        B2V5RecutStatus status =
            b2v5_patch_decode_fence(k->key_type, c->seg.fence, c->seg.fence_len, &key);
        if (key) east_value_release(key);
        Held none = {0};
        ended(&none, status, "a fence");
    }
}

/* ----- the patcher ------------------------------------------------------------ */

typedef struct {
    EastValue *ops;
    size_t at;
} OpsWalk;

static bool ops_next(void *ctx, EastValue **key, EastValue **op, bool *done)
{
    OpsWalk *w = ctx;
    if (w->at >= east_dict_len(w->ops)) {
        *done = true;
        return true;
    }
    *key = east_dict_key_at(w->ops, w->at);
    *op = east_dict_val_at(w->ops, w->at);
    w->at++;
    *done = false;
    return true;
}

/* A fold that leaves every key holding what it held. */
static B2V5RecutStatus fold_held(void *ctx, EastValue *key, EastValue *held, EastValue *change,
                                 EastValue **after)
{
    (void)ctx, (void)key, (void)change;
    east_value_retain(held);
    *after = held;
    return B2V5_RECUT_OK;
}

static void run_patcher(const Kind *k, const Case *c)
{
    /* The collection's segments, the input's standing in for one of them. */
    B2V5SegmentRef *refs = must(calloc(k->num_segs, sizeof(*refs)));
    for (size_t i = 0; i < k->num_segs; i++)
        refs[i] = ref_of(i == k->mid ? &c->seg : &k->segs[i]);
    bool parallel = (c->flags & FLAG_PARALLEL) != 0;

    if (k->ops_type) {
        EastValue *ops = east_beast2_decode_full(c->ops, c->ops_len, k->ops_type);
        forget_error();
        if (ops) {
            OpsWalk walk = {ops, 0};
            B2V5PatchOps reader = {&walk, ops_next};
            size_t *landed = NULL;
            size_t num_landed = 0;
            B2V5RecutStatus status =
                b2v5_patch_landing(k->type, refs, k->num_segs, &reader, &landed, &num_landed);
            free(landed);
            Held none = {0};
            ended(&none, status, "a landing");

            B2V5PatchFold fold = {NULL, fold_held};
            for (int folded = 0; folded < (k->value_type ? 2 : 1); folded++) {
                Held held = {0};
                B2V5RecutSink io = {&held, sink_read, sink_release, sink_written, sink_carried};
                walk.at = 0;
                B2V5PatchStats stats = {0};
                status = b2v5_patch(k->type, refs, k->num_segs, &reader, folded ? &fold : NULL, &io,
                                    parallel, &stats);
                ended(&held, status, "a patch");
                if (!folded) (status == B2V5_RECUT_OK ? g_done : g_refused)[TARGET_PATCHER]++;
            }
            east_value_release(ops);
        } else {
            g_refused[TARGET_PATCHER]++;
        }
    }

    /* A re-cut of the same segments as pieces of one segment each, which
     * decides every seam by the rule and reads where it must. */
    B2V5RecutPiece *pieces = must(calloc(k->num_segs, sizeof(*pieces)));
    for (size_t i = 0; i < k->num_segs; i++) {
        pieces[i].segments = &refs[i];
        pieces[i].num_segments = 1;
    }
    Held held = {0};
    B2V5RecutSink io = {&held, sink_read, sink_release, sink_written, sink_carried};
    B2V5RecutStatus status = b2v5_recut(k->type, pieces, k->num_segs, &io, parallel, NULL);
    ended(&held, status, "a re-cut");
    if (!k->ops_type) (status == B2V5_RECUT_OK ? g_done : g_refused)[TARGET_PATCHER]++;
    free(pieces);
    free(refs);
}

/* ----- the unit ----------------------------------------------------------------- */

/* The collection's manifest with the middle segment's entry describing the
 * input's segment: named by its true hash, so a unit that holds a segment to
 * its name reads it. Encoded; the caller frees. */
static ByteBuffer *manifest_of(const Kind *k, const Case *c, const char *hash)
{
    EastType *manifest_type = east_beast2_manifest_type();
    EastValue *entries = east_struct_get_field(k->manifest, "entries");
    EastType *entry_type = NULL;
    for (size_t i = 0; i < manifest_type->data.struct_.num_fields; i++)
        if (strcmp(manifest_type->data.struct_.fields[i].name, "entries") == 0)
            entry_type = manifest_type->data.struct_.fields[i].type->data.element;

    size_t bytes = c->seg.len + ((c->flags & FLAG_BYTES) ? 1 : 0);
    EastValue *fields[4] = {
        must(east_string(hash)), must(east_blob(c->seg.fence, c->seg.fence_len)),
        must(east_integer((int64_t)c->seg.count)), must(east_integer((int64_t)bytes))};
    const char *names[4] = {"hash", "fence", "count", "bytes"};
    EastValue *entry = must(east_struct_new(names, fields, 4, entry_type));
    for (size_t i = 0; i < 4; i++)
        east_value_release(fields[i]);

    EastValue *changed = must(east_array_new(entry_type));
    for (size_t i = 0; i < east_array_len(entries); i++)
        east_array_push(changed, i == k->mid ? entry : east_array_get(entries, i));
    east_value_release(entry);

    size_t n = manifest_type->data.struct_.num_fields;
    const char **all_names = must(calloc(n, sizeof(*all_names)));
    EastValue **all = must(calloc(n, sizeof(*all)));
    for (size_t i = 0; i < n; i++) {
        all_names[i] = manifest_type->data.struct_.fields[i].name;
        all[i] = strcmp(all_names[i], "entries") == 0
                     ? changed
                     : east_struct_get_field(k->manifest, all_names[i]);
    }
    EastValue *manifest = must(east_struct_new(all_names, all, n, manifest_type));
    ByteBuffer *encoded = must(east_beast2_encode_full(manifest, manifest_type));
    east_value_release(manifest);
    east_value_release(changed);
    free(all);
    free(all_names);
    return encoded;
}

static void run_unit(const Kind *k, const Case *c)
{
    char base[1024], ops[1024], out[1024], out_segments[1100], segment[1200];
    kind_path(k, "base.beast2", base, sizeof(base));
    kind_path(k, "ops.beast2", ops, sizeof(ops));
    kind_path(k, "out.beast2", out, sizeof(out));
    snprintf(out_segments, sizeof(out_segments), "%s.segments", out);

    /* The input's segment, under the name its bytes hash to. */
    char hash[EAST_SHA256_HEX_SIZE];
    east_sha256_hex(c->seg.blob, c->seg.len, hash);
    snprintf(segment, sizeof(segment), "%s.segments/%s.beast2", base, hash);
    bool own = strcmp(hash, k->mid_hash) == 0;
    if (!own) write_file(segment, c->seg.blob, c->seg.len);

    if (c->flags & FLAG_MANIFEST) {
        write_file(base, c->manifest, c->manifest_len);
    } else {
        ByteBuffer *manifest = manifest_of(k, c, hash);
        write_file(base, manifest->data, manifest->len);
        byte_buffer_free(manifest);
    }
    write_file(ops, c->ops, c->ops_len);

    EastUnitPatchJob job = {base, ops, NULL, out};
    EastUnit unit;
    memset(&unit, 0, sizeof(unit));
    unit.patch = true;
    unit.jobs = &job;
    unit.num_jobs = 1;
    unit.threads = (c->flags & FLAG_PARALLEL) ? 2 : 1;
    EastUnitPatchOutcome outcome;
    memset(&outcome, 0, sizeof(outcome));
    east_unit_patch(&unit, &outcome);
    if (outcome.status != EAST_UNIT_PATCH_OK && !outcome.message) {
        fprintf(stderr, "fuzz_patch: a unit ended %d with no message\n", (int)outcome.status);
        abort();
    }
    (outcome.status == EAST_UNIT_PATCH_OK ? g_done : g_refused)[TARGET_UNIT]++;
    east_unit_patch_outcome_free(&outcome);
    forget_error();

    /* What the unit wrote, and the input's segment, are gone before the next. */
    remove_dir(out_segments);
    unlink(out);
    if (!own) unlink(segment);
}

int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size)
{
    Case c;
    case_read(data, size, &c);
    const Kind *k = kind_get(c.kind);
    if (c.target == TARGET_READER)
        run_reader(k, &c);
    else if (c.target == TARGET_PATCHER)
        run_patcher(k, &c);
    else
        run_unit(k, &c);
    forget_error();
    return 0;
}

/* ============================================================================
 * Replaying inputs, and the seeds a fuzzer starts from
 * ========================================================================== */

#ifdef EAST_FUZZ_STANDALONE

/* Frees every collection built, and removes its files. */
static void kinds_free(void)
{
    for (int kind = 0; kind < NUM_KINDS; kind++) {
        Kind *k = &g_kinds[kind];
        if (!k->built) continue;
        for (size_t i = 0; i < k->num_segs; i++) {
            free(k->segs[i].blob);
            free(k->segs[i].fence);
        }
        free(k->segs);
        free(k->ops);
        east_value_release(k->manifest);
        char path[1024];
        kind_path(k, "base.beast2.segments", path, sizeof(path));
        remove_dir(path);
        kind_path(k, "out.beast2.segments", path, sizeof(path));
        remove_dir(path);
        remove_dir(k->dir);
        memset(k, 0, sizeof(*k));
    }
    if (g_root[0] != '\0') rmdir(g_root);
    g_root[0] = '\0';
    if (g_platform) platform_registry_free(g_platform);
    if (g_builtins) builtin_registry_free(g_builtins);
    g_platform = NULL;
    g_builtins = NULL;
}

typedef struct {
    uint8_t *data;
    size_t len;
    size_t cap;
} Bytes;

static void bytes_put(Bytes *b, const uint8_t *data, size_t len)
{
    if (b->len + len > b->cap) {
        b->cap = (b->len + len) * 2 + 64;
        b->data = must(realloc(b->data, b->cap));
    }
    if (len > 0) memcpy(b->data + b->len, data, len);
    b->len += len;
}

static void bytes_chunk(Bytes *b, const uint8_t *data, size_t len)
{
    uint8_t head[3] = {(uint8_t)(len & 0xff), (uint8_t)((len >> 8) & 0xff),
                       (uint8_t)((len >> 16) & 0xff)};
    bytes_put(b, head, 3);
    bytes_put(b, data, len);
}

/* A seed: an input every part of which is the Writer's own, spelled out so a
 * fuzzer has the bytes to change. `manifest`: the unit's base manifest is the
 * input's. */
static Bytes seed_of(int target, int kind, bool manifest)
{
    const Kind *k = kind_get(kind);
    const Seg *seg = &k->segs[k->mid];
    Bytes b = {NULL, 0, 0};
    uint8_t flags = FLAG_COUNT | FLAG_FENCE | (manifest ? FLAG_MANIFEST : 0);
    uint8_t head[4] = {(uint8_t)(target + NUM_TARGETS * kind), flags, (uint8_t)(seg->count & 0xff),
                       (uint8_t)((seg->count >> 8) & 0xff)};
    bytes_put(&b, head, 4);
    bytes_chunk(&b, seg->blob, seg->len);
    bytes_chunk(&b, k->ops, k->ops_len);
    bytes_chunk(&b, seg->fence, seg->fence_len);
    if (manifest) {
        /* The manifest as the Writer left it: a unit's run rewrites the file. */
        ByteBuffer *encoded =
            must(east_beast2_encode_full(k->manifest, east_beast2_manifest_type()));
        bytes_chunk(&b, encoded->data, encoded->len);
        byte_buffer_free(encoded);
    } else {
        bytes_chunk(&b, NULL, 0);
    }
    return b;
}

#define MAX_SEEDS (NUM_TARGETS * NUM_KINDS + NUM_KINDS)

static size_t seeds_make(Bytes *seeds)
{
    size_t n = 0;
    for (int kind = 0; kind < NUM_KINDS; kind++) {
        for (int target = 0; target < NUM_TARGETS; target++)
            seeds[n++] = seed_of(target, kind, false);
        seeds[n++] = seed_of(TARGET_UNIT, kind, true);
    }
    return n;
}

/* Inputs that once found a defect, which the self-test replays. Each is
 * refused; what it found is said beside it. */
#define MAX_PINNED 4

static size_t pinned_make(Bytes *pinned)
{
    size_t n = 0;

    /* A segment whose header's source map holds a stack that stops part way
     * through its frames: the frames read so far were never freed
     * (b2v5_append_stacks, v5/container.c). The stack here is of two frames,
     * `a` at 1:1 and then a filename longer than its section. */
    {
        const Kind *k = kind_get(KIND_INTS);
        const Seg *seg = &k->segs[k->mid];
        B2V5Header header;
        require(b2v5_read_header(seg->blob, seg->len, &header), "a segment's header does not read");
        size_t frames_at = header.frame_offset;
        b2v5_header_dispose(&header);
        /* The Writer's own source map section is the empty one, `01 00`. */
        require(frames_at >= 2 && seg->blob[frames_at - 2] == 0x01 && seg->blob[frames_at - 1] == 0,
                "a segment's source map section is not the empty one");
        static const uint8_t section[] = {0x09, 0x01, 0x02, 0x01, 'a',
                                          0x01, 0x01, 0x7f, 0x00, 0x00};
        Bytes blob = {NULL, 0, 0};
        bytes_put(&blob, seg->blob, frames_at - 2);
        bytes_put(&blob, section, sizeof(section));
        bytes_put(&blob, seg->blob + frames_at, seg->len - frames_at);
        Bytes b = {NULL, 0, 0};
        uint8_t head[4] = {(uint8_t)(TARGET_READER + NUM_TARGETS * KIND_INTS), 0, 0, 0};
        bytes_put(&b, head, 4);
        bytes_chunk(&b, blob.data, blob.len);
        for (int i = 0; i < 3; i++)
            bytes_chunk(&b, NULL, 0);
        free(blob.data);
        pinned[n++] = b;
    }
    return n;
}

static uint64_t g_rng = UINT64_C(0x9E3779B97F4A7C15);

static uint64_t rng_next(void)
{
    g_rng ^= g_rng >> 12;
    g_rng ^= g_rng << 25;
    g_rng ^= g_rng >> 27;
    return g_rng * UINT64_C(0x2545F4914F6CDD1D);
}

/* One change to an input: a bit flipped, a byte set to a value at the edge of
 * its range, a run of bytes repeated over the bytes after it, or the input cut
 * short. */
static void mutate(Bytes *b)
{
    if (b->len == 0) return;
    size_t at = (size_t)(rng_next() % b->len);
    static const uint8_t edges[] = {0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff};
    switch (rng_next() % 4) {
    case 0:
        b->data[at] ^= (uint8_t)(1u << (rng_next() % 8));
        break;
    case 1:
        b->data[at] = edges[rng_next() % sizeof(edges)];
        break;
    case 2: {
        size_t len = 1 + (size_t)(rng_next() % 64);
        size_t to = (size_t)(rng_next() % b->len);
        for (size_t i = 0; i < len && at + i < b->len && to + i < b->len; i++)
            b->data[to + i] = b->data[at + i];
        break;
    }
    default:
        b->len = at;
        break;
    }
}

static int self_test(size_t rounds)
{
    Bytes seeds[MAX_SEEDS];
    size_t n = seeds_make(seeds);
    for (size_t i = 0; i < n; i++)
        LLVMFuzzerTestOneInput(seeds[i].data, seeds[i].len);
    /* Every seed is an input whose work is done, but a patch unit over the
     * Array, which a patch refuses: one seed with the Writer's manifest, and
     * one with the input's. */
    size_t done = g_done[TARGET_READER] + g_done[TARGET_PATCHER] + g_done[TARGET_UNIT];
    size_t refused = g_refused[TARGET_READER] + g_refused[TARGET_PATCHER] + g_refused[TARGET_UNIT];
    if (done != n - 2 || refused != 2 || g_refused[TARGET_UNIT] != 2) {
        fprintf(stderr, "fuzz_patch: of %zu seeds, %zu did their work and %zu were refused\n", n,
                done, refused);
        return 1;
    }
    Bytes pinned[MAX_PINNED];
    size_t num_pinned = pinned_make(pinned);
    for (size_t i = 0; i < num_pinned; i++) {
        LLVMFuzzerTestOneInput(pinned[i].data, pinned[i].len);
        free(pinned[i].data);
    }
    if (g_refused[TARGET_READER] + g_refused[TARGET_PATCHER] + g_refused[TARGET_UNIT] !=
        2 + num_pinned) {
        fprintf(stderr, "fuzz_patch: an input that once found a defect is no longer refused\n");
        return 1;
    }
    for (size_t round = 0; round < rounds; round++) {
        const Bytes *seed = &seeds[round % n];
        Bytes b = {copy_bytes(seed->data, seed->len), seed->len, seed->len};
        size_t changes = 1 + (size_t)(rng_next() % 4);
        for (size_t i = 0; i < changes; i++)
            mutate(&b);
        LLVMFuzzerTestOneInput(b.data, b.len);
        free(b.data);
    }
    for (size_t i = 0; i < n; i++)
        free(seeds[i].data);
    static const char *targets[NUM_TARGETS] = {"the segment reader", "the patcher", "the unit"};
    printf("fuzz_patch: %zu seeds, and %zu inputs made from them, each ended in an answer\n", n,
           rounds);
    for (int t = 0; t < NUM_TARGETS; t++)
        printf("  %s: %zu did their work, %zu were refused\n", targets[t], g_done[t], g_refused[t]);
    return 0;
}

static int write_seeds(const char *dir)
{
    Bytes seeds[MAX_SEEDS];
    size_t n = seeds_make(seeds);
    for (size_t i = 0; i < n; i++) {
        char path[1024];
        snprintf(path, sizeof(path), "%s/seed-%02zu", dir, i);
        write_file(path, seeds[i].data, seeds[i].len);
        free(seeds[i].data);
    }
    printf("fuzz_patch: wrote %zu seeds to %s\n", n, dir);
    return 0;
}

static void replay_file(const char *path)
{
    size_t len = 0;
    uint8_t *data = read_file(path, &len);
    LLVMFuzzerTestOneInput(data, len);
    free(data);
}

int main(int argc, char **argv)
{
    int status = 0;
    if (argc >= 2 && strcmp(argv[1], "--self-test") == 0) {
        status = self_test(argc >= 3 ? (size_t)strtoull(argv[2], NULL, 10) : 40000);
    } else if (argc == 3 && strcmp(argv[1], "--write-seeds") == 0) {
        status = write_seeds(argv[2]);
    } else if (argc >= 2) {
        size_t replayed = 0;
        for (int i = 1; i < argc; i++) {
            DIR *d = opendir(argv[i]);
            if (!d) {
                replay_file(argv[i]);
                replayed++;
                continue;
            }
            struct dirent *entry;
            while ((entry = readdir(d)) != NULL) {
                if (entry->d_name[0] == '.') continue;
                char path[1024];
                snprintf(path, sizeof(path), "%s/%s", argv[i], entry->d_name);
                replay_file(path);
                replayed++;
            }
            closedir(d);
        }
        printf("fuzz_patch: %zu inputs replayed, each ended in an answer\n", replayed);
    } else {
        fprintf(stderr, "usage: fuzz_patch_replay --self-test [inputs] | --write-seeds <dir> | "
                        "<input or directory>...\n");
        status = 2;
    }
    kinds_free();
    return status;
}

#endif /* EAST_FUZZ_STANDALONE */

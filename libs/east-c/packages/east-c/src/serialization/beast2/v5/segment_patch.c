/*
 * Patching — the C mirror of TypeScript's patchBeast2LandingFor and
 * patchBeast2For (libs/east/src/serialization/beast2/v5/patch.ts): a stored
 * Set or Dict and one key's operation after another, in key order, in; the
 * canonical whole of the result out, segment by segment.
 *
 * The result is the collection ApplyPatch gives for the stored value and the
 * operations, as the Writer writes that value: the same segments, byte for
 * byte. A patch reaches it without holding the value. An operation lands in
 * the one segment whose fence is the greatest at or below its key, so a
 * segment no operation lands in is carried over by its reference and never
 * read; a segment one lands in is read once and walked with its operations in
 * key order, an element no operation names passing on as the bytes it is
 * stored in, with only its key decoded; and what comes out of the walk is
 * re-cut between the segments around it (recut.c), which is what makes the
 * segments the Writer's own.
 *
 * Memory is one segment of the collection, the open segment of the result and
 * what a re-cut holds at a seam, whatever the collection holds and however
 * many operations there are.
 *
 * One key's operation is applied by ApplyPatch itself (east_patch_apply), over
 * the collection of that key alone: an operation at a key reads and writes
 * nothing of any other key, so the collection's apply at one key is the
 * operation's whole effect, and a conflict it raises is the one, in the words,
 * that ApplyPatch raises for the whole collection.
 */

#include "recut.h"

/* ================================================================== */
/*  Keys                                                               */
/* ================================================================== */

/* A key as a refusal prints it. Allocated; "?" where it cannot be printed. */
static char *print_key(EastValue *key, EastType *key_type)
{
    char *printed = key ? east_print_value(key, key_type) : NULL;
    return printed ? printed : strdup("?");
}

/* A Set's or a Dict's key type, or NULL for any other type. */
static EastType *keyed_type(EastType *type)
{
    if (type && type->kind == EAST_TYPE_DICT) return type->data.dict.key;
    if (type && type->kind == EAST_TYPE_SET) return type->data.element;
    return NULL;
}

static void refuse_unkeyed(EastType *type)
{
    b2v5_recut_post("beast2 v5: patch addresses Set and Dict values by key, not %s",
                    type ? east_type_kind_name(type->kind) : "no type");
}

/* A sequence of keys held to strictly ascending East order: the last one
 * taken, a reference held. Zero-initialized. */
typedef struct {
    EastValue *last;
} Ascent;

/* Takes the next key of the sequence `what` names. False, with the refusal
 * posted, for one that does not follow the last. */
static bool ascent_next(Ascent *ascent, EastValue *key, EastType *key_type, const char *what)
{
    if (ascent->last && east_value_compare(ascent->last, key) >= 0) {
        char *printed = print_key(key, key_type);
        char *last = print_key(ascent->last, key_type);
        b2v5_recut_post(
            "beast2 v5: patch: %s must ascend strictly in East order, and %s follows %s", what,
            printed ? printed : "?", last ? last : "?");
        free(printed);
        free(last);
        return false;
    }
    east_value_retain(key);
    if (ascent->last) east_value_release(ascent->last);
    ascent->last = key;
    return true;
}

static void ascent_dispose(Ascent *ascent)
{
    if (ascent->last) east_value_release(ascent->last);
    ascent->last = NULL;
}

B2V5RecutStatus b2v5_patch_decode_fence(EastType *key_type, const uint8_t *bytes, size_t len,
                                        EastValue **out)
{
    *out = NULL;
    B2V5DecodeCtx ctx;
    b2v5_dec_ctx_init(&ctx, NULL);
    ctx.frozen = true;
    size_t at = 0;
    EastValue *key = b2v5_decode_value(bytes, len, &at, key_type, &ctx);
    b2v5_dec_ctx_free(&ctx);
    if (!key) {
        b2v5_recut_keep_error("beast2 v5: a fence does not decode as a key");
        return B2V5_RECUT_FAILED;
    }
    if (at != len) {
        east_value_release(key);
        b2v5_recut_post("beast2 v5: %zu bytes after the encoded key", len - at);
        return B2V5_RECUT_FAILED;
    }
    *out = key;
    return B2V5_RECUT_OK;
}

/* A fence decoded and taken as the next of the collection's. */
static B2V5RecutStatus next_fence(Ascent *fences, EastType *key_type, const B2V5SegmentRef *ref,
                                  EastValue **out)
{
    B2V5RecutStatus status = b2v5_patch_decode_fence(key_type, ref->fence, ref->fence_len, out);
    if (status != B2V5_RECUT_OK) return status;
    if (!ascent_next(fences, *out, key_type, "the collection's fences")) {
        east_value_release(*out);
        *out = NULL;
        return B2V5_RECUT_FAILED;
    }
    return B2V5_RECUT_OK;
}

/* ================================================================== */
/*  Where operations land                                              */
/* ================================================================== */

B2V5RecutStatus b2v5_patch_landing(EastType *type, const B2V5SegmentRef *base, size_t num_base,
                                   const B2V5PatchOps *keys, size_t **landed_out,
                                   size_t *num_landed_out)
{
    *landed_out = NULL;
    *num_landed_out = 0;
    EastType *key_type = keyed_type(type);
    if (!key_type) {
        refuse_unkeyed(type);
        return B2V5_RECUT_FAILED;
    }

    B2V5RecutStatus status = B2V5_RECUT_OK;
    Ascent op_keys = {0};
    Ascent fences = {0};
    size_t *landed = NULL;
    size_t num_landed = 0;
    size_t cap = 0;
    size_t at = 0;
    /* The fence of the segment after `at`, decoded once. */
    EastValue *upper = NULL;

    if (num_base > 0) {
        EastValue *first = NULL;
        status = next_fence(&fences, key_type, &base[0], &first);
        if (first) east_value_release(first);
    }
    while (status == B2V5_RECUT_OK) {
        EastValue *key = NULL;
        EastValue *op = NULL;
        bool done = false;
        if (!keys->next(keys->ctx, &key, &op, &done)) {
            b2v5_recut_keep_error("beast2 v5: patch: its operations could not be read");
            status = B2V5_RECUT_FAILED;
            break;
        }
        if (done) break;
        if (!key) {
            east_builtin_error("beast2 v5: patch: an operation names a key");
            status = B2V5_RECUT_FAILED;
            break;
        }
        /* The sequence keeps the key, which is borrowed only until the next. */
        if (!ascent_next(&op_keys, key, key_type, "its operations' keys")) {
            status = B2V5_RECUT_FAILED;
            break;
        }
        if (num_base == 0) continue;
        for (;;) {
            if (!upper && at + 1 < num_base) {
                status = next_fence(&fences, key_type, &base[at + 1], &upper);
                if (status != B2V5_RECUT_OK) break;
            }
            if (!upper || east_value_compare(key, upper) < 0) break;
            at++;
            east_value_release(upper);
            upper = NULL;
        }
        if (status != B2V5_RECUT_OK) break;
        if (num_landed > 0 && landed[num_landed - 1] == at) continue;
        if (num_landed == cap) {
            size_t grown = cap ? cap * 2 : 16;
            size_t *more = realloc(landed, grown * sizeof(*more));
            if (!more) {
                east_builtin_error("beast2 v5: out of memory placing a patch's operations");
                status = B2V5_RECUT_FAILED;
                break;
            }
            landed = more;
            cap = grown;
        }
        landed[num_landed++] = at;
    }

    if (upper) east_value_release(upper);
    ascent_dispose(&op_keys);
    ascent_dispose(&fences);
    if (status != B2V5_RECUT_OK) {
        free(landed);
        return status;
    }
    *landed_out = landed;
    *num_landed_out = num_landed;
    return B2V5_RECUT_OK;
}

/* ================================================================== */
/*  A patch in progress                                                */
/* ================================================================== */

typedef struct {
    EastType *type;       /* the collection's (borrowed) */
    EastType *key_type;   /* its key's */
    EastType *value_type; /* a Dict's value's; NULL for a Set */
    bool dict;
    const B2V5PatchOps *ops;
    const B2V5PatchFold *fold; /* NULL: each operation is one of ApplyPatch's */
    B2V5Recutter *recut;
    /* What ApplyPatch is given for one key: the type of the operations a
     * patch of the collection holds by key, and of the patch itself. */
    EastType *ops_type;
    EastType *patch_type;
    EastType *option_type; /* an Option of the Dict's value: what a fold is given and gives */
    /* The operation in hand: its key is the last the operations gave
     * (op_keys.last), and `op` what to do at it, a reference held. */
    bool has_op;
    Ascent op_keys;
    EastValue *op;
    size_t applied;
    size_t landed;
} Patch;

/* Takes the next operation. */
static B2V5RecutStatus patch_advance(Patch *p)
{
    EastValue *key = NULL;
    EastValue *op = NULL;
    bool done = false;
    if (!p->ops->next(p->ops->ctx, &key, &op, &done)) {
        b2v5_recut_keep_error("beast2 v5: patch: its operations could not be read");
        return B2V5_RECUT_FAILED;
    }
    if (p->op) east_value_release(p->op);
    p->op = NULL;
    p->has_op = false;
    if (done) return B2V5_RECUT_OK;
    if (!key || !op) {
        east_builtin_error("beast2 v5: patch: an operation names a key and what to do at it");
        return B2V5_RECUT_FAILED;
    }
    if (!ascent_next(&p->op_keys, key, p->key_type, "its operations' keys"))
        return B2V5_RECUT_FAILED;
    east_value_retain(op);
    p->op = op;
    p->has_op = true;
    return B2V5_RECUT_OK;
}

/* What one of ApplyPatch's operations does at one key: whether the key is
 * held after it and, for a Dict, the value it then holds (the caller's
 * reference in *after). An operation that is none of the collection's —
 * ApplyPatch passes over a case it does not know — is refused: nothing here
 * leaves a key as it was for an operation it could not read. */
static B2V5RecutStatus patch_apply_key(Patch *p, EastValue *key, bool held, EastValue *held_value,
                                       EastValue *op, bool *present, EastValue **after)
{
    const char *name = op->kind == EAST_VAL_VARIANT ? east_variant_case_name(op) : "";
    bool known = strcmp(name, "delete") == 0 || strcmp(name, "insert") == 0 ||
                 (p->dict && strcmp(name, "update") == 0);
    if (!known) {
        char *printed = print_key(key, p->key_type);
        b2v5_recut_post("beast2 v5: patch: an operation on a %s is one of %s, and the one at %s is "
                        "none of them",
                        p->dict ? "Dict" : "Set",
                        p->dict ? "delete, insert, update" : "delete, insert",
                        printed ? printed : "?");
        free(printed);
        return B2V5_RECUT_FAILED;
    }

    /* The collection of this key alone, and the patch of it holding the one
     * operation. */
    EastValue *base =
        p->dict ? east_dict_new(p->key_type, p->value_type) : east_set_new(p->key_type);
    EastValue *ops = east_dict_new(p->key_type, p->ops_type);
    EastValue *patch = ops ? east_variant_new("patch", ops, p->patch_type) : NULL;
    if (!base || !ops || !patch) {
        if (base) east_value_release(base);
        if (ops) east_value_release(ops);
        if (patch) east_value_release(patch);
        east_builtin_error("beast2 v5: out of memory applying a patch's operation");
        return B2V5_RECUT_FAILED;
    }
    if (held && p->dict) east_dict_set(base, key, held_value);
    if (held && !p->dict) east_set_insert(base, key);
    east_dict_set(ops, key, op);
    EastValue *result = east_patch_apply(p->type, base, patch);
    east_value_release(patch);
    east_value_release(ops);
    east_value_release(base);
    if (!result) {
        b2v5_recut_keep_error("beast2 v5: patch: an operation does not apply");
        return B2V5_RECUT_CONFLICT;
    }

    if (p->dict) {
        EastValue *value = NULL;
        *present = east_dict_find(result, key, &value);
        if (*present) {
            east_value_retain(value);
            *after = value;
        }
    } else {
        *present = east_set_has(result, key);
    }
    east_value_release(result);
    return B2V5_RECUT_OK;
}

/* What a fold makes of a change at one key. */
static B2V5RecutStatus patch_fold_key(Patch *p, EastValue *key, bool held, EastValue *held_value,
                                      EastValue *change, bool *present, EastValue **after)
{
    EastValue *option = held ? east_variant_new("some", held_value, p->option_type)
                             : east_variant_new("none", east_null(), p->option_type);
    if (!option) {
        east_builtin_error("beast2 v5: out of memory applying a patch's operation");
        return B2V5_RECUT_FAILED;
    }
    EastValue *result = NULL;
    B2V5RecutStatus status = p->fold->fold(p->fold->ctx, key, option, change, &result);
    east_value_release(option);
    if (status != B2V5_RECUT_OK) {
        if (result) east_value_release(result);
        b2v5_recut_keep_error("beast2 v5: patch: a fold failed");
        return status;
    }
    const char *name =
        result && result->kind == EAST_VAL_VARIANT ? east_variant_case_name(result) : "";
    bool some = strcmp(name, "some") == 0;
    if ((!some && strcmp(name, "none") != 0) || (some && !result->data.variant.value)) {
        if (result) east_value_release(result);
        char *printed = print_key(key, p->key_type);
        b2v5_recut_post(
            "beast2 v5: patch: a fold returns an Option of the Dict's value, and for %s "
            "it returned another value",
            printed ? printed : "?");
        free(printed);
        return B2V5_RECUT_FAILED;
    }
    *present = some;
    if (some) {
        *after = result->data.variant.value;
        east_value_retain(*after);
    }
    east_value_release(result);
    return B2V5_RECUT_OK;
}

/* Applies the operation in hand at its key, which holds `held_value` when
 * `held`, gives the result its element, and takes the next operation. */
static B2V5RecutStatus patch_apply_op(Patch *p, bool held, EastValue *held_value)
{
    EastValue *key = p->op_keys.last;
    bool present = false;
    EastValue *after = NULL;
    B2V5RecutStatus status =
        p->fold ? patch_fold_key(p, key, held, held_value, p->op, &present, &after)
                : patch_apply_key(p, key, held, held_value, p->op, &present, &after);
    if (status != B2V5_RECUT_OK) return status;
    p->applied++;
    if (present) status = b2v5_recutter_element(p->recut, key, p->dict ? after : NULL);
    if (after) east_value_release(after);
    if (status != B2V5_RECUT_OK) return status;
    return patch_advance(p);
}

/* Whether the operation in hand lands before `upper`, the fence of the
 * segment after the one being walked (NULL for the last). */
static bool patch_lands(const Patch *p, EastValue *upper)
{
    return p->has_op && (!upper || east_value_compare(p->op_keys.last, upper) < 0);
}

/* An element of a segment an operation lands in: its bytes, as the segment
 * holds them, and its key, decoded (a reference held). No value is: one is
 * decoded for the element an operation names, as the operation is applied. */
typedef struct {
    B2V5SegmentElement element;
    EastValue *key;
} Landed;

static void elements_release(Landed *elements, size_t n)
{
    for (size_t i = 0; i < n; i++)
        if (elements[i].key) east_value_release(elements[i].key);
    free(elements);
}

/* Holds a segment that was read to its reference: its first key is its
 * fence, its keys ascend strictly, and none is at or past the next fence. */
static B2V5RecutStatus patch_check_segment(const Patch *p, const B2V5SegmentRef *ref,
                                           const Landed *elements, size_t n, EastValue *fence,
                                           EastValue *upper)
{
    if (n == 0) {
        east_builtin_error("beast2 v5: patch: a segment holds at least one element, and one read "
                           "holds none");
        return B2V5_RECUT_SEGMENT;
    }
    const Landed *head = &elements[0];
    if (head->element.key_len != ref->fence_len ||
        (ref->fence_len > 0 && memcmp(head->element.bytes, ref->fence, ref->fence_len) != 0)) {
        char *first = print_key(head->key, p->key_type);
        char *named = print_key(fence, p->key_type);
        b2v5_recut_post("beast2 v5: patch: a segment's first key is %s, and its reference's fence "
                        "is %s",
                        first ? first : "?", named ? named : "?");
        free(first);
        free(named);
        return B2V5_RECUT_SEGMENT;
    }
    Ascent keys = {0};
    for (size_t i = 0; i < n; i++) {
        if (!ascent_next(&keys, elements[i].key, p->key_type,
                         p->dict ? "a segment's keys" : "a segment's elements")) {
            ascent_dispose(&keys);
            return B2V5_RECUT_SEGMENT;
        }
    }
    ascent_dispose(&keys);
    EastValue *last = elements[n - 1].key;
    if (upper && east_value_compare(last, upper) >= 0) {
        char *held = print_key(last, p->key_type);
        char *next = print_key(upper, p->key_type);
        b2v5_recut_post("beast2 v5: patch: a segment holds %s, at or past the next segment's fence "
                        "%s",
                        held ? held : "?", next ? next : "?");
        free(held);
        free(next);
        return B2V5_RECUT_SEGMENT;
    }
    return B2V5_RECUT_OK;
}

/* Walks a segment an operation lands in with the operations that land in it,
 * in key order. */
static B2V5RecutStatus patch_landed(Patch *p, const B2V5RecutSink *sink, const B2V5SegmentRef *ref,
                                    EastValue *fence, EastValue *upper)
{
    if (ref->count < 1) {
        b2v5_recut_post("beast2 v5: patch: a segment holds at least one element, and a reference "
                        "says %zu",
                        ref->count);
        return B2V5_RECUT_SEGMENT;
    }
    B2V5SegmentContent *content = NULL;
    B2V5RecutStatus status = b2v5_segment_content_read(sink, ref, p->type, true, "patch", &content);
    if (status != B2V5_RECUT_OK) return status;

    /* The segment whole, checked before any operation is applied to it: an
     * operation's answer is never read off a segment that is not the one its
     * reference describes. Every element is stepped over as the Writer's
     * bytes, and gathered as it is, never by the count a blob declares; then
     * every key is decoded, and no value. */
    Landed *elements = NULL;
    size_t n = 0;
    size_t cap = 0;
    for (;;) {
        B2V5SegmentElement element;
        bool done = false;
        status = b2v5_segment_content_next(content, &element, &done);
        if (status != B2V5_RECUT_OK || done) break;
        if (n == cap) {
            size_t grown = cap ? cap * 2 : 256;
            Landed *more = realloc(elements, grown * sizeof(*more));
            if (!more) {
                east_builtin_error("beast2 v5: out of memory reading a segment");
                status = B2V5_RECUT_FAILED;
                break;
            }
            elements = more;
            cap = grown;
        }
        elements[n].element = element;
        elements[n].key = NULL;
        n++;
    }
    for (size_t i = 0; status == B2V5_RECUT_OK && i < n; i++)
        status = b2v5_segment_content_key(content, &elements[i].element, &elements[i].key);
    if (status == B2V5_RECUT_OK) status = patch_check_segment(p, ref, elements, n, fence, upper);

    for (size_t i = 0; status == B2V5_RECUT_OK && i < n; i++) {
        const Landed *held = &elements[i];
        /* Operations at keys the collection does not hold, before this one. */
        int order = 1;
        while (status == B2V5_RECUT_OK && p->has_op &&
               (order = east_value_compare(p->op_keys.last, held->key)) < 0)
            status = patch_apply_op(p, false, NULL);
        if (status != B2V5_RECUT_OK) break;
        if (p->has_op && order == 0) {
            /* The value an operation names is decoded here, and no other. */
            EastValue *value = NULL;
            if (p->dict) status = b2v5_segment_content_value(content, &held->element, &value);
            if (status == B2V5_RECUT_OK) status = patch_apply_op(p, true, value);
            if (value) east_value_release(value);
        } else {
            status = b2v5_recutter_encoded(p->recut, held->element.bytes, held->element.len,
                                           held->element.key_len);
        }
    }
    /* Operations at keys past the segment's last, below the next fence. */
    while (status == B2V5_RECUT_OK && patch_lands(p, upper))
        status = patch_apply_op(p, false, NULL);

    elements_release(elements, n);
    b2v5_segment_content_free(content);
    return status;
}

B2V5RecutStatus b2v5_patch(EastType *type, const B2V5SegmentRef *base, size_t num_base,
                           const B2V5PatchOps *ops, const B2V5PatchFold *fold,
                           const B2V5RecutSink *sink, bool parallel, B2V5PatchStats *stats)
{
    Patch p;
    memset(&p, 0, sizeof(p));
    p.type = type;
    p.key_type = keyed_type(type);
    if (!p.key_type) {
        refuse_unkeyed(type);
        return B2V5_RECUT_FAILED;
    }
    p.dict = type->kind == EAST_TYPE_DICT;
    if (fold && !p.dict) {
        east_builtin_error("beast2 v5: patch: a fold gives the value a Dict holds under a key, "
                           "and a Set holds none");
        return B2V5_RECUT_FAILED;
    }
    p.value_type = p.dict ? type->data.dict.value : NULL;
    p.ops = ops;
    p.fold = fold;
    p.patch_type = east_patch_type(type);
    p.ops_type =
        p.dict ? east_dict_patch_ops_type(p.value_type) : east_set_patch_ops_type(p.key_type);
    if (p.dict) {
        const char *names[2] = {"none", "some"};
        EastType *cases[2] = {&east_null_type, p.value_type};
        p.option_type = east_variant_type(names, cases, 2);
    }
    if (!p.patch_type || !p.ops_type || (p.dict && !p.option_type)) {
        east_builtin_error("beast2 v5: out of memory starting a patch");
        return B2V5_RECUT_FAILED;
    }
    p.recut = b2v5_recutter_new(type, sink, parallel);
    if (!p.recut) {
        b2v5_recut_keep_error("beast2 v5: a patch could not start its re-cut");
        return B2V5_RECUT_FAILED;
    }

    B2V5RecutStatus status = patch_advance(&p);
    /* Whether the segment before this one went to the re-cut as a segment: the
     * collection's writer cut between the two. */
    bool continues = false;
    Ascent fences = {0};
    EastValue *fence = NULL;
    if (status == B2V5_RECUT_OK && num_base > 0)
        status = next_fence(&fences, p.key_type, &base[0], &fence);
    for (size_t i = 0; status == B2V5_RECUT_OK && i < num_base; i++) {
        EastValue *upper = NULL;
        /* The segment as the re-cut takes it: with the fence of the segment
         * that followed it, which decides the seam after it unread when the
         * same key follows it again. */
        B2V5SegmentRef ref = base[i];
        ref.has_next_fence = false;
        ref.next_fence = NULL;
        ref.next_fence_len = 0;
        if (i + 1 < num_base) {
            status = next_fence(&fences, p.key_type, &base[i + 1], &upper);
            if (status != B2V5_RECUT_OK) break;
            ref.has_next_fence = true;
            ref.next_fence = base[i + 1].fence;
            ref.next_fence_len = base[i + 1].fence_len;
        }
        if (!patch_lands(&p, upper)) {
            status = b2v5_recutter_segment(p.recut, &ref, continues);
            continues = true;
        } else {
            p.landed++;
            continues = false;
            status = patch_landed(&p, sink, &base[i], fence, upper);
        }
        east_value_release(fence);
        fence = upper;
    }
    /* A collection of no segment holds no key. */
    while (status == B2V5_RECUT_OK && p.has_op)
        status = patch_apply_op(&p, false, NULL);

    B2V5RecutStats recut_stats = {0};
    if (status == B2V5_RECUT_OK) status = b2v5_recutter_finish(p.recut, &recut_stats);
    if (status == B2V5_RECUT_OK && stats) {
        stats->carried = recut_stats.carried;
        stats->written = recut_stats.written;
        stats->landed = p.landed;
        stats->ops = p.applied;
        stats->pooled = recut_stats.pooled;
    }

    if (fence) east_value_release(fence);
    ascent_dispose(&fences);
    ascent_dispose(&p.op_keys);
    if (p.op) east_value_release(p.op);
    b2v5_recutter_free(p.recut);
    return status;
}

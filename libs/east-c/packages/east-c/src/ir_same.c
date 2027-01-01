/*
 * Whether two programs are one: two IRs gone through side by side.
 *
 * Every node says where it was written, and East names a variable by what it
 * stands beside: `x => x + row` in one program is `x => x + row_2` in another.
 * So a location is passed over, and a variable or a loop is compared by where
 * it was declared: each name is kept, as the two programs spell it, from where
 * it comes into scope to the end of the field that it is declared in.
 *
 * The walk keeps what it is inside on the heap, so nothing bounds how deep a
 * program nests.
 */
#include "ir_same.h"
#include "east/checked.h"
#include "pair_walk.h"

#include <stdlib.h>
#include <string.h>

/* What is read of each node that declares a name, and of a Match's case, in the
 * order the names come into scope; '+' marks variables that it declares, and
 * '@' a loop. What a nested function captures is what its body reads, and is
 * not read a second time. */
static const char *const LET[] = {"value", "+variable", NULL};
static const char *const FUNCTION[] = {"+parameters", "body", NULL};
static const char *const TRY_CATCH[] = {"try_body", "finally_body", "+message",
                                        "+stack",   "catch_body",   NULL};
static const char *const WHILE[] = {"predicate", "@label", "body", NULL};
static const char *const FOR_ARRAY[] = {"array", "@label", "+key", "+value", "body", NULL};
static const char *const FOR_SET[] = {"set", "@label", "+key", "body", NULL};
static const char *const FOR_DICT[] = {"dict", "@label", "+key", "+value", "body", NULL};
static const char *const MATCH_CASE[] = {"case", "+variable", "body", NULL};

static const struct {
    const char *node;
    const char *const *reads;
} DECLARING[] = {
    {"Let", LET},     {"Function", FUNCTION},  {"AsyncFunction", FUNCTION}, {"TryCatch", TRY_CATCH},
    {"While", WHILE}, {"ForArray", FOR_ARRAY}, {"ForSet", FOR_SET},         {"ForDict", FOR_DICT},
};

/* Two structs or arrays that the walk is inside. */
typedef struct {
    EastValue *a;
    EastValue *b;
    const char *const *reads; /* what is read of two that declare a name; NULL: all */
    size_t next;
    size_t outer;    /* the names declared before the two */
    size_t names;    /* the same, and those that the two declare themselves */
    bool statements; /* a block's list: what one declares, the next ones read */
} Inside;

/* A variable, or a loop, as each of the two programs names it. */
typedef struct {
    const char *a;
    const char *b;
    bool loop;
} Named;

typedef struct {
    EastPairWalk met; /* of types: the nodes of a program share their lists */
    Inside *in;
    size_t in_len, in_cap;
    Named *names;
    size_t names_len, names_cap;
} Walk;

static EastValue *field(EastValue *node, const char *name)
{
    return east_struct_get_field(node, name);
}

static const char *name_of(EastValue *named)
{
    return field(named, "name")->data.string.data;
}

static bool enter(Walk *w, EastValue *a, EastValue *b, const char *const *reads)
{
    void *in = w->in;
    if (!east_grow(&in, &w->in_cap, w->in_len + 1, sizeof *w->in)) return false;
    w->in = in;
    w->in[w->in_len++] = (Inside){a, b, reads, 0, w->names_len, w->names_len, false};
    return true;
}

static bool declare(Walk *w, const char *a, const char *b, bool loop)
{
    void *names = w->names;
    if (!east_grow(&names, &w->names_cap, w->names_len + 1, sizeof *w->names)) return false;
    w->names = names;
    w->names[w->names_len++] = (Named){a, b, loop};
    return true;
}

/* Whether two names stand for one variable, or one loop: the innermost that
 * either names is the other's too. */
static bool same_name(const Walk *w, const char *a, const char *b, bool loop)
{
    for (size_t i = w->names_len; i-- > 0;) {
        if (w->names[i].loop != loop) continue;
        bool x = strcmp(w->names[i].a, a) == 0, y = strcmp(w->names[i].b, b) == 0;
        if (x || y) return x && y;
    }
    return strcmp(a, b) == 0;
}

/* Two types, or two literals: nothing in them is a name or a location. */
static bool same_data(Walk *w, EastValue *a, EastValue *b)
{
    return east_value_unchanged_within(&w->met, a, b);
}

/* Two nodes that declare a name: the same only where both are Variables, of
 * one type, and both to be assigned to or neither. */
static bool declare_variable(Walk *w, EastValue *a, EastValue *b)
{
    if (strcmp(east_variant_case_name(a), "Variable") != 0 ||
        strcmp(east_variant_case_name(b), "Variable") != 0)
        return false;
    a = a->data.variant.value;
    b = b->data.variant.value;
    return declare(w, name_of(a), name_of(b), false) &&
           field(a, "mutable")->data.boolean == field(b, "mutable")->data.boolean &&
           same_data(w, field(a, "type"), field(b, "type"));
}

/* Two parts of a program, as far as they can be compared without what they hold. */
static bool same_part(Walk *w, EastValue *a, EastValue *b)
{
    if (a->kind != b->kind) return false;
    if (a->kind == EAST_VAL_ARRAY)
        return a->data.array.len == b->data.array.len && enter(w, a, b, NULL);
    if (a->kind == EAST_VAL_STRUCT) return enter(w, a, b, field(a, "variable") ? MATCH_CASE : NULL);
    if (a->kind != EAST_VAL_VARIANT) return east_value_equal(a, b);

    const char *node = east_variant_case_name(a);
    if (strcmp(node, east_variant_case_name(b)) != 0) return false;
    a = a->data.variant.value;
    b = b->data.variant.value;
    if (strcmp(node, "Variable") == 0)
        return same_name(w, name_of(a), name_of(b), false) &&
               same_data(w, field(a, "type"), field(b, "type"));
    if (strcmp(node, "Value") == 0)
        return same_data(w, field(a, "value"), field(b, "value")) &&
               same_data(w, field(a, "type"), field(b, "type"));
    const char *const *reads = NULL;
    for (size_t i = 0; i < sizeof DECLARING / sizeof *DECLARING && !reads; i++)
        if (strcmp(node, DECLARING[i].node) == 0) reads = DECLARING[i].reads;
    return enter(w, a, b, reads) && same_data(w, field(a, "type"), field(b, "type"));
}

/* The next of what the innermost two hold; at their end, out of them. */
static bool same_next(Walk *w)
{
    Inside *in = &w->in[w->in_len - 1];
    EastValue *a = in->a, *b = in->b;
    size_t i = in->next++;
    /* A name declared in a field ends with it. */
    if (!in->statements) w->names_len = in->names;
    if (in->reads && in->reads[i]) {
        const char *read = in->reads[i];
        bool declares = *read == '+' || *read == '@';
        EastValue *x = field(a, read + declares), *y = field(b, read + declares);
        if (!declares) return same_part(w, x, y);
        bool same = true;
        if (*read == '@') {
            same = declare(w, name_of(x), name_of(y), true);
        } else if (x->kind != EAST_VAL_ARRAY) {
            same = declare_variable(w, x, y);
        } else {
            same = x->data.array.len == y->data.array.len;
            for (size_t p = 0; same && p < x->data.array.len; p++)
                same = declare_variable(w, x->data.array.items[p], y->data.array.items[p]);
        }
        in->names = w->names_len;
        return same;
    }
    if (!in->reads && a->kind == EAST_VAL_ARRAY && i < a->data.array.len)
        return same_part(w, a->data.array.items[i], b->data.array.items[i]);
    if (!in->reads && a->kind == EAST_VAL_STRUCT && i < a->data.struct_.num_fields) {
        EastValue *x = a->data.struct_.field_values[i], *y = b->data.struct_.field_values[i];
        const char *name = east_struct_field_name(a, i);
        if (strcmp(name, "loc_id") == 0 || strcmp(name, "type") == 0) return true;
        if (strcmp(name, "label") == 0) return same_name(w, name_of(x), name_of(y), true);
        if (strcmp(name, "type_parameters") == 0) return same_data(w, x, y);
        bool same = same_part(w, x, y);
        if (same && strcmp(name, "statements") == 0) w->in[w->in_len - 1].statements = true;
        return same;
    }
    /* Every node ends the scope of what is declared in it, but a Let, which
     * hands its variable on to the next statement. */
    if (in->reads != LET) w->names_len = in->outer;
    w->in_len--;
    return true;
}

bool east_ir_same(EastValue *a, EastValue *b)
{
    /* For speed alone: the walk below finds a program the same as itself. */
    if (a == b) return true;
    Walk w;
    east_pair_walk_init(&w.met);
    w.in = NULL;
    w.names = NULL;
    w.in_len = w.in_cap = w.names_len = w.names_cap = 0;
    /* What a function captures is declared outside it. */
    EastValue *x = field(a->data.variant.value, "captures");
    EastValue *y = field(b->data.variant.value, "captures");
    bool same = x && y;
    for (size_t i = 0; same && i < x->data.array.len; i++)
        same = declare_variable(&w, x->data.array.items[i], y->data.array.items[i]);
    same = same && same_part(&w, a, b);
    while (same && w.in_len > 0)
        same = same_next(&w);
    east_pair_walk_free(&w.met);
    free(w.in);
    free(w.names);
    return same;
}

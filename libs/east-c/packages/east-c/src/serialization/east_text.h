/*
 * What the East text printer and parser share: the path a back-reference
 * names a container by.
 *
 * A path is a chain of components, each what the TypeScript printer writes
 * for one step down from the value printed: `[i]` for an array's element, `[`
 * and the key's text and `]` for a Dict's value, `[]` for a Ref's, and `.` and
 * the name as the text spells it for a struct's field or a variant's case.
 * Every runtime writes the same ones, so a back-reference one runtime prints,
 * any other reads.
 *
 * Each component is held in a node that shares its parent's path rather than
 * copying it, so a step down costs one node however deep it is. Nodes are
 * counted references: the stack of the path being walked holds one to each
 * node on it, a node one to its parent, and a container registered at a path
 * one to the node it was registered at — so a registered path outlives the
 * walk that built it, and goes with the last that holds it.
 */
#ifndef EAST_TEXT_H
#define EAST_TEXT_H

#include <stdbool.h>
#include <stddef.h>
#include <string.h>

typedef struct EastPathNode EastPathNode;
struct EastPathNode {
    EastPathNode *parent; /* NULL for a step down from the root */
    size_t refs;
    size_t depth; /* the steps from the root to here, this one included */
    size_t len;   /* the component's bytes: a Dict key's text may hold a NUL */
    char text[];  /* the component, and a NUL after it */
};

/* Two components are one when their texts are, byte for byte. */
static inline bool east_path_component_equal(const EastPathNode *a, const EastPathNode *b)
{
    return a->len == b->len && (a->len == 0 || memcmp(a->text, b->text, a->len) == 0);
}

/* A node one step below `parent` (NULL: the root), on which it takes a
 * reference; the one reference it is born with is the caller's. NULL when
 * there is no memory for it. */
EastPathNode *east_path_index(EastPathNode *parent, size_t index);              /* `[index]` */
EastPathNode *east_path_name(EastPathNode *parent, const char *name);           /* `.name` */
EastPathNode *east_path_key(EastPathNode *parent, const char *key, size_t len); /* `[key]` */
EastPathNode *east_path_ref(EastPathNode *parent);                              /* `[]` */

static inline void east_path_retain(EastPathNode *node)
{
    if (node) node->refs++;
}

/* Drops a reference; a node no one holds goes, and with it its own on its
 * parent. A loop, never a recursion, however long the chain. */
void east_path_release(EastPathNode *node);

/* The length of the component naming a struct's field or a variant's case:
 * `.` and the name, quoted in backticks — each `\` and backtick in it
 * escaped — when it is no plain identifier. */
size_t east_text_name_len(const char *name);

/* That component, written into `out`, which holds east_text_name_len(name)
 * bytes and a NUL. */
void east_text_name_write(char *out, const char *name);

#endif

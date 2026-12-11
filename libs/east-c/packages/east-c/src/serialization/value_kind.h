/*
 * How a value encoder reads a value through the arm its type names, and how a
 * decoder fills a Set or a Dict.
 *
 * An encoder is given a value and the type to write it as. A container is
 * read as the kind its type says only once its kind is checked — once per
 * container, never per element — and a paged collection is read whole first;
 * a variant's case is found by its name in the type it is written as. The
 * East text printer and the beast v1 encoder read values through these.
 *
 * A decoder that fills a Set or a Dict an element at a time asks of each
 * insert whether the container holds what it was given after it, which only
 * an insert that could not be had for want of memory leaves it not holding:
 * the beast v1, beast2 v4, East text and JSON decoders fill through these.
 */
#ifndef EAST_VALUE_KIND_H
#define EAST_VALUE_KIND_H

#include "east/serialization.h"
#include "east/types.h"
#include "east/values.h"

#include <stdbool.h>
#include <stdint.h>

/* `*value` as a value of `kind`: a paged collection read whole, *value then
 * the collection it reads as. False for a value of another kind, and for a
 * paged one that cannot be read (its message posted). */
static inline bool east_codec_as_kind(EastValue **value, EastValueKind kind)
{
    EastValue *v = *value;
    if (v->kind == kind) return true;
    if (v->kind != EAST_VAL_PAGED || kind == EAST_VAL_REF) return false;
    v = east_paged_hydrated(v);
    if (!v || v->kind != kind) return false;
    *value = v;
    return true;
}

/* The index in `type`, a Variant, of a variant value's case, found by its
 * name: the value's own index counts the cases of the type it was made as,
 * which may be a narrower one. The index stands when this type's case there
 * is the value's own tag — a typed variant's tag is its type's copy of the
 * name — and is looked up by name otherwise. SIZE_MAX when the type has no
 * case of that name. */
static inline size_t east_codec_variant_case(const EastType *type, EastValue *value)
{
    size_t ci = value->data.variant.case_idx;
    if (ci < type->data.variant.num_cases &&
        type->data.variant.cases[ci].name == value->data.variant.case_tag)
        return ci;
    return east_variant_type_case_idx(type, east_variant_case_name(value));
}

/* Inserts `elem` into `set`, an element given twice kept once; whether the
 * set holds it after — false only when the insert could not be had. The
 * caller keeps its reference to `elem`. */
static inline bool east_codec_set_insert(EastValue *set, EastValue *elem)
{
    size_t before = set->data.set.len;
    east_set_insert(set, elem);
    return set->data.set.len != before || east_set_has(set, elem);
}

/* Sets `key` to `val` in `dict`, a key given twice taking the later value, as
 * TypeScript's map does; whether the dict holds the pair after — false only
 * when the set could not be had. The caller keeps its references. */
static inline bool east_codec_dict_set(EastValue *dict, EastValue *key, EastValue *val)
{
    size_t before = dict->data.dict.len;
    east_dict_set(dict, key, val);
    EastValue *held = NULL;
    return dict->data.dict.len != before || (east_dict_find(dict, key, &held) && held == val);
}

#endif

#ifndef EAST_UNIT_FOLD_H
#define EAST_UNIT_FOLD_H

/*
 * A patch job's fold (east/unit.h): the function in an IR file that gives the
 * value a Dict holds under a key after a change, loaded, held to the base's
 * types and compiled. Internal to the library: unit_patch.c is its one caller.
 *
 * The mirror of TypeScript's loadFold (libs/east/src/runner_patch.ts), whose
 * refusals these are word for word.
 */

#include <east/builtins.h>
#include <east/eval_result.h>
#include <east/platform.h>
#include <east/types.h>
#include <east/values.h>

#include <stdbool.h>

/* The encoding a file a unit names holds, by its extension, whatever its case:
 * `.beast2` or `.beast` a beast2 blob, `.east` East text, `.json` JSON
 * (TypeScript's unitFileFormat). The extension is the last segment's text from
 * its last dot, where `/` and `\` both separate. */
typedef enum {
    EAST_UNIT_FILE_OTHER,
    EAST_UNIT_FILE_BEAST2,
    EAST_UNIT_FILE_EAST,
    EAST_UNIT_FILE_JSON,
} EastUnitFileFormat;
EastUnitFileFormat east_unit_file_format(const char *path);

/* A type as a patch unit's refusal prints it: its type value, its recursive
 * types numbered by where they stand so the words depend on the type alone,
 * printed as East prints values (TypeScript's
 * printTypeValue(canonicalTypeValue(type))). Allocated; NULL when out of
 * memory. */
char *east_unit_print_type(EastType *type);

/* The Option of a type: Variant{none: Null, some: T}. Interned. */
EastType *east_unit_option_type(EastType *type);

typedef struct EastUnitFold EastUnitFold;

/* Loads the fold in the IR file at `path` for a base of type `base`: a
 * `(K, Option<V>, A) -> Option<V>` function over a Dict's key and value types
 * that calls no platform function, compiled against `builtins` and `platform`
 * (borrowed: they outlive the fold; `platform` holds nothing a fold may call).
 * NULL with *refusal_out the allocated sentence that says why — the base is a
 * Set, the file is not there, it holds no function, the function is of another
 * shape, it calls a platform function, or it does not compile — which the unit
 * gives after `patch: job N: `. */
EastUnitFold *east_unit_fold_load(const char *path, EastType *base, PlatformRegistry *platform,
                                  BuiltinRegistry *builtins, char **refusal_out);

/* The type of the changes the fold takes, its third input. Borrowed. */
EastType *east_unit_fold_change_type(const EastUnitFold *fold);

/* What `key` holds after `change`, given what it held (`held`, an Option of
 * the Dict's value): an Option of the Dict's value, the caller's reference. Or
 * NULL, with *raised_out what the fold raised — its message and its source
 * locations, innermost first — which the caller frees (eval_result_free). */
EastValue *east_unit_fold_call(EastUnitFold *fold, EastValue *key, EastValue *held,
                               EastValue *change, EvalResult *raised_out);

void east_unit_fold_free(EastUnitFold *fold);

#endif

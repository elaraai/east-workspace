#ifndef EAST_BUILTINS_H
#define EAST_BUILTINS_H

#include "types.h"
#include "values.h"
#include "hashmap.h"
#include <stddef.h>

// A builtin implementation takes args and returns a value.
// To signal an error: call east_builtin_error("msg") and return NULL.
typedef EastValue *(*BuiltinImpl)(EastValue **args, size_t num_args);

// Set a builtin error message. The caller should then return NULL.
void east_builtin_error(const char *msg);
// Get and clear the last builtin error. Returns NULL if no error. When memory
// was refused on the way to it, that is the reason given (arena.h).
// Caller takes ownership of the returned string (must free).
char *east_builtin_get_error(void);

// Runs a builtin's implementation, as everyone who runs one does: NULL, with
// the reason posted, when it failed — and when memory was refused it or what
// made its arguments, whose result may be short of what could not be held
// (arena.h). "out of memory" is then the reason, whatever it posted.
EastValue *east_builtin_invoke(BuiltinImpl impl, EastValue **args, size_t num_args);

// A builtin factory takes type parameters and returns an implementation
typedef BuiltinImpl (*BuiltinFactory)(EastType **type_params, size_t num_type_params);

typedef struct {
    Hashmap *factories; // name -> BuiltinFactory (cast via void*)
    bool incomplete;    // memory ran out holding one of them
} BuiltinRegistry;

BuiltinRegistry *builtin_registry_new(void);
void builtin_registry_register(BuiltinRegistry *reg, const char *name, BuiltinFactory factory);
/* The builtin `name`, or NULL. A NULL `reg` is the language's own builtins, made
 * at the first lookup that asks for them: a function that a runner reads has no
 * other. When they cannot be had for want of memory, it finds nothing and the
 * refusal is noted (arena.h). */
BuiltinImpl builtin_registry_get(BuiltinRegistry *reg, const char *name, EastType **type_params,
                                 size_t num_tp);
/* Whether there is a builtin `name`, by the same rules. */
bool builtin_registry_has(BuiltinRegistry *reg, const char *name);
/* As builtin_registry_get, with `hash` = hashmap_hash(name) computed once by
 * the caller (the evaluator keeps it on the Builtin node). */
BuiltinImpl builtin_registry_get_hashed(BuiltinRegistry *reg, const char *name, size_t hash,
                                        EastType **type_params, size_t num_tp);
void builtin_registry_free(BuiltinRegistry *reg);

// Register all builtins
void east_register_all_builtins(BuiltinRegistry *reg);

// Whether the named builtin answers EAST_VAL_PAGED arguments from the pager
// itself (size / keyed get / has). Every other builtin must receive the
// hydrated collection — callers invoking impls directly (the east-py eager
// funnel) apply the same gate the evaluator's IR_BUILTIN case does.
bool east_builtin_serves_paged(const char *name);

// The element comparisons the Array diffs on this thread have made so far:
// the common start and end they trim, the shortest edit script they search
// the middle for, and, past the search's bound, the middle paired by position
// (#1425). For tests and diagnostics: a diff's work is pinned by this count,
// never by a clock.
size_t east_diff_array_compares(void);

// East's equality of two values of a type, as the `Equal` builtin computes it:
// a float by Object.is, every function equal to every function, a variant by
// its case's name, a paged collection as the collection it pages. It keeps the
// pairs of containers it has compared, so two values that hold themselves
// compare as their TypeScript twins do, in time linear in their containers.
// However deep the two nest, it never recurses. A NULL type compares by
// east_value_equal.
bool east_value_equal_for(EastType *type, EastValue *a, EastValue *b);

// The measure a distance between two values is taken by: the cases of
// TypeScript's `DistanceMeasureType` (libs/east/src/distance.ts).
typedef enum {
    EAST_DISTANCE_NORMALIZED = 0, // from 0 to 1, each part of a value on one scale
    EAST_DISTANCE_MAX,            // the largest difference of any one part: 0 to 2
    EAST_DISTANCE_L1,             // the sum of the differences, as they are
    EAST_DISTANCE_L2,             // the root of the sum of their squares
} EastDistanceMeasure;

// How far apart two values of a type are, as the `Distance` builtin computes
// it and TypeScript's `distanceFor` does, to the same float: never negative,
// 0 for two values east_value_equal_for finds equal (and for 0.0 and -0.0),
// and the same from a to b as from b to a. An array is aligned by the
// normalized measure and compared by position by the others; alignments
// nested in one another compare at most 2^20 pairs of elements or of code
// points, and one that would take more than its share is compared by position.
// A pair of arrays, dicts or refs met again counts what it came to the first
// time, and one met inside itself counts 0. A paged collection is compared as
// the collection it pages. A NULL type has no distance: two values
// east_value_equal finds equal are at 0, and any other two are 1 apart
// (normalized, max) or infinitely (l1, l2). NaN, with the error posted, for two values
// nested too deeply for the thread's stack, or that memory ran out comparing.
double east_value_distance_for(EastType *type, EastValue *a, EastValue *b,
                               EastDistanceMeasure measure);

// Applies a patch to a value of `type`, as the `ApplyPatch` builtin does for
// that type: returns the patched value (the caller's reference), or NULL with
// the conflict as the builtin error, in the words every runtime raises it in,
// when the patch does not match the value. Unlike the builtin, which is given
// its type when it is looked up, this takes the type with the call, so a caller
// outside a compiled program (a patch unit applying one key's operation) applies
// through the same code.
EastValue *east_patch_apply(EastType *type, EastValue *base, EastValue *patch);

// The patch type of a type: the type every runtime's patch values of it
// conform to (TypeScript's `PatchType`, libs/east/src/patch/type_of_patch.ts).
// A primitive, a Vector, a Matrix, a function and a recursive type are
// `Variant{unchanged: Null, replace: Struct{before: T, after: T}}`; an Array, a
// Set, a Dict, a Struct, a Variant and a Ref add a `patch` case. Interned, as
// every type is; NULL for a NULL type or when out of memory.
EastType *east_patch_type(EastType *type);

// The operation type of a Dict's patch, what one touched key carries:
// `Variant{delete: V, insert: V, update: PatchType(V)}`, the value type of
// east_patch_type(Dict<K, V>)'s `patch` case (TypeScript's `dictPatchOpsType`).
EastType *east_dict_patch_ops_type(EastType *value_type);

// The operation type of a Set's patch, what one touched element carries:
// `Variant{delete: Null, insert: Null}` (TypeScript's `setPatchOpsType`).
EastType *east_set_patch_ops_type(EastType *element_type);

// Individual module registration
void east_register_integer_builtins(BuiltinRegistry *reg);
void east_register_float_builtins(BuiltinRegistry *reg);
void east_register_boolean_builtins(BuiltinRegistry *reg);
void east_register_string_builtins(BuiltinRegistry *reg);
void east_register_regex_builtins(BuiltinRegistry *reg);
void east_register_comparison_builtins(BuiltinRegistry *reg);
void east_register_datetime_builtins(BuiltinRegistry *reg);
void east_register_blob_builtins(BuiltinRegistry *reg);
void east_register_array_builtins(BuiltinRegistry *reg);
void east_register_set_builtins(BuiltinRegistry *reg);
void east_register_dict_builtins(BuiltinRegistry *reg);
void east_register_ref_builtins(BuiltinRegistry *reg);
void east_register_vector_builtins(BuiltinRegistry *reg);
void east_register_matrix_builtins(BuiltinRegistry *reg);
void east_register_patch_builtins(BuiltinRegistry *reg);
void east_register_query_builtins(BuiltinRegistry *reg);

#endif

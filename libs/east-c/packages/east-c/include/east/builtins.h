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
// Get and clear the last builtin error. Returns NULL if no error.
// Caller takes ownership of the returned string (must free).
char *east_builtin_get_error(void);

// A builtin factory takes type parameters and returns an implementation
typedef BuiltinImpl (*BuiltinFactory)(EastType **type_params, size_t num_type_params);

typedef struct {
    Hashmap *factories; // name -> BuiltinFactory (cast via void*)
} BuiltinRegistry;

BuiltinRegistry *builtin_registry_new(void);
void builtin_registry_register(BuiltinRegistry *reg, const char *name, BuiltinFactory factory);
BuiltinImpl builtin_registry_get(BuiltinRegistry *reg, const char *name, EastType **type_params,
                                 size_t num_tp);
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
// compare as their TypeScript twins do, in time linear in their containers,
// where east_value_equal, which keeps none, recurses until the stack runs out.
// A NULL type compares by east_value_equal.
bool east_value_equal_for(EastType *type, EastValue *a, EastValue *b);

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

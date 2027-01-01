#ifndef EAST_TYPES_H
#define EAST_TYPES_H

#ifdef __cplusplus
extern "C" {
#endif

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* Cross-DLL export marker for extern DATA symbols (the type/value singletons
 * declared in this header, type_of_type.h, and values.h). On Windows a DLL's
 * exported data must be __declspec(dllimport) in consumers and dllexport in the
 * DLL; functions auto-export via the import library, so only data needs this.
 * Empty for the static library and on non-Windows. east-py's shared-east-c DLL
 * build defines EAST_C_DLL_EXPORTS (the object lib) / EAST_C_DLL_IMPORTS (the
 * extensions); the standalone static CLI defines neither. */
#if defined(_WIN32) && defined(EAST_C_DLL_EXPORTS)
#define EAST_DATA __declspec(dllexport)
#elif defined(_WIN32) && defined(EAST_C_DLL_IMPORTS)
#define EAST_DATA __declspec(dllimport)
#else
#define EAST_DATA
#endif

typedef enum {
    EAST_TYPE_NEVER,
    EAST_TYPE_NULL,
    EAST_TYPE_BOOLEAN,
    EAST_TYPE_INTEGER,
    EAST_TYPE_FLOAT,
    EAST_TYPE_STRING,
    EAST_TYPE_DATETIME,
    EAST_TYPE_BLOB,
    EAST_TYPE_ARRAY,
    EAST_TYPE_SET,
    EAST_TYPE_DICT,
    EAST_TYPE_STRUCT,
    EAST_TYPE_VARIANT,
    EAST_TYPE_REF,
    EAST_TYPE_VECTOR,
    EAST_TYPE_MATRIX,
    EAST_TYPE_FUNCTION,
    EAST_TYPE_ASYNC_FUNCTION,
    EAST_TYPE_RECURSIVE,
} EastTypeKind;

typedef struct EastType EastType;
struct EastValue;

typedef struct {
    char *name;
    EastType *type;
} EastTypeField;

// One slot of the VariantType tag_slots hash side-table. `name` aliases the
// corresponding cases[i].name (NOT owned); NULL means the slot is empty.
struct EastVariantCaseSlot {
    const char *name;
    uint32_t name_hash;
    size_t idx;
};

struct EastType {
    EastTypeKind kind;
    int ref_count;
    int64_t type_id; // stable interned ID (-1 = not interned)
    // Memo for east_type_can_cycle(): 0 = unknown (zero-init), 1 = no, 2 = yes.
    // Types are interned/immortal, so the answer is computed once per type.
    uint8_t gc_can_cycle;
    // The same for east_type_holds_function().
    uint8_t holds_function;
    union {
        // Array, Set, Ref, Vector, Matrix: element type
        EastType *element;
        // Dict: key and value types
        struct {
            EastType *key;
            EastType *value;
        } dict;
        // Struct: named fields
        struct {
            EastTypeField *fields;
            size_t num_fields;
        } struct_;
        // Variant: named cases. Cases are sorted alphabetically by name (see
        // east_variant_type in types.c). `tag_slots` is an open-addressing
        // hash table keyed by case name, mapping name → index into `cases[]`.
        // Built once at intern time; callers look up via
        // east_variant_type_case_idx() for O(1) tag→idx resolution.
        struct {
            EastTypeField *cases;
            size_t num_cases;
            // Hash side-table for O(1) case-by-name lookup. Size is always a
            // power of two; tag_slots_mask = size - 1 for `& mask` indexing.
            // An empty slot has name == NULL. NULL when num_cases == 0.
            struct EastVariantCaseSlot *tag_slots;
            size_t tag_slots_mask;
            // One immortal EastValue per nullary case, handed out by
            // east_variant_new instead of allocating a fresh node each time
            // (`none` is the overwhelming instance). Lazily allocated on first
            // use, num_cases entries, freed by
            // east_variant_type_free_shared_cases at registry clear.
            struct EastValue **shared_case_values;
        } variant;
        // Function, AsyncFunction: inputs and output
        struct {
            EastType **inputs;
            size_t num_inputs;
            EastType *output;
        } function;
        // Recursive: wrapper around inner type (node).
        // Self-references inside node point back to this wrapper.
        // Matches TypeScript RecursiveType({ type: "Recursive", node: ... })
        struct {
            EastType *node;
            // east_type_structural_id's answer, once has_id is set.
            int64_t id;
            bool has_id;
        } recursive;
    } data;
};

// Primitive type singletons (never freed)
extern EAST_DATA EastType east_never_type;
extern EAST_DATA EastType east_null_type;
extern EAST_DATA EastType east_boolean_type;
extern EAST_DATA EastType east_integer_type;
extern EAST_DATA EastType east_float_type;
extern EAST_DATA EastType east_string_type;
extern EAST_DATA EastType east_datetime_type;
extern EAST_DATA EastType east_blob_type;

// Constructors. All constructed types are interned in a page-based arena and
// immortal (ref_count = -1): east_type_retain/east_type_release are no-ops on
// them, and they are reclaimed wholesale by east_type_registry_clear(). Each
// returns NULL when memory cannot be had, and when a child type it is given is
// NULL (the failure of the constructor that made it), so a type built by
// nested calls fails as a whole.
EastType *east_array_type(EastType *elem);
EastType *east_set_type(EastType *elem);
EastType *east_dict_type(EastType *key, EastType *val);
EastType *east_struct_type(const char **names, EastType **types, size_t count);
EastType *east_variant_type(const char **names, EastType **types, size_t count);

// Look up the index of `tag` in a VariantType's sorted case list.
// Returns SIZE_MAX if `type` is not a VariantType, `tag` is NULL, or `tag`
// is not a case of `type`. O(1) amortised via the type's internal hash.
size_t east_variant_type_case_idx(const EastType *type, const char *tag);
EastType *east_ref_type(EastType *inner);
EastType *east_vector_type(EastType *elem);
EastType *east_matrix_type(EastType *elem);
EastType *east_function_type(EastType **inputs, size_t num_inputs, EastType *output);
EastType *east_async_function_type(EastType **inputs, size_t num_inputs, EastType *output);

// Recursive type: wrapper with inner node.
// Usage: create wrapper first, then build inner type using wrapper as self-ref,
// then call east_recursive_type_set to close the cycle. The wrapper is
// arena-immortal like every other constructed type, so the back-references in
// the inner tree need no cycle-aware cleanup — the arena reclaims everything
// in east_type_registry_clear().
EastType *east_recursive_type_new(void);
void east_recursive_type_set(EastType *rec, EastType *node);
// Intern a recursive type: if a structurally identical one exists, returns
// the canonical pointer. Otherwise registers as new canonical — or, when the
// registry cannot grow, returns `rec` itself, uninterned.
// Call after east_recursive_type_set at serialization boundaries.
EastType *east_recursive_type_intern(EastType *rec);

// The type a chain of Recursive wrappers stands for: `t` itself when it is no
// wrapper, else the first node down the chain that is not one. NULL for a
// wrapper whose node is not set, and for a chain that comes back round to a
// wrapper on it — a wrapper whose node is itself, which a decoded type value
// can spell, stands for no type. The chain is followed with a second cursor
// at half speed, so a cycle is found in steps proportional to its length;
// a plain type or a single wrapper costs what a bare loop does.
static inline EastType *east_type_unwrap_recursive(EastType *t)
{
    EastType *slow = t;
    while (t && t->kind == EAST_TYPE_RECURSIVE) {
        t = t->data.recursive.node;
        if (!t || t->kind != EAST_TYPE_RECURSIVE) break;
        t = t->data.recursive.node;
        slow = slow->data.recursive.node;
        if (t == slow) return NULL;
    }
    return t;
}

// The id every runtime writes a recursive type under: the first 62 bits of the
// SHA-256 of its canonical beast2 type table, which names a wrapper by its
// table index and writes no id, so the id is a function of the type alone —
// TypeScript's `recursiveTypeId` gives the same, and east-py takes it from
// here. Cached on the type. Returns -1 for a type that is not a recursive
// wrapper with its node set. Aborts on a second type whose table hashes to an
// id this process has named: the two would be taken for one type.
int64_t east_type_structural_id(EastType *type);

// Free the global type registry. Call at shutdown for clean leak reports.
void east_type_registry_clear(void);

// Ref counting
void east_type_retain(EastType *t);
void east_type_release(EastType *t);

// Comparison
bool east_type_equal(EastType *a, EastType *b);

// Whether a value of this type can participate in a reference cycle: true iff
// the type transitively contains a Function (closure environment) or Ref.
// Pure-data types cannot close a cycle, so the GC need not track their values.
// Conservative on the unknown: a NULL type, or a recursive wrapper whose node
// is not yet set, answers true. Memoised on the type (see gc_can_cycle).
bool east_type_can_cycle(EastType *t);

// Whether a value of this type can hold a function: the type transitively
// contains a Function or AsyncFunction (TypeScript's !isDataTypeValue). A
// NULL type, or a recursive wrapper whose node is not yet set, holds none.
// Memoised on the type, as east_type_can_cycle is.
bool east_type_holds_function(EastType *t);

// Printing: writes the type into `buf`, cut short to fit and always
// NUL-terminated (nothing is written when buf_size is 0), and returns the
// characters written, at most buf_size - 1.
int east_type_print(EastType *t, char *buf, size_t buf_size);

// Helpers
const char *east_type_kind_name(EastTypeKind kind);

/* ---- Added by the east-c follow-ups package ---- */

// The comparisons the type constructors have made in this process: a recursive
// type against one interned before it (east_recursive_type_intern), and two
// case names while a variant's cases are put in order (east_variant_type).
// Read before and after a call, it counts what the call cost — what a test
// bounds that work by, never a clock.
size_t east_type_compares(void);

// Whether `elem` is an element type a Vector (kind EAST_TYPE_VECTOR) or Matrix
// (EAST_TYPE_MATRIX) read from data may have: Float, Integer or Boolean, the
// element types TypeScript's VectorType and MatrixType take. False, with
// TypeScript's refusal posted ("Vector element type must be Float, Integer,
// or Boolean, got <type>"), for any other or none. east_vector_type and
// east_matrix_type themselves take any element type; a reader of types from
// data asks this first.
bool east_tensor_element_type_ok(EastTypeKind kind, EastType *elem);

#ifdef __cplusplus
}
#endif

#endif

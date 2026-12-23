#ifndef EAST_TYPE_OF_TYPE_H
#define EAST_TYPE_OF_TYPE_H

#include "types.h"
#include "values.h"
#include "ir.h"

/*
 * Type descriptors for East's homoiconic type system.
 *
 * East types and IR nodes are themselves East values (variants).
 * These type descriptors allow JSON (de)serialization of types and IR:
 *
 *   EastValue *ir_val = east_json_decode(json, east_ir_type);
 *   IRNode *ir = east_ir_from_value(ir_val);
 *
 * Call east_type_of_type_init() once before using these globals.
 */

// Type descriptors (initialized by east_type_of_type_init)
extern EAST_DATA EastType *east_type_type;          // Recursive variant: 19 type cases
extern EAST_DATA EastType *east_literal_value_type; // Variant: 7 literal value cases
extern EAST_DATA EastType *east_ir_type;            // Recursive variant: 34 IR node cases
extern EAST_DATA EastType
    *east_ir_type_with_refs; // IRType with EastTypeType → IntegerType (for type table)

// Initialize the type descriptors. Call once at startup.
void east_type_of_type_init(void);

// Free the type descriptors. Called by east_type_registry_clear().
void east_type_of_type_free(void);

// Convert decoded EastTypeType variant value -> EastType*. NULL for a value
// that is no type, and — with the refusal posted through east_builtin_error —
// for one whose variant lists its cases out of East's order
// (east_variant_cases_in_order), one that holds itself other than through a
// Recursive wrapper (a beast2 blob can alias an array inside itself), one
// whose Recursive wrapper stands for no type (its inner type is a ref to
// itself), and one nested past what the thread's stack holds. Each array of
// fields, cases or inputs is converted once, however often the value shares
// it, so the work is bounded by the value's size, not by its unfolding.
EastType *east_type_from_value(EastValue *value);

// Whether `names`, a variant's cases as a type value or a type table lists
// them, are in East's order — by name, as strings by code point, which strcmp
// gives over UTF-8 — with no name twice; a case's place in that order is its
// tag. When they are not, posts the refusal through east_builtin_error: a
// TypeScript East before east-workspace#1574 listed a case named like an
// integer ("50") before the rest, and what it wrote is re-exported or reset,
// never read as another type (east_variant_type would sort the cases, and
// the tags written under the old order would read as other cases).
bool east_variant_cases_in_order(const char *const *names, size_t n);

// Convert EastType* -> EastTypeType variant value
EastValue *east_type_to_value(EastType *type);

// Convert decoded IRType variant value -> IRNode*. NULL, with the reason
// posted through east_builtin_error, when any node of it cannot be built:
// a node whose type value is no type (east_type_from_value), a matrix literal
// that does not hold rows x cols items or has a negative dimension, a value
// that holds itself or is nested past what the stack holds, or memory that
// cannot be had. A program loads whole or not at all.
IRNode *east_ir_from_value(EastValue *value);

// Source map: array of location stacks for loc_id → location resolution.
//
// Heap maps are reference-counted: every EastCompiledFn that resolves against
// a map holds one reference (east_compiled_fn_free drops it), so a closure
// decoded from a blob — or created while a map was current — keeps that map
// alive for as long as it can raise, however the decode's own state is torn
// down. A map embedded in another struct (ref_count 0) is never freed by
// east_source_map_release; free its contents with east_source_map_free.
typedef struct EastSourceMap {
    EastLocation **stacks; // stacks[i] = array of EastLocation frames
    size_t *stack_counts;  // stack_counts[i] = number of frames in stack i
    size_t num_stacks;     // total number of stacks (including sentinel 0)
    int ref_count;         // holders of a heap map; 0 = embedded (not refcounted)
} EastSourceMap;

// A fresh, empty heap map holding one reference (the caller's). NULL on OOM.
EastSourceMap *east_source_map_new(void);

// Take / drop one reference on a heap map. NULL and embedded (ref_count 0)
// maps are no-ops; the last release frees the contents and the struct.
void east_source_map_retain(EastSourceMap *sm);
void east_source_map_release(EastSourceMap *sm);

// Free a source map's contents (stacks, stack_counts, filenames) in place,
// leaving the struct itself — for embedded instances and the last release.
void east_source_map_free(EastSourceMap *sm);

// Resolve a loc_id to EastLocation using a source map.
// Returns the location stack and count. Does NOT allocate — pointers
// into the source map are returned directly. Returns NULL if loc_id
// is 0 or out of range.
const EastLocation *east_source_map_resolve(const EastSourceMap *sm, int64_t loc_id,
                                            size_t *out_count);

#endif

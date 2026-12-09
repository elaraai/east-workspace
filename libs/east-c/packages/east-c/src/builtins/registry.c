/*
 * Builtin registry implementation.
 * Maps builtin names to factory functions.
 */
#include "east/builtins.h"
#include <stdlib.h>
#include <string.h>

/* Global builtin error string (set by builtins, read by compiler) */
static _Thread_local char *g_builtin_error = NULL;

void east_builtin_error(const char *msg)
{
    free(g_builtin_error);
    g_builtin_error = msg ? strdup(msg) : NULL;
    /* A message too long to copy still fails the builtin: the evaluator
     * reads a NULL result with no error as success, so a lost message would
     * turn the failure into a null value. */
    if (msg && !g_builtin_error) g_builtin_error = strdup("out of memory");
}

char *east_builtin_get_error(void)
{
    char *err = g_builtin_error;
    g_builtin_error = NULL;
    return err; /* caller owns */
}

BuiltinRegistry *builtin_registry_new(void)
{
    BuiltinRegistry *reg = malloc(sizeof(BuiltinRegistry));
    if (!reg) return NULL;
    /* A registry with no map would take no builtin and answer none: its
     * set-up fails instead. */
    reg->factories = hashmap_new();
    if (!reg->factories) {
        free(reg);
        return NULL;
    }
    return reg;
}

void builtin_registry_register(BuiltinRegistry *reg, const char *name, BuiltinFactory factory)
{
    /* Store factory function pointer as void* in the hashmap. Out of memory,
     * the map stays as it was and the name unbound: a program that calls it
     * fails with the evaluator's unknown-builtin error, and nothing reads a
     * half-made entry. Its prototype (include/east/builtins.h) gives it no
     * result to report that by, nor east_register_all_builtins one to fail
     * the set-up with. */
    if (!hashmap_set(reg->factories, name, (void *)(uintptr_t)factory)) return;
}

BuiltinImpl builtin_registry_get(BuiltinRegistry *reg, const char *name, EastType **type_params,
                                 size_t num_tp)
{
    return builtin_registry_get_hashed(reg, name, hashmap_hash(name), type_params, num_tp);
}

BuiltinImpl builtin_registry_get_hashed(BuiltinRegistry *reg, const char *name, size_t hash,
                                        EastType **type_params, size_t num_tp)
{
    void *raw = hashmap_get_hashed(reg->factories, name, hash);
    if (!raw) return NULL;
    BuiltinFactory factory = (BuiltinFactory)(uintptr_t)raw;
    return factory(type_params, num_tp);
}

void builtin_registry_free(BuiltinRegistry *reg)
{
    if (!reg) return;
    /* Factory function pointers are not heap-allocated, so pass NULL free */
    hashmap_free(reg->factories, NULL);
    free(reg);
}

void east_register_all_builtins(BuiltinRegistry *reg)
{
    east_register_integer_builtins(reg);
    east_register_float_builtins(reg);
    east_register_boolean_builtins(reg);
    east_register_string_builtins(reg);
    east_register_comparison_builtins(reg);
    east_register_datetime_builtins(reg);
    east_register_blob_builtins(reg);
    east_register_array_builtins(reg);
    east_register_set_builtins(reg);
    east_register_dict_builtins(reg);
    east_register_ref_builtins(reg);
    east_register_vector_builtins(reg);
    east_register_matrix_builtins(reg);
    east_register_patch_builtins(reg);
    east_register_query_builtins(reg);
}

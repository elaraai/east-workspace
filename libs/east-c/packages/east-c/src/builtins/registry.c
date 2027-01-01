/*
 * Builtin registry implementation.
 * Maps builtin names to factory functions.
 */
#include "errors.h"
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/serialization.h"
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

EastValue *east_builtin_invoke(BuiltinImpl impl, EastValue **args, size_t num_args)
{
    EastValue *result = impl(args, num_args);
    if (!east_memory_take_refusal()) return result;
    /* Whatever it said: a key it "could not find" may be the one it could not
     * hold. */
    east_builtin_error("out of memory");
    east_value_release(result);
    return NULL;
}

char *east_builtin_get_error(void)
{
    char *err = g_builtin_error;
    g_builtin_error = NULL;
    /* Memory refused on the way to a failure is why it failed, and is told
     * with it: it is not the next program's (arena.h). */
    if (err && east_memory_take_refusal()) {
        char *why = strdup("out of memory");
        if (!why) return err;
        free(err);
        return why;
    }
    return err; /* caller owns */
}

void east_builtin_error_value(const char *what, EastValue *value, EastType *type)
{
    char *printed = east_print_value(value, type);
    char *msg = printed ? east_strfmt("%s %s", what, printed) : NULL;
    east_builtin_error(msg ? msg : what);
    east_free(msg);
    free(printed);
}

void east_builtin_error_why(const char *what)
{
    char *why = east_builtin_get_error();
    char *msg = why ? east_strfmt("%s: %s", what, why) : NULL;
    east_builtin_error(msg ? msg : what);
    east_free(msg);
    free(why);
}

BuiltinRegistry *builtin_registry_new(void)
{
    BuiltinRegistry *reg = east_alloc(sizeof(BuiltinRegistry));
    if (!reg) return NULL;
    /* A registry with no map would take no builtin and answer none: its
     * set-up fails instead. */
    reg->factories = hashmap_new();
    if (!reg->factories) {
        free(reg);
        return NULL;
    }
    reg->incomplete = false;
    return reg;
}

void builtin_registry_register(BuiltinRegistry *reg, const char *name, BuiltinFactory factory)
{
    /* Store factory function pointer as void* in the hashmap. Out of memory,
     * the map stays as it was and the name unbound: a program that calls it
     * is refused as it compiles (check_ir), and nothing reads a half-made
     * entry. Its prototype (include/east/builtins.h) gives it no
     * result to report that by, nor east_register_all_builtins one to fail
     * the set-up with: the registry says that it is not whole. */
    if (!hashmap_set(reg->factories, name, (void *)(uintptr_t)factory)) reg->incomplete = true;
}

/* The language's own builtins: made whole, then handed to every thread, and
 * made again by the next lookup if memory ran out. */
static BuiltinRegistry *language_builtins(void)
{
    static void *language = NULL;
    BuiltinRegistry *all = east_publish(&language, NULL);
    if (all) return all;
    BuiltinRegistry *made = builtin_registry_new();
    if (made) east_register_all_builtins(made);
    if (!made || made->incomplete) {
        builtin_registry_free(made);
        return NULL;
    }
    all = east_publish(&language, made);
    if (all != made) builtin_registry_free(made);
    return all;
}

bool builtin_registry_has(BuiltinRegistry *reg, const char *name)
{
    if (!reg && !(reg = language_builtins())) return false;
    return hashmap_has(reg->factories, name);
}

BuiltinImpl builtin_registry_get(BuiltinRegistry *reg, const char *name, EastType **type_params,
                                 size_t num_tp)
{
    return builtin_registry_get_hashed(reg, name, hashmap_hash(name), type_params, num_tp);
}

BuiltinImpl builtin_registry_get_hashed(BuiltinRegistry *reg, const char *name, size_t hash,
                                        EastType **type_params, size_t num_tp)
{
    if (!reg && !(reg = language_builtins())) return NULL;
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

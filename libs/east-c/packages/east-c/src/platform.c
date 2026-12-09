/*
 * Platform function registry implementation.
 *
 * Maps function names to PlatformFn pointers (concrete) or
 * GenericPlatformFactory functions (type-parameterised).
 */
#include "east/platform.h"
#include "east/hashmap.h"
#include <stdlib.h>
#include <string.h>

PlatformRegistry *platform_registry_new(void)
{
    PlatformRegistry *reg = calloc(1, sizeof(PlatformRegistry));
    if (!reg) return NULL;
    reg->functions = hashmap_new();
    reg->generic_functions = hashmap_new();
    reg->ref_count = 1;
    return reg;
}

static void platform_function_free(void *v)
{
    PlatformFunction *pf = v;
    if (!pf) return;
    for (size_t i = 0; i < pf->num_input_types; i++)
        east_type_release(pf->input_types[i]);
    free(pf->input_types);
    east_type_release(pf->output_type);
    free(pf);
}

void platform_registry_add(PlatformRegistry *reg, const char *name, PlatformFn fn, bool is_async)
{
    platform_registry_add_typed(reg, name, fn, is_async, NULL, 0, NULL);
}

/* A registration replaces one under its name only once the new entry is whole
 * and the map holds it: the old entry is freed after, never before. When
 * memory for either cannot be had the earlier registration stands, whole and
 * still the map's, and the new one is dropped. */
void platform_registry_add_typed(PlatformRegistry *reg, const char *name, PlatformFn fn,
                                 bool is_async, EastType **input_types, size_t num_input_types,
                                 EastType *output_type)
{
    if (!reg || !name) return;
    PlatformFunction *pf = calloc(1, sizeof(PlatformFunction));
    if (!pf) return;
    pf->name = name;
    pf->fn = fn;
    pf->is_async = is_async;
    if (input_types && num_input_types > 0) {
        /* A signature that cannot be copied is no registration: kept without
         * its inputs, the entry would claim a function of no arguments. */
        pf->input_types = calloc(num_input_types, sizeof(EastType *));
        if (!pf->input_types) {
            free(pf);
            return;
        }
        for (size_t i = 0; i < num_input_types; i++) {
            pf->input_types[i] = input_types[i];
            east_type_retain(input_types[i]);
        }
        pf->num_input_types = num_input_types;
    }
    if (output_type) {
        pf->output_type = output_type;
        east_type_retain(output_type);
    }
    PlatformFunction *old = hashmap_get(reg->functions, name);
    if (!hashmap_set(reg->functions, name, pf)) {
        platform_function_free(pf);
        return;
    }
    platform_function_free(old);
}

void platform_registry_add_generic(PlatformRegistry *reg, const char *name,
                                   GenericPlatformFactory factory, bool is_async)
{
    if (!reg || !name) return;
    GenericPlatformFunction *gf = calloc(1, sizeof(GenericPlatformFunction));
    if (!gf) return;
    gf->name = name;
    gf->factory = factory;
    gf->is_async = is_async;
    GenericPlatformFunction *old = hashmap_get(reg->generic_functions, name);
    if (!hashmap_set(reg->generic_functions, name, gf)) {
        free(gf);
        return;
    }
    free(old);
}

PlatformFn platform_registry_get(PlatformRegistry *reg, const char *name, EastType **type_params,
                                 size_t num_tp)
{
    if (!reg || !name) return NULL;
    return platform_registry_get_hashed(reg, name, hashmap_hash(name), type_params, num_tp);
}

PlatformFn platform_registry_get_hashed(PlatformRegistry *reg, const char *name, size_t hash,
                                        EastType **type_params, size_t num_tp)
{
    if (!reg || !name) return NULL;

    /* Try concrete functions first. */
    PlatformFunction *pf = hashmap_get_hashed(reg->functions, name, hash);
    if (pf) return pf->fn;

    /* Try generic functions. */
    GenericPlatformFunction *gf = hashmap_get_hashed(reg->generic_functions, name, hash);
    if (gf) return gf->factory(type_params, num_tp);

    return NULL;
}

PlatformFunction *platform_registry_lookup(PlatformRegistry *reg, const char *name)
{
    if (!reg || !name) return NULL;
    return hashmap_get(reg->functions, name);
}

void platform_registry_set_serves_paged(PlatformRegistry *reg, const char *name, bool serves_paged)
{
    if (!reg || !name) return;
    PlatformFunction *pf = hashmap_get(reg->functions, name);
    if (pf) {
        pf->serves_paged = serves_paged;
        return;
    }
    GenericPlatformFunction *gf = hashmap_get(reg->generic_functions, name);
    if (gf) gf->serves_paged = serves_paged;
}

bool platform_registry_serves_paged(PlatformRegistry *reg, const char *name)
{
    if (!reg || !name) return false;
    PlatformFunction *pf = hashmap_get(reg->functions, name);
    if (pf) return pf->serves_paged;
    GenericPlatformFunction *gf = hashmap_get(reg->generic_functions, name);
    return gf ? gf->serves_paged : false;
}

static void free_pf(void *v)
{
    free(v);
}

void platform_registry_free(PlatformRegistry *reg)
{
    if (!reg) return;
    if (reg->on_free) reg->on_free(reg);
    hashmap_free(reg->functions, platform_function_free);
    hashmap_free(reg->generic_functions, free_pf);
    free(reg);
}

void platform_registry_retain(PlatformRegistry *reg)
{
    if (!reg) return;
    reg->ref_count++;
}

void platform_registry_release(PlatformRegistry *reg)
{
    if (!reg) return;
    if (--reg->ref_count > 0) return;
    platform_registry_free(reg);
}

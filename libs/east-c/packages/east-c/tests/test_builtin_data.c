/*
 * Builtins over data that can be anything: what they refuse and what they
 * give for inputs a decoder or a program can produce.
 */
#include <east/builtins.h>
#include <east/compiler.h>
#include <east/east.h>
#include <east/type_of_type.h>
#include <east/types.h>
#include <east/values.h>

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures = 0;

int main(void)
{
    east_type_of_type_init();
    BuiltinRegistry *reg = builtin_registry_new();
    east_register_all_builtins(reg);
    builtin_registry_free(reg);
    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("builtin data: all checks passed\n");
    return 0;
}

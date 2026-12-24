/*
 * DictCollect, in a file of its own (dict_collect.c): the Dict of the entries a
 * function emits, held on disk once it is large. Private to the builtins.
 */
#ifndef EAST_BUILTINS_DICT_COLLECT_H
#define EAST_BUILTINS_DICT_COLLECT_H

#include "east/builtins.h"
#include <stddef.h>

/* DictCollect [K, V]. */
BuiltinImpl east_dict_collect_factory(EastType **tp, size_t ntp);

#endif

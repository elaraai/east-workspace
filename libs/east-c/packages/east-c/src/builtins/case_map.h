/*
 * A String in upper or lower case. Private to east-c.
 */
#ifndef EAST_CASE_MAP_H
#define EAST_CASE_MAP_H

#include "east/values.h"

#include <stdbool.h>

/* `text` in the other case, as JavaScript's toUpperCase and toLowerCase give
 * it: Unicode's full mapping, so one letter may become three. NULL, with the
 * error posted, when memory cannot be had. */
EastValue *east_string_map_case(const EastValue *text, bool lower);

#endif /* EAST_CASE_MAP_H */

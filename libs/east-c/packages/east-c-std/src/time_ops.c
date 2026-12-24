/*
 * Time platform functions for East.
 *
 * Provides time-related operations for East programs running in C.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include <east/values.h>
#include <east/eval_result.h>
#include <east/compat.h>
#include <errno.h>
#include <time.h>
#ifndef _WIN32
#include <unistd.h>
#endif
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

#include "tzfile.h"

static EvalResult time_now(EastValue **args, size_t num_args, EastType **input_types,
                           size_t num_input_types, EastType *output_type)
{
    (void)args;
    (void)num_args;

    return east_std_ok(east_integer(east_realtime_millis()));
}

/* Sleeps `millis` milliseconds, however many: nothing is multiplied past
 * what it fits, and the sleep is made in pieces each call can take. */
static void sleep_millis(int64_t millis)
{
#ifdef _WIN32
    while (millis > 0) {
        DWORD piece = millis > 0x7FFFFFFF ? 0x7FFFFFFF : (DWORD)millis;
        Sleep(piece);
        millis -= piece;
    }
#else
    struct timespec left = {(time_t)(millis / 1000), (long)(millis % 1000) * 1000000L};
    while (nanosleep(&left, &left) != 0 && errno == EINTR) {}
#endif
}

static EvalResult time_sleep(EastValue **args, size_t num_args, EastType **input_types,
                             size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    int64_t millis = args[0]->data.integer;

    if (millis > 0) sleep_millis(millis);
    return eval_ok(east_null());
}

/* The refusal the Node platform gives for a name Intl does not know. */
static EvalResult invalid_zone(const EastValue *zone)
{
    char *shown = east_error_message(zone->data.string.data, zone->data.string.len);
    EvalResult r = east_std_errorf(
        "Invalid IANA timezone: \"%s\". Use a valid IANA timezone name such as "
        "\"Australia/Sydney\", \"America/New_York\", or \"Europe/London\". See "
        "https://en.wikipedia.org/wiki/List_of_tz_database_time_zones for the full list.",
        shown ? shown : "");
    free(shown);
    return r;
}

/* Two digits at `p` as a number up to `max`, or -1. */
static int two_digits(const char *p, int max)
{
    if (p[0] < '0' || p[0] > '9' || p[1] < '0' || p[1] > '9') return -1;
    int v = (p[0] - '0') * 10 + (p[1] - '0');
    return v <= max ? v : -1;
}

/* A zone given as its offset, as Intl takes one: a sign (U+2212, a minus
 * sign, too), two digits of hours, and two of minutes, with or without a
 * colon before them. False when `zone` is none. */
static bool offset_zone(const char *zone, size_t len, int64_t *out_minutes)
{
    size_t sign = len > 0 && (zone[0] == '+' || zone[0] == '-')     ? 1
                  : len > 2 && memcmp(zone, "\xE2\x88\x92", 3) == 0 ? 3
                                                                    : 0;
    if (sign == 0) return false;
    const char *digits = zone + sign;
    size_t n = len - sign;
    if (n != 2 && n != 4 && !(n == 5 && digits[2] == ':')) return false;
    int hours = two_digits(digits, 23);
    int minutes = n == 2 ? 0 : two_digits(digits + n - 2, 59);
    if (hours < 0 || minutes < 0) return false;
    int64_t offset = (int64_t)hours * 60 + minutes;
    *out_minutes = zone[0] == '+' ? offset : -offset;
    return true;
}

static EvalResult time_get_timezone_offset(EastValue **args, size_t num_args,
                                           EastType **input_types, size_t num_input_types,
                                           EastType *output_type)
{
    (void)num_args;
    int64_t epoch_ms = args[0]->data.datetime;
    /* The second the instant is in, before 1970 too. */
    int64_t epoch_sec = epoch_ms / 1000 - (epoch_ms % 1000 < 0 ? 1 : 0);
    const EastValue *zone = args[1];

    int64_t minutes = 0;
    if (offset_zone(zone->data.string.data, zone->data.string.len, &minutes))
        return east_std_ok(east_integer(minutes));
    /* A name no IANA zone has — a path, or one that climbs out of the tz tree
     * — never reaches the lookup, and one the database has no zone for is
     * refused as Intl refuses it. */
    const char *name = zone->data.string.data;
    if (!east_tzfile_name_ok(name, zone->data.string.len)) return invalid_zone(zone);
    switch (east_tzfile_offset_minutes(name, epoch_sec, &minutes)) {
    case 0:
        return east_std_ok(east_integer(minutes));
    case EAST_TZFILE_NO_DATABASE: {
        const char *base = getenv("TZDIR");
        return east_std_errorf("Failed to get timezone offset for \"%s\": no time zone database "
                               "at %s",
                               name, base && *base ? base : "/usr/share/zoneinfo");
    }
    case EAST_TZFILE_NO_MEMORY:
        return eval_error("out of memory");
    default:
        return invalid_zone(zone);
    }
}

void east_std_register_time(PlatformRegistry *reg)
{
    EastType *integer[] = {&east_integer_type};
    EastType *instant_zone[] = {&east_datetime_type, &east_string_type};
    east_std_add(reg, "time_now", time_now, false, NULL, 0, &east_integer_type);
    east_std_add(reg, "time_sleep", time_sleep, true, integer, 1, &east_null_type);
    east_std_add(reg, "time_get_timezone_offset", time_get_timezone_offset, false, instant_zone, 2,
                 &east_integer_type);
}

/*
 * Console I/O platform functions for East.
 *
 * Provides console output operations for East programs running in C. Each
 * message is written at its length, as the Node platform writes it, NULs
 * included.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include <east/values.h>
#include <east/eval_result.h>
#include <stdio.h>

/* Writes the String `message`, then `end` (or nothing), and flushes. */
static EvalResult console_put(FILE *out, EastValue *message, const char *end)
{
    fwrite(message->data.string.data, 1, message->data.string.len, out);
    if (end) fputs(end, out);
    fflush(out);
    return eval_ok(east_null());
}

static EvalResult console_log(EastValue **args, size_t num_args, EastType **input_types,
                              size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    return console_put(stdout, args[0], "\n");
}

static EvalResult console_error(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    return console_put(stderr, args[0], "\n");
}

static EvalResult console_write(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    return console_put(stdout, args[0], NULL);
}

void east_std_register_console(PlatformRegistry *reg)
{
    EastType *str[] = {&east_string_type};
    east_std_add(reg, "console_log", console_log, false, str, 1, &east_null_type);
    east_std_add(reg, "console_error", console_error, false, str, 1, &east_null_type);
    east_std_add(reg, "console_write", console_write, false, str, 1, &east_null_type);
}

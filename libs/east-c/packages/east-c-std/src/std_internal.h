/*
 * What every east-c-std module shares: registration with a signature, text
 * from outside decoded as the Node platform decodes it, and the results a
 * platform function hands back.
 */
#ifndef EAST_STD_INTERNAL_H
#define EAST_STD_INTERNAL_H

#include <east/compat.h> /* EAST_PRINTF_FMT */
#include <east/eval_result.h>
#include <east/platform.h>
#include <east/types.h>
#include <east/values.h>

#include <stdbool.h>
#include <stddef.h>

/* Registers `fn` under `name` with the signature the Node platform declares
 * for it: `num_inputs` argument types and the output type. The compile checks
 * every call of it against the signature, once, before the program runs —
 * so an implementation reads its arguments as those types. A signature that
 * cannot be built (a type constructor that found no memory gave NULL) leaves
 * the function unregistered rather than registered unchecked. */
void east_std_add(PlatformRegistry *reg, const char *name, PlatformFn fn, bool is_async,
                  EastType *const *inputs, size_t num_inputs, EastType *output);

/* `Option<T>`, as the Node platform's OptionType(T): the variant
 * `none: Null | some: T`. NULL when `t` is NULL or memory cannot be had. */
EastType *east_std_option_type(EastType *t);

/* Bytes from outside the program — a response body, a file's contents, an
 * environment value, a directory entry's name — as an East String, decoded
 * as the Node platform decodes UTF-8 (TextDecoder, Buffer.toString): each
 * maximal ill-formed subsequence becomes one U+FFFD, so the String is valid
 * UTF-8 whatever the bytes were. Valid UTF-8 is copied as it is after one
 * scan. With `strip_bom` a leading byte order mark is dropped, as a fetch
 * response's text() drops it. NULL when memory cannot be had. */
EastValue *east_std_text(const char *bytes, size_t len, bool strip_bom);

/* Bytes decoded as Latin-1 — each byte the code point of its value — as an
 * East String: how the Node platform's fetch reads a response header. NULL
 * when memory cannot be had. */
EastValue *east_std_latin1(const char *bytes, size_t len);

/* How many seconds without a byte either way end a fetch, as they end Node's:
 * 300, but for a test that will not wait as long. */
extern long east_std_fetch_idle_seconds;

/* An error result holding `fmt` formatted. */
EvalResult east_std_errorf(const char *fmt, ...) EAST_PRINTF_FMT(1, 2);

/* `v` as the result, or an out-of-memory error when a constructor that
 * found no memory gave NULL: the evaluator would take a NULL result for
 * Null. */
EvalResult east_std_ok(EastValue *v);

/* The String `v` as the C text a system call takes, or NULL when it holds a
 * NUL: C text ends there, so a path of "keep\0.tmp" would name `keep`. Every
 * path, and every other String handed on as C text, is taken through this. */
const char *east_std_c_text(const EastValue *v);

/* Whether a call's arguments are `n` Strings. The registry holds no
 * signature for a generic function, so the compile checks none of its calls:
 * fs_open_beast, json_next, json_value and csv_next check theirs with this
 * before they read them. */
bool east_std_strings(EastValue *const *args, size_t num_args, size_t n);

#endif /* EAST_STD_INTERNAL_H */

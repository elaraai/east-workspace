/*
 * JavaScript's regular expressions over PCRE2 (regex_js.c). Private to east-c.
 */
#ifndef EAST_REGEX_JS_H
#define EAST_REGEX_JS_H

#include <stdbool.h>
#include <stddef.h>

typedef struct EastRegex EastRegex;

/* The pattern and flags as `new RegExp(pattern, flags)` takes them; NULL, the
 * reason posted, for what it refuses or what cannot be had here. `groups` is
 * whether what the groups caught will be asked for: a pattern that need not
 * keep them is matched faster. */
EastRegex *east_regex_take(const char *pattern, size_t len, const char *flags, size_t flags_len,
                           bool groups);

/* Every regex taken is given back, by the thread that took it, before the call
 * it was taken for ends: the thread keeps it, for the next call that asks. */
void east_regex_give_back(EastRegex *re);

typedef enum { EAST_REGEX_NONE, EAST_REGEX_FOUND, EAST_REGEX_FAILED } EastRegexResult;

/* The first match in the `len` bytes of `text` that starts at `from` or after
 * it, from *start to *end. FAILED, the reason posted, when there is no telling:
 * a limit met, text that is not UTF-8, no memory. The text is checked to be
 * UTF-8 once, so a caller that goes on through one text pays for it once. */
EastRegexResult east_regex_match(EastRegex *re, const char *text, size_t len, size_t from,
                                 size_t *start, size_t *end);

/* What group `group` caught in the last match; false for one that took no part
 * in it, or no such group. */
bool east_regex_group(const EastRegex *re, size_t group, size_t *start, size_t *end);

/* The groups the pattern has, and whether any has a name. */
size_t east_regex_group_count(const EastRegex *re);
bool east_regex_has_names(const EastRegex *re);

/* What the group of that name caught in the last match; false as above. */
bool east_regex_named(const EastRegex *re, const char *name, size_t len, size_t *start,
                      size_t *end);

#endif /* EAST_REGEX_JS_H */

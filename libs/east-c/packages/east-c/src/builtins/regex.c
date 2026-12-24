/*
 * The regular expression builtins: RegexContains, RegexIndexOf, RegexReplace.
 * What a pattern means is regex_js.c's.
 */
#include "../text_buf.h"
#include "../utf8.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/values.h"
#include "regex_js.h"

#include <stdio.h>
#include <string.h>

/* The regex of a call's pattern and flags, its second and third arguments. */
static EastRegex *call_regex(EastValue **args, bool groups)
{
    return east_regex_take(args[1]->data.string.data, args[1]->data.string.len,
                           args[2]->data.string.data, args[2]->data.string.len, groups);
}

/* The first match in a call's text: its place when `start` is not NULL. */
static EastRegexResult first_match(EastValue **args, size_t *start)
{
    EastRegex *re = call_regex(args, false);
    if (!re) return EAST_REGEX_FAILED;
    size_t end;
    EastRegexResult found =
        east_regex_match(re, args[0]->data.string.data, args[0]->data.string.len, 0, start, &end);
    east_regex_give_back(re);
    return found;
}

/* RegexContains(text, pattern, flags): JavaScript's regex.test(text) */
static EastValue *regex_contains(EastValue **args, size_t n)
{
    (void)n;
    size_t start;
    EastRegexResult found = first_match(args, &start);
    return found == EAST_REGEX_FAILED ? NULL : east_boolean(found == EAST_REGEX_FOUND);
}

/* RegexIndexOf(text, pattern, flags): the code points before the first match,
 * -1 when there is none */
static EastValue *regex_index_of(EastValue **args, size_t n)
{
    (void)n;
    size_t start;
    EastRegexResult found = first_match(args, &start);
    if (found == EAST_REGEX_FAILED) return NULL;
    if (found == EAST_REGEX_NONE) return east_integer(-1);
    return east_integer(
        (int64_t)utf8_byte_to_cp(args[0]->data.string.data, args[0]->data.string.len, start));
}

/* Posts `what`, the character at text[i] in place of its %s. */
static EastValue *refuse_replacement(const char *what, const char *text, size_t i, size_t len)
{
    const unsigned char *u = (const unsigned char *)text;
    int bytes = (int)utf8_char_len_in(u + i, u + len);
    char at[8];
    bool escaped = text[i] == '"' || text[i] == '\\'; /* as JSON.stringify quotes it */
    snprintf(at, sizeof at, "%s%.*s", escaped ? "\\" : "", bytes, text + i);
    char *msg = east_strfmt("invalid regex replacement string: %s%s", what, at);
    east_builtin_error(msg ? msg : "invalid regex replacement string");
    east_free(msg);
    return NULL;
}

/* Whether a replacement is one East takes: `$$`, `$1` and on, `$<name>`, and no
 * other `$`. False with what is wrong posted. *groups is whether it asks for
 * what a group caught. */
static bool replacement_holds(const char *text, size_t len, bool *groups)
{
    *groups = false;
    for (size_t i = 0; i < len; i++) {
        if (text[i] != '$') continue;
        if (++i >= len) {
            east_builtin_error("invalid regex replacement string: unescaped $ at end of string");
            return false;
        }
        if (text[i] == '$') continue;
        *groups = true;
        if (text[i] >= '1' && text[i] <= '9') continue;
        if (text[i] != '<') {
            refuse_replacement("unescaped $ at $", text, i, len);
            return false;
        }
        size_t name = ++i;
        for (; i < len && text[i] != '>'; i++) {
            char c = text[i];
            if ((c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                c == '_')
                continue;
            const unsigned char *u = (const unsigned char *)text;
            char *msg = east_strfmt("invalid regex replacement string: invalid character "
                                    "\"%s%.*s\" in group name in $<...>",
                                    c == '"' || c == '\\' ? "\\" : "",
                                    (int)utf8_char_len_in(u + i, u + len), text + i);
            east_builtin_error(msg ? msg : "invalid regex replacement string");
            east_free(msg);
            return false;
        }
        if (i >= len) {
            east_builtin_error(
                "invalid regex replacement string: unterminated group name in $<...>");
            return false;
        }
        if (i == name) {
            east_builtin_error("invalid regex replacement string: empty group name in $<>");
            return false;
        }
    }
    return true;
}

/* Appends the replacement for the last match in `text`, as JavaScript's
 * GetSubstitution reads one: `$12` is group 12 when there are so many, or else
 * group 1 and a 2; a group there is not is the text itself; and `$<` is text
 * in a pattern without names. */
static bool append_replacement(TextBuf *out, const EastRegex *re, const char *text,
                               const char *with, size_t len)
{
    size_t groups = east_regex_group_count(re);
    size_t i = 0;
    while (i < len) {
        const char *dollar = memchr(with + i, '$', len - i);
        size_t plain = dollar ? (size_t)(dollar - with) - i : len - i;
        if (!text_buf_append(out, with + i, plain)) return false;
        i += plain;
        if (i + 1 >= len) break;
        size_t start = 0, end = 0, used = 2;
        bool caught = false;
        if (with[i + 1] == '$') {
            if (!text_buf_append(out, "$", 1)) return false;
        } else if (with[i + 1] == '<') {
            const char *name = with + i + 2;
            const char *close = memchr(name, '>', len - i - 2);
            if (!close || !east_regex_has_names(re)) {
                if (!text_buf_append(out, "$<", 2)) return false;
            } else {
                caught = east_regex_named(re, name, (size_t)(close - name), &start, &end);
                used = (size_t)(close - with) + 1 - i;
            }
        } else {
            size_t group = (size_t)(with[i + 1] - '0');
            char next = i + 2 < len ? with[i + 2] : '\0';
            if (next >= '0' && next <= '9' && group * 10 + (size_t)(next - '0') <= groups) {
                group = group * 10 + (size_t)(next - '0');
                used = 3;
            }
            if (group > groups) {
                if (!text_buf_append(out, with + i, used)) return false;
            } else {
                caught = east_regex_group(re, group, &start, &end);
            }
        }
        if (caught && !text_buf_append(out, text + start, end - start)) return false;
        i += used;
    }
    return true;
}

/* RegexReplace(text, pattern, flags, replacement): JavaScript's
 * text.replaceAll(regex, replacement) */
static EastValue *regex_replace(EastValue **args, size_t n)
{
    (void)n;
    const char *text = args[0]->data.string.data;
    size_t len = args[0]->data.string.len;
    const char *with = args[3]->data.string.data;
    size_t with_len = args[3]->data.string.len;
    bool groups;
    if (!replacement_holds(with, with_len, &groups)) return NULL;
    EastRegex *re = call_regex(args, groups);
    if (!re) return NULL;

    /* A match that cannot be told or text that cannot grow fails the whole: a
     * text replaced only up to there is never given. */
    TextBuf out = {0};
    size_t done = 0; /* the text copied or replaced so far */
    size_t from = 0;
    bool ok = true;
    EastRegexResult found = EAST_REGEX_NONE;
    while (ok && from <= len) {
        size_t start, end;
        found = east_regex_match(re, text, len, from, &start, &end);
        if (found != EAST_REGEX_FOUND) break;
        ok = text_buf_append(&out, text + done, start - done) &&
             append_replacement(&out, re, text, with, with_len);
        done = end;
        from = end;
        if (end == start) /* the next is looked for a character on */
            from += end < len ? utf8_char_len_in((const unsigned char *)text + end,
                                                 (const unsigned char *)text + len)
                              : 1;
    }
    east_regex_give_back(re);
    ok = ok && text_buf_append(&out, text + done, len - done);
    EastValue *result = NULL;
    if (found != EAST_REGEX_FAILED) {
        result = ok ? east_string_len(out.data, out.len) : NULL;
        if (!result) east_builtin_error("out of memory");
    }
    text_buf_free(&out);
    return result;
}

static BuiltinImpl regex_contains_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return regex_contains;
}
static BuiltinImpl regex_index_of_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return regex_index_of;
}
static BuiltinImpl regex_replace_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return regex_replace;
}

void east_register_regex_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "RegexContains", regex_contains_factory);
    builtin_registry_register(reg, "RegexIndexOf", regex_index_of_factory);
    builtin_registry_register(reg, "RegexReplace", regex_replace_factory);
}

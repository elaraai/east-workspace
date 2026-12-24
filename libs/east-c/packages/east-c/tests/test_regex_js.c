/*
 * JavaScript's regular expressions over PCRE2 (#2108).
 *
 * What a pattern means is held to JavaScript's answers on every runtime by the
 * exported suite (libs/east/test/regex.spec.ts). This gate holds what that
 * suite does not reach:
 *
 *   - what JavaScript refuses is refused, in V8's words, and so are its flags;
 *   - what cannot be written for PCRE2 is refused with the reason, never
 *     answered by another rule;
 *   - a character is a code point: an emoji is one, half of one is none, and
 *     two halves side by side, in a class each too, are the one they make;
 *   - a pattern a thread keeps answers as when it was made, whatever others
 *     were asked in between: more than are kept, one too long to keep, the same
 *     with other flags, one refused; and on threads that end;
 *   - patterns built to grow are given up, and nothing is read past a pattern
 *     or a text that is not terminated;
 *   - replacing goes through its text once, however many matches there are.
 */
#include <east/arena.h>
#include <east/builtins.h>
#include <east/checked.h>
#include <east/compat.h>
#include <east/east.h>
#include <east/values.h>

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

static BuiltinRegistry *g_reg;

/* text.replaceAll(pattern, with): the text it gives, or "error: " and what it
 * posted. The caller frees it. */
static char *replace_len(const char *pattern, size_t len, const char *flags, const char *text,
                         const char *with)
{
    EastValue *args[4] = {east_string(text), east_string_len(pattern, len), east_string(flags),
                          east_string(with)};
    BuiltinImpl impl = builtin_registry_get(g_reg, "RegexReplace", NULL, 0);
    EastValue *r = impl(args, 4);
    char *error = r ? NULL : east_builtin_get_error();
    char *out = r ? east_strfmt("%.*s", (int)r->data.string.len, r->data.string.data)
                  : east_strfmt("error: %s", error ? error : "(none)");
    free(error);
    east_value_release(r);
    for (int i = 0; i < 4; i++)
        east_value_release(args[i]);
    return out;
}

static void gives(const char *pattern, const char *flags, const char *text, const char *with,
                  const char *want)
{
    char *got = replace_len(pattern, strlen(pattern), flags, text, with);
    CHECK(got && strcmp(got, want) == 0, "/%.60s/%s over \"%.40s\"\n  got  %.300s\n  want %.300s",
          pattern, flags, text, got ? got : "(no memory)", want);
    east_free(got);
}

static void refuses(const char *pattern, const char *flags, const char *why)
{
    char *want = east_strfmt("error: Invalid regular expression: /%s/%s: %s", pattern, flags, why);
    if (want) gives(pattern, flags, "", "", want);
    east_free(want);
}

static void test_refusals(void)
{
    static const struct {
        const char *pattern, *flags, *why;
    } bad[] = {
        {"(", "", "Unterminated group"},
        {"a)", "", "Unmatched ')'"},
        {"[a", "i", "Unterminated character class"},
        {"[\\", "", "\\ at end of pattern"},
        {"a\\", "", "\\ at end of pattern"},
        {"*a", "", "Nothing to repeat"},
        {"a++", "", "Nothing to repeat"},
        {"a|{2}", "", "Nothing to repeat"},
        {"\\b*", "", "Nothing to repeat"},
        {"^?", "", "Nothing to repeat"},
        {"(?<=a)*", "", "Invalid quantifier"},
        {"a{2,1}", "", "numbers out of order in {} quantifier"},
        {"[z-a]", "", "Range out of order in character class"},
        {"(?i)a", "", "Invalid group"},
        {"(?>a)", "", "Invalid group"},
        {"(?#c)a", "", "Invalid group"},
        {"(?ii:a)", "", "Invalid group"},
        {"(*FAIL)", "", "Nothing to repeat"},
        {"(?<1a>x)", "", "Invalid capture group name"},
        {"(?<>x)", "", "Invalid capture group name"},
        {"(?<a", "", "Invalid capture group name"},
        {"(?<a>x)(?<a>y)", "", "Duplicate capture group name"},
        {"(?<a>x)\\k", "", "Invalid named reference"},
        {"(?<a>x)\\k<b>", "", "Invalid named capture referenced"},
        {"\\-", "u", "Invalid escape"},
        {"\\1", "u", "Invalid decimal escape"},
        {"a{", "u", "Incomplete quantifier"},
        {"]", "u", "Lone quantifier brackets"},
        {"\\u{110000}", "u", "Invalid Unicode escape"},
        {"\\p{no such}", "u", "Invalid property name"},
        {"[\\d-z]", "u", "Invalid character class"},
        /* What JavaScript has and PCRE2 has not */
        {"(?<=(a+))b", "",
         "east-c cannot match a group in a lookbehind that repeats or varies in "
         "length"},
        {"(a)(?<=\\1)b", "", "east-c cannot match a reference in a lookbehind"},
        {"(?:(?=(a))?b)*\\1", "",
         "east-c cannot match a group in a lookahead that a repeat may "
         "pass over"},
        {"(?<=a*)b", "", "length of lookbehind assertion is not limited"},
        {"(a){70000}", "", "a repeat of so many is too large"},
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        /* A group is kept only for a reference or a replacement that asks */
        char *want = east_strfmt("error: Invalid regular expression: /%s/%s: %s", bad[i].pattern,
                                 bad[i].flags, bad[i].why);
        if (want) gives(bad[i].pattern, bad[i].flags, "", "$1", want);
        east_free(want);
    }
    gives("a", "gg", "", "", "error: Invalid flags supplied to RegExp constructor 'gg'");
    gives("a", "x", "", "", "error: Invalid flags supplied to RegExp constructor 'x'");
    gives("a", "v", "", "", "error: Invalid regular expression: east-c has no `v` flag");
    char *got = replace_len("\xC3", 1, "", "a", "b");
    CHECK(got && strstr(got, "the pattern is not valid UTF-8"), "half a letter: %s",
          got ? got : "");
    east_free(got);

    /* Nesting, and repeats in repeats that would double at each level */
    char deep[2048];
    memset(deep, '(', 1000);
    memset(deep + 1000, ')', 1000);
    deep[2000] = '\0';
    refuses(deep, "", "the groups are nested too deeply");
    size_t n = 0;
    for (int i = 0; i < 40; i++)
        east_buf_appendf(deep, sizeof deep, &n, "(?:");
    east_buf_appendf(deep, sizeof deep, &n, "a*");
    for (int i = 0; i < 40; i++)
        east_buf_appendf(deep, sizeof deep, &n, ")+");
    refuses(deep, "", "the pattern is too large");

    /* A character quoted in a refusal is whole */
    gives("a", "", "a", "$\xC3\xA9",
          "error: invalid regex replacement string: unescaped $ at $\xC3\xA9");
    gives("a", "", "a", "$<\xC3\xA9>",
          "error: invalid regex replacement string: invalid character \"\xC3\xA9\" in group name "
          "in $<...>");
}

static void test_characters(void)
{
    const char *smile = "\xF0\x9F\x98\x80";
    gives("^.$", "", smile, "one", "one");
    gives(".", "", "\xF0\x9F\x98\x80\xF0\x9F\x98\x81", "x", "xx");
    gives("^\\S$", "", smile, "one", "one");
    gives("^[^a]$", "i", smile, "one", "one");
    gives("(?:)", "", smile, "-", "-\xF0\x9F\x98\x80-");
    /* A half alone is in no text, and two are their character */
    gives("\\ud83d", "", smile, "x", smile);
    gives("[\\ude00a]", "", "a\xF0\x9F\x98\x80", "x", "x\xF0\x9F\x98\x80");
    gives("\\ud83d\\ude00", "", smile, "x", "x");
    gives("[\\ud83d\\ude00]", "", smile, "x", "x");
    gives("[\\ud800-\\udbff][\\udc00-\\udfff]", "", "a\xF0\x9F\x98\x80z", "x", "axz");
    gives("\\ud83d[\\ude00-\\ude4f]", "", "\xF0\x9F\x98\x80\xF0\x9F\x9A\x80", "x",
          "x\xF0\x9F\x9A\x80");
    gives("(?:\\ud83c[\\udde6-\\uddff]){2}", "", "\xF0\x9F\x87\xB3\xF0\x9F\x87\xBF!", "flag",
          "flag!");
    gives("[\\ud83d][\\ude00]+", "", "\xF0\x9F\x98\x80\xF0\x9F\x98\x80", "x", "xx");
    gives("\\ud83d\\ude00", "u", smile, "x", "x");
    gives("\\u{1f600}|\\p{Lu}|\\p{Script=Greek}|\\P{Any}", "u",
          "a\xF0\x9F\x98\x80"
          "B\xCF\x89",
          "x", "axxx");
    gives("\\p{Letter}", "u", "1a", "x", "1x");
    gives("(?i:a)B(?-i:c)", "", "ABc Abc", "x", "x Abc");
    gives("(?<n>a)|(?<n>b)", "", "ab", "<$<n>>", "<a><b>");
    gives("a", "y", "aaba", "x", "xxba");
    /* What is repeated no times asks nothing of the text, and catches nothing */
    gives("(?:x|(?=2)y){0}", "", "a", "-", "-a-");
    gives("(x|((?=2))y){0}a\\1\\2", "", "ba", "[$1|$2]", "b[|]");
    gives("(?<n>a|(?=2)b){0}\\k<n>c", "", "c", "[$<n>]", "[]");
    /* Counts past what PCRE2 takes */
    gives("^a{0,70000}$", "", "aaa", "x", "x");
    gives("^a{70000,}$", "", "aaa", "x", "aaa");
}

/* The patterns a thread is asked, each with its answer, over and over in an
 * order that puts more between two of the same than are kept. */
static int ask_many(void)
{
    int wrong = 0;
    char longer[4100];
    memset(longer, 'a', 4096);
    memcpy(longer + 4096, "|b", 3);
    for (int round = 0; round < 40; round++) {
        for (int i = 0; i < 12; i++) {
            char pattern[32], want[32];
            snprintf(pattern, sizeof pattern, "(%c)(x|\\1)?", 'a' + i);
            snprintf(want, sizeof want, "[%c|%c]z", 'a' + i, 'a' + i);
            char text[4] = {(char)('a' + i), (char)('a' + i), 'z', '\0'};
            char *got = replace_len(pattern, strlen(pattern), "", text, "[$1|$2]");
            if (!got || strcmp(got, want) != 0) wrong++;
            east_free(got);
        }
        /* One too long to keep, one refused, and one by two sets of flags */
        char *got = replace_len(longer, 4098, "", "ab", "x");
        if (!got || strcmp(got, "ax") != 0) wrong++;
        east_free(got);
        got = replace_len("(", 1, "", "ab", "x");
        if (!got || !strstr(got, "Unterminated group")) wrong++;
        east_free(got);
        got = replace_len("AB", 2, round % 2 ? "i" : "", "ab", "x");
        if (!got || strcmp(got, round % 2 ? "x" : "ab") != 0) wrong++;
        east_free(got);
    }
    return wrong;
}

static EAST_THREAD_ENTRY ask_on_thread(void *arg)
{
    *(int *)arg = ask_many();
    return EAST_THREAD_DONE;
}

/* A thread at a time, as the library asks (east.h): each keeps patterns of its
 * own, and leaves nothing of them when it ends. */
static void test_kept(void)
{
    CHECK(ask_many() == 0, "a kept pattern answers as when it was made");
    for (int i = 0; i < 3; i++) {
        EastThread thread;
        int wrong = -1;
        bool started = east_thread_start(&thread, ask_on_thread, &wrong);
        if (started) east_thread_join(thread);
        CHECK(started && wrong == 0, "thread %d: %d wrong", i, wrong);
    }
    CHECK(ask_many() == 0, "and still does after the threads have ended");
}

/* Milliseconds of processor time to replace every `a` of `n` */
static double replace_ms(size_t n)
{
    char *text = malloc(2 * n + 1);
    if (!text) return -1;
    for (size_t i = 0; i < n; i++)
        memcpy(text + 2 * i, "a,", 2);
    text[2 * n] = '\0';
    clock_t start = clock();
    char *got = replace_len("a", 1, "", text, "b");
    double ms = (double)(clock() - start) * 1000.0 / CLOCKS_PER_SEC;
    CHECK(got && strlen(got) == 2 * n && strchr(got, 'a') == NULL, "%zu matches replaced", n);
    east_free(got);
    free(text);
    return ms;
}

/* 320,000 matches: the text was once checked to be UTF-8 from each match to its
 * end, and these took over a minute where now they take a fraction of a second. */
static void test_replacing_is_linear(void)
{
    double ms = replace_ms(320000);
    CHECK(ms >= 0 && ms < 10000, "320,000 matches took %.0f ms", ms);
}

int main(void)
{
    g_reg = builtin_registry_new();
    if (!g_reg) return 1;
    east_register_all_builtins(g_reg);
    test_refusals();
    test_characters();
    test_kept();
    test_replacing_is_linear();
    builtin_registry_free(g_reg);
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("regex gate: all checks passed\n");
    return 0;
}

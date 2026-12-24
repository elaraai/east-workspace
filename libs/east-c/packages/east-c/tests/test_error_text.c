/*
 * An error's message goes whole through the hands that carry it as C text, a
 * NUL in it and all (eval_result.h), and reaches the runner protocol's result
 * file as the String it was. The exported suite javascript_rules.spec.ts holds
 * the same of a program that raises and catches one.
 */
#include <east/builtins.h>
#include <east/compat.h>
#include <east/eval_result.h>
#include <east/serialization.h>
#include <east/type_of_type.h>
#include <east/unit.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            failures++;                                                                            \
            printf("FAIL %s:%d: ", __FILE__, __LINE__);                                            \
            printf(__VA_ARGS__);                                                                   \
            printf("\n");                                                                          \
        }                                                                                          \
    } while (0)

typedef struct {
    const char *text;
    size_t len;
} Text;

#define TEXT(literal) {literal, sizeof(literal) - 1}

static const Text TEXTS[] = {
    TEXT(""),        TEXT("plain"),      TEXT("a\0b"),       TEXT("\0"),
    TEXT("\0\0a\0"), TEXT("\xC3\xA9\0"), TEXT("\xC3\x80\0"), TEXT("\xF0\x9F\x98\x80\0x"),
};
#define TEXT_COUNT (sizeof TEXTS / sizeof TEXTS[0])

static bool says(const EastValue *v, const Text *t)
{
    return v && v->kind == EAST_VAL_STRING && v->data.string.len == t->len &&
           memcmp(v->data.string.data, t->text, t->len) == 0;
}

/* A message made of a text, posted, taken and carried, is the text again. */
static void check_carried(const Text *t, size_t i)
{
    char *message = east_error_message(t->text, t->len);
    CHECK(message, "text %zu: no message", i);
    if (!message) return;
    east_builtin_error(message);
    char *posted = east_builtin_get_error();
    EvalResult r = eval_error(posted);
    EastValue *said = r.error_message ? east_error_string(r.error_message) : NULL;
    CHECK(says(said, t), "text %zu is another once it has been carried", i);
    if (said) east_value_release(said);
    eval_result_free(&r);
    free(posted);
    free(message);
}

/* A unit's result file, decoded: NULL when it is not read or does not decode. */
static EastValue *read_result(const char *path)
{
    static uint8_t bytes[4096];
    FILE *file = fopen(path, "rb");
    if (!file) return NULL;
    size_t len = fread(bytes, 1, sizeof bytes, file);
    fclose(file);
    return east_beast2_decode_full(bytes, len, east_unit_result_type());
}

/* What a unit's result file says of an outcome with that message, which is the
 * field `at` of what the outcome holds. */
static void check_result_file(const Text *t, size_t i, EastUnitOutcome outcome, size_t at)
{
    static const char path[] = "test_error_text.beast2";
    char *message = east_error_message(t->text, t->len);
    EastUnitResult result = {
        .outcome = outcome, .job = 3, .refusal = "$external", .message = message};
    bool written = message && east_unit_write_result(path, &result);
    CHECK(written, "text %zu: the result is not written", i);
    free(message);
    if (!written) return;
    EastValue *back = read_result(path);
    remove(path);
    CHECK(back, "text %zu: the result does not decode", i);
    if (!back) return;
    EastValue *held = east_struct_get_field_idx(back, 0)->data.variant.value;
    CHECK(says(east_struct_get_field_idx(held, at), t), "text %zu is another in a unit's result",
          i);
    east_value_release(back);
}

/* A value printed for a message is whole in it. */
static void check_printed(const Text *t, size_t i)
{
    EastValue *v = east_string_len(t->text, t->len);
    size_t len = 0;
    char *exact = east_print_value_len(v, &east_string_type, &len);
    char *shown = east_print_value(v, &east_string_type);
    EastValue *said = shown ? east_error_string(shown) : NULL;
    CHECK(exact && says(said, &(Text){exact, len}), "text %zu is cut when printed", i);
    if (said) east_value_release(said);
    free(shown);
    free(exact);
    if (v) east_value_release(v);
}

int main(void)
{
    east_type_of_type_init();
    for (size_t i = 0; i < TEXT_COUNT; i++) {
        check_carried(&TEXTS[i], i);
        check_result_file(&TEXTS[i], i, EAST_UNIT_FAILED, 0);
        check_result_file(&TEXTS[i], i, EAST_UNIT_CONFLICT, 1);
        check_result_file(&TEXTS[i], i, EAST_UNIT_REFUSED, 1);
        check_printed(&TEXTS[i], i);
    }
    if (failures > 0) {
        printf("error text gate: %d failed\n", failures);
        return 1;
    }
    printf("error text gate: all checks passed\n");
    return 0;
}

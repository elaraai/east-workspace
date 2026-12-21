/*
 * JSON decode-error gate.
 *
 * east_json_decode_with_error says why a document is refused, and quotes the
 * object it found. That object is as long as the document makes it, and a
 * field's name as long as its type or the document makes it, so a message is
 * allocated to the length of what it says. Two were once written into buffers
 * sized for less: the refusal of an unexpected field in a Dict entry counted
 * the field's name and not the entry it quotes, so any entry past about 87
 * bytes wrote past the end of the buffer; and the refusal of a Struct with a
 * field missing counted the object and not the field's name.
 *
 * Each refusal here is held to its message, whole, with a name or an object
 * of several hundred bytes in it. Run under ASan (run_leak_check.sh's
 * build-asan config): it is what holds each to no write out of bounds.
 */
#include <east/east.h>

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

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

/* A formatted text, allocated to its length. */
static char *text(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    char *out = malloc((size_t)n + 1);
    va_start(ap, fmt);
    vsnprintf(out, (size_t)n + 1, fmt, ap);
    va_end(ap);
    return out;
}

/* `count` of one character. */
static char *run_of(char c, size_t count)
{
    char *out = malloc(count + 1);
    memset(out, c, count);
    out[count] = '\0';
    return out;
}

/* `json` is refused as `type`, in exactly the words `reason`, at `path` (NULL
 * at the root). Takes `json` and `reason` over. */
static void refused(char *json, EastType *type, char *reason, const char *path, const char *what)
{
    char *type_text = east_print_type(type);
    char *want =
        path ? text("Error occurred because %s at %s (line 1, col 1) while parsing value of type "
                    "\"%s\"",
                    reason, path, type_text ? type_text : "?")
             : text("Error occurred because %s (line 1, col 1) while parsing value of type \"%s\"",
                    reason, type_text ? type_text : "?");
    char *err = NULL;
    EastValue *value = east_json_decode_with_error(json, type, &err);
    CHECK(value == NULL && err && strcmp(err, want) == 0, "%s is refused saying\n  %s\ngot\n  %s",
          what, want, err ? err : "(no message)");
    if (value) east_value_release(value);
    free(err);
    free(want);
    free(type_text);
    free(reason);
    free(json);
}

int main(void)
{
    char *longer = run_of('a', 300);

    /* A Dict entry with a field it has no place for: the message quotes the
     * entry, however long its key */
    EastType *dict = east_dict_type(&east_string_type, &east_integer_type);
    refused(text("[{\"key\":\"%s\",\"value\":\"1\",\"extra\":true}]", longer), dict,
            text("unexpected field \"extra\" in Dict entry, got "
                 "{\"key\":\"%s\",\"value\":\"1\",\"extra\":true}",
                 longer),
            "[0]", "a Dict entry with an unexpected field");
    refused(text("[{\"key\":\"%s\"}]", longer), dict,
            text("expected object with key and value for Dict entry, got {\"key\":\"%s\"}", longer),
            "[0]", "a Dict entry with no value");
    east_type_release(dict);

    /* A Struct the document gives no field of: the message names the first it
     * lacks, however long the type made its name */
    const char *long_name[1] = {longer};
    EastType *integer[1] = {&east_integer_type};
    EastType *named = east_struct_type(long_name, integer, 1);
    refused(text("{}"), named, text("missing field \"%s\" in Struct, got {}", longer), NULL,
            "a Struct with a field missing");
    east_type_release(named);

    /* A Struct with a field its type has no place for */
    const char *a[1] = {"a"};
    EastType *one = east_struct_type(a, integer, 1);
    refused(text("{\"a\":\"1\",\"zzz\":\"%s\"}", longer), one,
            text("unexpected field \"zzz\" in Struct, got {\"a\":\"1\",\"zzz\":\"%s\"}", longer),
            NULL, "a Struct with an unexpected field");
    east_type_release(one);

    /* A Variant of a case its type has not */
    EastType *null_case[1] = {&east_null_type};
    EastType *variant = east_variant_type(a, null_case, 1);
    refused(
        text("{\"type\":\"%s\",\"value\":null}", longer), variant,
        text("unknown variant type \"%s\", got {\"type\":\"%s\",\"value\":null}", longer, longer),
        NULL, "a Variant of an unknown case");
    east_type_release(variant);

    free(longer);
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("json decode-error gate: all checks passed\n");
    return 0;
}

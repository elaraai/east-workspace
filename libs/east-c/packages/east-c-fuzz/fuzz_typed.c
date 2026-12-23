/*
 * libFuzzer target: the input is a type line (at most 1024 bytes), a newline,
 * then a payload decoded as that type.
 *
 * The type line is read as East text of a type value (east_type_type), which
 * east_type_from_value turns into the type, a recursive type included; a line
 * that is no type value is read by east_parse_type, the reader of the CLI's
 * --type.
 *
 *   FUZZ_MODE 0  East text   east_parse_value_len
 *   FUZZ_MODE 1  JSON        east_json_decode_with_error
 *   FUZZ_MODE 2  CSV         east_csv_decode_len_with_error (default config)
 *   FUZZ_MODE 3  beast2      east_beast2_decode (headerless), then
 *                            east_beast2_decode_full (with its header)
 *   FUZZ_MODE 4  beast v1    east_beast_decode
 */
#include <east/east.h>
#include <east/type_of_type.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size)
{
    const uint8_t *nl = memchr(data, '\n', size);
    if (!nl) return 0;
    size_t type_len = (size_t)(nl - data);
    if (type_len == 0 || type_len > 1024) return 0;
    char type_text[1025];
    memcpy(type_text, data, type_len);
    type_text[type_len] = '\0';
    if (strlen(type_text) != type_len) return 0; /* a NUL inside the type line */

    east_type_of_type_init();
    char *err = NULL;
    EastValue *type_value =
        east_type_type ? east_parse_value_len(type_text, type_len, east_type_type, &err) : NULL;
    EastType *type = type_value ? east_type_from_value(type_value) : NULL;
    if (type_value) east_value_release(type_value);
    free(err);
    err = NULL;
    if (!type) type = east_parse_type(type_text);
    if (!type) {
        east_type_registry_clear();
        return 0;
    }
    const uint8_t *payload = nl + 1;
    size_t len = size - type_len - 1;
    EastValue *v = NULL;

#if FUZZ_MODE == 0
    v = east_parse_value_len((const char *)payload, len, type, &err);
#elif FUZZ_MODE == 1
    char *text = malloc(len + 1);
    if (text) {
        memcpy(text, payload, len);
        text[len] = '\0';
        v = east_json_decode_with_error(text, type, &err);
        free(text);
    }
#elif FUZZ_MODE == 2
    v = east_csv_decode_len_with_error((const char *)payload, len, type, NULL, &err);
#elif FUZZ_MODE == 3
    v = east_beast2_decode(payload, len, type);
    if (v) east_value_release(v);
    v = east_beast2_decode_full(payload, len, type);
#else
    v = east_beast_decode(payload, len, type);
#endif

    if (v) east_value_release(v);
    free(err);
    east_type_release(type);
    east_type_registry_clear();
    return 0;
}

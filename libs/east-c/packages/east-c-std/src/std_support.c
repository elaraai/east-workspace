/*
 * What every east-c-std module shares — see std_internal.h.
 */
#include "std_internal.h"

#include <east/arena.h>
#include <east/checked.h>

#include <stdarg.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

void east_std_add(PlatformRegistry *reg, const char *name, PlatformFn fn, bool is_async,
                  EastType *const *inputs, size_t num_inputs, EastType *output)
{
    if (!output) return;
    for (size_t i = 0; i < num_inputs; i++)
        if (!inputs[i]) return;
    platform_registry_add_typed(reg, name, fn, is_async, (EastType **)inputs, num_inputs, output);
}

EastType *east_std_option_type(EastType *t)
{
    const char *names[2] = {"none", "some"};
    EastType *types[2] = {&east_null_type, t};
    return t ? east_variant_type(names, types, 2) : NULL;
}

EastValue *east_std_text(const char *bytes, size_t len, bool strip_bom)
{
    if (strip_bom && len >= 3 && memcmp(bytes, "\xEF\xBB\xBF", 3) == 0) {
        bytes += 3;
        len -= 3;
    }
    return east_string_decode_utf8(bytes, len);
}

EastValue *east_std_latin1(const char *bytes, size_t len)
{
    const uint8_t *s = (const uint8_t *)bytes;
    size_t high = 0;
    for (size_t i = 0; i < len; i++)
        high += s[i] >> 7;
    if (high == 0) return east_string_len(bytes, len);
    size_t out_len;
    if (!east_size_add(len, high, &out_len)) return NULL;
    char *out = east_alloc(out_len);
    if (!out) return NULL;
    size_t at = 0;
    for (size_t i = 0; i < len; i++) {
        if (s[i] < 0x80) {
            out[at++] = (char)s[i];
        } else {
            out[at++] = (char)(0xC0 | (s[i] >> 6));
            out[at++] = (char)(0x80 | (s[i] & 0x3F));
        }
    }
    EastValue *v = east_string_len(out, at);
    east_free(out);
    return v;
}

EvalResult east_std_errorf(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    char *msg = east_vstrfmt(fmt, ap);
    va_end(ap);
    EvalResult r = eval_error(msg ? msg : "out of memory");
    east_free(msg);
    return r;
}

EvalResult east_std_ok(EastValue *v)
{
    return v ? eval_ok(v) : eval_error("out of memory");
}

const char *east_std_c_text(const EastValue *v)
{
    const char *text = v->data.string.data;
    size_t len = v->data.string.len;
    return len > 0 && memchr(text, '\0', len) ? NULL : text;
}

bool east_std_strings(EastValue *const *args, size_t num_args, size_t n)
{
    if (num_args != n || (n > 0 && !args)) return false;
    for (size_t i = 0; i < n; i++)
        if (!args[i] || args[i]->kind != EAST_VAL_STRING) return false;
    return true;
}

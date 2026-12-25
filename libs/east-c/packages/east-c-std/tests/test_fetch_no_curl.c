/*
 * Fetch gate, on a machine whose libcurl does not open (Linux).
 *
 * CTest runs it with LD_LIBRARY_PATH naming a folder whose libcurl.so.4 is an
 * empty file, which the loader takes before the system's and cannot open. So
 * that this starts at all holds that nothing links libcurl, and it holds:
 *
 *   - each of the four functions fails with what to install, at every call;
 *   - what is refused before a request is made is refused in the same words.
 */
#include <east/east.h>
#include <east/type_of_type.h>
#include <east_std/east_std.h>

#include "../src/std_internal.h"

#include <stdio.h>
#include <string.h>

static int failures = 0;
static PlatformRegistry *g_platform;

/* Calls `name` with `args`, which it releases, and holds its refusal to `says`. */
static void refused(const char *name, EastValue **args, size_t num_args, const char *says)
{
    PlatformFunction *pf = platform_registry_lookup(g_platform, name);
    EvalResult r = pf->fn(args, num_args, pf->input_types, num_args, pf->output_type);
    for (size_t i = 0; i < num_args; i++)
        east_value_release(args[i]);
    if (r.status != EVAL_ERROR || !r.error_message || !strstr(r.error_message, says)) {
        fprintf(stderr, "FAIL %s: expected an error holding \"%s\", got status %d: %s\n", name,
                says, (int)r.status, r.error_message ? r.error_message : "");
        failures++;
    }
    if (r.status == EVAL_OK && r.value) east_value_release(r.value);
    eval_result_free(&r);
}

/* A FetchRequestConfig: GET `url`, no headers and no body. */
static EastValue *config(const char *url)
{
    EastType *type = platform_registry_lookup(g_platform, "fetch_request")->input_types[0];
    static const char *names[4] = {"url", "method", "headers", "body"};
    EastValue *fields[4] = {
        east_string(url), east_variant_new("GET", east_null(), type->data.struct_.fields[1].type),
        east_dict_new(&east_string_type, &east_string_type),
        east_variant_new("none", east_null(), type->data.struct_.fields[3].type)};
    return east_struct_new_owned(names, fields, 4, type);
}

int main(void)
{
    east_type_of_type_init();
    g_platform = platform_registry_new();
    east_std_register_all(g_platform);

    static const char url[] = "http://127.0.0.1:1/x";
    static const char install[] = "apt install libcurl4 ca-certificates";
    for (int call = 0; call < 2; call++) {
        refused("fetch_get", (EastValue *[]){east_string(url)}, 1, install);
        refused("fetch_get_bytes", (EastValue *[]){east_string(url)}, 1, install);
        refused("fetch_post", (EastValue *[]){east_string(url), east_string("x")}, 2, install);
        refused("fetch_request", (EastValue *[]){config(url)}, 1, install);
    }
    refused("fetch_get", (EastValue *[]){east_string(url)}, 1, "Failed to fetch http://127.0.0.1");
    refused("fetch_get", (EastValue *[]){east_string("ftp://127.0.0.1/x")}, 1,
            "only http and https URLs are fetched, not ftp");

    platform_registry_release(g_platform);
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_fetch_no_curl: OK\n");
    return 0;
}

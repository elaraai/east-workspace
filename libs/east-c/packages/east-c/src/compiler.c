#include "east/compiler.h"
#include "east/type_of_type.h"
#include "east/arena.h"
#include "east/checked.h"
#include "east/gc.h"
#include "east/serialization.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* Thread-local source map for loc_id resolution at error time */
static __thread const EastSourceMap *g_current_source_map = NULL;

/* Thread-local generic platform type parameters for the currently executing call */
static _Thread_local EastType **g_platform_type_params = NULL;
static _Thread_local size_t g_platform_num_type_params = 0;

EastType **east_platform_current_type_params(size_t *count_out)
{
    if (count_out) *count_out = g_platform_num_type_params;
    return g_platform_type_params;
}

/* ------------------------------------------------------------------ */
/*  Per-function profiler                                               */
/* ------------------------------------------------------------------ */

typedef struct {
    size_t entry;      /* index into g_prof_entries, SIZE_MAX for an entry
                          that could not be made (its time still counts
                          against the frame below) */
    uint64_t t_enter;  /* CLOCK_MONOTONIC nanoseconds at entry */
    uint64_t child_ns; /* time spent in functions called from here */
} ProfFrame;

static _Thread_local bool g_prof_on = false;
static _Thread_local EastProfileEntry *g_prof_entries = NULL;
static _Thread_local size_t g_prof_len = 0, g_prof_cap = 0;
/* Open-addressing index: key pointer -> entry index + 1 (0 = empty). */
static _Thread_local size_t *g_prof_index = NULL;
static _Thread_local size_t g_prof_mask = 0;
static _Thread_local ProfFrame *g_prof_stack = NULL;
static _Thread_local size_t g_prof_depth = 0, g_prof_stack_cap = 0;
/* Entries the stack had no room for: their exits pop nothing. */
static _Thread_local size_t g_prof_unstacked = 0;
/* The profiler's copies of the platform functions' names, each a platform
 * entry's key, with the hash the IR carries for it. */
typedef struct {
    size_t hash;
    char *name;
} ProfPlatform;
static _Thread_local ProfPlatform *g_prof_platforms = NULL;
static _Thread_local size_t g_prof_platforms_len = 0, g_prof_platforms_cap = 0;
/* The profiler's copies of the lazily read collections' labels, each a
 * collection's entry's key. */
static _Thread_local char **g_prof_paged = NULL;
static _Thread_local size_t g_prof_paged_len = 0, g_prof_paged_cap = 0;
/* The node whose read the pager's decodes serve, by its loc_id: set by the
 * evaluator around each read of a paged value, 0 outside one. */
static _Thread_local int64_t g_prof_read_loc = 0;
/* What a collection no runner named is called. */
#define PROF_PAGED_UNNAMED "paged collection"
/* What an entry times: a function's body, a platform function, or a
 * collection's decodes. */
typedef enum { PROF_FUNCTION, PROF_PLATFORM, PROF_PAGED } ProfKind;
/* When the profiler was armed, and the report printed while it runs: every
 * g_prof_interval_ns, the next one due at g_prof_next_ns (0 when none is). */
static _Thread_local uint64_t g_prof_started_ns = 0;
static _Thread_local uint64_t g_prof_interval_ns = 0, g_prof_next_ns = 0;

static uint64_t prof_now(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static inline size_t prof_hash(const void *p)
{
    uint64_t x = (uint64_t)(uintptr_t)p;
    x ^= x >> 33;
    x *= 0xff51afd7ed558ccdull;
    x ^= x >> 33;
    return (size_t)x;
}

static void prof_index_insert(const void *key, size_t entry)
{
    size_t i = prof_hash(key) & g_prof_mask;
    while (g_prof_index[i])
        i = (i + 1) & g_prof_mask;
    g_prof_index[i] = entry + 1;
}

/* "file:line:column" of a loc_id resolved through `map`, malloc'd, or NULL
 * when the map cannot place it. Resolved once, when the entry is made: the
 * map need not outlive the function that carries it. */
static char *prof_site(const EastSourceMap *map, int64_t loc_id)
{
    size_t count = 0;
    const EastLocation *locs = east_source_map_resolve(map, loc_id, &count);
    if (!locs || count == 0 || !locs[0].filename) return NULL;
    int len = snprintf(NULL, 0, "%s:%lld:%lld", locs[0].filename, (long long)locs[0].line,
                       (long long)locs[0].column);
    char *site = len < 0 ? NULL : malloc((size_t)len + 1);
    if (site)
        snprintf(site, (size_t)len + 1, "%s:%lld:%lld", locs[0].filename, (long long)locs[0].line,
                 (long long)locs[0].column);
    return site;
}

/* The entry for a key, made on first sight: a function's body, its site
 * resolved through `map`, a platform function's interned name, or a
 * collection's key. SIZE_MAX on allocation failure. */
static size_t prof_entry_for(const void *key, const char *name, ProfKind kind, int64_t loc_id,
                             const EastSourceMap *map)
{
    if (g_prof_index) {
        size_t i = prof_hash(key) & g_prof_mask;
        while (g_prof_index[i]) {
            size_t e = g_prof_index[i] - 1;
            if (g_prof_entries[e].key == key) return e;
            i = (i + 1) & g_prof_mask;
        }
    }
    if (g_prof_len == g_prof_cap) {
        /* The index is rebuilt at twice the entry capacity (load <= 1/2).
         * Both blocks are had before either is changed, so a failure leaves
         * the entries, the index and its mask as they were, and consistent. */
        size_t cap = g_prof_cap ? g_prof_cap : 32;
        size_t slots, bytes;
        if (!east_size_mul(cap, 2, &cap) || !east_size_mul(cap, 2, &slots) ||
            !east_size_mul(cap, sizeof(EastProfileEntry), &bytes))
            return SIZE_MAX;
        size_t *index = calloc(slots, sizeof(size_t));
        if (!index) return SIZE_MAX;
        EastProfileEntry *grown = realloc(g_prof_entries, bytes);
        if (!grown) {
            free(index);
            return SIZE_MAX;
        }
        g_prof_entries = grown;
        g_prof_cap = cap;
        free(g_prof_index);
        g_prof_index = index;
        g_prof_mask = slots - 1;
        for (size_t e = 0; e < g_prof_len; e++)
            prof_index_insert(g_prof_entries[e].key, e);
    }
    size_t e = g_prof_len++;
    g_prof_entries[e] = (EastProfileEntry){
        .key = key,
        /* A platform function's or a collection's name is the profiler's own
         * copy, its key's. */
        .name = kind != PROF_FUNCTION ? name
                : name                ? strdup(name)
                                      : NULL,
        .platform = kind == PROF_PLATFORM,
        .paged = kind == PROF_PAGED,
        .loc_id = loc_id,
        .call_loc_id = 0,
        .site = prof_site(map, loc_id),
        .call_site = NULL,
        .calls = 0,
        .total_ns = 0,
        .self_ns = 0,
        .bridged = false,
        .convert_in_ns = 0,
        .convert_out_ns = 0,
        .crossings = 0,
    };
    prof_index_insert(key, e);
    return e;
}

static void prof_interval_due(uint64_t now);

/* A call begins: its entry, the first call's site resolved through the map
 * current at the call, and a frame on the stack. */
static void prof_push(const void *key, const char *name, ProfKind kind, int64_t loc_id,
                      const EastSourceMap *map, int64_t call_loc_id)
{
    size_t e = prof_entry_for(key, name, kind, loc_id, map);
    if (e != SIZE_MAX && !g_prof_entries[e].call_loc_id && call_loc_id > 0) {
        g_prof_entries[e].call_loc_id = call_loc_id;
        g_prof_entries[e].call_site = prof_site(g_current_source_map, call_loc_id);
    }
    if (g_prof_depth == g_prof_stack_cap) {
        size_t cap = g_prof_stack_cap ? g_prof_stack_cap * 2 : 64;
        ProfFrame *grown = realloc(g_prof_stack, cap * sizeof(ProfFrame));
        if (!grown) {
            g_prof_unstacked++;
            return;
        }
        g_prof_stack = grown;
        g_prof_stack_cap = cap;
    }
    uint64_t now = prof_now();
    g_prof_stack[g_prof_depth++] = (ProfFrame){.entry = e, .t_enter = now, .child_ns = 0};
    if (g_prof_next_ns) prof_interval_due(now);
}

static inline void prof_enter(const IRNode *body, const char *name, int64_t loc_id,
                              const EastSourceMap *map, int64_t call_loc_id)
{
    if (g_prof_on) prof_push(body, name, PROF_FUNCTION, loc_id, map, call_loc_id);
}

/* A platform function's key: the profiler's copy of its name, made on first
 * sight. NULL on allocation failure. */
static const char *prof_platform_key(const char *name, size_t hash)
{
    for (size_t i = 0; i < g_prof_platforms_len; i++)
        if (g_prof_platforms[i].hash == hash && strcmp(g_prof_platforms[i].name, name) == 0)
            return g_prof_platforms[i].name;
    if (g_prof_platforms_len == g_prof_platforms_cap) {
        size_t cap = g_prof_platforms_cap ? g_prof_platforms_cap * 2 : 16;
        ProfPlatform *grown = realloc(g_prof_platforms, cap * sizeof(ProfPlatform));
        if (!grown) return NULL;
        g_prof_platforms = grown;
        g_prof_platforms_cap = cap;
    }
    char *copy = strdup(name);
    if (!copy) return NULL;
    g_prof_platforms[g_prof_platforms_len++] = (ProfPlatform){.hash = hash, .name = copy};
    return copy;
}

/* A platform call begins: one entry per platform function, placed by the
 * first Platform node that called it. */
static void prof_enter_platform(const IRNode *node)
{
    const char *key = prof_platform_key(node->data.platform.name, node->data.platform.name_hash);
    /* Without a key it still takes a frame, so its exit pops its own. */
    prof_push(key ? (const void *)key : (const void *)node, key ? key : node->data.platform.name,
              key ? PROF_PLATFORM : PROF_FUNCTION, 0, NULL, node->loc_id);
}

/* A collection's key: the profiler's copy of its label, made on first sight.
 * NULL on allocation failure. */
static const char *prof_paged_key(const char *label)
{
    for (size_t i = 0; i < g_prof_paged_len; i++)
        if (strcmp(g_prof_paged[i], label) == 0) return g_prof_paged[i];
    if (g_prof_paged_len == g_prof_paged_cap) {
        size_t cap = g_prof_paged_cap ? g_prof_paged_cap * 2 : 8;
        char **grown = realloc(g_prof_paged, cap * sizeof(char *));
        if (!grown) return NULL;
        g_prof_paged = grown;
        g_prof_paged_cap = cap;
    }
    char *copy = strdup(label);
    if (!copy) return NULL;
    g_prof_paged[g_prof_paged_len++] = copy;
    return copy;
}

void east_profile_paged_enter(const char *label)
{
    if (!g_prof_on) return;
    const char *key = prof_paged_key(label ? label : PROF_PAGED_UNNAMED);
    /* Without a key it still takes a frame, so its exit pops its own. */
    prof_push(key ? (const void *)key : (const void *)&g_prof_read_loc,
              key ? key : PROF_PAGED_UNNAMED, PROF_PAGED, 0, NULL, g_prof_read_loc);
}

/* The node a paged read is made by, for the decodes it makes until the
 * caller puts back what this returns. */
static inline int64_t prof_read_at(const IRNode *node)
{
    int64_t outer = g_prof_read_loc;
    g_prof_read_loc = node ? node->loc_id : 0;
    return outer;
}

static inline void prof_exit(void)
{
    if (!g_prof_on) return;
    if (g_prof_unstacked > 0) {
        g_prof_unstacked--;
        return;
    }
    if (g_prof_depth == 0) return;
    ProfFrame *f = &g_prof_stack[--g_prof_depth];
    uint64_t now = prof_now();
    uint64_t elapsed = now - f->t_enter;
    if (f->entry != SIZE_MAX) {
        EastProfileEntry *e = &g_prof_entries[f->entry];
        e->calls++;
        e->total_ns += elapsed;
        e->self_ns += elapsed > f->child_ns ? elapsed - f->child_ns : 0;
    }
    if (g_prof_depth > 0) g_prof_stack[g_prof_depth - 1].child_ns += elapsed;
    if (g_prof_next_ns) prof_interval_due(now);
}

void east_profile_paged_exit(void)
{
    prof_exit();
}

void east_profile_platform_note(const char *name, uint64_t convert_in_ns, uint64_t convert_out_ns,
                                uint64_t crossings)
{
    if (!g_prof_on || !name) return;
    const char *key = prof_platform_key(name, hashmap_hash(name));
    if (!key) return;
    size_t e = prof_entry_for(key, key, PROF_PLATFORM, 0, NULL);
    if (e == SIZE_MAX) return;
    g_prof_entries[e].bridged = true;
    g_prof_entries[e].convert_in_ns += convert_in_ns;
    g_prof_entries[e].convert_out_ns += convert_out_ns;
    g_prof_entries[e].crossings += crossings;
}

uint64_t east_profile_now_ns(void)
{
    return prof_now();
}

/* A loop's back-edge: the report printed while the profiler runs is due here
 * too, so a long loop that calls no function still says how it is going. */
static inline void prof_tick(void)
{
    if (g_prof_on && g_prof_next_ns) prof_interval_due(prof_now());
}

void east_profile_enable(bool on)
{
    g_prof_on = on;
    if (on && !g_prof_started_ns) g_prof_started_ns = prof_now();
}

bool east_profile_enabled(void)
{
    return g_prof_on;
}

static int prof_by_self_desc(const void *a, const void *b)
{
    const EastProfileEntry *x = a, *y = b;
    if (x->self_ns != y->self_ns) return x->self_ns > y->self_ns ? -1 : 1;
    if (x->total_ns != y->total_ns) return x->total_ns > y->total_ns ? -1 : 1;
    return x->calls > y->calls ? -1 : x->calls < y->calls ? 1 : 0;
}

EastProfileEntry *east_profile_report(size_t *count_out)
{
    if (count_out) *count_out = 0;
    if (g_prof_len == 0) return NULL;
    EastProfileEntry *out = malloc(g_prof_len * sizeof(EastProfileEntry));
    if (!out) return NULL;
    memcpy(out, g_prof_entries, g_prof_len * sizeof(EastProfileEntry));
    /* The calls under way, innermost first: each counts as a call with its
     * time so far, its self time what it has not spent in the frame above
     * it or in the calls it finished. */
    uint64_t now = prof_now(), above = 0;
    for (size_t i = g_prof_depth; i-- > 0;) {
        const ProfFrame *f = &g_prof_stack[i];
        uint64_t elapsed = now - f->t_enter;
        if (f->entry != SIZE_MAX) {
            EastProfileEntry *e = &out[f->entry];
            uint64_t spent = f->child_ns + above;
            e->calls++;
            e->total_ns += elapsed;
            e->self_ns += elapsed > spent ? elapsed - spent : 0;
        }
        above = elapsed;
    }
    qsort(out, g_prof_len, sizeof(EastProfileEntry), prof_by_self_desc);
    if (count_out) *count_out = g_prof_len;
    return out;
}

void east_profile_reset(void)
{
    for (size_t e = 0; e < g_prof_len; e++) {
        if (!g_prof_entries[e].platform && !g_prof_entries[e].paged)
            free((char *)g_prof_entries[e].name);
        free((char *)g_prof_entries[e].site);
        free((char *)g_prof_entries[e].call_site);
    }
    for (size_t i = 0; i < g_prof_platforms_len; i++)
        free(g_prof_platforms[i].name);
    for (size_t i = 0; i < g_prof_paged_len; i++)
        free(g_prof_paged[i]);
    free(g_prof_entries);
    free(g_prof_index);
    free(g_prof_stack);
    free(g_prof_platforms);
    free(g_prof_paged);
    g_prof_entries = NULL;
    g_prof_index = NULL;
    g_prof_stack = NULL;
    g_prof_platforms = NULL;
    g_prof_paged = NULL;
    g_prof_len = g_prof_cap = 0;
    g_prof_mask = 0;
    g_prof_depth = g_prof_stack_cap = 0;
    g_prof_unstacked = 0;
    g_prof_platforms_len = g_prof_platforms_cap = 0;
    g_prof_paged_len = g_prof_paged_cap = 0;
    g_prof_started_ns = 0;
    g_prof_interval_ns = g_prof_next_ns = 0;
}

/* The report shows this many entries; the rest are counted in its heading. */
#define PROF_SHOWN 20

void east_profile_print(FILE *out)
{
    size_t n = 0;
    EastProfileEntry *entries = east_profile_report(&n);
    const char *top = n > PROF_SHOWN ? "top 20 of " : "";
    const char *plural = n == 1 ? "" : "s";
    if (g_prof_depth > 0) {
        double ran = g_prof_started_ns ? (double)(prof_now() - g_prof_started_ns) / 1e9 : 0.0;
        fprintf(out, "\nProfile after %.1f s, still running (self time, %s%zu function%s):\n", ran,
                top, n, plural);
    } else {
        fprintf(out, "\nProfile (self time, %s%zu function%s):\n", top, n, plural);
    }
    size_t shown = n > PROF_SHOWN ? PROF_SHOWN : n;
    for (size_t i = 0; i < shown; i++) {
        const EastProfileEntry *e = &entries[i];
        /* A function is placed by its definition and, when it differs, the
         * first call that reached it — the builder stamps a helper it inlines
         * at a call site with the caller's location, so the call site is what
         * tells the helpers apart. A platform function has only its call, and
         * a collection's decodes the first read that made them. */
        const char *defined = e->platform ? "platform function"
                              : e->paged  ? "segment decodes"
                              : e->site   ? e->site
                                          : "-";
        bool called = e->call_site &&
                      (e->platform || e->paged || !e->site || strcmp(e->site, e->call_site) != 0);
        fprintf(out, "  %-16s %10llu calls %9.3f s self %9.3f s total  %s%s%s\n",
                e->name ? e->name : "<anon>", (unsigned long long)e->calls,
                (double)e->self_ns / 1e9, (double)e->total_ns / 1e9, defined,
                !called    ? ""
                : e->paged ? "  read at "
                           : "  called at ",
                called ? e->call_site : "");
        /* What a host-run platform function spent on its bridge, under its
         * line: the conversions either way, and the element crossings its
         * body made — what tells a bridge-bound function from a slow one. */
        if (e->bridged)
            fprintf(out,
                    "  %-16s %9.3f s converting arguments %9.3f s converting results %12llu "
                    "element crossings\n",
                    "  bridge", (double)e->convert_in_ns / 1e9, (double)e->convert_out_ns / 1e9,
                    (unsigned long long)e->crossings);
    }
    free(entries);
    fflush(out);
}

/* The report printed while the profiler runs, when one is due. */
static void prof_interval_due(uint64_t now)
{
    if (now < g_prof_next_ns) return;
    east_profile_print(stderr);
    g_prof_next_ns = prof_now() + g_prof_interval_ns;
}

bool east_profile_start(bool on)
{
    const char *env = getenv(EAST_PROFILE_ENV);
    if (!on && !(env && env[0] && strcmp(env, "0") != 0)) return false;
    east_profile_reset();
    east_profile_enable(true);
    const char *interval = getenv(EAST_PROFILE_INTERVAL_ENV);
    if (interval && interval[0]) {
        char *end = NULL;
        /* "0.5" is half a second under any LC_NUMERIC. */
        double seconds = east_strtod_c(interval, &end);
        /* Up to about 30 years, so the nanoseconds fit; NaN fails the test. */
        if (end == interval || *end != '\0' || !(seconds > 0 && seconds < 1e9)) {
            fprintf(stderr,
                    "Warning: %s takes a number of seconds greater than 0, not %s — the profile is "
                    "printed when the work ends\n",
                    EAST_PROFILE_INTERVAL_ENV, interval);
        } else {
            g_prof_interval_ns = (uint64_t)(seconds * 1e9);
            if (g_prof_interval_ns == 0) g_prof_interval_ns = 1;
            g_prof_next_ns = g_prof_started_ns + g_prof_interval_ns;
        }
    }
    return true;
}

void east_profile_finish(FILE *out)
{
    if (!g_prof_started_ns) return;
    east_profile_enable(false);
    east_profile_print(out);
    east_profile_reset();
}

static char *check_ir(IRNode *node, PlatformRegistry *platform, BuiltinRegistry *builtins);
static char *format_error(const char *fmt, ...) EAST_PRINTF_FMT(1, 2);

/* Lazy IR compilation: convert source_ir EastValue → IRNode body on first
 * use, checked as a compile checks it (check_ir) — a closure decoded from data
 * is compiled here, and nowhere else. NULL once compiled; else why it cannot
 * run (malloc'd), and the function stays uncompiled. */
static char *east_compile_lazy(EastCompiledFn *fn)
{
    if (fn->ir || !fn->source_ir) return NULL;
    IRNode *ir_node = east_ir_from_value(fn->source_ir);
    if (!ir_node) {
        char *why = east_builtin_get_error();
        return why ? why : strdup("the function's IR does not convert to a program");
    }
    char *err = NULL;
    if (ir_node->kind != IR_FUNCTION && ir_node->kind != IR_ASYNC_FUNCTION) {
        err = format_error("the function's IR is no Function node");
    } else {
        /* Its errors name nodes through the map the closure resolves by. */
        const EastSourceMap *outer_map = g_current_source_map;
        if (fn->source_map) g_current_source_map = fn->source_map;
        err = check_ir(ir_node, fn->platform, fn->builtins);
        g_current_source_map = outer_map;
    }
    if (!err) {
        fn->ir = ir_node->data.function.body;
        ir_node_retain(fn->ir);
        if (!fn->scope) {
            fn->scope = ir_node->data.function.scope;
            ir_scope_retain(fn->scope);
        }
        if (!fn->name && ir_node->data.function.name)
            fn->name = strdup(ir_node->data.function.name);
        if (!fn->loc_id) fn->loc_id = ir_node->loc_id;
    }
    ir_node_release(ir_node);
    return err;
}

/* ------------------------------------------------------------------ */
/*  Convenience constructors for EvalResult                            */
/* ------------------------------------------------------------------ */

EvalResult eval_ok(EastValue *value)
{
    return (EvalResult){
        .status = EVAL_OK,
        .value = value,
        .label = NULL,
        .error_message = NULL,
        .locations = NULL,
        .num_locations = 0,
    };
}

EvalResult eval_error(const char *msg)
{
    return (EvalResult){
        .status = EVAL_ERROR,
        .value = NULL,
        .label = NULL,
        .error_message = msg ? strdup(msg) : NULL,
        .locations = NULL,
        .num_locations = 0,
    };
}

char *east_error_message(const char *text, size_t len)
{
    size_t nuls = 0;
    for (size_t i = 0; i < len; i++)
        nuls += text[i] == '\0';
    size_t size;
    if (!east_size_add(len, nuls, &size) || !east_size_add(size, 1, &size)) return NULL;
    char *message = malloc(size);
    if (!message) return NULL;
    char *out = message;
    for (size_t i = 0; i < len; i++) {
        if (text[i] != '\0') {
            *out++ = text[i];
            continue;
        }
        *out++ = '\xC0';
        *out++ = '\x80';
    }
    *out = '\0';
    return message;
}

EastValue *east_error_string(const char *message)
{
    size_t len = strlen(message);
    size_t nuls = 0;
    for (const char *p = message; (p = strstr(p, "\xC0\x80")) != NULL; p += 2)
        nuls++;
    EastValue *text = east_string_len(nuls > 0 ? NULL : message, len - nuls);
    if (!text || nuls == 0) return text;
    char *out = text->data.string.data;
    for (const char *p = message; *p;) {
        bool nul = p[0] == '\xC0' && p[1] == '\x80';
        *out++ = nul ? '\0' : *p;
        p += nul ? 2 : 1;
    }
    return text;
}

/* Resolve loc_id and append to an EvalResult's location stack */
static void eval_result_add_loc_id(EvalResult *r, int64_t loc_id)
{
    if (!r || r->status != EVAL_ERROR || loc_id <= 0) return;
    size_t count = 0;
    const EastLocation *locs = east_source_map_resolve(g_current_source_map, loc_id, &count);
    if (!locs || count == 0) return;
    size_t old = r->num_locations;
    size_t total = old + count;
    EastLocation *combined = realloc(r->locations, total * sizeof(EastLocation));
    if (!combined) return;
    for (size_t i = 0; i < count; i++) {
        combined[old + i].filename = locs[i].filename ? strdup(locs[i].filename) : NULL;
        combined[old + i].line = locs[i].line;
        combined[old + i].column = locs[i].column;
    }
    r->locations = combined;
    r->num_locations = total;
}

/* Render a loc_id for an error message that carries no location stack of its
 * own, writing "file:line:column" into buf. A loc_id means nothing to the
 * developer reading it, so an id the source map cannot place is described
 * rather than printed. Returns buf, for use as a "%s" argument. */
static const char *describe_loc_id(int64_t loc_id, char *buf, size_t buf_size)
{
    size_t count = 0;
    const EastLocation *locs =
        loc_id > 0 ? east_source_map_resolve(g_current_source_map, loc_id, &count) : NULL;
    if (locs && count > 0 && locs[0].filename) {
        snprintf(buf, buf_size, "%s:%lld:%lld", locs[0].filename, (long long)locs[0].line,
                 (long long)locs[0].column);
    } else {
        snprintf(buf, buf_size, "an unknown location");
    }
    return buf;
}

/* Create an error result with location from an IR node.
 * Takes ownership of msg (caller must not free). */
static EvalResult eval_error_at_owned(char *msg, IRNode *node)
{
    EvalResult r = {
        .status = EVAL_ERROR,
        .value = NULL,
        .label = NULL,
        .error_message = msg,
        .locations = NULL,
        .num_locations = 0,
    };
    if (node) eval_result_add_loc_id(&r, node->loc_id);
    return r;
}

static EvalResult eval_error_at(IRNode *node, const char *msg);

/* What an evaluation that cannot get memory for a frame or a value fails
 * with. */
#define EVAL_NO_MEMORY "out of memory"

/* `r`, or the failure in its place when memory was refused on the way to it:
 * a value made then may be short of what could not be held (arena.h). An error
 * stands as it is, and takes the refusal with it. */
static EvalResult held_whole(EvalResult r, IRNode *node)
{
    if (!east_memory_take_refusal() || r.status == EVAL_ERROR) return r;
    east_value_release(r.value);
    eval_result_free(&r);
    return eval_error_at(node, EVAL_NO_MEMORY);
}

/* Convenience wrapper for callers with a const char* message and an IRNode in
 * scope. Use this instead of `eval_error(msg)` so runtime errors carry the
 * IR node's source location. */
static EvalResult eval_error_at(IRNode *node, const char *msg)
{
    return eval_error_at_owned(msg ? strdup(msg) : NULL, node);
}

void eval_result_free(EvalResult *result)
{
    if (!result) return;
    if (result->label) {
        free(result->label);
        result->label = NULL;
    }
    if (result->error_message) {
        free(result->error_message);
        result->error_message = NULL;
    }
    if (result->locations) {
        for (size_t i = 0; i < result->num_locations; i++)
            free(result->locations[i].filename);
        free(result->locations);
        result->locations = NULL;
        result->num_locations = 0;
    }
}

/* ------------------------------------------------------------------ */
/*  Internal helpers                                                   */
/* ------------------------------------------------------------------ */

static bool labels_match(const char *a, const char *b)
{
    if (!a && !b) return true;
    if (!a || !b) return false;
    return strcmp(a, b) == 0;
}

static bool is_truthy(EastValue *v)
{
    if (!v) return false;
    if (v->kind == EAST_VAL_BOOLEAN) return v->data.boolean;
    if (v->kind == EAST_VAL_NULL) return false;
    return true;
}

/* ------------------------------------------------------------------ */
/*  Frames only what they bind holds (#1002, #1010)                     */
/* ------------------------------------------------------------------ */

/* A closure shares the frame it was made in (IR_FUNCTION), so one bound in
 * that frame — `const f = $.const(East.function(...))`, the Let linkImports
 * embeds an imported function under, or a struct, array, dict or ref the
 * frame binds with a closure inside — holds the frame that holds it.
 * Reference counting never frees that cycle. The cycle collector does (gc.c,
 * #1010), but only at a collection, and only while the cycle is young: until
 * then a merge binding the function it calls would keep each fold's
 * arguments, and a pass whose inner loop collected while the pass ran would
 * leave its cycle to a full collection.
 *
 * So when the evaluator lets go of a frame something else still holds, it
 * asks whether everything holding it is bound in it — a closure, or a value
 * with one inside, directly or through frames nothing but those closures hold
 * (the Block a build's hoisted constants sit in) — and if so unbinds those
 * frames: the values, the closures, the frames between and the frame itself
 * go at once, as they would with no closure in them. The check walks only
 * values whose type can hold a function, and a bounded number of them, so it
 * costs a pass that binds plain data nothing; past its bound, or for a
 * closure held from anywhere else — returned, stored outside the frame — the
 * frame stays, and the cycle collector reclaims it once nothing outside the
 * cycle holds it. */

/* A frame or value the check has reached, and the references to it from
 * inside what it has reached. A value `reaches` when it is a closure over a
 * reached frame or holds one; one that does not is kept only so it is not
 * walked twice. */
typedef struct {
    void *node;
    int refs;
    bool reaches;
} FrameHolder;

/* Past this many frames, or values, the check gives up and the frame stays
 * for the cycle collector: a body binds a handful of closures, the lookups are
 * linear, and a container holding more than are left is refused unwalked — so
 * a pass that binds a large shared one costs a comparison. A value nested
 * deeper than FRAME_REACH_DEPTH gives up the same way. The first
 * FRAME_HOLDERS_INLINE of either live in the list itself, so a check that
 * reaches a handful allocates nothing. */
#define FRAME_HOLDERS_MAX 64
#define FRAME_REACH_DEPTH 16
#define FRAME_HOLDERS_INLINE 8

typedef struct {
    FrameHolder *items; /* `local` until it outgrows it */
    size_t len, cap;
    FrameHolder local[FRAME_HOLDERS_INLINE];
} FrameHolders;

static void holders_init(FrameHolders *h)
{
    h->items = h->local;
    h->len = 0;
    h->cap = FRAME_HOLDERS_INLINE;
}

static void holders_free(FrameHolders *h)
{
    if (h->items != h->local) free(h->items);
}

static size_t holders_find(const FrameHolders *h, const void *node)
{
    for (size_t i = 0; i < h->len; i++)
        if (h->items[i].node == node) return i;
    return SIZE_MAX;
}

static bool holders_add(FrameHolders *h, void *node, bool reaches)
{
    if (h->len == h->cap) {
        if (h->cap >= FRAME_HOLDERS_MAX) return false;
        size_t cap = h->cap * 2;
        FrameHolder *grown = h->items == h->local ? malloc(cap * sizeof(FrameHolder))
                                                  : realloc(h->items, cap * sizeof(FrameHolder));
        if (!grown) return false;
        if (h->items == h->local) memcpy(grown, h->local, h->len * sizeof(FrameHolder));
        h->items = grown;
        h->cap = cap;
    }
    h->items[h->len++] = (FrameHolder){.node = node, .refs = 0, .reaches = reaches};
    return true;
}

/* The compiled function of a closure that holds a frame, else NULL. */
static inline EastCompiledFn *frame_closure(const EastValue *v)
{
    if (!v || v->kind != EAST_VAL_FUNCTION) return NULL;
    EastCompiledFn *fn = v->data.function.compiled;
    return fn && !fn->invoke && fn->captures ? fn : NULL;
}

/* Whether a closure can be inside `v`: a container whose type can hold a
 * function (or a ref, which can hold anything). An untracked value holds
 * neither, and a container stamped with a narrower type than it holds is
 * passed over — which only leaves its frame to the cycle collector. */
static bool may_hold_closure(EastValue *v)
{
    if (!east_value_is_tracked(v)) return false;
    switch (v->kind) {
    case EAST_VAL_ARRAY:
        return east_type_can_cycle(v->data.array.elem_type);
    case EAST_VAL_SET:
        return east_type_can_cycle(v->data.set.elem_type);
    case EAST_VAL_DICT:
        return east_type_can_cycle(v->data.dict.val_type);
    case EAST_VAL_STRUCT:
    case EAST_VAL_VARIANT:
    case EAST_VAL_REF:
        return true; /* tracked only when their type, or payload, can hold one */
    default:
        return false;
    }
}

/* How many values a container holds, and a visit of each. */
static size_t held_count(EastValue *v)
{
    switch (v->kind) {
    case EAST_VAL_ARRAY:
        return v->data.array.len;
    case EAST_VAL_SET:
        return east_set_len(v);
    case EAST_VAL_DICT:
        return 2 * east_dict_len(v);
    case EAST_VAL_STRUCT:
        return v->data.struct_.num_fields;
    case EAST_VAL_VARIANT:
    case EAST_VAL_REF:
        return 1;
    default:
        return 0;
    }
}

static void visit_held(EastValue *v, void (*visit)(EastValue *held, void *ctx), void *ctx)
{
    switch (v->kind) {
    case EAST_VAL_ARRAY:
        for (size_t i = 0; i < v->data.array.len; i++)
            if (v->data.array.items[i]) visit(v->data.array.items[i], ctx);
        break;
    case EAST_VAL_SET:
        east_set_visit(v, visit, ctx);
        break;
    case EAST_VAL_DICT:
        east_dict_visit(v, visit, ctx);
        break;
    case EAST_VAL_STRUCT:
        for (size_t i = 0; i < v->data.struct_.num_fields; i++)
            if (v->data.struct_.field_values[i]) visit(v->data.struct_.field_values[i], ctx);
        break;
    case EAST_VAL_VARIANT:
        if (v->data.variant.value) visit(v->data.variant.value, ctx);
        break;
    case EAST_VAL_REF:
        if (v->data.ref.value) visit(v->data.ref.value, ctx);
        break;
    default:
        break;
    }
}

static void binds_holder(const char *name, void *value, void *ctx)
{
    (void)name;
    if (frame_closure(value) || may_hold_closure(value)) *(bool *)ctx = true;
}

typedef struct {
    FrameHolders *frames, *values;
    bool ok;        /* false once the check gives up */
    unsigned depth; /* containers being walked */
    bool reached;   /* something inside the container being walked reaches */
} FrameReach;

static bool reach_value(FrameReach *r, EastValue *v);

static void reach_held(EastValue *held, void *ctx)
{
    FrameReach *r = ctx;
    if (reach_value(r, held)) r->reached = true;
}

/* A closure reaches when its frames meet a reached frame, and the frames
 * below that point are reached with it. A closure over anything else holds
 * none of them. */
static bool reach_closure(FrameReach *r, EastValue *v, EastCompiledFn *fn)
{
    size_t mark = r->frames->len;
    Environment *e = fn->captures;
    for (; e && holders_find(r->frames, e) == SIZE_MAX; e = e->parent) {
        if (!holders_add(r->frames, e, true)) {
            r->ok = false;
            return false;
        }
    }
    if (!e) r->frames->len = mark;
    if (!holders_add(r->values, v, e != NULL)) {
        r->ok = false;
        return false;
    }
    return e != NULL;
}

/* Whether `v` — bound in a reached frame, or held by a value that is —
 * reaches: a closure over a reached frame, or a container with one inside.
 * Each value walked is kept with the answer, so none is walked twice. */
static bool reach_value(FrameReach *r, EastValue *v)
{
    if (!r->ok || !v) return false;
    EastCompiledFn *fn = frame_closure(v);
    if (!fn && !may_hold_closure(v)) return false;
    size_t i = holders_find(r->values, v);
    if (i != SIZE_MAX) return r->values->items[i].reaches;
    if (fn) return reach_closure(r, v, fn);
    if (r->depth >= FRAME_REACH_DEPTH || held_count(v) > FRAME_HOLDERS_MAX - r->values->len ||
        !holders_add(r->values, v, false)) {
        r->ok = false;
        return false;
    }
    i = r->values->len - 1;
    bool outer = r->reached;
    r->reached = false;
    r->depth++;
    visit_held(v, reach_held, r);
    r->depth--;
    bool reaches = r->reached;
    r->values->items[i].reaches = reaches;
    r->reached = outer;
    return reaches;
}

static void reach_binding(const char *name, void *value, void *ctx)
{
    (void)name;
    reach_value(ctx, value);
}

/* A reference from inside what the check reached, counted against the value
 * it names. */
static void count_held(EastValue *held, void *ctx)
{
    FrameHolders *values = ctx;
    size_t i = holders_find(values, held);
    if (i != SIZE_MAX) values->items[i].refs++;
}

static void count_binding(const char *name, void *value, void *ctx)
{
    (void)name;
    count_held(value, ctx);
}

/* Whether everything holding `frame`, besides the evaluator's reference about
 * to go, is what the frame reaches: every reference to every frame, and to
 * every value that reaches, gathered into `frames` and `values`, comes from
 * inside them. */
static bool frame_orphaned(Environment *frame, FrameHolders *frames, FrameHolders *values)
{
    if (!holders_add(frames, frame, true)) return false;
    FrameReach reach = {.frames = frames, .values = values, .ok = true};
    for (size_t i = 0; i < frames->len && reach.ok; i++)
        env_visit(frames->items[i].node, reach_binding, &reach);
    if (!reach.ok) return false;
    bool reaches = false;
    for (size_t i = 0; i < values->len && !reaches; i++)
        reaches = values->items[i].reaches;
    if (!reaches) return false;

    frames->items[0].refs = 1; /* the evaluator's own */
    for (size_t i = 0; i < frames->len; i++) {
        Environment *f = frames->items[i].node;
        size_t parent = holders_find(frames, f->parent);
        if (parent != SIZE_MAX) frames->items[parent].refs++;
        env_visit(f, count_binding, values);
    }
    for (size_t i = 0; i < values->len; i++) {
        if (!values->items[i].reaches) continue;
        EastValue *v = values->items[i].node;
        EastCompiledFn *fn = frame_closure(v);
        if (!fn) {
            visit_held(v, count_held, values);
            continue;
        }
        size_t captured = holders_find(frames, fn->captures);
        if (captured != SIZE_MAX) frames->items[captured].refs++;
    }
    for (size_t i = 0; i < frames->len; i++)
        if (frames->items[i].refs != ((Environment *)frames->items[i].node)->ref_count)
            return false;
    for (size_t i = 0; i < values->len; i++)
        if (values->items[i].reaches &&
            values->items[i].refs != ((EastValue *)values->items[i].node)->ref_count)
            return false;
    return true;
}

/* Unbinds `frame`, the values it reaches and the frames between when nothing
 * else holds them (frame_orphaned), and otherwise leaves all of it as it was.
 * The evaluator's reference to `frame` stays for it to release. */
static void frame_collect(Environment *frame)
{
    bool binds = false;
    env_visit(frame, binds_holder, &binds);
    if (!binds) return;
    FrameHolders frames, values;
    holders_init(&frames);
    holders_init(&values);
    if (frame_orphaned(frame, &frames, &values)) {
        /* Each frame is held while they are all unbound, so none goes before
         * the last is reset: unbinding releases the values, which release the
         * closures, which release the frames they hold. */
        for (size_t i = 0; i < frames.len; i++)
            env_retain(frames.items[i].node);
        for (size_t i = 0; i < frames.len; i++)
            env_reset(frames.items[i].node);
        for (size_t i = 0; i < frames.len; i++)
            env_release(frames.items[i].node);
    }
    holders_free(&frames);
    holders_free(&values);
}

/* The evaluator letting go of a frame it made: one that only what it binds
 * still holds goes with it (frame_collect). */
static inline void frame_release(Environment *frame)
{
    if (frame && frame->ref_count > 1) frame_collect(frame);
    env_release(frame);
}

/* ------------------------------------------------------------------ */
/*  Resolved bindings (ir_resolve_scopes)                              */
/* ------------------------------------------------------------------ */

/* The frame `hops` parents above `env` when it is the one the resolver
 * annotated — carrying `scope` — and every frame passed on the way is a
 * scoped frame with nothing bound outside its scope. NULL otherwise, and
 * the caller takes the by-name walk, so a mismatched chain (a host-built
 * frame, a name bound from outside) can never produce a wrong binding. */
static inline Environment *resolved_frame(Environment *env, uint32_t hops, const IRScope *scope)
{
    Environment *f = env;
    for (uint32_t h = 0; h < hops; h++) {
        if (!f || !f->scope || f->overflow) return NULL;
        f = f->parent;
    }
    return f && f->scope == scope ? f : NULL;
}

/* Evaluated argument arrays for a call, builtin or platform invocation live
 * on the C stack up to this arity; wider calls take the heap. */
#define EVAL_ARGS_INLINE 8

/* A per-iteration or call frame for `scope`, or a plain frame when the tree
 * was not resolved. */
static inline Environment *frame_for(Environment *parent, IRScope *scope)
{
    return scope ? env_new_scoped(parent, scope) : env_new(parent);
}

/* The frame for the next iteration of a loop: the previous one, reset, when
 * nothing captured it (a closure is the only thing that can, and holds a
 * reference) or only closures in what it binds did (frame_collect), else a
 * fresh one. `*frame` is NULL before the first pass. False when a fresh one
 * cannot be had: `*frame` is then NULL, and the loop fails. */
static inline bool loop_frame(Environment **frame, Environment *parent, IRScope *scope)
{
    if (*frame && (*frame)->ref_count > 1) frame_collect(*frame);
    if (*frame && (*frame)->ref_count == 1) {
        env_reset(*frame);
        return true;
    }
    if (*frame) env_release(*frame);
    *frame = frame_for(parent, scope);
    return *frame != NULL;
}

/* Bind a loop/case/catch variable into the frame: its cell when the frame is
 * scoped, its name otherwise. */
static inline void bind_var(Environment *frame, size_t slot, const char *name, EastValue *value)
{
    if (frame->scope)
        env_bind_slot(frame, slot, value);
    else
        env_set(frame, name, value);
}

/* ------------------------------------------------------------------ */
/*  Lazy paged collections (issue #505)                                */
/* ------------------------------------------------------------------ */

/* Builtins that answer from the pager and so receive the paged wrapper
 * itself; every other builtin gets the hydrated collection (observational
 * equivalence — hydrate once, delegate). The range builtins among them: a
 * range of a paged collection is a view the pager serves (#1616). The end-key
 * ones too: the least key is its first fence, and the greatest is in its last
 * segment. */
static const char *const SERVED_PAGED[] = {
    "ArraySize", "ArrayHas",   "ArrayGet",   "ArrayTryGet", "ArrayGetOrDefault",
    "DictSize",  "DictHas",    "DictGet",    "DictTryGet",  "DictGetOrDefault",
    "SetSize",   "SetHas",     "DictRange",  "DictPrefix",  "SetRange",
    "SetPrefix", "DictMinKey", "DictMaxKey", "SetMinKey",   "SetMaxKey",
};
#define SERVED_PAGED_COUNT (sizeof(SERVED_PAGED) / sizeof(SERVED_PAGED[0]))

/* The served names by their hashmap_hash: open addressing over a table at
 * most a quarter full, each slot a name's index + 1 (0 for an empty slot), so
 * every probe sequence reaches an empty one. Made once per thread, at its
 * first ask. */
#define SERVED_PAGED_SLOTS 128
_Static_assert(SERVED_PAGED_COUNT * 4 <= SERVED_PAGED_SLOTS,
               "the served-name table keeps empty slots to end a probe");
static _Thread_local unsigned char g_served_paged_slot[SERVED_PAGED_SLOTS];
static _Thread_local size_t g_served_paged_hash[SERVED_PAGED_COUNT];
static _Thread_local bool g_served_paged_ready = false;

static void served_paged_index(void)
{
    for (size_t i = 0; i < SERVED_PAGED_COUNT; i++) {
        size_t hash = hashmap_hash(SERVED_PAGED[i]);
        g_served_paged_hash[i] = hash;
        size_t s = hash & (SERVED_PAGED_SLOTS - 1);
        while (g_served_paged_slot[s])
            s = (s + 1) & (SERVED_PAGED_SLOTS - 1);
        g_served_paged_slot[s] = (unsigned char)(i + 1);
    }
    g_served_paged_ready = true;
}

/* Whether builtin `name`, whose hashmap_hash is `hash`, is served. Asked on
 * every call of a builtin with a paged argument — a keyed read of a paged
 * dict, each time — so it finds the name by its hash, and compares names
 * only where a hash matches: a probe or two and at most one string
 * comparison. */
static bool builtin_serves_paged_hashed(const char *name, size_t hash)
{
    if (!g_served_paged_ready) served_paged_index();
    for (size_t s = hash & (SERVED_PAGED_SLOTS - 1); g_served_paged_slot[s];
         s = (s + 1) & (SERVED_PAGED_SLOTS - 1)) {
        size_t i = g_served_paged_slot[s] - 1u;
        if (g_served_paged_hash[i] == hash && strcmp(name, SERVED_PAGED[i]) == 0) return true;
    }
    return false;
}

/* Public (builtins.h) so direct-impl callers — the east-py eager funnel —
 * apply the same gate. */
bool east_builtin_serves_paged(const char *name)
{
    return name && builtin_serves_paged_hashed(name, hashmap_hash(name));
}

/* Replace an owned paged argument with an owned reference to its hydrated
 * collection, the whole decode `node`'s read. Returns false when hydration
 * fails (error posted). */
static bool hydrate_owned_arg(EastValue **slot, const IRNode *node)
{
    int64_t outer_read = prof_read_at(node);
    EastValue *h = east_paged_hydrated(*slot);
    g_prof_read_loc = outer_read;
    if (!h) return false;
    east_value_retain(h);
    east_value_release(*slot);
    *slot = h;
    return true;
}

/* Iteration locks on a paged wrapper cover its hydrated child too: the child
 * inherits the count at hydration (east_paged_hydrated), and unlock must
 * mirror the decrement on whichever child exists by then. */
static void paged_iter_lock(EastValue *v)
{
    v->iter_lock++;
    if (v->data.paged.hydrated) v->data.paged.hydrated->iter_lock++;
}

static void paged_iter_unlock(EastValue *v)
{
    v->iter_lock--;
    if (v->data.paged.hydrated) v->data.paged.hydrated->iter_lock--;
}

/* The paged fallthrough error for a loop or argument that failed a pager
 * read or hydration: prefer the pager's own posted message. */
static EvalResult paged_error(IRNode *node)
{
    char *err = east_builtin_get_error();
    return err ? eval_error_at_owned(err, node)
               : eval_error_at(node, "beast2 v5: paged read failed");
}

/* ------------------------------------------------------------------ */
/*  Paged for-loops: segment-fed iteration at O(segment) decoded memory */
/* ------------------------------------------------------------------ */

/* The end of a pass of a loop, however it ends — off the end of its body or by
 * `continue` (#2106): the loop's safe point, and the profiler's. */
static inline void loop_back_edge(void)
{
    east_gc_maybe_collect_young();
    prof_tick();
}

/* One iteration step's loop-control disposition. */
typedef enum { LOOP_NEXT, LOOP_STOP, LOOP_RETURN } LoopStep;

/* Applies a loop's break, continue, label and error rules to one body result.
 * On LOOP_RETURN the caller propagates *out, which the others leave alone. */
static LoopStep loop_step(EvalResult *body_res, const char *loop_label, EvalResult *out)
{
    if (body_res->status == EVAL_BREAK) {
        if (labels_match(body_res->label, loop_label)) {
            eval_result_free(body_res);
            return LOOP_STOP;
        }
        *out = *body_res;
        return LOOP_RETURN;
    }
    if (body_res->status == EVAL_CONTINUE) {
        if (labels_match(body_res->label, loop_label)) {
            eval_result_free(body_res);
            loop_back_edge();
            return LOOP_NEXT;
        }
        *out = *body_res;
        return LOOP_RETURN;
    }
    if (body_res->status != EVAL_OK) {
        *out = *body_res;
        return LOOP_RETURN;
    }
    east_value_release(body_res->value);
    loop_back_edge();
    return LOOP_NEXT;
}

/* Shared driver for the three paged for-loops: walks segments in stream
 * order, binds each element through `bind`, and evaluates the body — one
 * decoded segment live at a time, read fresh and released once its elements
 * are walked. A scan keeps nothing in the pager's cache, so it never evicts
 * the segments keyed reads keep there (#1129). Owns and releases `subject`. */
typedef void (*PagedBindFn)(IRNode *node, Environment *iter_env, EastValue *seg, size_t i,
                            size_t global_index);

/* A paged loop's end, on every path: what it holds let go — the iteration
 * frame first, which binds the segment's elements — and `r` returned. */
static EvalResult paged_loop_end(EvalResult r, Environment *iter_env, EastValue *seg,
                                 Beast2Projection *proj, EastValue *subject)
{
    if (iter_env) frame_release(iter_env);
    if (seg) east_value_release(seg);
    if (proj) east_beast2_projection_free(proj);
    paged_iter_unlock(subject);
    east_value_release(subject);
    return r;
}

static EvalResult eval_for_paged(IRNode *node, Environment *env, PlatformRegistry *platform,
                                 BuiltinRegistry *builtins, EastValue *subject, IRNode *body,
                                 const char *loop_label, bool disjoint, PagedBindFn bind)
{
    Beast2Pages *pages = subject->data.paged.pages;
    /* A range's ends are placed at its first read (#1616), and a loop is one:
     * the segments an end lands in are this loop's read. A pager that is no
     * range has nothing to place. */
    int64_t placing = prof_read_at(node);
    bool placed = east_beast2_pages_prepare(pages);
    g_prof_read_loc = placing;
    if (!placed) {
        east_value_release(subject);
        return paged_error(node);
    }
    size_t seg_count = east_beast2_pages_segment_count(pages);
    size_t base = 0;
    /* Column projection (#599): the loop body's IR names the struct fields
     * it reads from the element (Array) / value (Dict) variable — decode
     * each segment to exactly that subset, uncached. Set elements are keys
     * and never narrow; a body the walker cannot prove field-only decodes
     * whole exactly as before. Keys stay whole either way, so the Dict
     * disjointness checks are unchanged. */
    const char *proj_target = NULL;
    if (node->kind == IR_FOR_ARRAY) proj_target = node->data.for_array.var.name;
    if (node->kind == IR_FOR_DICT) proj_target = node->data.for_dict.val.name;
    Beast2Projection *proj =
        proj_target
            ? east_beast2_projection_for_loop(body, proj_target, east_beast2_pages_type(pages))
            : NULL;
    paged_iter_lock(subject);
    IRScope *loop_scope = node->kind == IR_FOR_ARRAY ? node->data.for_array.scope
                          : node->kind == IR_FOR_SET ? node->data.for_set.scope
                                                     : node->data.for_dict.scope;
    /* One iteration frame, reused across elements and segments while nothing
     * captures it. */
    Environment *iter_env = NULL;

    for (size_t s = 0; s < seg_count; s++) {
        EastValue *seg = NULL;
        /* The segment's decode is the loop's read, not its body's. */
        int64_t outer_read = prof_read_at(node);
        /* A segment the pager cannot decode to the projection — a range's end
         * segment, read whole through the cache (#1616) — is read whole with
         * no failed attempt first. */
        if (proj && east_beast2_pages_segment_projects(pages, s)) {
            seg = disjoint ? east_beast2_pages_segment_disjoint_projected(pages, s, proj)
                           : east_beast2_pages_segment_projected(pages, s, proj);
            /* An alias crossing the projection boundary (or any projected-
             * decode failure) retries whole — the body reads the same
             * fields either way. */
            if (!seg) free(east_builtin_get_error());
        }
        east_beast2_paged_loop_count(seg != NULL);
        if (!seg) {
            seg = disjoint ? east_beast2_pages_segment_disjoint(pages, s)
                           : east_beast2_pages_segment(pages, s);
        }
        g_prof_read_loc = outer_read;
        /* A segment that does not decode ends the loop; the frame the last
         * segment's elements were bound in goes with it. */
        if (!seg) return paged_loop_end(paged_error(node), iter_env, NULL, proj, subject);
        bool is_dict = disjoint && east_beast2_pages_type(pages)->kind == EAST_TYPE_DICT;
        size_t seg_len =
            disjoint ? (is_dict ? east_dict_len(seg) : east_set_len(seg)) : east_array_len(seg);
        /* A Set or Dict segment is read in order: its cache is had once, here,
         * so no element read finds it stale. */
        if (disjoint && !(is_dict ? east_dict_sync(seg) : east_set_sync(seg)))
            return paged_loop_end(eval_error_at(node, EVAL_NO_MEMORY), iter_env, seg, proj,
                                  subject);
        for (size_t i = 0; i < seg_len; i++) {
            if (!loop_frame(&iter_env, env, loop_scope))
                return paged_loop_end(eval_error_at(node, EVAL_NO_MEMORY), iter_env, seg, proj,
                                      subject);
            bind(node, iter_env, seg, i, base + i);
            EvalResult body_res = eval_ir(body, iter_env, platform, builtins);

            EvalResult out;
            LoopStep step = loop_step(&body_res, loop_label, &out);
            if (step == LOOP_RETURN) return paged_loop_end(out, iter_env, seg, proj, subject);
            if (step == LOOP_STOP)
                return paged_loop_end(eval_ok(east_null()), iter_env, seg, proj, subject);
        }
        base += seg_len;
        east_value_release(seg);
    }

    return paged_loop_end(eval_ok(east_null()), iter_env, NULL, proj, subject);
}

static void paged_bind_array(IRNode *node, Environment *iter_env, EastValue *seg, size_t i,
                             size_t global_index)
{
    bind_var(iter_env, 0, node->data.for_array.var.name, east_array_get(seg, i));
    if (node->data.for_array.index_var.name) {
        EastValue *idx = east_integer((int64_t)global_index);
        bind_var(iter_env, 1, node->data.for_array.index_var.name, idx);
        east_value_release(idx);
    }
}

static void paged_bind_set(IRNode *node, Environment *iter_env, EastValue *seg, size_t i,
                           size_t global_index)
{
    (void)global_index;
    bind_var(iter_env, 0, node->data.for_set.var.name, east_set_at(seg, i));
}

static void paged_bind_dict(IRNode *node, Environment *iter_env, EastValue *seg, size_t i,
                            size_t global_index)
{
    (void)global_index;
    bind_var(iter_env, 0, node->data.for_dict.key.name, east_dict_key_at(seg, i));
    bind_var(iter_env, 1, node->data.for_dict.val.name, east_dict_val_at(seg, i));
}

/* Whether a paged loop subject still pages (pre-hydration) with the given
 * root kind; a hydrated or mismatched subject falls back to the eager loop
 * over its hydrated collection. */
static bool paged_loop_serves(EastValue *v, EastTypeKind root)
{
    return v->kind == EAST_VAL_PAGED && v->data.paged.hydrated == NULL &&
           east_beast2_pages_type(v->data.paged.pages)->kind == root;
}

/* A loop over a Set or a Dict in memory. It reads the collection as it goes
 * (EastOrderWalk), so one left at its first entry never reads the rest. Owns
 * and releases `of`. */
static EvalResult eval_for_ordered(IRNode *node, Environment *env, PlatformRegistry *platform,
                                   BuiltinRegistry *builtins, EastValue *of)
{
    bool dict = node->kind == IR_FOR_DICT;
    IRNode *body = dict ? node->data.for_dict.body : node->data.for_set.body;
    IRScope *scope = dict ? node->data.for_dict.scope : node->data.for_set.scope;
    const char *loop_label = dict ? node->data.for_dict.label.name : node->data.for_set.label.name;
    const char *key_name = dict ? node->data.for_dict.key.name : node->data.for_set.var.name;

    of->iter_lock++;
    EastOrderWalk walk = {.of = of};
    Environment *iter_env = NULL;
    EvalResult result = eval_ok(east_null());
    EastValue *key, *val;
    while (east_order_walk_next(&walk, &key, &val)) {
        if (!loop_frame(&iter_env, env, scope)) {
            result = eval_error_at(node, EVAL_NO_MEMORY);
            break;
        }
        /* the frame retains internally, no extra retain needed */
        bind_var(iter_env, 0, key_name, key);
        if (dict) bind_var(iter_env, 1, node->data.for_dict.val.name, val);

        EvalResult body_res = eval_ir(body, iter_env, platform, builtins);
        if (loop_step(&body_res, loop_label, &result) != LOOP_NEXT) break;
    }
    if (iter_env) frame_release(iter_env);
    east_order_walk_end(&walk);
    of->iter_lock--;
    east_value_release(of);
    return result;
}

/* The location stack of a caught error, as the catch's stack variable holds
 * it: an array of {column, filename, line}. NULL when memory cannot be had. */
static EastValue *catch_stack_value(const EvalResult *caught)
{
    EastType *loc_struct_type = east_struct_type(
        (const char *[]){"column", "filename", "line"},
        (EastType *[]){&east_integer_type, &east_string_type, &east_integer_type}, 3);
    EastValue *stack_arr = loc_struct_type ? east_array_new(loc_struct_type) : NULL;
    for (size_t i = 0; stack_arr && i < caught->num_locations; i++) {
        EastLocation *loc = &caught->locations[i];
        const char *names[] = {"column", "filename", "line"};
        EastValue *vals[] = {
            east_integer(loc->column),
            east_string(loc->filename ? loc->filename : ""),
            east_integer(loc->line),
        };
        EastValue *loc_s =
            vals[0] && vals[1] && vals[2] ? east_struct_new(names, vals, 3, loc_struct_type) : NULL;
        if (loc_s) east_array_push(stack_arr, loc_s);
        if (!loc_s || east_array_len(stack_arr) != i + 1) {
            east_value_release(stack_arr);
            stack_arr = NULL;
        }
        east_value_release(loc_s);
        for (int j = 0; j < 3; j++)
            east_value_release(vals[j]);
    }
    return stack_arr;
}

/* Binds a catch's message and stack variables in its frame; false when
 * memory for either cannot be had. */
static bool bind_catch_vars(IRNode *node, Environment *catch_env, const EvalResult *caught)
{
    /* Bind the error message as a string value */
    if (node->data.try_catch.message_var.name && node->data.try_catch.message_var.name[0]) {
        EastValue *err_val = east_error_string(caught->error_message ? caught->error_message : "");
        if (!err_val) return false;
        bind_var(catch_env, node->data.try_catch.message_slot,
                 node->data.try_catch.message_var.name, err_val);
        east_value_release(err_val);
    }

    /* Bind the location stack as an array of structs */
    if (node->data.try_catch.stack_var.name && node->data.try_catch.stack_var.name[0]) {
        EastValue *stack_arr = catch_stack_value(caught);
        if (!stack_arr) return false;
        bind_var(catch_env, node->data.try_catch.stack_slot, node->data.try_catch.stack_var.name,
                 stack_arr);
        east_value_release(stack_arr);
    }
    return true;
}

/* A `break` or a `continue`, on its way to the loop of its label. One that
 * cannot carry its label fails: without it, it would be taken by the first
 * loop that has none. */
static EvalResult loop_control(IRNode *node, EvalStatus status)
{
    const char *label = node->data.loop_ctrl.label.name;
    char *copy = label ? strdup(label) : NULL;
    if (label && !copy) return eval_error_at(node, EVAL_NO_MEMORY);
    return (EvalResult){
        .status = status,
        .value = NULL,
        .label = copy,
        .error_message = NULL,
    };
}

/* ------------------------------------------------------------------ */
/*  Main eval dispatch                                                 */
/* ------------------------------------------------------------------ */

EvalResult eval_ir(IRNode *node, Environment *env, PlatformRegistry *platform,
                   BuiltinRegistry *builtins)
{
    if (!node) return eval_ok(east_null());

    switch (node->kind) {
    /* ----- IR_VALUE ------------------------------------------------ */
    case IR_VALUE: {
        EastValue *v = node->data.value.value;
        east_value_retain(v);
        return eval_ok(v);
    }

    /* ----- IR_VARIABLE --------------------------------------------- */
    case IR_VARIABLE: {
        if (node->data.variable.scope) {
            Environment *f =
                resolved_frame(env, node->data.variable.hops, node->data.variable.scope);
            if (f) {
                EastValue *v = f->slots[node->data.variable.slot];
                if (v) {
                    east_value_retain(v);
                    return eval_ok(v);
                }
            }
        }
        EastValue *v = env_get(env, node->data.variable.name);
        if (!v) {
            /* A name that could not be bound is not one the program lacks. */
            if (east_memory_take_refusal()) return eval_error_at(node, EVAL_NO_MEMORY);
            char buf[256];
            snprintf(buf, sizeof(buf), "Undefined variable: %s", node->data.variable.name);
            return eval_error_at(node, buf);
        }
        east_value_retain(v);
        return eval_ok(v);
    }

    /* ----- IR_LET -------------------------------------------------- */
    case IR_LET: {
        EvalResult val_res = eval_ir(node->data.let.value, env, platform, builtins);
        if (val_res.status != EVAL_OK) return val_res;

        if (node->data.let.scope && env->scope == node->data.let.scope)
            env_bind_slot(env, node->data.let.slot, val_res.value);
        else
            env_set(env, node->data.let.var.name, val_res.value);
        east_value_release(val_res.value);
        return eval_ok(east_null());
    }

    /* ----- IR_ASSIGN ----------------------------------------------- */
    case IR_ASSIGN: {
        EvalResult val_res = eval_ir(node->data.assign.value, env, platform, builtins);
        if (val_res.status != EVAL_OK) return val_res;

        Environment *f = node->data.assign.scope
                             ? resolved_frame(env, node->data.assign.hops, node->data.assign.scope)
                             : NULL;
        bool assigned = true;
        if (f && f->slots[node->data.assign.slot])
            env_bind_slot(f, node->data.assign.slot, val_res.value);
        else
            assigned = env_update(env, node->data.assign.var.name, val_res.value);
        east_value_release(val_res.value);
        return assigned ? eval_ok(east_null()) : eval_error_at(node, EAST_FROZEN_FUNCTION_MSG);
    }

    /* ----- IR_BLOCK ------------------------------------------------ */
    case IR_BLOCK: {
        /* A block SCOPES what it binds. Evaluating its statements in the
         * enclosing environment would leak them: two blocks binding the same
         * name — the shape a build with hoisted constants emits, one per
         * exported function — would then share one binding, and because a
         * closure here captures the environment rather than snapshotting it,
         * even a function created before the second binding would read it
         * (#675). The TypeScript runner scopes a block and answers
         * correctly, so this was a cross-runtime divergence, not only a
         * wrong answer.
         *
         * Only a block that BINDS needs a scope, so the common statement
         * sequence still costs nothing. */
        Environment *block_env = env;
        if (node->data.block.scope) {
            block_env = env_new_scoped(env, node->data.block.scope);
            if (!block_env) return eval_error_at(node, "out of memory");
        } else {
            for (size_t i = 0; i < node->data.block.num_stmts; i++) {
                if (node->data.block.stmts[i] && node->data.block.stmts[i]->kind == IR_LET) {
                    block_env = env_new(env);
                    if (!block_env) return eval_error_at(node, "out of memory");
                    break;
                }
            }
        }

        EastValue *last = east_null();
        east_value_retain(last);

        for (size_t i = 0; i < node->data.block.num_stmts; i++) {
            east_value_release(last);
            EvalResult r = eval_ir(node->data.block.stmts[i], block_env, platform, builtins);
            if (r.status != EVAL_OK) {
                if (block_env != env) frame_release(block_env);
                return r;
            }
            last = r.value;
        }

        if (block_env != env) frame_release(block_env);
        return eval_ok(last);
    }

    /* ----- IR_IF_ELSE ---------------------------------------------- */
    case IR_IF_ELSE: {
        EvalResult cond_res = eval_ir(node->data.if_else.cond, env, platform, builtins);
        if (cond_res.status != EVAL_OK) return cond_res;

        bool cond = is_truthy(cond_res.value);
        east_value_release(cond_res.value);

        if (cond) {
            return eval_ir(node->data.if_else.then_branch, env, platform, builtins);
        } else if (node->data.if_else.else_branch) {
            return eval_ir(node->data.if_else.else_branch, env, platform, builtins);
        } else {
            return eval_ok(east_null());
        }
    }

    /* ----- IR_MATCH ------------------------------------------------ */
    case IR_MATCH: {
        EvalResult expr_res = eval_ir(node->data.match.expr, env, platform, builtins);
        if (expr_res.status != EVAL_OK) return expr_res;

        EastValue *val = expr_res.value;
        if (val->kind != EAST_VAL_VARIANT) {
            east_value_release(val);
            return eval_error_at(node, "match expression is not a variant");
        }

        const char *case_name = east_variant_case_name(val);
        EastValue *inner = val->data.variant.value;

        for (size_t i = 0; i < node->data.match.num_cases; i++) {
            IRMatchCase *mc = &node->data.match.cases[i];
            if (strcmp(mc->case_name, case_name) == 0) {
                Environment *match_env = frame_for(env, mc->scope);
                if (!match_env) {
                    east_value_release(val);
                    return eval_error_at(node, EVAL_NO_MEMORY);
                }
                if (mc->bind.name && inner) {
                    bind_var(match_env, 0, mc->bind.name, inner);
                }
                EvalResult body_res = eval_ir(mc->body, match_env, platform, builtins);
                frame_release(match_env);
                east_value_release(val);
                return body_res;
            }
        }

        east_value_release(val);
        return eval_error_at(node, "no matching case in match expression");
    }

    /* ----- IR_WHILE ------------------------------------------------ */
    case IR_WHILE: {
        const char *loop_label = node->data.while_.label.name;

        for (;;) {
            EvalResult cond_res = eval_ir(node->data.while_.cond, env, platform, builtins);
            if (cond_res.status != EVAL_OK) return cond_res;

            bool cond = is_truthy(cond_res.value);
            east_value_release(cond_res.value);
            if (!cond) break;

            EvalResult body_res = eval_ir(node->data.while_.body, env, platform, builtins);

            if (body_res.status == EVAL_BREAK) {
                if (labels_match(body_res.label, loop_label)) {
                    eval_result_free(&body_res);
                    break;
                }
                return body_res;
            }
            if (body_res.status == EVAL_CONTINUE) {
                if (labels_match(body_res.label, loop_label)) {
                    eval_result_free(&body_res);
                    loop_back_edge();
                    continue;
                }
                return body_res;
            }
            if (body_res.status != EVAL_OK) {
                return body_res;
            }
            east_value_release(body_res.value);
            loop_back_edge();
        }

        return eval_ok(east_null());
    }

    /* ----- IR_FOR_ARRAY -------------------------------------------- */
    case IR_FOR_ARRAY: {
        EvalResult arr_res = eval_ir(node->data.for_array.array, env, platform, builtins);
        if (arr_res.status != EVAL_OK) return arr_res;

        EastValue *arr = arr_res.value;
        if (paged_loop_serves(arr, EAST_TYPE_ARRAY)) {
            return eval_for_paged(node, env, platform, builtins, arr, node->data.for_array.body,
                                  node->data.for_array.label.name, false, paged_bind_array);
        }
        if (arr->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&arr, node)) {
            east_value_release(arr);
            return paged_error(node);
        }
        if (arr->kind != EAST_VAL_ARRAY) {
            east_value_release(arr);
            return eval_error_at(node, "for-array: expression is not an array");
        }

        size_t len = east_array_len(arr);
        const char *loop_label = node->data.for_array.label.name;
        bool should_break = false;

        arr->iter_lock++;
        Environment *iter_env = NULL;
        for (size_t i = 0; i < len; i++) {
            if (!loop_frame(&iter_env, env, node->data.for_array.scope)) {
                arr->iter_lock--;
                east_value_release(arr);
                return eval_error_at(node, EVAL_NO_MEMORY);
            }

            EastValue *elem = east_array_get(arr, i);
            /* the frame retains internally, no extra retain needed */
            bind_var(iter_env, 0, node->data.for_array.var.name, elem);

            if (node->data.for_array.index_var.name) {
                EastValue *idx = east_integer((int64_t)i);
                bind_var(iter_env, 1, node->data.for_array.index_var.name, idx);
                east_value_release(idx);
            }

            EvalResult body_res = eval_ir(node->data.for_array.body, iter_env, platform, builtins);

            if (body_res.status == EVAL_BREAK) {
                if (labels_match(body_res.label, loop_label)) {
                    eval_result_free(&body_res);
                    should_break = true;
                    break;
                }
                frame_release(iter_env);
                arr->iter_lock--;
                east_value_release(arr);
                return body_res;
            }
            if (body_res.status == EVAL_CONTINUE) {
                if (labels_match(body_res.label, loop_label)) {
                    eval_result_free(&body_res);
                    loop_back_edge();
                    continue;
                }
                frame_release(iter_env);
                arr->iter_lock--;
                east_value_release(arr);
                return body_res;
            }
            if (body_res.status != EVAL_OK) {
                frame_release(iter_env);
                arr->iter_lock--;
                east_value_release(arr);
                return body_res;
            }
            east_value_release(body_res.value);
            loop_back_edge();
        }
        if (iter_env) frame_release(iter_env);
        arr->iter_lock--;

        east_value_release(arr);
        (void)should_break;
        return eval_ok(east_null());
    }

    /* ----- IR_FOR_SET ---------------------------------------------- */
    case IR_FOR_SET: {
        EvalResult set_res = eval_ir(node->data.for_set.set, env, platform, builtins);
        if (set_res.status != EVAL_OK) return set_res;

        EastValue *set = set_res.value;
        if (paged_loop_serves(set, EAST_TYPE_SET)) {
            return eval_for_paged(node, env, platform, builtins, set, node->data.for_set.body,
                                  node->data.for_set.label.name, true, paged_bind_set);
        }
        if (set->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&set, node)) {
            east_value_release(set);
            return paged_error(node);
        }
        if (set->kind != EAST_VAL_SET) {
            east_value_release(set);
            return eval_error_at(node, "for-set: expression is not a set");
        }

        return eval_for_ordered(node, env, platform, builtins, set);
    }

    /* ----- IR_FOR_DICT --------------------------------------------- */
    case IR_FOR_DICT: {
        EvalResult dict_res = eval_ir(node->data.for_dict.dict, env, platform, builtins);
        if (dict_res.status != EVAL_OK) return dict_res;

        EastValue *dict = dict_res.value;
        if (paged_loop_serves(dict, EAST_TYPE_DICT)) {
            return eval_for_paged(node, env, platform, builtins, dict, node->data.for_dict.body,
                                  node->data.for_dict.label.name, true, paged_bind_dict);
        }
        if (dict->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&dict, node)) {
            east_value_release(dict);
            return paged_error(node);
        }
        if (dict->kind != EAST_VAL_DICT) {
            east_value_release(dict);
            return eval_error_at(node, "for-dict: expression is not a dict");
        }

        return eval_for_ordered(node, env, platform, builtins, dict);
    }

    /* ----- IR_FUNCTION / IR_ASYNC_FUNCTION ------------------------- */
    case IR_FUNCTION:
    case IR_ASYNC_FUNCTION: {
        EastCompiledFn *fn = east_calloc(1, sizeof(EastCompiledFn));
        if (!fn) return eval_error_at(node, "out of memory");

        /* Share the enclosing environment for captured variables — mutable
         * captures must see modifications from both sides. A closed function
         * (the resolver's mark: its body reads nothing it does not bind)
         * shares none, so bound in the frame it was made in it does not hold
         * the frame that holds it (#1002). */
        if (!node->data.function.closed) {
            fn->captures = env;
            env_retain(env);
        }

        /* Store parameter names */
        fn->num_params = node->data.function.num_params;
        if (fn->num_params > 0) {
            fn->param_names = east_calloc(fn->num_params, sizeof(char *));
            if (!fn->param_names) {
                env_release(fn->captures);
                east_free(fn);
                return eval_error_at(node, "out of memory");
            }
            for (size_t i = 0; i < fn->num_params; i++) {
                const char *param = node->data.function.params[i].name;
                fn->param_names[i] = east_strdup(param);
                if (param && !fn->param_names[i]) {
                    /* east_compiled_fn_free takes what was set so far. */
                    east_compiled_fn_free(fn);
                    return eval_error_at(node, EVAL_NO_MEMORY);
                }
            }
        } else {
            fn->param_names = NULL;
        }

        /* Retain the IR body */
        ir_node_retain(node->data.function.body);
        fn->ir = node->data.function.body;

        fn->platform = platform;
        if (platform) platform_registry_retain(platform);
        fn->builtins = builtins;

        /* Store source IR for serialization */
        fn->source_ir = node->data.function.source_ir;
        if (fn->source_ir) east_value_retain(fn->source_ir);

        /* Store function type (not owned — points to IR node's type) */
        fn->fn_type = node->type;

        /* The call frame's scope: params at their resolved cells. */
        fn->scope = node->data.function.scope;
        ir_scope_retain(fn->scope);

        /* For the profiler: the Let this function was bound to, its site. */
        fn->name = node->data.function.name ? east_strdup(node->data.function.name) : NULL;
        fn->loc_id = node->loc_id;

        /* Snapshot the thread-local source map so this function value can be
         * beast2-encoded with its own source_map section (matches JS's
         * SourceMapSymbol attach at East.function/asyncFunction construction)
         * and resolves its own loc_ids at error time. The closure holds a
         * reference — dropped by east_compiled_fn_free — so the map outlives
         * whichever compile or decode installed it (a python-authored kernel
         * is compiled once and called long after; a decoded closure outlives
         * the decode that read the map off the wire). */
        fn->source_map = (EastSourceMap *)g_current_source_map;
        east_source_map_retain(fn->source_map);

        EastValue *fv = east_function_value(fn);
        if (!fv) {
            east_compiled_fn_free(fn);
            return eval_error_at(node, EVAL_NO_MEMORY);
        }
        return eval_ok(fv);
    }

    /* ----- IR_CALL / IR_CALL_ASYNC --------------------------------- */
    case IR_CALL:
    case IR_CALL_ASYNC: {
        /* A call nested too deeply is a catchable East error, not a C stack
         * overflow (#948). */
        if (east_stack_exhausted()) return eval_error_at(node, EAST_CALL_DEPTH_MSG);

        /* An inline callee — a Function node as the call target, which is
         * how the TypeScript builder splices a helper into a caller — would
         * be evaluated into a closure, called once and freed. Its frame is
         * built directly instead: the closure would capture `env`, run this
         * node's body, and carry the platform, builtins and source map that
         * are current here, so nothing observable changes. */
        IRNode *fnode = node->data.call.func;
        if (fnode && (fnode->kind == IR_FUNCTION || fnode->kind == IR_ASYNC_FUNCTION)) {
            size_t nargs = node->data.call.num_args;
            EastValue *inline_args[EVAL_ARGS_INLINE];
            EastValue **args = NULL;
            bool heap_args = false;
            if (nargs > 0) {
                if (nargs <= EVAL_ARGS_INLINE) {
                    args = inline_args;
                } else {
                    args = calloc(nargs, sizeof(EastValue *));
                    heap_args = true;
                }
                if (!args) return eval_error_at(node, "out of memory");
                for (size_t i = 0; i < nargs; i++) {
                    EvalResult arg_res = eval_ir(node->data.call.args[i], env, platform, builtins);
                    if (arg_res.status != EVAL_OK) {
                        for (size_t j = 0; j < i; j++)
                            east_value_release(args[j]);
                        if (heap_args) free(args);
                        return arg_res;
                    }
                    args[i] = arg_res.value;
                }
            }

            Environment *call_env = frame_for(env, fnode->data.function.scope);
            if (!call_env) {
                for (size_t i = 0; i < nargs; i++)
                    east_value_release(args[i]);
                if (heap_args) free(args);
                return eval_error_at(node, EVAL_NO_MEMORY);
            }
            size_t nparams = fnode->data.function.num_params;
            for (size_t i = 0; i < nparams && i < nargs; i++)
                bind_var(call_env, i, fnode->data.function.params[i].name, args[i]);

            prof_enter(fnode->data.function.body, fnode->data.function.name, fnode->loc_id,
                       g_current_source_map, node->loc_id);
            EvalResult body_res = eval_ir(fnode->data.function.body, call_env, platform, builtins);
            prof_exit();

            frame_release(call_env);
            for (size_t i = 0; i < nargs; i++)
                east_value_release(args[i]);
            if (heap_args) free(args);

            if (body_res.status == EVAL_RETURN) {
                EastValue *ret_val = body_res.value;
                eval_result_free(&body_res);
                return eval_ok(ret_val);
            }
            if (body_res.status == EVAL_ERROR) eval_result_add_loc_id(&body_res, node->loc_id);
            return body_res;
        }

        EvalResult func_res = eval_ir(node->data.call.func, env, platform, builtins);
        if (func_res.status != EVAL_OK) return func_res;

        EastValue *func_val = func_res.value;
        if (func_val->kind != EAST_VAL_FUNCTION) {
            east_value_release(func_val);
            return eval_error_at(node, "call target is not a function");
        }

        EastCompiledFn *cfn = func_val->data.function.compiled;

        /* Foreign-runtime dispatch: skip IR eval and route to custom invoke */
        if (cfn->invoke) {
            size_t nargs = node->data.call.num_args;
            EastValue *inline_args[EVAL_ARGS_INLINE];
            EastValue **args = NULL;
            bool heap_args = false;
            if (nargs > 0) {
                if (nargs <= EVAL_ARGS_INLINE) {
                    args = inline_args;
                } else {
                    args = calloc(nargs, sizeof(EastValue *));
                    heap_args = true;
                }
                if (!args) {
                    east_value_release(func_val);
                    return eval_error_at(node, "out of memory");
                }
                for (size_t i = 0; i < nargs; i++) {
                    EvalResult arg_res = eval_ir(node->data.call.args[i], env, platform, builtins);
                    if (arg_res.status != EVAL_OK) {
                        for (size_t j = 0; j < i; j++)
                            east_value_release(args[j]);
                        if (heap_args) free(args);
                        east_value_release(func_val);
                        return arg_res;
                    }
                    args[i] = arg_res.value;
                }
                /* Foreign encoders (the emit sink, embedding-host bridges)
                 * are kind-blind — hydrate paged args at the boundary,
                 * exactly like the builtin and platform trampolines. */
                for (size_t i = 0; i < nargs; i++) {
                    if (args[i] && args[i]->kind == EAST_VAL_PAGED &&
                        !hydrate_owned_arg(&args[i], node)) {
                        for (size_t j = 0; j < nargs; j++)
                            east_value_release(args[j]);
                        if (heap_args) free(args);
                        east_value_release(func_val);
                        return paged_error(node);
                    }
                }
            }
            /* A host is handed no argument that may be short of what could
             * not be held, as a platform function is not. */
            EvalResult body_res = east_memory_take_refusal()
                                      ? eval_error_at(node, EVAL_NO_MEMORY)
                                      : held_whole(cfn->invoke(cfn, args, nargs), node);
            for (size_t i = 0; i < nargs; i++)
                east_value_release(args[i]);
            if (heap_args) free(args);
            east_value_release(func_val);
            if (body_res.status == EVAL_RETURN) {
                EastValue *ret_val = body_res.value;
                eval_result_free(&body_res);
                body_res = eval_ok(ret_val);
            }
            return body_res;
        }

        /* Lazy IR conversion for beast2-decoded functions */
        if (!cfn->ir && cfn->source_ir) {
            char *why = east_compile_lazy(cfn);
            if (why) {
                east_value_release(func_val);
                return eval_error_at_owned(why, node);
            }
        }
        if (!cfn->ir) {
            east_value_release(func_val);
            return eval_error_at(node, "function has no IR body");
        }

        /* Evaluate arguments */
        size_t nargs = node->data.call.num_args;
        EastValue *inline_args[EVAL_ARGS_INLINE];
        EastValue **args = NULL;
        bool heap_args = false;
        if (nargs > 0) {
            if (nargs <= EVAL_ARGS_INLINE) {
                args = inline_args;
            } else {
                args = calloc(nargs, sizeof(EastValue *));
                heap_args = true;
            }
            if (!args) {
                east_value_release(func_val);
                return eval_error_at(node, "out of memory");
            }
            for (size_t i = 0; i < nargs; i++) {
                EvalResult arg_res = eval_ir(node->data.call.args[i], env, platform, builtins);
                if (arg_res.status != EVAL_OK) {
                    for (size_t j = 0; j < i; j++)
                        east_value_release(args[j]);
                    if (heap_args) free(args);
                    east_value_release(func_val);
                    return arg_res;
                }
                args[i] = arg_res.value;
            }
        }

        /* Create call environment: captures as parent, then params */
        Environment *call_env = frame_for(cfn->captures, cfn->scope);
        if (!call_env) {
            for (size_t i = 0; i < nargs; i++)
                east_value_release(args[i]);
            if (heap_args) free(args);
            east_value_release(func_val);
            return eval_error_at(node, EVAL_NO_MEMORY);
        }
        for (size_t i = 0; i < cfn->num_params && i < nargs; i++) {
            bind_var(call_env, i, cfn->param_names[i], args[i]);
        }

        /* Evaluate body */
        prof_enter(cfn->ir, cfn->name, cfn->loc_id,
                   cfn->source_map ? cfn->source_map : g_current_source_map, node->loc_id);
        EvalResult body_res = eval_ir(cfn->ir, call_env, cfn->platform, cfn->builtins);
        prof_exit();

        frame_release(call_env);

        /* Clean up args */
        for (size_t i = 0; i < nargs; i++)
            east_value_release(args[i]);
        if (heap_args) free(args);
        east_value_release(func_val);

        /* Handle RETURN status: extract value */
        if (body_res.status == EVAL_RETURN) {
            EastValue *ret_val = body_res.value;
            eval_result_free(&body_res);
            return eval_ok(ret_val);
        }

        /* Extend error location stack with call site */
        if (body_res.status == EVAL_ERROR) {
            eval_result_add_loc_id(&body_res, node->loc_id);
        }

        return body_res;
    }

    /* ----- IR_PLATFORM --------------------------------------------- */
    case IR_PLATFORM: {
        PlatformFn pfn = platform_registry_get_hashed(
            platform, node->data.platform.name, node->data.platform.name_hash,
            node->data.platform.type_params, node->data.platform.num_type_params);
        if (!pfn) {
            /* Its arguments come first, as for one that is there: what they
             * do is done, and an error of theirs is the call's. */
            for (size_t i = 0; i < node->data.platform.num_args; i++) {
                EvalResult arg_res = eval_ir(node->data.platform.args[i], env, platform, builtins);
                if (arg_res.status != EVAL_OK) return arg_res;
                east_value_release(arg_res.value);
            }
            /* A function that was read has no platform (b2_decode_closure).
             * The words are the same on every runtime (compile/runtime.ts). */
            if (!platform) {
                char *why = east_strfmt("Platform function '%s' is not available: this function "
                                        "was read from stored data, and can only calculate",
                                        node->data.platform.name);
                return eval_error_at_owned(why ? why : strdup(EVAL_NO_MEMORY), node);
            }
            if (node->data.platform.optional) {
                char buf[256];
                snprintf(buf, sizeof(buf), "Platform function '%s' is not available",
                         node->data.platform.name);
                return eval_error_at_owned(strdup(buf), node);
            }
            char buf[256];
            snprintf(buf, sizeof(buf), "Unknown platform function: %s", node->data.platform.name);
            return eval_error_at_owned(strdup(buf), node);
        }

        size_t nargs = node->data.platform.num_args;
        EastValue *inline_args[EVAL_ARGS_INLINE];
        EastType *inline_types[EVAL_ARGS_INLINE];
        EastValue **args = NULL;
        bool heap_args = false;
        if (nargs > 0) {
            if (nargs <= EVAL_ARGS_INLINE) {
                args = inline_args;
            } else {
                args = calloc(nargs, sizeof(EastValue *));
                heap_args = true;
            }
            if (!args) return eval_error_at(node, "out of memory");
            for (size_t i = 0; i < nargs; i++) {
                EvalResult arg_res = eval_ir(node->data.platform.args[i], env, platform, builtins);
                if (arg_res.status != EVAL_OK) {
                    for (size_t j = 0; j < i; j++)
                        east_value_release(args[j]);
                    if (heap_args) free(args);
                    return arg_res;
                }
                args[i] = arg_res.value;
            }
        }

        /* Platform functions see eager collections (issue #505) unless the
         * registered implementation declared it serves paged arguments
         * (issue #621) — the python bridge does, so its dispatch keeps the
         * pager's O(segment) cost model; kind-blind C implementations keep
         * the hydrated view. The registry lookup runs only when an argument
         * is actually paged. */
        bool any_paged = false;
        for (size_t i = 0; i < nargs; i++) {
            if (args[i] && args[i]->kind == EAST_VAL_PAGED) {
                any_paged = true;
                break;
            }
        }
        if (any_paged && !platform_registry_serves_paged(platform, node->data.platform.name)) {
            for (size_t i = 0; i < nargs; i++) {
                if (args[i] && args[i]->kind == EAST_VAL_PAGED &&
                    !hydrate_owned_arg(&args[i], node)) {
                    for (size_t j = 0; j < nargs; j++)
                        east_value_release(args[j]);
                    if (heap_args) free(args);
                    return paged_error(node);
                }
            }
        }

        /* What a platform function does cannot be taken back, so it is never
         * handed an argument that may be short of what could not be held. */
        if (east_memory_take_refusal()) {
            for (size_t i = 0; i < nargs; i++)
                east_value_release(args[i]);
            if (heap_args) free(args);
            return eval_error_at(node, EVAL_NO_MEMORY);
        }

        /* Collect input types from the arg IR nodes */
        EastType **input_types = NULL;
        if (nargs > 0) {
            input_types = heap_args ? calloc(nargs, sizeof(EastType *)) : inline_types;
            if (!input_types) {
                for (size_t i = 0; i < nargs; i++)
                    east_value_release(args[i]);
                if (heap_args) free(args);
                return eval_error_at(node, EVAL_NO_MEMORY);
            }
            for (size_t i = 0; i < nargs; i++)
                input_types[i] = node->data.platform.args[i]->type;
        }

        if (platform->pre_call) {
            platform->pre_call(platform, node->data.platform.name, node->data.platform.type_params,
                               node->data.platform.num_type_params);
        }

        /* The time inside a platform function is its own entry's, not the
         * calling function's. Expose the call's type parameters on the stack
         * so generic platform functions whose return type isn't T (such as
         * csv_open<T>) can read T safely even across nested calls. */
        EastType **prev_tp = g_platform_type_params;
        size_t prev_ntp = g_platform_num_type_params;
        g_platform_type_params = node->data.platform.type_params;
        g_platform_num_type_params = node->data.platform.num_type_params;
        if (g_prof_on) prof_enter_platform(node);
        EvalResult result = held_whole(pfn(args, nargs, input_types, nargs, node->type), NULL);
        prof_exit();
        g_platform_type_params = prev_tp;
        g_platform_num_type_params = prev_ntp;
        if (heap_args) free(input_types);

        for (size_t i = 0; i < nargs; i++)
            east_value_release(args[i]);
        if (heap_args) free(args);

        if (result.status != EVAL_OK) {
            eval_result_add_loc_id(&result, node->loc_id);
            return result;
        }
        if (!result.value) result.value = east_null();
        return result;
    }

    /* ----- IR_BUILTIN ---------------------------------------------- */
    case IR_BUILTIN: {
        /* Evaluate arguments FIRST, before calling the factory.
         * This ensures that the factory call and the impl call are adjacent,
         * which allows factories to set static type context safely. */
        size_t nargs = node->data.builtin.num_args;
        EastValue *inline_args[EVAL_ARGS_INLINE];
        EastValue **args = NULL;
        bool heap_args = false;
        if (nargs > 0) {
            if (nargs <= EVAL_ARGS_INLINE) {
                args = inline_args;
            } else {
                args = calloc(nargs, sizeof(EastValue *));
                heap_args = true;
            }
            if (!args) return eval_error_at(node, "out of memory");
            for (size_t i = 0; i < nargs; i++) {
                EvalResult arg_res = eval_ir(node->data.builtin.args[i], env, platform, builtins);
                if (arg_res.status != EVAL_OK) {
                    for (size_t j = 0; j < i; j++)
                        east_value_release(args[j]);
                    if (heap_args) free(args);
                    return arg_res;
                }
                args[i] = arg_res.value;
            }
        }

        /* Paged args reach only the pager-served builtins; every other
         * builtin sees the hydrated collection (issue #505). Either way the
         * decodes are this node's read. */
        bool paged_read = false;
        for (size_t i = 0; i < nargs; i++) {
            if (!args[i] || args[i]->kind != EAST_VAL_PAGED) continue;
            paged_read = true;
            if (!builtin_serves_paged_hashed(node->data.builtin.name,
                                             node->data.builtin.name_hash) &&
                !hydrate_owned_arg(&args[i], node)) {
                for (size_t j = 0; j < nargs; j++)
                    east_value_release(args[j]);
                if (heap_args) free(args);
                return paged_error(node);
            }
        }

        /* Now call factory + impl back-to-back (no IR eval in between) */
        BuiltinImpl bfn = builtin_registry_get_hashed(
            builtins, node->data.builtin.name, node->data.builtin.name_hash,
            node->data.builtin.type_params, node->data.builtin.num_type_params);
        if (!bfn) {
            for (size_t i = 0; i < nargs; i++)
                east_value_release(args[i]);
            if (heap_args) free(args);
            /* The compile found one of this name (check_ir): it could not be
             * made, or takes another number of types. */
            if (east_memory_take_refusal()) return eval_error_at(node, EVAL_NO_MEMORY);
            size_t given = node->data.builtin.num_type_params;
            char *why = east_strfmt("Builtin function '%s' does not take %zu type parameter%s",
                                    node->data.builtin.name, given, given == 1 ? "" : "s");
            return eval_error_at_owned(why ? why : strdup(EVAL_NO_MEMORY), node);
        }

        int64_t outer_read = paged_read ? prof_read_at(node) : 0;
        EastValue *result = east_builtin_invoke(bfn, args, nargs);
        if (paged_read) g_prof_read_loc = outer_read;

        for (size_t i = 0; i < nargs; i++)
            east_value_release(args[i]);
        if (heap_args) free(args);

        if (!result) {
            char *err = east_builtin_get_error();
            if (err) {
                return eval_error_at_owned(err, node);
            }
            /* A builtin answers a value, Null included, or posts why it has
             * none: one that does neither has failed without saying why, and
             * is not read as a Null it never made. */
            char *why =
                east_strfmt("Builtin function '%s' returned no value", node->data.builtin.name);
            return eval_error_at_owned(why ? why : strdup(EVAL_NO_MEMORY), node);
        }
        return eval_ok(result);
    }

    /* ----- IR_RETURN ----------------------------------------------- */
    case IR_RETURN: {
        EvalResult val_res = eval_ir(node->data.return_.value, env, platform, builtins);
        if (val_res.status != EVAL_OK) return val_res;

        return (EvalResult){
            .status = EVAL_RETURN,
            .value = val_res.value,
            .label = NULL,
            .error_message = NULL,
        };
    }

    /* ----- IR_BREAK ------------------------------------------------ */
    case IR_BREAK:
        return loop_control(node, EVAL_BREAK);

    /* ----- IR_CONTINUE --------------------------------------------- */
    case IR_CONTINUE:
        return loop_control(node, EVAL_CONTINUE);

    /* ----- IR_ERROR ------------------------------------------------ */
    case IR_ERROR: {
        EvalResult msg_res = eval_ir(node->data.error.message, env, platform, builtins);
        if (msg_res.status != EVAL_OK) return msg_res;

        char *msg = NULL;
        if (msg_res.value && msg_res.value->kind == EAST_VAL_STRING) {
            msg =
                east_error_message(msg_res.value->data.string.data, msg_res.value->data.string.len);
        } else {
            msg = strdup("unknown error");
        }
        east_value_release(msg_res.value);

        return eval_error_at_owned(msg ? msg : strdup(EVAL_NO_MEMORY), node);
    }

    /* ----- IR_TRY_CATCH -------------------------------------------- */
    case IR_TRY_CATCH: {
        EvalResult result;

        /* Memory refused to the body is the body's failure, which its catch
         * catches; neither the catch nor the finally then fails for it. */
        EvalResult try_res =
            held_whole(eval_ir(node->data.try_catch.try_body, env, platform, builtins), node);
        if (try_res.status == EVAL_ERROR) {
            Environment *catch_env = frame_for(env, node->data.try_catch.scope);
            bool bound = catch_env && bind_catch_vars(node, catch_env, &try_res);
            eval_result_free(&try_res);
            /* A catch that cannot be entered fails with what it lacked. */
            result = bound ? eval_ir(node->data.try_catch.catch_body, catch_env, platform, builtins)
                           : eval_error_at(node, EVAL_NO_MEMORY);
            result = held_whole(result, node);
            if (catch_env) frame_release(catch_env);
        } else {
            result = try_res;
        }

        /* Execute finally block if present */
        if (node->data.try_catch.finally_body) {
            /* Skip no-op finally (Value nodes with null type) */
            bool is_noop = (node->data.try_catch.finally_body->kind == IR_VALUE);
            if (!is_noop) {
                EvalResult fin_res =
                    eval_ir(node->data.try_catch.finally_body, env, platform, builtins);
                /* What finally ends with, when it is more than its last
                 * statement's value, replaces what came before it: an error,
                 * a return, a break or a continue. */
                if (fin_res.status != EVAL_OK) {
                    if (result.value) east_value_release(result.value);
                    eval_result_free(&result);
                    return fin_res;
                }
                if (fin_res.value) east_value_release(fin_res.value);
            }
        }

        return result;
    }

    /* ----- IR_NEW_ARRAY -------------------------------------------- */
    case IR_NEW_ARRAY: {
        EastType *elem_type = NULL;
        if (node->type && node->type->kind == EAST_TYPE_ARRAY) {
            elem_type = node->type->data.element;
        }

        EastValue *arr = east_array_new(elem_type);
        size_t n = node->data.new_collection.num_items;

        for (size_t i = 0; i < n; i++) {
            EvalResult item_res =
                eval_ir(node->data.new_collection.items[i], env, platform, builtins);
            if (item_res.status != EVAL_OK) {
                east_value_release(arr);
                return item_res;
            }
            /* Containers hold eager values only — a paged wrapper nested in
             * a container would reach the type-driven encoders (#505). */
            if (item_res.value->kind == EAST_VAL_PAGED &&
                !hydrate_owned_arg(&item_res.value, node)) {
                east_value_release(item_res.value);
                east_value_release(arr);
                return paged_error(node);
            }
            east_array_push(arr, item_res.value);
            east_value_release(item_res.value);
        }

        return held_whole(eval_ok(arr), node);
    }

    /* ----- IR_NEW_SET ---------------------------------------------- */
    case IR_NEW_SET: {
        EastType *elem_type = NULL;
        if (node->type && node->type->kind == EAST_TYPE_SET) {
            elem_type = node->type->data.element;
        }

        EastValue *set = east_set_new(elem_type);
        size_t n = node->data.new_collection.num_items;

        for (size_t i = 0; i < n; i++) {
            EvalResult item_res =
                eval_ir(node->data.new_collection.items[i], env, platform, builtins);
            if (item_res.status != EVAL_OK) {
                east_value_release(set);
                return item_res;
            }
            if (item_res.value->kind == EAST_VAL_PAGED &&
                !hydrate_owned_arg(&item_res.value, node)) {
                east_value_release(item_res.value);
                east_value_release(set);
                return paged_error(node);
            }
            east_set_insert(set, item_res.value);
            east_value_release(item_res.value);
        }

        return held_whole(eval_ok(set), node);
    }

    /* ----- IR_NEW_DICT --------------------------------------------- */
    case IR_NEW_DICT: {
        EastType *key_type = NULL;
        EastType *val_type = NULL;
        if (node->type && node->type->kind == EAST_TYPE_DICT) {
            key_type = node->type->data.dict.key;
            val_type = node->type->data.dict.value;
        }

        EastValue *dict = east_dict_new(key_type, val_type);
        size_t n = node->data.new_dict.num_pairs;

        for (size_t i = 0; i < n; i++) {
            EvalResult k_res = eval_ir(node->data.new_dict.keys[i], env, platform, builtins);
            if (k_res.status != EVAL_OK) {
                east_value_release(dict);
                return k_res;
            }
            EvalResult v_res = eval_ir(node->data.new_dict.values[i], env, platform, builtins);
            if (v_res.status != EVAL_OK) {
                east_value_release(k_res.value);
                east_value_release(dict);
                return v_res;
            }
            if ((k_res.value->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&k_res.value, node)) ||
                (v_res.value->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&v_res.value, node))) {
                east_value_release(k_res.value);
                east_value_release(v_res.value);
                east_value_release(dict);
                return paged_error(node);
            }
            east_dict_set(dict, k_res.value, v_res.value);
            east_value_release(k_res.value);
            east_value_release(v_res.value);
        }

        return held_whole(eval_ok(dict), node);
    }

    /* ----- IR_NEW_REF ---------------------------------------------- */
    case IR_NEW_REF: {
        EvalResult val_res = eval_ir(node->data.new_ref.value, env, platform, builtins);
        if (val_res.status != EVAL_OK) return val_res;

        if (val_res.value->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&val_res.value, node)) {
            east_value_release(val_res.value);
            return paged_error(node);
        }
        EastValue *ref = east_ref_new(val_res.value);
        east_value_release(val_res.value);
        return held_whole(eval_ok(ref), node);
    }

    /* ----- IR_NEW_VECTOR ------------------------------------------- */
    case IR_NEW_VECTOR: {
        size_t n = node->data.new_vector.num_items;

        /* Determine element type from the node type */
        EastType *elem_type = NULL;
        if (node->type && node->type->kind == EAST_TYPE_VECTOR) {
            elem_type = node->type->data.element;
        }

        EastValue *vec = east_vector_new(elem_type, n);
        if (!vec) return eval_error_at(node, EVAL_NO_MEMORY);

        for (size_t i = 0; i < n; i++) {
            EvalResult item_res = eval_ir(node->data.new_vector.items[i], env, platform, builtins);
            if (item_res.status != EVAL_OK) {
                east_value_release(vec);
                return item_res;
            }

            /* Copy scalar value into vector data */
            EastValue *item = item_res.value;
            if (elem_type) {
                if (elem_type->kind == EAST_TYPE_FLOAT && item->kind == EAST_VAL_FLOAT) {
                    ((double *)vec->data.vector.data)[i] = item->data.float64;
                } else if (elem_type->kind == EAST_TYPE_INTEGER && item->kind == EAST_VAL_INTEGER) {
                    ((int64_t *)vec->data.vector.data)[i] = item->data.integer;
                } else if (elem_type->kind == EAST_TYPE_BOOLEAN && item->kind == EAST_VAL_BOOLEAN) {
                    ((bool *)vec->data.vector.data)[i] = item->data.boolean;
                }
            }
            east_value_release(item);
        }

        return eval_ok(vec);
    }

    /* ----- IR_NEW_MATRIX ------------------------------------------- */
    case IR_NEW_MATRIX: {
        size_t n = node->data.new_matrix.num_items;
        size_t rows = node->data.new_matrix.rows;
        size_t cols = node->data.new_matrix.cols;

        EastType *elem_type = NULL;
        if (node->type && node->type->kind == EAST_TYPE_MATRIX) {
            elem_type = node->type->data.element;
        }

        /* Item i is stored at element i of a rows x cols buffer: a node holds
         * exactly rows * cols items, as the decoder and ir_new_matrix hold it
         * to — asserted here too, so no path runs one that breaks it. */
        size_t cells;
        if (!east_size_mul(rows, cols, &cells) || cells != n) {
            char *why = east_strfmt("Matrix data length %zu does not match shape %zu\xc3\x97%zu", n,
                                    rows, cols);
            return eval_error_at_owned(
                why ? why : strdup("Matrix data length does not match shape"), node);
        }
        EastValue *mat = east_matrix_new(elem_type, rows, cols);
        if (!mat) {
            char *why = east_strfmt("Matrix shape %zu\xc3\x97%zu cannot be built: a dimension is "
                                    "too large, or memory cannot be had",
                                    rows, cols);
            return eval_error_at_owned(why ? why : strdup(EVAL_NO_MEMORY), node);
        }

        for (size_t i = 0; i < n; i++) {
            EvalResult item_res = eval_ir(node->data.new_matrix.items[i], env, platform, builtins);
            if (item_res.status != EVAL_OK) {
                east_value_release(mat);
                return item_res;
            }

            EastValue *item = item_res.value;
            if (elem_type) {
                if (elem_type->kind == EAST_TYPE_FLOAT && item->kind == EAST_VAL_FLOAT) {
                    ((double *)mat->data.matrix.data)[i] = item->data.float64;
                } else if (elem_type->kind == EAST_TYPE_INTEGER && item->kind == EAST_VAL_INTEGER) {
                    ((int64_t *)mat->data.matrix.data)[i] = item->data.integer;
                } else if (elem_type->kind == EAST_TYPE_BOOLEAN && item->kind == EAST_VAL_BOOLEAN) {
                    ((bool *)mat->data.matrix.data)[i] = item->data.boolean;
                }
            }
            east_value_release(item);
        }

        return eval_ok(mat);
    }

    /* ----- IR_STRUCT ----------------------------------------------- */
    case IR_STRUCT: {
        size_t n = node->data.struct_.num_fields;

        const char **names = NULL;
        EastValue **vals = NULL;
        if (n > 0) {
            names = calloc(n, sizeof(const char *));
            vals = calloc(n, sizeof(EastValue *));
            if (!names || !vals) {
                free(names);
                free(vals);
                return eval_error_at(node, "out of memory");
            }
        }

        for (size_t i = 0; i < n; i++) {
            names[i] = node->data.struct_.field_names[i];
            EvalResult fv_res =
                eval_ir(node->data.struct_.field_values[i], env, platform, builtins);
            if (fv_res.status != EVAL_OK) {
                for (size_t j = 0; j < i; j++)
                    east_value_release(vals[j]);
                free(names);
                free(vals);
                return fv_res;
            }
            vals[i] = fv_res.value;
            if (vals[i]->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&vals[i], node)) {
                for (size_t j = 0; j <= i; j++)
                    east_value_release(vals[j]);
                free(names);
                free(vals);
                return paged_error(node);
            }
        }

        EastValue *s = east_struct_new(names, vals, n, node->type);

        for (size_t i = 0; i < n; i++)
            east_value_release(vals[i]);
        free(names);
        free(vals);

        if (!s) return eval_error_at(node, EVAL_NO_MEMORY);
        return eval_ok(s);
    }

    /* ----- IR_GET_FIELD -------------------------------------------- */
    case IR_GET_FIELD: {
        EvalResult expr_res = eval_ir(node->data.get_field.expr, env, platform, builtins);
        if (expr_res.status != EVAL_OK) return expr_res;

        EastValue *s = expr_res.value;
        if (s->kind != EAST_VAL_STRUCT) {
            east_value_release(s);
            return eval_error_at(node, "get_field: value is not a struct");
        }

        /* A value that borrows its names from the type this node last read
         * has the field at the cached index; anything else — another type,
         * a coerced struct with its own field order — looks the name up and
         * refills the cache when it can. */
        EastValue *field = NULL;
        EastType *vtype = s->data.struct_.type;
        bool borrowed = s->data.struct_.field_names == NULL && vtype != NULL;
        if (borrowed && vtype == node->data.get_field.cache_type) {
            field = s->data.struct_.field_values[node->data.get_field.cache_idx];
        } else {
            const char *name = node->data.get_field.field_name;
            for (size_t i = 0; i < s->data.struct_.num_fields; i++) {
                if (strcmp(east_struct_field_name(s, i), name) == 0) {
                    field = s->data.struct_.field_values[i];
                    if (borrowed) {
                        node->data.get_field.cache_type = vtype;
                        node->data.get_field.cache_idx = i;
                    }
                    break;
                }
            }
        }
        if (!field) {
            char buf[256];
            snprintf(buf, sizeof(buf), "no field named '%s'", node->data.get_field.field_name);
            east_value_release(s);
            return eval_error_at(node, buf);
        }

        east_value_retain(field);
        east_value_release(s);
        return eval_ok(field);
    }

    /* ----- IR_VARIANT ---------------------------------------------- */
    case IR_VARIANT: {
        EvalResult val_res = eval_ir(node->data.variant.value, env, platform, builtins);
        if (val_res.status != EVAL_OK) return val_res;

        if (val_res.value->kind == EAST_VAL_PAGED && !hydrate_owned_arg(&val_res.value, node)) {
            east_value_release(val_res.value);
            return paged_error(node);
        }
        /* Built against the node's type, so the value's case name is the
         * type's own copy and never the IR's, which the value may outlive;
         * a node with no type has none to give. */
        const char *case_name = node->data.variant.case_name;
        EastValue *v = node->type ? east_variant_new(case_name, val_res.value, node->type) : NULL;
        east_value_release(val_res.value);
        if (!v) {
            /* east_variant_new refuses a case its type does not have, as
             * TypeScript does, in TypeScript's words. */
            EastType *vt = east_type_unwrap_recursive(node->type);
            if (!vt || vt->kind != EAST_TYPE_VARIANT)
                return eval_error_at(node, "Variant node must have Variant type");
            if (east_variant_type_case_idx(vt, case_name) == SIZE_MAX) {
                char *why =
                    east_strfmt("Variant type does not have case %s", case_name ? case_name : "");
                return eval_error_at_owned(why ? why : strdup(EVAL_NO_MEMORY), node);
            }
            return eval_error_at(node, EVAL_NO_MEMORY);
        }
        return eval_ok(v);
    }

    /* ----- IR_WRAP_RECURSIVE / IR_UNWRAP_RECURSIVE ----------------- */
    case IR_WRAP_RECURSIVE:
    case IR_UNWRAP_RECURSIVE: {
        return eval_ir(node->data.recursive.value, env, platform, builtins);
    }

    } /* end switch */

    return eval_error_at(node, "unhandled IR node kind");
}

/* ------------------------------------------------------------------ */
/*  The checks a compile makes (east_compile_checked)                  */
/* ------------------------------------------------------------------ */

/* Every builtin TypeScript declares and the number of arguments it takes,
 * sorted by name in byte order — generated from libs/east/src/builtins.ts by
 * scripts/gen-builtin-arity.mjs, never written by hand; the compliance run
 * fails when it falls behind builtins.ts. */
static const EastBuiltinArity BUILTIN_ARITY[] = {
#include "builtin_arity.inc"
};
#define BUILTIN_ARITY_COUNT (sizeof(BUILTIN_ARITY) / sizeof(BUILTIN_ARITY[0]))

const EastBuiltinArity *east_builtin_arities(size_t *count_out)
{
    if (count_out) *count_out = BUILTIN_ARITY_COUNT;
    return BUILTIN_ARITY;
}

/* The table's entry for builtin `name`, by binary search; NULL for a name
 * builtins.ts declares no builtin by. */
static const EastBuiltinArity *builtin_arity_of(const char *name)
{
    if (!name) return NULL;
    size_t lo = 0, hi = BUILTIN_ARITY_COUNT;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        int c = strcmp(name, BUILTIN_ARITY[mid].name);
        if (c == 0) return &BUILTIN_ARITY[mid];
        if (c < 0)
            hi = mid;
        else
            lo = mid + 1;
    }
    return NULL;
}

/* malloc'd printf. Returns NULL on allocation failure. */
static char *format_error(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int len = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    if (len < 0) return NULL;
    char *buf = malloc((size_t)len + 1);
    if (!buf) return NULL;
    va_start(ap, fmt);
    vsnprintf(buf, (size_t)len + 1, fmt, ap);
    va_end(ap);
    return buf;
}

/* A Function or AsyncFunction node whose type is no function type, in the
 * TypeScript analyzer's words (analyze.ts: "Expected Function type"). */
static char *function_type_error(IRNode *node)
{
    char loc[512];
    char *got = node->type ? east_print_type(node->type) : NULL;
    char *err = format_error("Expected %s type, got %s at %s",
                             node->kind == IR_ASYNC_FUNCTION ? "AsyncFunction" : "Function",
                             got ? got : "no type", describe_loc_id(node->loc_id, loc, sizeof loc));
    free(got);
    return err;
}

/* What a compile checks, once per node, in evaluation order — what the
 * evaluator relies on and never checks per call:
 *
 *   - a Builtin node names a builtin the registry holds: met at run time, one
 *     it lacks would be an error the program could catch, and answer past;
 *   - a Builtin node is called with the number of arguments its builtin takes
 *     (BUILTIN_ARITY), in the TS analyzer's words. A builtin's implementation
 *     reads its arguments at the positions its signature gives, so with this
 *     the argument array it is handed is always written that far;
 *   - a Platform node whose registry entry carries a signature (a non-NULL
 *     output_type) matches it: argument count, argument types, output type,
 *     in the TS analyzer's words (analyze.ts Platform checks). Untyped
 *     entries, generic factories and unregistered names have no count the
 *     registry knows and are skipped — resolution failures stay a runtime
 *     concern (optional platforms are legal);
 *   - a Function or AsyncFunction node's type is a function type: a closure
 *     hands its type on (fn_type) to readers of its inputs and output.
 *
 * Returns a malloc'd error message, or NULL. */
static char *check_ir(IRNode *node, PlatformRegistry *platform, BuiltinRegistry *builtins)
{
    if (!node) return NULL;
    char *err = NULL;
    char loc[512];
    /* A program nested past what the stack holds is refused, as a call
     * nested too deeply is, rather than overflowing it. */
    if (east_stack_exhausted())
        return format_error("the program is nested too deeply to compile at %s",
                            describe_loc_id(node->loc_id, loc, sizeof loc));

    switch (node->kind) {
    case IR_PLATFORM: {
        const char *name = node->data.platform.name;
        PlatformFunction *pf = platform ? platform_registry_lookup(platform, name) : NULL;
        bool typed = pf && pf->output_type;
        size_t nargs = node->data.platform.num_args;

        if (typed && nargs != pf->num_input_types) {
            return format_error("Platform function '%s' expects %zu arguments but got %zu at %s",
                                name, pf->num_input_types, nargs,
                                describe_loc_id(node->loc_id, loc, sizeof loc));
        }
        for (size_t i = 0; i < nargs; i++) {
            IRNode *arg = node->data.platform.args[i];
            err = check_ir(arg, platform, builtins);
            if (err) return err;
            /* A node with no type (Break, Continue) diverges, as Never does. */
            if (typed && arg->type && arg->type->kind != EAST_TYPE_NEVER &&
                !east_type_equal(arg->type, pf->input_types[i])) {
                char *expected = east_print_type(pf->input_types[i]);
                char *got = east_print_type(arg->type);
                err = format_error(
                    "Platform function '%s' argument %zu requires exact type match. "
                    "Expected type %s but got %s. Insert an As node if subtyping is intended. "
                    "at %s",
                    name, i + 1, expected ? expected : "?", got ? got : "?",
                    describe_loc_id(node->loc_id, loc, sizeof loc));
                free(expected);
                free(got);
                return err;
            }
        }
        if (typed && !east_type_equal(node->type, pf->output_type)) {
            char *expected = east_print_type(pf->output_type);
            char *got = east_print_type(node->type);
            err = format_error(
                "Platform function '%s' return type expected to be %s but IR has %s at %s", name,
                expected ? expected : "?", got ? got : "?",
                describe_loc_id(node->loc_id, loc, sizeof loc));
            free(expected);
            free(got);
            return err;
        }
        return NULL;
    }

    case IR_VALUE:
    case IR_VARIABLE:
    case IR_BREAK:
    case IR_CONTINUE:
        return NULL;

    case IR_LET:
        return check_ir(node->data.let.value, platform, builtins);
    case IR_ASSIGN:
        return check_ir(node->data.assign.value, platform, builtins);

    case IR_BLOCK:
        for (size_t i = 0; i < node->data.block.num_stmts; i++) {
            err = check_ir(node->data.block.stmts[i], platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_IF_ELSE:
        err = check_ir(node->data.if_else.cond, platform, builtins);
        if (!err) err = check_ir(node->data.if_else.then_branch, platform, builtins);
        if (!err) err = check_ir(node->data.if_else.else_branch, platform, builtins);
        return err;

    case IR_MATCH:
        err = check_ir(node->data.match.expr, platform, builtins);
        if (err) return err;
        for (size_t i = 0; i < node->data.match.num_cases; i++) {
            err = check_ir(node->data.match.cases[i].body, platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_WHILE:
        err = check_ir(node->data.while_.cond, platform, builtins);
        if (!err) err = check_ir(node->data.while_.body, platform, builtins);
        return err;

    case IR_FOR_ARRAY:
        err = check_ir(node->data.for_array.array, platform, builtins);
        if (!err) err = check_ir(node->data.for_array.body, platform, builtins);
        return err;
    case IR_FOR_SET:
        err = check_ir(node->data.for_set.set, platform, builtins);
        if (!err) err = check_ir(node->data.for_set.body, platform, builtins);
        return err;
    case IR_FOR_DICT:
        err = check_ir(node->data.for_dict.dict, platform, builtins);
        if (!err) err = check_ir(node->data.for_dict.body, platform, builtins);
        return err;

    case IR_FUNCTION:
    case IR_ASYNC_FUNCTION: {
        /* An As around a Function node leaves the node with the As's type
         * (type_of_type.c), which may be a Recursive wrapper of a function
         * type, or for a Function an AsyncFunction one: both stand. */
        EastType *t = east_type_unwrap_recursive(node->type);
        bool typed = t && (t->kind == EAST_TYPE_ASYNC_FUNCTION ||
                           (node->kind == IR_FUNCTION && t->kind == EAST_TYPE_FUNCTION));
        if (!typed) return function_type_error(node);
        return check_ir(node->data.function.body, platform, builtins);
    }

    case IR_CALL:
    case IR_CALL_ASYNC:
        err = check_ir(node->data.call.func, platform, builtins);
        if (err) return err;
        for (size_t i = 0; i < node->data.call.num_args; i++) {
            err = check_ir(node->data.call.args[i], platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_BUILTIN: {
        if (!builtin_registry_has(builtins, node->data.builtin.name)) {
            /* One that could not be made is not one the runner lacks. */
            if (east_memory_take_refusal()) return strdup(EVAL_NO_MEMORY);
            return format_error("This runner has no builtin '%s': export the package again with "
                                "the release that runs it at %s",
                                node->data.builtin.name,
                                describe_loc_id(node->loc_id, loc, sizeof loc));
        }
        const EastBuiltinArity *arity = builtin_arity_of(node->data.builtin.name);
        if (arity && arity->num_args != node->data.builtin.num_args) {
            return format_error("Builtin function '%s' expects %zu arguments, but got %zu at %s",
                                node->data.builtin.name, arity->num_args,
                                node->data.builtin.num_args,
                                describe_loc_id(node->loc_id, loc, sizeof loc));
        }
        for (size_t i = 0; i < node->data.builtin.num_args; i++) {
            err = check_ir(node->data.builtin.args[i], platform, builtins);
            if (err) return err;
        }
        return NULL;
    }

    case IR_RETURN:
        return check_ir(node->data.return_.value, platform, builtins);
    case IR_ERROR:
        return check_ir(node->data.error.message, platform, builtins);

    case IR_TRY_CATCH:
        err = check_ir(node->data.try_catch.try_body, platform, builtins);
        if (!err) err = check_ir(node->data.try_catch.catch_body, platform, builtins);
        if (!err) err = check_ir(node->data.try_catch.finally_body, platform, builtins);
        return err;

    case IR_NEW_ARRAY:
    case IR_NEW_SET:
        for (size_t i = 0; i < node->data.new_collection.num_items; i++) {
            err = check_ir(node->data.new_collection.items[i], platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_NEW_DICT:
        for (size_t i = 0; i < node->data.new_dict.num_pairs; i++) {
            err = check_ir(node->data.new_dict.keys[i], platform, builtins);
            if (!err) err = check_ir(node->data.new_dict.values[i], platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_NEW_REF:
        return check_ir(node->data.new_ref.value, platform, builtins);

    case IR_NEW_VECTOR:
        for (size_t i = 0; i < node->data.new_vector.num_items; i++) {
            err = check_ir(node->data.new_vector.items[i], platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_NEW_MATRIX:
        for (size_t i = 0; i < node->data.new_matrix.num_items; i++) {
            err = check_ir(node->data.new_matrix.items[i], platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_STRUCT:
        for (size_t i = 0; i < node->data.struct_.num_fields; i++) {
            err = check_ir(node->data.struct_.field_values[i], platform, builtins);
            if (err) return err;
        }
        return NULL;

    case IR_GET_FIELD:
        return check_ir(node->data.get_field.expr, platform, builtins);
    case IR_VARIANT:
        return check_ir(node->data.variant.value, platform, builtins);

    case IR_WRAP_RECURSIVE:
    case IR_UNWRAP_RECURSIVE:
        return check_ir(node->data.recursive.value, platform, builtins);
    }

    return NULL;
}

/* ------------------------------------------------------------------ */
/*  Top-level API                                                      */
/* ------------------------------------------------------------------ */

/* Hands `err` (malloc'd, or NULL when even it could not be had) to the
 * caller's *error_out, or frees it. NULL, for the caller to return. */
static EastCompiledFn *compile_refused(char *err, char **error_out)
{
    if (error_out)
        *error_out = err;
    else
        free(err);
    return NULL;
}

EastCompiledFn *east_compile_checked(IRNode *ir, PlatformRegistry *platform,
                                     BuiltinRegistry *builtins, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!ir) return compile_refused(strdup("there is no program to compile"), error_out);

    /* Once per compile, never per call: what the evaluator relies on. */
    char *err = check_ir(ir, platform, builtins);
    if (err) return compile_refused(err, error_out);

    EastCompiledFn *fn = calloc(1, sizeof(EastCompiledFn));
    if (!fn) return compile_refused(strdup(EVAL_NO_MEMORY), error_out);

    ir_node_retain(ir);
    fn->ir = ir;
    fn->captures = env_new(NULL);
    fn->param_names = NULL;
    fn->num_params = 0;
    fn->platform = platform;
    if (platform) platform_registry_retain(platform);
    fn->builtins = builtins;
    fn->fn_type = ir->type; /* function type for foreign-runtime type marshalling */

    return fn;
}

EastCompiledFn *east_compile(IRNode *ir, PlatformRegistry *platform, BuiltinRegistry *builtins)
{
    return east_compile_checked(ir, platform, builtins, NULL);
}

EastCompiledFn *east_compile_fn(IRNode *fn_node, PlatformRegistry *platform,
                                BuiltinRegistry *builtins, char **error_out)
{
    if (error_out) *error_out = NULL;
    if (!fn_node || (fn_node->kind != IR_FUNCTION && fn_node->kind != IR_ASYNC_FUNCTION))
        return NULL;
    /* The node's type is handed on as the compiled function's fn_type, which
     * its readers read as a function type: it must be one, as TypeScript's
     * analyzer holds a Function node to (an AsyncFunction node to an async
     * one). Unlike a nested node's (check_ir), it is not looked through. */
    EastType *t = fn_node->type;
    if (!t || !(t->kind == EAST_TYPE_ASYNC_FUNCTION ||
                (fn_node->kind == IR_FUNCTION && t->kind == EAST_TYPE_FUNCTION)))
        return compile_refused(function_type_error(fn_node), error_out);
    EastCompiledFn *fn =
        east_compile_checked(fn_node->data.function.body, platform, builtins, error_out);
    if (!fn) return NULL;
    fn->fn_type = fn_node->type;
    fn->num_params = fn_node->data.function.num_params;
    if (fn->num_params > 0) {
        fn->param_names = calloc(fn->num_params, sizeof(char *));
        if (!fn->param_names) {
            east_compiled_fn_free(fn);
            return compile_refused(strdup(EVAL_NO_MEMORY), error_out);
        }
        for (size_t i = 0; i < fn->num_params; i++) {
            const char *param = fn_node->data.function.params[i].name;
            fn->param_names[i] = param ? strdup(param) : NULL;
            if (param && !fn->param_names[i]) {
                east_compiled_fn_free(fn);
                return compile_refused(strdup(EVAL_NO_MEMORY), error_out);
            }
        }
    }
    fn->scope = fn_node->data.function.scope;
    ir_scope_retain(fn->scope);
    fn->name = fn_node->data.function.name ? strdup(fn_node->data.function.name) : NULL;
    fn->loc_id = fn_node->loc_id;
    return fn;
}

/* ------------------------------------------------------------------ */
/*  east_call                                                          */
/* ------------------------------------------------------------------ */

static _Thread_local int east_call_depth = 0;
static _Thread_local PlatformRegistry *current_platform = NULL;
static _Thread_local BuiltinRegistry *current_builtins = NULL;

void east_set_thread_context(PlatformRegistry *p, BuiltinRegistry *b)
{
    current_platform = p;
    current_builtins = b;
}

void east_get_thread_context(PlatformRegistry **out_p, BuiltinRegistry **out_b)
{
    if (out_p) *out_p = current_platform;
    if (out_b) *out_b = current_builtins;
}

void east_set_source_map(const EastSourceMap *sm)
{
    g_current_source_map = sm;
}

const EastSourceMap *east_get_source_map(void)
{
    return g_current_source_map;
}

/* A call's safe point, once it has returned. The outermost runs the scheduled
 * collection: young, or full when the old generation has grown past the pacing
 * thresholds (gc.h). A call inside another — a builtin's callback, which may be
 * made a million times before the builtin returns — runs a young one, as a
 * loop's back-edge does (#2106). */
static inline void collect_after_call(void)
{
    if (!east_gc_should_collect()) return;
    if (east_call_depth == 0)
        east_gc_collect();
    else
        east_gc_collect_young();
}

EvalResult east_call(EastCompiledFn *fn, EastValue **args, size_t num_args)
{
    if (!fn) return eval_error("null function");
    /* Its arguments may be short of what could not be held (arena.h). */
    if (east_memory_take_refusal()) return eval_error(EVAL_NO_MEMORY);
    /* A builtin's callback, a host's call: the same guard as an IR call. */
    if (east_stack_exhausted()) return eval_error(EAST_CALL_DEPTH_MSG);

    /* Foreign-runtime dispatch: if the function provides a custom invoke
     * hook (e.g. a callback into an embedding host), delegate to it.  Skips the
     * IR-eval path entirely.  Set thread-locals so any nested east_call /
     * platform call from within the foreign callback can resolve them. */
    if (fn->invoke) {
        PlatformRegistry *saved_platform = current_platform;
        BuiltinRegistry *saved_builtins = current_builtins;
        const EastSourceMap *saved_source_map = g_current_source_map;
        current_platform = fn->platform;
        current_builtins = fn->builtins;
        if (fn->source_map) g_current_source_map = fn->source_map;
        east_call_depth++;
        EvalResult r = held_whole(fn->invoke(fn, args, num_args), NULL);
        east_call_depth--;
        collect_after_call();
        current_platform = saved_platform;
        current_builtins = saved_builtins;
        g_current_source_map = saved_source_map;
        return r;
    }

    /* Lazy IR conversion: beast2-decoded functions defer convert_ir to first call */
    if (!fn->ir && fn->source_ir) {
        char *why = east_compile_lazy(fn);
        if (why) return held_whole(eval_error_at_owned(why, NULL), NULL);
    }
    if (!fn->ir) return eval_error("function has no IR body");

    /* Save and set current platform/builtins/source_map for nested access */
    PlatformRegistry *saved_platform = current_platform;
    BuiltinRegistry *saved_builtins = current_builtins;
    const EastSourceMap *saved_source_map = g_current_source_map;
    current_platform = fn->platform;
    current_builtins = fn->builtins;
    if (fn->source_map) g_current_source_map = fn->source_map;

    east_call_depth++;

    EvalResult result;
    Environment *call_env = frame_for(fn->captures, fn->scope);
    if (call_env) {
        /* Bind arguments to their parameter cells (or names, for a function
         * compiled without a scope). The frame retains each value. */
        for (size_t i = 0; i < fn->num_params && i < num_args; i++) {
            bind_var(call_env, i, fn->param_names[i], args[i]);
        }

        prof_enter(fn->ir, fn->name, fn->loc_id, g_current_source_map, 0);
        result = eval_ir(fn->ir, call_env, fn->platform, fn->builtins);
        prof_exit();
        frame_release(call_env);
    } else {
        result = eval_error(EVAL_NO_MEMORY);
    }
    result = held_whole(result, NULL);

    /* If body returned via IR_RETURN, unwrap to EVAL_OK */
    if (result.status == EVAL_RETURN) {
        EastValue *ret_val = result.value;
        eval_result_free(&result);
        result = eval_ok(ret_val);
    }

    east_call_depth--;
    collect_after_call();

    /* Restore saved platform/builtins/source_map */
    current_platform = saved_platform;
    current_builtins = saved_builtins;
    g_current_source_map = saved_source_map;

    return result;
}

EastValue *east_foreign_function(EastInvokeFn invoke, void *userdata,
                                 void (*invoke_release)(void *userdata), EastType *fn_type)
{
    EastCompiledFn *fn = east_calloc(1, sizeof(EastCompiledFn));
    if (!fn) {
        if (invoke_release) invoke_release(userdata);
        return NULL;
    }
    fn->invoke = invoke;
    fn->invoke_userdata = userdata;
    fn->invoke_release = invoke_release;
    fn->fn_type = fn_type; /* borrowed, per struct contract */
    EastValue *value = east_function_value(fn);
    /* Without the value, the function is freed — which hands the userdata to
     * invoke_release, as the failure above does: on a NULL the userdata is
     * always released. */
    if (!value) east_compiled_fn_free(fn);
    return value;
}

void east_compiled_fn_free(EastCompiledFn *fn)
{
    if (!fn) return;

    /* Foreign-runtime cleanup (e.g. release a handle held by an embedding host).
     * Must run before releasing IR/captures so user data can still reference
     * them if needed. */
    if (fn->invoke_release) {
        fn->invoke_release(fn->invoke_userdata);
        fn->invoke_release = NULL;
        fn->invoke_userdata = NULL;
        fn->invoke = NULL;
    }

    if (fn->ir) {
        ir_node_release(fn->ir);
        fn->ir = NULL;
    }

    if (fn->captures) {
        env_release(fn->captures);
        fn->captures = NULL;
    }

    if (fn->param_names) {
        for (size_t i = 0; i < fn->num_params; i++) {
            east_free(fn->param_names[i]);
        }
        east_free(fn->param_names);
        fn->param_names = NULL;
    }

    if (fn->source_ir) {
        east_value_release(fn->source_ir);
        fn->source_ir = NULL;
    }

    if (fn->source_map) {
        east_source_map_release(fn->source_map);
        fn->source_map = NULL;
    }

    if (fn->platform) {
        platform_registry_release(fn->platform);
        fn->platform = NULL;
    }

    ir_scope_release(fn->scope);
    fn->scope = NULL;
    east_free(fn->name);
    fn->name = NULL;

    east_free(fn);
}

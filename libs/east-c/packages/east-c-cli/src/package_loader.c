/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* Opens a platform package's shared library — see package_loader.h.
 *
 * Where it is looked for, in order:
 *   1. EAST_C_PACKAGE_PATH: directories (PATH-style) holding the library;
 *      when set, nothing else is searched. The npm launcher sets it to the
 *      lib/ of each installed @elaraai/<package>-<target>.
 *   2. Beside the binary, the npm per-platform package of the same name:
 *      <bin dir>/../<package>-<target>/lib/ (a flat node_modules).
 *   3. The system directory, /usr/local/lib/east-c/<package>/lib/
 *      (what the Docker tier links the installed package to).
 *   4. The build tree: <bin dir>/../<package>/.
 */
#include "package_loader.h"

#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#ifdef _WIN32
#include <windows.h>
#else
#include <dlfcn.h>
#include <limits.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
#endif

#ifndef EAST_RUNTIME_VERSION
#define EAST_RUNTIME_VERSION "unknown"
#endif

/* The system-wide package directory (Unix). */
#ifndef EAST_C_PACKAGE_DIR
#define EAST_C_PACKAGE_DIR "/usr/local/lib/east-c"
#endif

/* This binary's platform, as the npm packages name it. */
#if defined(__linux__) && defined(__x86_64__)
#define EAST_C_TARGET "linux-x64"
#elif defined(__linux__) && defined(__aarch64__)
#define EAST_C_TARGET "linux-arm64"
#elif defined(__APPLE__) && defined(__aarch64__)
#define EAST_C_TARGET "darwin-arm64"
#elif defined(__APPLE__) && defined(__x86_64__)
#define EAST_C_TARGET "darwin-x64"
#elif defined(_WIN32)
#define EAST_C_TARGET "win32-x64"
#else
#define EAST_C_TARGET "unknown"
#endif

#ifdef _WIN32
#define LIB_PREFIX ""
#define LIB_SUFFIX ".dll"
#define PATH_LIST_SEP ';'
#elif defined(__APPLE__)
#define LIB_PREFIX "lib"
#define LIB_SUFFIX ".dylib"
#define PATH_LIST_SEP ':'
#else
#define LIB_PREFIX "lib"
#define LIB_SUFFIX ".so"
#define PATH_LIST_SEP ':'
#endif

/* The packages, in the order the messages list them. */
static const EastPackageInfo PACKAGES[] = {
    {"east-c-datascience", "datascience", "OR-Tools, XGBoost and the neural networks",
     "east_datascience", "EAST_C_DATASCIENCE"},
    {"east-c-llm", "llm", "language models on llama.cpp", "east_llm", "EAST_C_LLM"},
};
#define NUM_PACKAGES (sizeof PACKAGES / sizeof PACKAGES[0])

#define MAX_CANDIDATES 16
#define PATH_CAP 4096

typedef struct {
    char paths[MAX_CANDIDATES][PATH_CAP];
    int count;
    bool from_env; /* EAST_C_PACKAGE_PATH named them, and nothing else is searched */
} Candidates;

static void add_candidate(Candidates *c, const char *fmt, ...)
{
    if (c->count >= MAX_CANDIDATES) return;
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(c->paths[c->count], PATH_CAP, fmt, ap);
    va_end(ap);
    if (n > 0 && n < PATH_CAP) c->count++;
}

/* The directory holding the running executable, symlinks resolved. */
static bool executable_dir(char *buf, size_t len)
{
#ifdef _WIN32
    DWORD n = GetModuleFileNameA(NULL, buf, (DWORD)len);
    if (n == 0 || n >= len) return false;
    for (char *p = buf; *p; p++)
        if (*p == '\\') *p = '/';
#elif defined(__APPLE__)
    char raw[PATH_MAX];
    uint32_t size = sizeof raw;
    if (_NSGetExecutablePath(raw, &size) != 0) return false;
    char real[PATH_MAX];
    if (!realpath(raw, real)) return false;
    size_t real_len = strlen(real);
    if (real_len >= len) return false;
    memcpy(buf, real, real_len + 1);
#else
    ssize_t n = readlink("/proc/self/exe", buf, len - 1);
    if (n <= 0 || (size_t)n >= len - 1) return false;
    buf[n] = '\0';
#endif
    char *slash = strrchr(buf, '/');
    if (!slash) return false;
    *slash = '\0';
    return true;
}

static void candidates_for(const char *package, Candidates *c)
{
    memset(c, 0, sizeof *c);
    char libname[256];
    snprintf(libname, sizeof libname, "%s%s%s", LIB_PREFIX, package, LIB_SUFFIX);

    const char *env = getenv("EAST_C_PACKAGE_PATH");
    if (env && *env) {
        c->from_env = true;
        const char *p = env;
        while (*p) {
            const char *end = strchr(p, PATH_LIST_SEP);
            size_t n = end ? (size_t)(end - p) : strlen(p);
            if (n > 0 && n < PATH_CAP - 300) {
                char dir[PATH_CAP];
                memcpy(dir, p, n);
                dir[n] = '\0';
                add_candidate(c, "%s/%s", dir, libname);
            }
            p = end ? end + 1 : p + n;
        }
        return;
    }

    char exe[PATH_CAP];
    bool have_exe = executable_dir(exe, sizeof exe);
    if (have_exe) add_candidate(c, "%s/../%s-%s/lib/%s", exe, package, EAST_C_TARGET, libname);
#ifndef _WIN32
    add_candidate(c, "%s/%s/lib/%s", EAST_C_PACKAGE_DIR, package, libname);
#endif
    if (have_exe) add_candidate(c, "%s/../%s/%s", exe, package, libname);
}

static bool file_exists(const char *path)
{
    struct stat st;
    if (stat(path, &st) != 0) return false;
#ifdef _WIN32
    return (st.st_mode & _S_IFREG) != 0;
#else
    return S_ISREG(st.st_mode);
#endif
}

void east_package_search_paths(const char *package, char *buf, size_t len)
{
    Candidates c;
    candidates_for(package, &c);
    size_t used = 0;
    buf[0] = '\0';
    for (int i = 0; i < c.count && used + 4 < len; i++) {
        int n = snprintf(buf + used, len - used, "  %s\n", c.paths[i]);
        if (n < 0) break;
        used += (size_t)n < len - used ? (size_t)n : len - used - 1;
    }
}

static void *open_library(const char *path, char *err, size_t err_len)
{
#ifdef _WIN32
    HMODULE h = LoadLibraryA(path);
    if (!h) snprintf(err, err_len, "LoadLibrary failed with error %lu", GetLastError());
    return (void *)h;
#else
    void *h = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!h) {
        const char *reason = dlerror();
        snprintf(err, err_len, "%s", reason ? reason : "dlopen failed");
    }
    return h;
#endif
}

static void *library_symbol(void *lib, const char *name)
{
#ifdef _WIN32
    return (void *)GetProcAddress((HMODULE)lib, name);
#else
    return dlsym(lib, name);
#endif
}

static void close_library(void *lib)
{
#ifdef _WIN32
    FreeLibrary((HMODULE)lib);
#else
    dlclose(lib);
#endif
}

const EastPackageInfo *east_packages_known(size_t *count)
{
    *count = NUM_PACKAGES;
    return PACKAGES;
}

const EastPackageInfo *east_package_named(const char *name)
{
    for (size_t i = 0; i < NUM_PACKAGES; i++) {
        if (strcmp(name, PACKAGES[i].name) == 0 || strcmp(name, PACKAGES[i].shorthand) == 0) {
            return &PACKAGES[i];
        }
    }
    return NULL;
}

/* One of a package's entry points; NULL when the library lacks it. */
static void *entry_point(void *lib, const EastPackageInfo *info, const char *name)
{
    char symbol[128];
    snprintf(symbol, sizeof symbol, "%s_%s", info->prefix, name);
    return library_symbol(lib, symbol);
}

/* What a package's opening came to, kept for the life of the process. */
typedef struct {
    EastPackage pkg;
    char path[PATH_CAP];
    char err[8192];
    int state; /* 0 untried, 1 open, -1 failed */
} Opened;

/* Opens the library; on failure the reason is in `o->err`. */
static bool open_package(const EastPackageInfo *info, Opened *o)
{
    const char *package = info->name;
    Candidates c;
    candidates_for(package, &c);
    const char *found = NULL;
    for (int i = 0; i < c.count; i++) {
        if (file_exists(c.paths[i])) {
            found = c.paths[i];
            break;
        }
    }
    if (!found) {
        char searched[2048];
        east_package_search_paths(package, searched, sizeof searched);
        if (strcmp(EAST_C_TARGET, "linux-x64") == 0) {
            snprintf(o->err, sizeof o->err,
                     "%s is not installed. It is the npm package @elaraai/%s, added beside "
                     "@elaraai/east-c-cli (npm install @elaraai/%s); or set EAST_C_PACKAGE_PATH to "
                     "the directory holding %s%s%s.%s Looked in:\n%s",
                     package, package, package, LIB_PREFIX, package, LIB_SUFFIX,
                     c.from_env ? " EAST_C_PACKAGE_PATH is set, so only it was searched." : "",
                     searched);
        } else {
            snprintf(
                o->err, sizeof o->err,
                "%s is not installed: it is published for linux-x64 only. On " EAST_C_TARGET
                ", build it (libs/east-c: make build %s=ON) and set EAST_C_PACKAGE_PATH to the "
                "directory holding %s%s%s. Looked in:\n%s",
                package, info->build_option, LIB_PREFIX, package, LIB_SUFFIX, searched);
        }
        return false;
    }

    /* The path as the loader and the messages name it: no `..` from the
     * binary's directory, no symlink. */
    snprintf(o->path, sizeof o->path, "%s", found);
#ifndef _WIN32
    char real[PATH_MAX];
    if (realpath(found, real)) snprintf(o->path, sizeof o->path, "%s", real);
#endif

    char reason[1024];
    void *lib = open_library(o->path, reason, sizeof reason);
    if (!lib) {
        snprintf(o->err, sizeof o->err,
                 "%s at %s did not load: %s. Its libraries sit beside it in the installed package; "
                 "a missing one means an incomplete install, and a missing GLIBC or GLIBCXX "
                 "version a system older than the package's floor.",
                 package, o->path, reason);
        return false;
    }

    /* dlsym answers an object pointer; through uintptr_t is the conversion C
     * allows. */
    void (*register_all)(PlatformRegistry *) =
        (void (*)(PlatformRegistry *))(uintptr_t)entry_point(lib, info, "register_all");
    const char *(*version)(void) =
        (const char *(*)(void))(uintptr_t)entry_point(lib, info, "version");
    const char *(*libraries)(void) =
        (const char *(*)(void))(uintptr_t)entry_point(lib, info, "libraries");
    if (!register_all || !version || !libraries) {
        snprintf(o->err, sizeof o->err,
                 "%s is not an %s library: it lacks the package's entry points", o->path, package);
        close_library(lib);
        return false;
    }
    if (strcmp(version(), EAST_RUNTIME_VERSION) != 0) {
        snprintf(o->err, sizeof o->err,
                 "%s %s at %s does not match east-c %s: install the same version of @elaraai/%s "
                 "and @elaraai/east-c-cli",
                 package, version(), o->path, EAST_RUNTIME_VERSION, package);
        close_library(lib);
        return false;
    }

    o->pkg.info = info;
    o->pkg.register_all = register_all;
    o->pkg.version = version;
    o->pkg.libraries = libraries;
    o->pkg.path = o->path;
    return true;
}

const EastPackage *east_package_open(const EastPackageInfo *info, char *err, size_t err_len)
{
    static Opened opened[NUM_PACKAGES];
    Opened *o = &opened[info - PACKAGES];
    if (o->state == 0) o->state = open_package(info, o) ? 1 : -1;
    if (o->state == 1) return &o->pkg;
    snprintf(err, err_len, "%s", o->err);
    return NULL;
}

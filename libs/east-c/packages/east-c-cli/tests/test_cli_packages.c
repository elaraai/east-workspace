/*
 * CLI package gate: east-c-datascience and east-c-llm are libraries the binary
 * opens at run time (src/package_loader.c), not part of the binary.
 *
 * A copy of the binary in a directory of its own, with EAST_C_PACKAGE_PATH
 * naming an empty directory, has no package: `version -p <package>` reports
 * it as not installed with how to install it (exit 0 — a report), and
 * `run <file> -p <package>` refuses with the same before reading the file
 * (exit 1). A name no package has is refused with the names there are. With a
 * package built — its library passed as an argument, known by its file's name —
 * the build tree's binary opens it beside itself: `version` names the package,
 * its version, the libraries it runs on and where it was found; and the copied
 * binary opens it from the directory EAST_C_PACKAGE_PATH names.
 *
 * usage: test_cli_packages <east-c-binary> <scratch-dir> [<package-library>...]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#ifdef _WIN32
#include <direct.h>
#define mkdir_p(p) _mkdir(p)
#define setenv_kv(k, v) _putenv_s(k, v)
#else
#include <fcntl.h>
#include <sys/wait.h>
#include <unistd.h>
#define mkdir_p(p) mkdir(p, 0755)
#define setenv_kv(k, v) setenv(k, v, 1)
#endif

#ifndef EAST_RUNTIME_VERSION
#define EAST_RUNTIME_VERSION "unknown"
#endif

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

static char *read_file(const char *path)
{
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    if (len < 0) {
        fclose(f);
        return NULL;
    }
    fseek(f, 0, SEEK_SET);
    char *buf = malloc((size_t)len + 1);
    if (!buf) {
        fclose(f);
        return NULL;
    }
    size_t rd = fread(buf, 1, (size_t)len, f);
    fclose(f);
    buf[rd] = '\0';
    return buf;
}

static int copy_file(const char *from, const char *to)
{
    FILE *in = fopen(from, "rb");
    if (!in) return -1;
#ifdef _WIN32
    FILE *out = fopen(to, "wb");
#else
    int fd = open(to, O_CREAT | O_WRONLY | O_TRUNC, 0755);
    FILE *out = fd >= 0 ? fdopen(fd, "wb") : NULL;
    if (!out && fd >= 0) close(fd);
#endif
    if (!out) {
        fclose(in);
        return -1;
    }
    char buf[65536];
    size_t n;
    while ((n = fread(buf, 1, sizeof buf, in)) > 0)
        fwrite(buf, 1, n, out);
    fclose(in);
    fclose(out);
    return 0;
}

/* Runs one CLI invocation with stdout and stderr captured; the exit code. */
static int run_cli(const char *cmdline, const char *out_path, const char *err_path)
{
    char full[32768];
#ifdef _WIN32
    snprintf(full, sizeof full, "\"%s > \"%s\" 2> \"%s\"\"", cmdline, out_path, err_path);
#else
    snprintf(full, sizeof full, "%s > \"%s\" 2> \"%s\"", cmdline, out_path, err_path);
#endif
    int rc = system(full);
#ifndef _WIN32
    rc = rc == -1 ? -1 : WEXITSTATUS(rc);
#endif
    return rc;
}

static const char *dir_of(const char *path, char *buf, size_t cap)
{
    snprintf(buf, cap, "%s", path);
    char *slash = strrchr(buf, '/');
#ifdef _WIN32
    char *back = strrchr(buf, '\\');
    if (!slash || (back && back > slash)) slash = back;
#endif
    if (slash)
        *slash = '\0';
    else
        snprintf(buf, cap, ".");
    return buf;
}

/* A package, the option that builds it, and what `version` says it runs on. */
typedef struct {
    const char *name;
    const char *build_option;
    const char *runs_on[5];
} Package;

static const Package PACKAGES[] = {
    {"east-c-datascience",
     "EAST_C_DATASCIENCE",
     {"platform functions; OR-Tools 9.", "XGBoost 3.", "LightGBM 4.", "NOMAD 4.", "libtorch"}},
    {"east-c-llm", "EAST_C_LLM", {"(6 platform functions; llama.cpp b", "CPU"}},
};

/* Unsets EAST_C_PACKAGE_PATH, so the places it stands in for are searched. */
static void unset_package_path(void)
{
#ifdef _WIN32
    _putenv("EAST_C_PACKAGE_PATH=");
#else
    unsetenv("EAST_C_PACKAGE_PATH");
#endif
}

/* The package missing: reported by `version`, refused by `run`. */
static void check_missing(const Package *p, const char *copy, const char *scratch,
                          const char *empty_dir, const char *out_path, const char *err_path)
{
    char cmd[16384], want[256];

    /* 1. No package where the copy looks: version reports it, exit 0. */
    setenv_kv("EAST_C_PACKAGE_PATH", empty_dir);
    snprintf(cmd, sizeof cmd, "\"%s\" version -p %s", copy, p->name);
    int rc = run_cli(cmd, out_path, err_path);
    char *out = read_file(out_path);
    const char *said = out ? out : "(none)";
    CHECK(rc == 0, "version with %s missing exited %d", p->name, rc);
    snprintf(want, sizeof want, "%s: %s is not installed", p->name, p->name);
    CHECK(strstr(said, want), "version did not report %s as not installed:\n%s", p->name, said);
    char npm[256], make[256];
    snprintf(npm, sizeof npm, "npm install @elaraai/%s", p->name);
    snprintf(make, sizeof make, "make build %s=ON", p->build_option);
    CHECK(strstr(said, npm) || strstr(said, make), "the report does not say how to install %s:\n%s",
          p->name, said);
    CHECK(strstr(said, "EAST_C_PACKAGE_PATH"), "the report does not name EAST_C_PACKAGE_PATH:\n%s",
          said);
    CHECK(strstr(said, empty_dir), "the report does not list the directory searched:\n%s", said);
    free(out);

    /* 2. run refuses before reading anything, exit 1, the same reason. */
    snprintf(cmd, sizeof cmd, "\"%s\" run \"%s/nothing.json\" -p %s", copy, scratch, p->name);
    rc = run_cli(cmd, out_path, err_path);
    char *err = read_file(err_path);
    said = err ? err : "(none)";
    CHECK(rc == 1, "run with %s missing exited %d", p->name, rc);
    snprintf(want, sizeof want, "Error: %s is not installed", p->name);
    CHECK(strstr(said, want), "run did not refuse naming %s:\n%s", p->name, said);
    CHECK(!strstr(said, "nothing.json"), "run read the file before the packages:\n%s", said);
    free(err);
}

/* The package built, its library at `library`: opened from both places. */
static void check_opens(const Package *p, const char *library, const char *binary, const char *copy,
                        const char *out_path, const char *err_path)
{
    char cmd[16384], want[256], lib_dir[4096];
    dir_of(library, lib_dir, sizeof lib_dir);

    /* 3. The build tree's binary opens the library beside it. */
    unset_package_path();
    snprintf(cmd, sizeof cmd, "\"%s\" version -p %s", binary, p->name);
    int rc = run_cli(cmd, out_path, err_path);
    char *out = read_file(out_path);
    char *err = read_file(err_path);
    const char *said = out ? out : "(none)";
    CHECK(rc == 0, "version with %s built exited %d:\n%s", p->name, rc, err ? err : "");
    snprintf(want, sizeof want, "%s " EAST_RUNTIME_VERSION " (", p->name);
    CHECK(strstr(said, want), "version did not name %s at the runtime's version:\n%s", p->name,
          said);
    for (size_t i = 0; i < sizeof p->runs_on / sizeof p->runs_on[0] && p->runs_on[i]; i++)
        CHECK(strstr(said, p->runs_on[i]), "version did not say \"%s\":\n%s", p->runs_on[i], said);
    CHECK(strstr(said, lib_dir), "version did not say where %s was found:\n%s", p->name, said);
    free(out);
    free(err);

    /* 4. The copy opens it from the directory EAST_C_PACKAGE_PATH names. */
    setenv_kv("EAST_C_PACKAGE_PATH", lib_dir);
    snprintf(cmd, sizeof cmd, "\"%s\" version -p %s", copy, p->name);
    rc = run_cli(cmd, out_path, err_path);
    out = read_file(out_path);
    said = out ? out : "(none)";
    CHECK(rc == 0, "version through EAST_C_PACKAGE_PATH exited %d", rc);
    CHECK(strstr(said, p->runs_on[0]), "the copy did not open %s through EAST_C_PACKAGE_PATH:\n%s",
          p->name, said);
    free(out);
}

int main(int argc, char **argv)
{
    if (argc < 3) {
        fprintf(stderr, "usage: %s <east-c-binary> <scratch-dir> [<package-library>...]\n",
                argv[0]);
        return 2;
    }
    const char *binary = argv[1];
    const char *scratch = argv[2];

    char bin_dir[4096], empty_dir[4096], copy[8192], out_path[4096], err_path[4096];
    snprintf(bin_dir, sizeof bin_dir, "%s/bin", scratch);
    snprintf(empty_dir, sizeof empty_dir, "%s/empty", scratch);
    mkdir_p(scratch);
    mkdir_p(bin_dir);
    mkdir_p(empty_dir);
#ifdef _WIN32
    snprintf(copy, sizeof copy, "%s/east-c.exe", bin_dir);
#else
    snprintf(copy, sizeof copy, "%s/east-c", bin_dir);
#endif
    snprintf(out_path, sizeof out_path, "%s/out.txt", scratch);
    snprintf(err_path, sizeof err_path, "%s/err.txt", scratch);
    if (copy_file(binary, copy) != 0) {
        fprintf(stderr, "cannot copy %s to %s\n", binary, copy);
        return 2;
    }

    for (size_t i = 0; i < sizeof PACKAGES / sizeof PACKAGES[0]; i++) {
        const Package *p = &PACKAGES[i];
        check_missing(p, copy, scratch, empty_dir, out_path, err_path);
        const char *library = NULL;
        for (int a = 3; a < argc; a++) {
            const char *file = strrchr(argv[a], '/');
            if (strstr(file ? file : argv[a], p->name)) library = argv[a];
        }
        if (library)
            check_opens(p, library, binary, copy, out_path, err_path);
        else
            printf("cli_packages: no %s build: its opening untested\n", p->name);
    }

    /* A name no package has: refused, with the names there are. */
    char cmd[16384];
    snprintf(cmd, sizeof cmd, "\"%s\" run \"%s/nothing.json\" -p east-c-nothing", copy, scratch);
    int rc = run_cli(cmd, out_path, err_path);
    char *err = read_file(err_path);
    const char *said = err ? err : "(none)";
    CHECK(rc == 1, "run with an unknown package exited %d", rc);
    CHECK(strstr(said, "Unknown platform package: east-c-nothing"), "it was not refused:\n%s",
          said);
    CHECK(strstr(said, "east-c-std"), "the refusal does not name east-c-std:\n%s", said);
    for (size_t i = 0; i < sizeof PACKAGES / sizeof PACKAGES[0]; i++)
        CHECK(strstr(said, PACKAGES[i].name), "the refusal does not name %s:\n%s", PACKAGES[i].name,
              said);
    free(err);

    printf("cli_packages: %d failure(s)\n", failures);
    return failures ? 1 : 0;
}

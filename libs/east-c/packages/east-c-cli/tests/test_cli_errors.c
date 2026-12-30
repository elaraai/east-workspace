/*
 * CLI error paths gate.
 *
 * Spawns the built `east-c` binary on inputs it must refuse with its ordinary
 * error status and a message, never a crash:
 *
 *   1. a program whose one parameter prints longer than 4 KB, run with no
 *      inputs: the count message with the whole signature, by `run` and by
 *      `exec`;
 *   2. a unit whose output is emitted, around a program with no parameters;
 *   3. a merge unit of an array's parts or a value's, which no unit merges;
 *   4. (POSIX) a program read from a pipe, whose size cannot be told;
 *   5. (Linux) an output written to a device that is always full, by `-o` or
 *      on stdout — which exited 0 (#2109);
 *   6. a result nested too deeply for the format it is written in, to a file
 *      or to stdout — which exited 0, having written nothing (#2106).
 *
 * And (POSIX) the output `-o` creates is no one else's to write: under
 * umask(0) its mode is 0644, for a text output and a binary one.
 *
 * Every case scans the child's output for sanitizer reports (the ASan tree's
 * ctest pass runs this gate with an instrumented CLI).
 */
#include <east/compat.h>
#include <east/east.h>
#include <east/type_of_type.h>
#include <east/unit.h>

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#ifndef _WIN32
#include <sys/wait.h>
#include <unistd.h>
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

#define OUT_TXT "cli_errors_out.txt"

/* The whole of a file, NUL-terminated; NULL when it cannot be read. */
static char *read_whole(const char *path, size_t *len_out)
{
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    size_t cap = 4096, len = 0;
    char *buf = malloc(cap + 1);
    while (buf) {
        if (len == cap) {
            char *grown = realloc(buf, cap * 2 + 1);
            if (!grown) {
                free(buf);
                buf = NULL;
                break;
            }
            buf = grown;
            cap *= 2;
        }
        size_t n = fread(buf + len, 1, cap - len, f);
        len += n;
        if (n == 0) break;
    }
    fclose(f);
    if (!buf) return NULL;
    buf[len] = '\0';
    if (len_out) *len_out = len;
    return buf;
}

/* Runs a command line with stdout and stderr captured in OUT_TXT; returns its
 * exit status, or -1 when it did not exit (a crash). */
static int run(const char *cmd)
{
    size_t need = strlen(cmd) + sizeof(OUT_TXT) + 32;
    char *full = malloc(need);
    if (!full) return -1;
#ifdef _WIN32
    /* cmd.exe strips a leading quote unless the whole line is re-quoted. */
    snprintf(full, need, "\"%s > \"%s\" 2>&1\"", cmd, OUT_TXT);
#else
    snprintf(full, need, "%s > \"%s\" 2>&1", cmd, OUT_TXT);
#endif
    int rc = system(full);
    free(full);
    char *out = read_whole(OUT_TXT, NULL);
    if (out) {
        CHECK(strstr(out, "AddressSanitizer") == NULL && strstr(out, "LeakSanitizer") == NULL &&
                  strstr(out, "runtime error:") == NULL,
              "sanitizer report in child output:\n%s", out);
        free(out);
    }
#ifndef _WIN32
    if (rc == -1 || !WIFEXITED(rc)) return -1;
    return WEXITSTATUS(rc);
#else
    return rc;
#endif
}

/* Whether the last command's output holds `text`. */
static bool output_has(const char *text)
{
    char *out = read_whole(OUT_TXT, NULL);
    bool has = out && strstr(out, text) != NULL;
    if (!has)
        fprintf(stderr, "output does not hold \"%.200s...\":\n%.2000s\n", text, out ? out : "");
    free(out);
    return has;
}

/* A type as the runners print it. Allocated. */
static char *print_type(EastType *t)
{
    EastValue *tv = east_type_to_value(t);
    char *s = tv ? east_print_value(tv, east_type_type) : NULL;
    if (tv) east_value_release(tv);
    return s;
}

/* The signature of the one-parameter program in `path`, as the runners print
 * it: `(A) -> B`. Allocated; NULL when it cannot be read. */
static char *expected_signature(const char *path)
{
    size_t len = 0;
    uint8_t *data = (uint8_t *)read_whole(path, &len);
    if (!data) return NULL;
    EastValue *ir_value = NULL;
    IRNode *ir = east_beast2_decode_ir(data, len, &ir_value, NULL);
    free(data);
    char *sig = NULL;
    if (ir && ir->type && ir->type->kind == EAST_TYPE_FUNCTION &&
        ir->type->data.function.num_inputs == 1) {
        char *in = print_type(ir->type->data.function.inputs[0]);
        char *out = print_type(ir->type->data.function.output);
        if (in && out) {
            size_t need = strlen(in) + strlen(out) + 16;
            sig = malloc(need);
            if (sig) snprintf(sig, need, "(%s) -> %s", in, out);
        }
        free(in);
        free(out);
    }
    if (ir) ir_node_release(ir);
    if (ir_value) east_value_release(ir_value);
    return sig;
}

/* The type of a unit's work of kind `kind`. */
static EastType *work_type_of(const char *kind)
{
    EastType *work_type = east_unit_type()->data.struct_.fields[0].type;
    return work_type->data.variant.cases[east_variant_type_case_idx(work_type, kind)].type;
}

/* An output of kind `kind` (value, array or set, or dict or changes with no
 * merge) at `output`. */
static EastValue *output_at(const char *kind, const char *output, EastType *output_type)
{
    EastType *to_type =
        output_type->data.variant.cases[east_variant_type_case_idx(output_type, kind)].type;
    EastValue *to = east_string(output);
    if (to_type->kind == EAST_TYPE_STRUCT) {
        static const char *to_names[2] = {"dir", "merge"};
        EastType *merge_type = to_type->data.struct_.fields[1].type;
        EastValue *to_fields[2] = {to, east_variant_new("none", east_null(), merge_type)};
        to = east_struct_new_owned(to_names, to_fields, 2, to_type);
    }
    EastValue *out = east_variant_new(kind, to, output_type);
    east_value_release(to);
    return out;
}

/* Writes a unit whose work is `body`, of kind `kind` and taken here, its
 * result to `result`. */
static bool write_work(const char *unit_path, const char *kind, EastValue *body, const char *result)
{
    static const char *unit_names[5] = {"work", "platforms", "threads", "fetch", "result"};
    EastType *unit_type = east_unit_type();
    EastValue *work = east_variant_new(kind, body, unit_type->data.struct_.fields[0].type);
    east_value_release(body);
    EastValue *fields[5] = {work, east_array_new(&east_string_type), east_integer(1),
                            east_boolean(false), east_string(result)};
    EastValue *unit = east_struct_new_owned(unit_names, fields, 5, unit_type);
    ByteBuffer *bytes = unit ? east_beast2_encode_full(unit, unit_type) : NULL;
    if (unit) east_value_release(unit);
    if (!bytes) return false;
    FILE *f = east_fopen_write(unit_path, "wb");
    bool ok = f && fwrite(bytes->data, 1, bytes->len, f) == bytes->len;
    if (f) ok = fclose(f) == 0 && ok;
    byte_buffer_free(bytes);
    return ok;
}

/* Writes a run unit: `program` with no inputs, its output of kind `kind` at
 * `output` (output_at), its result to `result`. */
static bool write_unit(const char *unit_path, const char *program, const char *kind,
                       const char *output, const char *result)
{
    static const char *names[4] = {"program", "inputs", "output", "decode"};
    EastType *type = work_type_of("run");
    EastValue *fields[4] = {
        east_string(program), east_array_new(&east_string_type),
        output_at(kind, output, type->data.struct_.fields[2].type),
        east_variant_new("lazy", east_null(), type->data.struct_.fields[3].type)};
    return write_work(unit_path, "run", east_struct_new_owned(names, fields, 4, type), result);
}

/* Writes a merge unit of no parts, its output of kind `kind` at `output`
 * (output_at), its result to `result`. */
static bool write_merge_unit(const char *unit_path, const char *kind, const char *output,
                             const char *result)
{
    static const char *names[3] = {"parts", "range", "output"};
    EastType *type = work_type_of("merge");
    EastValue *fields[3] = {
        east_array_new(&east_string_type),
        east_variant_new("none", east_null(), type->data.struct_.fields[1].type),
        output_at(kind, output, type->data.struct_.fields[2].type)};
    return write_work(unit_path, "merge", east_struct_new_owned(names, fields, 3, type), result);
}

static void test_wide_signature(const char *cli, const char *fixtures)
{
    char program[1024], cmd[4096];
    snprintf(program, sizeof(program), "%s/wide_signature.beast2", fixtures);
    char *signature = expected_signature(program);
    CHECK(signature != NULL, "wide signature: the fixture does not decode");
    if (!signature) return;
    CHECK(strlen(signature) > 4096, "wide signature: the fixture prints %zu bytes, not past 4 KB",
          strlen(signature));
    size_t need = strlen(signature) + 16;
    char *line = malloc(need);
    if (!line) {
        free(signature);
        return;
    }
    snprintf(line, need, "Signature: %s", signature);

    /* run, given none of its one input */
    snprintf(cmd, sizeof(cmd), "\"%s\" run \"%s\"", cli, program);
    CHECK(run(cmd) == 1, "wide signature: run must exit 1");
    CHECK(output_has("Function expects 1 inputs, got 0"), "wide signature: run's count message");
    CHECK(output_has(line), "wide signature: run prints the whole signature");

    /* exec, a unit that names no input */
    CHECK(write_unit("cli_errors_unit.beast2", program, "value", "cli_errors_value.beast2",
                     "cli_errors_result.beast2"),
          "wide signature: the unit could not be written");
    snprintf(cmd, sizeof(cmd), "\"%s\" exec cli_errors_unit.beast2", cli);
    CHECK(run(cmd) == 1, "wide signature: exec must exit 1");
    CHECK(output_has("Function expects 1 inputs, got 0"), "wide signature: exec's count message");
    CHECK(output_has(line), "wide signature: exec reports the whole signature");

    remove("cli_errors_unit.beast2");
    remove("cli_errors_result.beast2");
    free(line);
    free(signature);
}

static void test_emitted_output_without_parameters(const char *cli, const char *fixtures)
{
    static const char *const kinds[3] = {"set", "dict", "changes"};
    char program[1024], cmd[4096], refusal[64];
    snprintf(program, sizeof(program), "%s/zero_param.beast2", fixtures);
    snprintf(cmd, sizeof(cmd), "\"%s\" exec cli_errors_unit.beast2", cli);
    for (size_t i = 0; i < 3; i++) {
        CHECK(write_unit("cli_errors_unit.beast2", program, kinds[i], "cli_errors_emitted",
                         "cli_errors_result.beast2"),
              "emitted output: the unit of %s could not be written", kinds[i]);
        CHECK(run(cmd) == 1, "emitted output: exec of %s must exit 1 with a result", kinds[i]);
        snprintf(refusal, sizeof(refusal), "a %s output is emitted", kinds[i]);
        CHECK(output_has(refusal), "emitted output: the refusal of %s", kinds[i]);
        remove("cli_errors_unit.beast2");
        remove("cli_errors_result.beast2");
    }
}

static void test_merge_of_parts_that_do_not_merge(const char *cli)
{
    static const char *const refusals[2][2] = {
        {"array", "exec: an array's parts are concatenated, never merged: a merge unit takes set, "
                  "dict, changes or fold parts"},
        {"value", "exec: a value has no parts: a merge unit takes set, dict, changes or fold "
                  "parts"}};
    char cmd[4096];
    snprintf(cmd, sizeof(cmd), "\"%s\" exec cli_errors_unit.beast2", cli);
    for (size_t i = 0; i < 2; i++) {
        CHECK(write_merge_unit("cli_errors_unit.beast2", refusals[i][0], "cli_errors_merged",
                               "cli_errors_result.beast2"),
              "merge: the unit of %s could not be written", refusals[i][0]);
        CHECK(run(cmd) == 1, "merge: exec of %s must exit 1 with a result", refusals[i][0]);
        CHECK(output_has(refusals[i][1]), "merge: the refusal of %s", refusals[i][0]);
        remove("cli_errors_unit.beast2");
        remove("cli_errors_result.beast2");
    }
}

#ifndef _WIN32
static void test_program_from_a_pipe(const char *cli, const char *fixtures)
{
    /* The program is read from the CLI's standard input, a pipe: its size
     * cannot be told, so it is refused before anything is read. */
    char cmd[4096];
    remove("cli_errors_pipe.json");
    CHECK(symlink("/dev/stdin", "cli_errors_pipe.json") == 0, "pipe: symlink failed");
    snprintf(cmd, sizeof(cmd), "cat \"%s/emit_producer.beast2\" | \"%s\" run cli_errors_pipe.json",
             fixtures, cli);
    CHECK(run(cmd) == 1, "pipe: run must exit 1");
    CHECK(output_has("its size cannot be told"), "pipe: the refusal");
    remove("cli_errors_pipe.json");
}
#endif

#ifdef __linux__
static void test_output_to_a_full_device(const char *cli, const char *fixtures)
{
    /* Writes to /dev/full fail once they are flushed: the output is not
     * written, so the command fails, for a text output and a binary one. */
    static const char *const outputs[2] = {"cli_errors_full.json", "cli_errors_full.beast2"};
    char cmd[4096];
    for (size_t i = 0; i < 2; i++) {
        remove(outputs[i]);
        CHECK(symlink("/dev/full", outputs[i]) == 0, "full device: symlink failed");
        snprintf(cmd, sizeof(cmd), "\"%s\" run \"%s/zero_param.beast2\" -o %s", cli, fixtures,
                 outputs[i]);
        CHECK(run(cmd) == 1, "full device: run -o %s must exit 1", outputs[i]);
        CHECK(output_has("Cannot write file"), "full device: the refusal for %s", outputs[i]);
        remove(outputs[i]);
    }

    /* The same on stdout, by every command that prints what it made there. */
    static const char *const printers[3][2] = {{"run", "zero_param.beast2"},
                                               {"convert", "lifeline_unit.beast2"},
                                               {"ir normalize", "zero_param.beast2"}};
    for (size_t i = 0; i < 3; i++) {
        snprintf(cmd, sizeof(cmd), "(\"%s\" %s \"%s/%s\" > /dev/full)", cli, printers[i][0],
                 fixtures, printers[i][1]);
        CHECK(run(cmd) == 1, "full stdout: %s must exit 1", printers[i][0]);
        CHECK(output_has("Cannot write to stdout"), "full stdout: the refusal of %s",
              printers[i][0]);
    }
}
#endif

#ifndef _WIN32
static void test_output_mode(const char *cli, const char *fixtures)
{
    /* The CLI inherits the umask: under 0, what it creates is what it asks
     * for, which leaves group and others read access alone. */
    static const char *const outputs[2] = {"cli_errors_mode.json", "cli_errors_mode.beast2"};
    char cmd[4096];
    mode_t old = umask(0);
    for (size_t i = 0; i < 2; i++) {
        remove(outputs[i]);
        snprintf(cmd, sizeof(cmd), "\"%s\" run \"%s/zero_param.beast2\" -o %s", cli, fixtures,
                 outputs[i]);
        CHECK(run(cmd) == 0, "output mode: run -o %s must exit 0", outputs[i]);
        struct stat st;
        int mode = stat(outputs[i], &st) == 0 ? (int)(st.st_mode & 07777) : -1;
        CHECK(mode == 0644, "output mode: run -o %s creates mode %o under umask 0, not 644",
              outputs[i], (unsigned)mode);
        remove(outputs[i]);
    }
    umask(old);
}
#endif

/* Runs the list program for `nodes` nodes with its output in `output`, or on
 * stdout when that is NULL: its exit status. */
static int run_deep_list(const char *cli, const char *fixtures, int nodes, const char *output)
{
    char cmd[4096];
    FILE *f = east_fopen_write("cli_errors_nodes.json", "w");
    CHECK(f && fprintf(f, "\"%d\"", nodes) > 0 && fclose(f) == 0, "deep list: its input");
    snprintf(cmd, sizeof(cmd), "\"%s\" run \"%s/deep_list.beast2\" -i cli_errors_nodes.json%s%s",
             cli, fixtures, output ? " -o " : "", output ? output : "");
    int rc = run(cmd);
    remove("cli_errors_nodes.json");
    return rc;
}

static void test_deep_results(const char *cli, const char *fixtures)
{
    CHECK(run_deep_list(cli, fixtures, 3, NULL) == 0 && output_has(".cons (head=2, tail="),
          "deep list: a short one is printed");

    /* Too deep for East text and JSON, which hold 2048 levels; not for
     * beast2, which holds 8192. */
    CHECK(run_deep_list(cli, fixtures, 2500, NULL) == 1, "deep list: printing it must exit 1");
    CHECK(output_has("Error: East print failed"), "deep list: printing it says so");
    static const char *const outputs[3] = {"cli_errors_deep.east", "cli_errors_deep.json",
                                           "cli_errors_deep.beast2"};
    static const char *const refusals[2] = {"Error: East print failed",
                                            "Error: JSON encode failed"};
    for (size_t i = 0; i < 2; i++) {
        CHECK(run_deep_list(cli, fixtures, 2500, outputs[i]) == 1, "deep list: %s must exit 1",
              outputs[i]);
        CHECK(output_has(refusals[i]), "deep list: the refusal for %s", outputs[i]);
    }
    CHECK(run_deep_list(cli, fixtures, 2500, outputs[2]) == 0, "deep list: beast2 holds 2500");
    remove(outputs[2]);

    /* Too deep for beast2: refused, with the reason, and nothing written. */
    CHECK(run_deep_list(cli, fixtures, 100000, outputs[2]) == 1, "deep list: 100000 must exit 1");
    CHECK(output_has("Error: Beast2 encode failed: beast2: the value is nested too deeply"),
          "deep list: why beast2 does not hold it");
    struct stat st;
    CHECK(stat(outputs[2], &st) != 0, "deep list: a refused output is not written");
}

int main(int argc, char **argv)
{
    if (argc < 3) {
        fprintf(stderr, "usage: %s <east-c binary> <fixtures dir>\n", argv[0]);
        return 2;
    }
    const char *cli = argv[1];
    const char *fixtures = argv[2];
    east_type_of_type_init();

    test_wide_signature(cli, fixtures);
    test_emitted_output_without_parameters(cli, fixtures);
    test_merge_of_parts_that_do_not_merge(cli);
    test_deep_results(cli, fixtures);
#ifndef _WIN32
    test_program_from_a_pipe(cli, fixtures);
    test_output_mode(cli, fixtures);
#endif
#ifdef __linux__
    test_output_to_a_full_device(cli, fixtures);
#endif

    remove(OUT_TXT);
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_cli_errors: OK\n");
    return 0;
}

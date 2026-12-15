/*
 * A patch job's fold — see unit_fold.h for the contract.
 */

#include <east/compat.h>

#include "unit_fold.h"
#include "unit_files.h"

#include <east/compiler.h>
#include <east/ir.h>
#include <east/ir_normalize.h>
#include <east/serialization.h>
#include <east/type_of_type.h>

#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

struct EastUnitFold {
    IRNode *ir;
    EastCompiledFn *fn; /* holds the file's source map */
    EastType *change;   /* the function's third input: interned, never freed */
};

/* An allocated, formatted sentence. NULL when out of memory. */
static char *sentence(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int len = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    if (len < 0) return NULL;
    char *out = malloc((size_t)len + 1);
    if (!out) return NULL;
    va_start(ap, fmt);
    vsnprintf(out, (size_t)len + 1, fmt, ap);
    va_end(ap);
    return out;
}

/* ================================================================== */
/*  What the unit shares with it                                       */
/* ================================================================== */

static char lower(char c)
{
    return c >= 'A' && c <= 'Z' ? (char)(c - 'A' + 'a') : c;
}

/* Whether the `len` characters at `text` are `word`, whatever their case. */
static bool is_word(const char *text, size_t len, const char *word)
{
    if (strlen(word) != len) return false;
    for (size_t i = 0; i < len; i++)
        if (lower(text[i]) != word[i]) return false;
    return true;
}

EastUnitFileFormat east_unit_file_format(const char *path)
{
    size_t end = strlen(path);
    while (end > 0 && (path[end - 1] == '/' || path[end - 1] == '\\'))
        end--;
    size_t start = end;
    while (start > 0 && path[start - 1] != '/' && path[start - 1] != '\\')
        start--;
    const char *base = path + start;
    size_t len = end - start;
    if (len == 2 && base[0] == '.' && base[1] == '.') return EAST_UNIT_FILE_OTHER;
    size_t dot = len;
    while (dot > 0 && base[dot - 1] != '.')
        dot--;
    /* No dot, or only a leading one: no extension. */
    if (dot < 2) return EAST_UNIT_FILE_OTHER;
    const char *ext = base + dot;
    size_t ext_len = len - dot;
    if (is_word(ext, ext_len, "beast2") || is_word(ext, ext_len, "beast"))
        return EAST_UNIT_FILE_BEAST2;
    if (is_word(ext, ext_len, "east")) return EAST_UNIT_FILE_EAST;
    if (is_word(ext, ext_len, "json")) return EAST_UNIT_FILE_JSON;
    return EAST_UNIT_FILE_OTHER;
}

char *east_unit_print_type(EastType *type)
{
    if (!type) return NULL;
    if (!east_type_type) east_type_of_type_init();
    EastValue *value = east_type_to_value(type);
    EastValue *canonical = value ? east_type_value_normalize(value) : NULL;
    char *printed = canonical ? east_print_value(canonical, east_type_type) : NULL;
    if (canonical) east_value_release(canonical);
    if (value) east_value_release(value);
    return printed;
}

EastType *east_unit_option_type(EastType *type)
{
    const char *names[2] = {"none", "some"};
    EastType *types[2] = {&east_null_type, type};
    return east_variant_type(names, types, 2);
}

/* ================================================================== */
/*  Loading                                                            */
/* ================================================================== */

/* The function in the file's bytes, read in the file's encoding, with the
 * source map a beast2 file carries (the caller's reference; East text and
 * JSON carry none). NULL for bytes that are no IR, or IR that is no function. */
static IRNode *read_function(EastUnitFileFormat format, const uint8_t *data, size_t len,
                             EastSourceMap **map_out)
{
    *map_out = NULL;
    if (!east_type_type) east_type_of_type_init();
    IRNode *ir = NULL;
    if (format == EAST_UNIT_FILE_BEAST2) {
        ir = east_beast2_decode_ir(data, len, NULL, map_out);
    } else {
        EastValue *value = NULL;
        if (format == EAST_UNIT_FILE_EAST) {
            value = east_parse_value_len((const char *)data, len, east_ir_type, NULL);
        } else {
            /* JSON text ends at its first NUL, so text that holds one is not
             * the IR's. */
            char *text = memchr(data, 0, len) ? NULL : malloc(len + 1);
            if (text) {
                memcpy(text, data, len);
                text[len] = 0;
                value = east_json_decode(text, east_ir_type);
                free(text);
            }
        }
        if (value) {
            ir = east_ir_from_value(value);
            east_value_release(value);
        }
    }
    /* What a decode posted as it failed is not the unit's refusal. */
    free(east_builtin_get_error());
    if (ir && ir->kind != IR_FUNCTION && ir->kind != IR_ASYNC_FUNCTION) {
        ir_node_release(ir);
        ir = NULL;
    }
    if (!ir) {
        east_source_map_release(*map_out);
        *map_out = NULL;
    }
    return ir;
}

static bool calls_platform(const IRNode *node);

static bool any_calls_platform(IRNode *const *nodes, size_t count)
{
    for (size_t i = 0; i < count; i++)
        if (calls_platform(nodes[i])) return true;
    return false;
}

/* Whether any node of the tree calls a platform function. Every kind is named
 * and there is no default, so a kind added to the IR is one the compiler asks
 * for here. */
static bool calls_platform(const IRNode *node)
{
    if (!node) return false;
    switch (node->kind) {
    case IR_PLATFORM:
        return true;

    case IR_VALUE:
    case IR_VARIABLE:
    case IR_BREAK:
    case IR_CONTINUE:
        return false;

    case IR_LET:
        return calls_platform(node->data.let.value);
    case IR_ASSIGN:
        return calls_platform(node->data.assign.value);
    case IR_BLOCK:
        return any_calls_platform(node->data.block.stmts, node->data.block.num_stmts);
    case IR_IF_ELSE:
        return calls_platform(node->data.if_else.cond) ||
               calls_platform(node->data.if_else.then_branch) ||
               calls_platform(node->data.if_else.else_branch);
    case IR_MATCH:
        if (calls_platform(node->data.match.expr)) return true;
        for (size_t i = 0; i < node->data.match.num_cases; i++)
            if (calls_platform(node->data.match.cases[i].body)) return true;
        return false;
    case IR_WHILE:
        return calls_platform(node->data.while_.cond) || calls_platform(node->data.while_.body);
    case IR_FOR_ARRAY:
        return calls_platform(node->data.for_array.array) ||
               calls_platform(node->data.for_array.body);
    case IR_FOR_SET:
        return calls_platform(node->data.for_set.set) || calls_platform(node->data.for_set.body);
    case IR_FOR_DICT:
        return calls_platform(node->data.for_dict.dict) || calls_platform(node->data.for_dict.body);
    case IR_FUNCTION:
    case IR_ASYNC_FUNCTION:
        return calls_platform(node->data.function.body);
    case IR_CALL:
    case IR_CALL_ASYNC:
        return calls_platform(node->data.call.func) ||
               any_calls_platform(node->data.call.args, node->data.call.num_args);
    case IR_BUILTIN:
        return any_calls_platform(node->data.builtin.args, node->data.builtin.num_args);
    case IR_RETURN:
        return calls_platform(node->data.return_.value);
    case IR_ERROR:
        return calls_platform(node->data.error.message);
    case IR_TRY_CATCH:
        return calls_platform(node->data.try_catch.try_body) ||
               calls_platform(node->data.try_catch.catch_body) ||
               calls_platform(node->data.try_catch.finally_body);
    case IR_NEW_ARRAY:
    case IR_NEW_SET:
        return any_calls_platform(node->data.new_collection.items,
                                  node->data.new_collection.num_items);
    case IR_NEW_DICT:
        return any_calls_platform(node->data.new_dict.keys, node->data.new_dict.num_pairs) ||
               any_calls_platform(node->data.new_dict.values, node->data.new_dict.num_pairs);
    case IR_NEW_REF:
        return calls_platform(node->data.new_ref.value);
    case IR_NEW_VECTOR:
        return any_calls_platform(node->data.new_vector.items, node->data.new_vector.num_items);
    case IR_NEW_MATRIX:
        return any_calls_platform(node->data.new_matrix.items, node->data.new_matrix.num_items);
    case IR_STRUCT:
        return any_calls_platform(node->data.struct_.field_values, node->data.struct_.num_fields);
    case IR_GET_FIELD:
        return calls_platform(node->data.get_field.expr);
    case IR_VARIANT:
        return calls_platform(node->data.variant.value);
    case IR_WRAP_RECURSIVE:
    case IR_UNWRAP_RECURSIVE:
        return calls_platform(node->data.recursive.value);
    }
    return false;
}

/* Whether the function's type is the shape a fold has over the base. */
static bool is_fold_shape(EastType *fn_type, EastType *key, EastType *held)
{
    return fn_type && fn_type->kind == EAST_TYPE_FUNCTION &&
           fn_type->data.function.num_inputs == 3 &&
           east_type_equal(fn_type->data.function.inputs[0], key) &&
           east_type_equal(fn_type->data.function.inputs[1], held) &&
           east_type_equal(fn_type->data.function.output, held);
}

EastUnitFold *east_unit_fold_load(const char *path, EastType *base, PlatformRegistry *platform,
                                  BuiltinRegistry *builtins, char **refusal_out)
{
    *refusal_out = NULL;
    if (base->kind != EAST_TYPE_DICT) {
        *refusal_out =
            sentence("a fold gives the value a Dict holds under a key, and the base is a Set");
        return NULL;
    }
    EastType *key = base->data.dict.key;
    EastType *value = base->data.dict.value;

    /* A file that is not there fails in the words of the read that missed it;
     * one that is, and holds no function, in the runners'. */
    struct stat st;
    if (stat(path, &st) != 0) {
        *refusal_out = sentence("cannot read %s: %s", path, strerror(errno));
        return NULL;
    }
    EastUnitFileFormat format = east_unit_file_format(path);
    size_t len = 0;
    uint8_t *data = format == EAST_UNIT_FILE_OTHER ? NULL : east_unit_read_file(path, &len);
    EastSourceMap *map = NULL;
    IRNode *ir = data ? read_function(format, data, len, &map) : NULL;
    free(data);
    if (!ir) {
        free(east_builtin_get_error());
        *refusal_out = sentence("its fold file does not hold a function");
        return NULL;
    }

    EastType *held = east_unit_option_type(value);
    if (!held || !is_fold_shape(ir->type, key, held)) {
        char *k = east_unit_print_type(key);
        char *v = east_unit_print_type(value);
        char *got = east_unit_print_type(ir->type);
        *refusal_out = sentence("fold: expected a function (K, Option<V>, A) -> Option<V> over "
                                "the base (K = %s, V = %s), got %s",
                                k ? k : "?", v ? v : "?", got ? got : "?");
        free(k);
        free(v);
        free(got);
        ir_node_release(ir);
        east_source_map_release(map);
        return NULL;
    }
    if (calls_platform(ir)) {
        *refusal_out = sentence("its fold calls a platform function, and a patch calls none");
        ir_node_release(ir);
        east_source_map_release(map);
        return NULL;
    }

    /* Compiled with the file's map current, so the closures the function
     * makes keep it; the compiled function then holds the map's reference. */
    const EastSourceMap *saved_map = east_get_source_map();
    if (map) east_set_source_map(map);
    char *err = NULL;
    EastCompiledFn *fn = east_compile_fn(ir, platform, builtins, &err);
    east_set_source_map(saved_map);
    EastUnitFold *fold = fn ? calloc(1, sizeof(EastUnitFold)) : NULL;
    if (!fold) {
        *refusal_out = fn    ? sentence("out of memory loading its fold")
                       : err ? sentence("%s", err)
                             : sentence("its fold does not compile");
        free(err);
        if (fn) east_compiled_fn_free(fn);
        ir_node_release(ir);
        east_source_map_release(map);
        return NULL;
    }
    if (map) fn->source_map = map;
    fold->ir = ir;
    fold->fn = fn;
    fold->change = ir->type->data.function.inputs[2];
    return fold;
}

EastType *east_unit_fold_change_type(const EastUnitFold *fold)
{
    return fold->change;
}

EastValue *east_unit_fold_call(EastUnitFold *fold, EastValue *key, EastValue *held,
                               EastValue *change, EvalResult *raised_out)
{
    memset(raised_out, 0, sizeof(*raised_out));
    EastValue *args[3] = {key, held, change};
    EvalResult r = east_call(fold->fn, args, 3);
    if (r.status == EVAL_ERROR || !r.value) {
        if (r.value) east_value_release(r.value);
        r.value = NULL;
        *raised_out = r;
        return NULL;
    }
    EastValue *after = r.value;
    r.value = NULL;
    eval_result_free(&r);
    return after;
}

void east_unit_fold_free(EastUnitFold *fold)
{
    if (!fold) return;
    if (fold->fn) east_compiled_fn_free(fold->fn);
    if (fold->ir) ir_node_release(fold->ir);
    free(fold);
}

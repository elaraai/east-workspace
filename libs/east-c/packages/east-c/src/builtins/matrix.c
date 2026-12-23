/*
 * Matrix builtin functions.
 *
 * Matrices store homogeneous numeric data in row-major order.
 * data.matrix.data points to a contiguous buffer of (rows * cols) elements.
 */
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/compiler.h"
#include "east/values.h"
#include "int_wrap.h"
#include "shape.h"
#include "type_params.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ */
/* Helper: call a function value                                      */
/* ------------------------------------------------------------------ */
static EastValue *call_fn(EastValue *fn, EastValue **call_args, size_t nargs)
{
    EvalResult r = east_call(fn->data.function.compiled, call_args, nargs);
    if (r.status == EVAL_OK || r.status == EVAL_RETURN) return r.value;
    /* Propagate error from callback */
    if (r.error_message) {
        east_builtin_error(r.error_message);
    }
    eval_result_free(&r);
    return NULL;
}

/* ------------------------------------------------------------------ */
/* Helpers: element access based on type                               */
/* ------------------------------------------------------------------ */
static size_t elem_size(EastType *et)
{
    if (et->kind == EAST_TYPE_FLOAT) return sizeof(double);
    if (et->kind == EAST_TYPE_INTEGER) return sizeof(int64_t);
    if (et->kind == EAST_TYPE_BOOLEAN) return sizeof(bool);
    return sizeof(double);
}

static EastValue *mat_get_elem(EastValue *mat, size_t r, size_t c)
{
    EastType *et = mat->data.matrix.elem_type;
    size_t cols = mat->data.matrix.cols;
    size_t idx = r * cols + c;
    if (et->kind == EAST_TYPE_FLOAT) return east_float(((double *)mat->data.matrix.data)[idx]);
    if (et->kind == EAST_TYPE_INTEGER) return east_integer(((int64_t *)mat->data.matrix.data)[idx]);
    if (et->kind == EAST_TYPE_BOOLEAN) return east_boolean(((bool *)mat->data.matrix.data)[idx]);
    return east_null();
}

static void mat_set_elem(EastValue *mat, size_t r, size_t c, EastValue *val)
{
    EastType *et = mat->data.matrix.elem_type;
    size_t cols = mat->data.matrix.cols;
    size_t idx = r * cols + c;
    if (et->kind == EAST_TYPE_FLOAT)
        ((double *)mat->data.matrix.data)[idx] = val->data.float64;
    else if (et->kind == EAST_TYPE_INTEGER)
        ((int64_t *)mat->data.matrix.data)[idx] = val->data.integer;
    else if (et->kind == EAST_TYPE_BOOLEAN)
        ((bool *)mat->data.matrix.data)[idx] = val->data.boolean;
}

/* The dimensions of MatrixZeros, MatrixOnes and MatrixFill, from Integers. A
 * negative one fails as TypeScript's typed array does for the length it then
 * asks for (Number(rows) * Number(cols)). */
static bool matrix_dims(EastValue **args, size_t *rows, size_t *cols)
{
    int64_t r = args[0]->data.integer;
    int64_t c = args[1]->data.integer;
    if (r < 0 || c < 0) {
        east_shape_invalid_length((double)r * (double)c);
        return false;
    }
    if ((uint64_t)r > SIZE_MAX || (uint64_t)c > SIZE_MAX) {
        east_shape_too_large("Matrix");
        return false;
    }
    *rows = (size_t)r;
    *cols = (size_t)c;
    return true;
}

/* --- implementations --- */

static EastValue *matrix_rows_impl(EastValue **args, size_t n)
{
    (void)n;
    return east_integer((int64_t)args[0]->data.matrix.rows);
}

static EastValue *matrix_cols_impl(EastValue **args, size_t n)
{
    (void)n;
    return east_integer((int64_t)args[0]->data.matrix.cols);
}

static EastValue *matrix_get_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t row = args[1]->data.integer;
    int64_t col = args[2]->data.integer;
    EastValue *mat = args[0];
    if (row < 0 || (size_t)row >= mat->data.matrix.rows || col < 0 ||
        (size_t)col >= mat->data.matrix.cols) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Matrix index (%lld, %lld) out of bounds (%zux%zu)",
                 (long long)row, (long long)col, mat->data.matrix.rows, mat->data.matrix.cols);
        east_builtin_error(msg);
        return NULL;
    }
    return mat_get_elem(mat, (size_t)row, (size_t)col);
}

static EastValue *matrix_set_impl(EastValue **args, size_t n)
{
    (void)n;
    int64_t row = args[1]->data.integer;
    int64_t col = args[2]->data.integer;
    EastValue *mat = args[0];
    size_t rows = mat->data.matrix.rows;
    size_t cols = mat->data.matrix.cols;
    if (row < 0 || (size_t)row >= rows || col < 0 || (size_t)col >= cols) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Matrix index (%lld, %lld) out of bounds (%zux%zu)",
                 (long long)row, (long long)col, rows, cols);
        east_builtin_error(msg);
        return NULL;
    }
    EastType *et = mat->data.matrix.elem_type;
    EastValue *result = east_matrix_new_uninit(et, rows, cols);
    if (!result) return east_shape_too_large("Matrix");
    memcpy(result->data.matrix.data, mat->data.matrix.data, rows * cols * elem_size(et));
    mat_set_elem(result, (size_t)row, (size_t)col, args[3]);
    return result;
}

static EastValue *matrix_get_row_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    int64_t row = args[1]->data.integer;
    if (row < 0 || (size_t)row >= mat->data.matrix.rows) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Matrix row %lld out of bounds (%zu rows)", (long long)row,
                 mat->data.matrix.rows);
        east_builtin_error(msg);
        return NULL;
    }
    size_t cols = mat->data.matrix.cols;
    EastValue *vec = east_vector_new_uninit(mat->data.matrix.elem_type, cols);
    if (!vec) return east_shape_too_large("Vector");
    size_t es = elem_size(mat->data.matrix.elem_type);
    if (cols > 0)
        memcpy(vec->data.vector.data, (char *)mat->data.matrix.data + (size_t)row * cols * es,
               cols * es);
    return vec;
}

static EastValue *matrix_get_col_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    int64_t col = args[1]->data.integer;
    if (col < 0 || (size_t)col >= mat->data.matrix.cols) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Matrix column %lld out of bounds (%zu cols)", (long long)col,
                 mat->data.matrix.cols);
        east_builtin_error(msg);
        return NULL;
    }
    size_t rows = mat->data.matrix.rows;
    size_t cols = mat->data.matrix.cols;
    EastValue *vec = east_vector_new(mat->data.matrix.elem_type, rows);
    if (!vec) return east_shape_too_large("Vector");
    EastType *et = mat->data.matrix.elem_type;
    for (size_t r = 0; r < rows; r++) {
        size_t src_idx = r * cols + (size_t)col;
        if (et->kind == EAST_TYPE_FLOAT)
            ((double *)vec->data.vector.data)[r] = ((double *)mat->data.matrix.data)[src_idx];
        else if (et->kind == EAST_TYPE_INTEGER)
            ((int64_t *)vec->data.vector.data)[r] = ((int64_t *)mat->data.matrix.data)[src_idx];
        else if (et->kind == EAST_TYPE_BOOLEAN)
            ((bool *)vec->data.vector.data)[r] = ((bool *)mat->data.matrix.data)[src_idx];
    }
    return vec;
}

static EastValue *matrix_to_vector_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    size_t total = mat->data.matrix.rows * mat->data.matrix.cols;
    EastValue *vec = east_vector_new_uninit(mat->data.matrix.elem_type, total);
    if (!vec) return east_shape_too_large("Vector");
    size_t es = elem_size(mat->data.matrix.elem_type);
    if (total > 0) memcpy(vec->data.vector.data, mat->data.matrix.data, total * es);
    return vec;
}

/* The DECLARED type parameter is authoritative (#601): sampling the first
 * decoded element mislabels an empty (or empty-rowed) matrix and cannot see
 * the declared kind at all. */
static EastValue *matrix_from_array_with_type(EastValue **args, EastType *et)
{
    EastValue *arr = args[0];
    size_t rows = east_array_len(arr);
    if (rows == 0) return east_matrix_new(et, 0, 0);
    EastValue *first_row = east_array_get(arr, 0);
    size_t cols = east_array_len(first_row);
    /* Every row as wide as the first, as TypeScript requires before it
     * copies: nothing is read past a shorter one. */
    for (size_t r = 1; r < rows; r++) {
        size_t width = east_array_len(east_array_get(arr, r));
        if (width != cols) {
            char msg[160];
            snprintf(msg, sizeof msg, "Jagged array: row 0 has %zu columns but row %zu has %zu",
                     cols, r, width);
            east_builtin_error(msg);
            return NULL;
        }
    }
    EastValue *mat = east_matrix_new(et, rows, cols);
    if (!mat) return east_shape_too_large("Matrix");
    for (size_t r = 0; r < rows; r++) {
        EastValue *row = east_array_get(arr, r);
        for (size_t c = 0; c < cols; c++) {
            mat_set_elem(mat, r, c, east_array_get(row, c));
        }
    }
    return mat;
}
static EastValue *matrix_from_array_float(EastValue **args, size_t n)
{
    (void)n;
    return matrix_from_array_with_type(args, &east_float_type);
}
static EastValue *matrix_from_array_int(EastValue **args, size_t n)
{
    (void)n;
    return matrix_from_array_with_type(args, &east_integer_type);
}
static EastValue *matrix_from_array_bool(EastValue **args, size_t n)
{
    (void)n;
    return matrix_from_array_with_type(args, &east_boolean_type);
}

static EastValue *matrix_to_array_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    size_t rows = mat->data.matrix.rows;
    size_t cols = mat->data.matrix.cols;
    EastType *et = mat->data.matrix.elem_type;
    EastType *arr_et = east_array_type(et);
    if (!arr_et) return east_shape_too_large("Array");
    /* Sized up front: one allocation per array, and a row count no memory
     * can hold fails here rather than after a walk through it. */
    EastValue *result = east_array_new_with_capacity(arr_et, rows);
    east_type_release(arr_et);
    if (!result) return east_shape_too_large("Array");
    for (size_t r = 0; r < rows; r++) {
        EastValue *row = east_array_new_with_capacity(et, cols);
        bool ok = row != NULL;
        for (size_t c = 0; ok && c < cols; c++) {
            EastValue *elem = mat_get_elem(mat, r, c);
            ok = elem != NULL;
            east_array_push(row, elem);
            east_value_release(elem);
        }
        east_array_push(result, row);
        east_value_release(row);
        if (!ok) {
            east_value_release(result);
            return east_shape_too_large("Array");
        }
    }
    return result;
}

static EastValue *matrix_transpose_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    size_t rows = mat->data.matrix.rows;
    size_t cols = mat->data.matrix.cols;
    EastValue *result = east_matrix_new_uninit(mat->data.matrix.elem_type, cols, rows);
    if (!result) return east_shape_too_large("Matrix");
    EastType *et = mat->data.matrix.elem_type;
    size_t es = elem_size(et);
    /* No element, nothing to walk, however many rows a zero-column matrix
     * declares. */
    if (cols == 0) rows = 0;
    for (size_t r = 0; r < rows; r++) {
        for (size_t c = 0; c < cols; c++) {
            size_t src = r * cols + c;
            size_t dst = c * rows + r;
            memcpy((char *)result->data.matrix.data + dst * es,
                   (char *)mat->data.matrix.data + src * es, es);
        }
    }
    return result;
}

/* zeros/ones/fill honor the DECLARED element type (#601) — they were
 * Float-hardwired (zeros/ones) or value-sampled (fill), so an Integer T
 * produced a mislabelled Float buffer, exactly like the Vector twins. */
static EastValue *matrix_zeros_with_type(EastValue **args, EastType *et)
{
    size_t rows, cols;
    if (!matrix_dims(args, &rows, &cols)) return NULL;
    EastValue *mat = east_matrix_new(et, rows, cols); /* zero-filled */
    if (!mat) return east_shape_too_large("Matrix");
    return mat;
}
static EastValue *matrix_zeros_float(EastValue **args, size_t n)
{
    (void)n;
    return matrix_zeros_with_type(args, &east_float_type);
}
static EastValue *matrix_zeros_int(EastValue **args, size_t n)
{
    (void)n;
    return matrix_zeros_with_type(args, &east_integer_type);
}
static EastValue *matrix_zeros_bool(EastValue **args, size_t n)
{
    (void)n;
    return matrix_zeros_with_type(args, &east_boolean_type);
}

static EastValue *matrix_ones_with_type(EastValue **args, EastType *et)
{
    size_t rows, cols;
    if (!matrix_dims(args, &rows, &cols)) return NULL;
    EastValue *mat = east_matrix_new_uninit(et, rows, cols);
    if (!mat) return east_shape_too_large("Matrix");
    size_t count = rows * cols; /* fits: the matrix was made */
    if (et->kind == EAST_TYPE_FLOAT) {
        double *data = (double *)mat->data.matrix.data;
        for (size_t i = 0; i < count; i++)
            data[i] = 1.0;
    } else if (et->kind == EAST_TYPE_INTEGER) {
        int64_t *data = (int64_t *)mat->data.matrix.data;
        for (size_t i = 0; i < count; i++)
            data[i] = 1;
    } else {
        bool *data = (bool *)mat->data.matrix.data;
        for (size_t i = 0; i < count; i++)
            data[i] = true;
    }
    return mat;
}
static EastValue *matrix_ones_float(EastValue **args, size_t n)
{
    (void)n;
    return matrix_ones_with_type(args, &east_float_type);
}
static EastValue *matrix_ones_int(EastValue **args, size_t n)
{
    (void)n;
    return matrix_ones_with_type(args, &east_integer_type);
}
static EastValue *matrix_ones_bool(EastValue **args, size_t n)
{
    (void)n;
    return matrix_ones_with_type(args, &east_boolean_type);
}

static EastValue *matrix_fill_with_type(EastValue **args, EastType *et)
{
    size_t rows, cols;
    if (!matrix_dims(args, &rows, &cols)) return NULL;
    EastValue *val = args[2];
    EastValue *mat = east_matrix_new_uninit(et, rows, cols);
    if (!mat) return east_shape_too_large("Matrix");
    /* Element by element, so a zero-column matrix walks no row. */
    size_t count = rows * cols; /* fits: the matrix was made */
    for (size_t i = 0; i < count; i++)
        mat_set_elem(mat, 0, i, val);
    return mat;
}
static EastValue *matrix_fill_float(EastValue **args, size_t n)
{
    (void)n;
    return matrix_fill_with_type(args, &east_float_type);
}
static EastValue *matrix_fill_int(EastValue **args, size_t n)
{
    (void)n;
    return matrix_fill_with_type(args, &east_integer_type);
}
static EastValue *matrix_fill_bool(EastValue **args, size_t n)
{
    (void)n;
    return matrix_fill_with_type(args, &east_boolean_type);
}

static EastValue *matrix_map_elements_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    EastValue *fn = args[1];
    size_t rows = mat->data.matrix.rows;
    size_t cols = mat->data.matrix.cols;
    EastValue *result = east_matrix_new(mat->data.matrix.elem_type, rows, cols);
    if (!result) return east_shape_too_large("Matrix");
    if (cols == 0) rows = 0; /* no element: no row to walk */
    for (size_t r = 0; r < rows; r++) {
        for (size_t c = 0; c < cols; c++) {
            EastValue *elem = mat_get_elem(mat, r, c);
            EastValue *ri = east_integer((int64_t)r);
            EastValue *ci = east_integer((int64_t)c);
            EastValue *call_args[] = {elem, ri, ci};
            EastValue *mapped = call_fn(fn, call_args, 3);
            if (!mapped) {
                east_value_release(elem);
                east_value_release(ri);
                east_value_release(ci);
                east_value_release(result);
                return NULL;
            }
            mat_set_elem(result, r, c, mapped);
            east_value_release(elem);
            east_value_release(ri);
            east_value_release(ci);
            east_value_release(mapped);
        }
    }
    return result;
}

static EastValue *matrix_map_rows_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    EastValue *fn = args[1];
    size_t rows = mat->data.matrix.rows;
    size_t cols = mat->data.matrix.cols;
    EastType *et = mat->data.matrix.elem_type;
    size_t es = elem_size(et);

    /* Collect result row vectors */
    EastValue **row_vecs = east_alloc_array(rows, sizeof(EastValue *));
    if (!row_vecs) return east_shape_too_large("Matrix");
    size_t result_cols = 0;
    size_t done = 0;
    EastValue *result = NULL;
    for (; done < rows; done++) {
        size_t r = done;
        EastValue *row_vec = east_vector_new_uninit(et, cols);
        if (!row_vec) {
            east_shape_too_large("Vector");
            goto out;
        }
        if (cols > 0)
            memcpy(row_vec->data.vector.data, (char *)mat->data.matrix.data + r * cols * es,
                   cols * es);
        EastValue *ri = east_integer((int64_t)r);
        EastValue *call_args[] = {row_vec, ri};
        EastValue *result_vec = call_fn(fn, call_args, 2);
        east_value_release(row_vec);
        east_value_release(ri);
        if (!result_vec) goto out;
        row_vecs[r] = result_vec;
        if (r == 0) result_cols = result_vec->data.vector.len;
    }

    EastType *ret = rows > 0 ? row_vecs[0]->data.vector.elem_type : et;
    /* Zeroed: as TypeScript's typed array, a row shorter than the first
     * leaves the rest of its place zero. */
    result = east_matrix_new(ret, rows, result_cols);
    if (!result) {
        east_shape_too_large("Matrix");
        goto out;
    }
    size_t res = elem_size(ret);
    size_t total = rows * result_cols; /* fits: the matrix was made */
    for (size_t r = 0; r < rows; r++) {
        /* TypeScript writes each row with TypedArray.set at r * width: a
         * row is copied at its own length, never past it, and one that would
         * run past the end of the matrix fails as set does. A longer row
         * that fits runs into the next row's place, which the next row then
         * writes over, as it does there. */
        size_t len = row_vecs[r]->data.vector.len;
        size_t at = r * result_cols;
        if (len > total - at) {
            east_builtin_error("offset is out of bounds");
            east_value_release(result);
            result = NULL;
            goto out;
        }
        if (len > 0)
            memcpy((char *)result->data.matrix.data + at * res, row_vecs[r]->data.vector.data,
                   len * res);
    }
out:
    for (size_t j = 0; j < done; j++)
        east_value_release(row_vecs[j]);
    east_free(row_vecs);
    return result;
}

static EastValue *matrix_to_rows_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *mat = args[0];
    size_t rows = mat->data.matrix.rows;
    size_t cols = mat->data.matrix.cols;
    EastType *et = mat->data.matrix.elem_type;
    size_t es = elem_size(et);
    EastType *vec_t = east_vector_type(et);
    if (!vec_t) return east_shape_too_large("Array");
    /* Sized up front, as MatrixToArray's is. */
    EastValue *result = east_array_new_with_capacity(vec_t, rows);
    east_type_release(vec_t);
    if (!result) return east_shape_too_large("Array");
    for (size_t r = 0; r < rows; r++) {
        EastValue *row_vec = east_vector_new_uninit(et, cols);
        if (!row_vec) {
            east_value_release(result);
            return east_shape_too_large("Vector");
        }
        if (cols > 0)
            memcpy(row_vec->data.vector.data, (char *)mat->data.matrix.data + r * cols * es,
                   cols * es);
        east_array_push(result, row_vec);
        east_value_release(row_vec);
    }
    return result;
}

static EastValue *matrix_from_rows_with_type(EastValue **args, EastType *et)
{
    EastValue *arr = args[0];
    size_t rows = east_array_len(arr);
    if (rows == 0) return east_matrix_new(et, 0, 0);
    EastValue *first = east_array_get(arr, 0);
    size_t cols = first->data.vector.len;
    /* Every row as wide as the first, as TypeScript requires before it
     * copies: nothing is read past a shorter one. */
    for (size_t r = 1; r < rows; r++) {
        size_t width = east_array_get(arr, r)->data.vector.len;
        if (width != cols) {
            char msg[160];
            snprintf(msg, sizeof msg, "Jagged rows: row 0 has %zu columns but row %zu has %zu",
                     cols, r, width);
            east_builtin_error(msg);
            return NULL;
        }
    }
    size_t es = elem_size(et);
    EastValue *mat = east_matrix_new_uninit(et, rows, cols);
    if (!mat) return east_shape_too_large("Matrix");
    if (cols > 0) {
        for (size_t r = 0; r < rows; r++) {
            EastValue *rv = east_array_get(arr, r);
            memcpy((char *)mat->data.matrix.data + r * cols * es, rv->data.vector.data, cols * es);
        }
    }
    return mat;
}
static EastValue *matrix_from_rows_float(EastValue **args, size_t n)
{
    (void)n;
    return matrix_from_rows_with_type(args, &east_float_type);
}
static EastValue *matrix_from_rows_int(EastValue **args, size_t n)
{
    (void)n;
    return matrix_from_rows_with_type(args, &east_integer_type);
}
static EastValue *matrix_from_rows_bool(EastValue **args, size_t n)
{
    (void)n;
    return matrix_from_rows_with_type(args, &east_boolean_type);
}

/* ------------------------------------------------------------------ */
/* Elementwise arithmetic + reductions (#598). Sums accumulate in      */
/* ascending index order (ascending column within each row, ascending  */
/* row for column sums) — the same left-to-right contract as the       */
/* Vector reductions.                                                  */
/* ------------------------------------------------------------------ */

static bool matrix_require_numeric(const char *name, EastType *et)
{
    if (et && (et->kind == EAST_TYPE_FLOAT || et->kind == EAST_TYPE_INTEGER)) return true;
    char msg[96];
    snprintf(msg, sizeof(msg), "%s requires Float or Integer elements", name);
    east_builtin_error(msg);
    return false;
}

static bool matrix_require_same_dims(EastValue *a, EastValue *b)
{
    if (a->data.matrix.rows == b->data.matrix.rows && a->data.matrix.cols == b->data.matrix.cols)
        return true;
    char msg[128];
    snprintf(msg, sizeof(msg), "Matrix dimension mismatch (%zux%zu vs %zux%zu)",
             a->data.matrix.rows, a->data.matrix.cols, b->data.matrix.rows, b->data.matrix.cols);
    east_builtin_error(msg);
    return false;
}

static EastValue *matrix_scale_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *m = args[0];
    EastType *et = m->data.matrix.elem_type;
    if (!matrix_require_numeric("MatrixScale", et)) return NULL;
    size_t count = m->data.matrix.rows * m->data.matrix.cols;
    EastValue *result = east_matrix_new_uninit(et, m->data.matrix.rows, m->data.matrix.cols);
    if (!result) return east_shape_too_large("Matrix");
    if (et->kind == EAST_TYPE_FLOAT) {
        const double *in = (const double *)m->data.matrix.data;
        double *out = (double *)result->data.matrix.data;
        double alpha = args[1]->data.float64;
        for (size_t i = 0; i < count; i++)
            out[i] = in[i] * alpha;
    } else {
        const int64_t *in = (const int64_t *)m->data.matrix.data;
        int64_t *out = (int64_t *)result->data.matrix.data;
        int64_t alpha = args[1]->data.integer;
        for (size_t i = 0; i < count; i++)
            out[i] = east_i64_mul(in[i], alpha);
    }
    return result;
}

static EastValue *matrix_add_scaled_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    EastType *et = a->data.matrix.elem_type;
    if (!matrix_require_numeric("MatrixAddScaled", et)) return NULL;
    if (!matrix_require_same_dims(a, b)) return NULL;
    size_t count = a->data.matrix.rows * a->data.matrix.cols;
    EastValue *result = east_matrix_new_uninit(et, a->data.matrix.rows, a->data.matrix.cols);
    if (!result) return east_shape_too_large("Matrix");
    if (et->kind == EAST_TYPE_FLOAT) {
        const double *ad = (const double *)a->data.matrix.data;
        const double *bd = (const double *)b->data.matrix.data;
        double *out = (double *)result->data.matrix.data;
        double alpha = args[2]->data.float64;
        for (size_t i = 0; i < count; i++)
            out[i] = ad[i] + alpha * bd[i];
    } else {
        const int64_t *ad = (const int64_t *)a->data.matrix.data;
        const int64_t *bd = (const int64_t *)b->data.matrix.data;
        int64_t *out = (int64_t *)result->data.matrix.data;
        int64_t alpha = args[2]->data.integer;
        for (size_t i = 0; i < count; i++)
            out[i] = east_i64_add(ad[i], east_i64_mul(alpha, bd[i]));
    }
    return result;
}

static EastValue *matrix_mul_elementwise_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *a = args[0];
    EastValue *b = args[1];
    EastType *et = a->data.matrix.elem_type;
    if (!matrix_require_numeric("MatrixMulElementwise", et)) return NULL;
    if (!matrix_require_same_dims(a, b)) return NULL;
    size_t count = a->data.matrix.rows * a->data.matrix.cols;
    EastValue *result = east_matrix_new_uninit(et, a->data.matrix.rows, a->data.matrix.cols);
    if (!result) return east_shape_too_large("Matrix");
    if (et->kind == EAST_TYPE_FLOAT) {
        const double *ad = (const double *)a->data.matrix.data;
        const double *bd = (const double *)b->data.matrix.data;
        double *out = (double *)result->data.matrix.data;
        for (size_t i = 0; i < count; i++)
            out[i] = ad[i] * bd[i];
    } else {
        const int64_t *ad = (const int64_t *)a->data.matrix.data;
        const int64_t *bd = (const int64_t *)b->data.matrix.data;
        int64_t *out = (int64_t *)result->data.matrix.data;
        for (size_t i = 0; i < count; i++)
            out[i] = east_i64_mul(ad[i], bd[i]);
    }
    return result;
}

static EastValue *matrix_row_sums_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *m = args[0];
    EastType *et = m->data.matrix.elem_type;
    if (!matrix_require_numeric("MatrixRowSums", et)) return NULL;
    size_t rows = m->data.matrix.rows;
    size_t cols = m->data.matrix.cols;
    EastValue *result = east_vector_new_uninit(et, rows);
    if (!result) return east_shape_too_large("Vector");
    if (et->kind == EAST_TYPE_FLOAT) {
        const double *in = (const double *)m->data.matrix.data;
        double *out = (double *)result->data.vector.data;
        for (size_t r = 0; r < rows; r++) {
            double acc = 0.0;
            for (size_t c = 0; c < cols; c++)
                acc += in[r * cols + c];
            out[r] = acc;
        }
    } else {
        const int64_t *in = (const int64_t *)m->data.matrix.data;
        int64_t *out = (int64_t *)result->data.vector.data;
        for (size_t r = 0; r < rows; r++) {
            int64_t acc = 0;
            for (size_t c = 0; c < cols; c++)
                acc = east_i64_add(acc, in[r * cols + c]);
            out[r] = acc;
        }
    }
    return result;
}

static EastValue *matrix_col_sums_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *m = args[0];
    EastType *et = m->data.matrix.elem_type;
    if (!matrix_require_numeric("MatrixColSums", et)) return NULL;
    size_t rows = m->data.matrix.rows;
    size_t cols = m->data.matrix.cols;
    EastValue *result = east_vector_new_uninit(et, cols);
    if (!result) return east_shape_too_large("Vector");
    if (et->kind == EAST_TYPE_FLOAT) {
        const double *in = (const double *)m->data.matrix.data;
        double *out = (double *)result->data.vector.data;
        for (size_t c = 0; c < cols; c++) {
            double acc = 0.0;
            for (size_t r = 0; r < rows; r++)
                acc += in[r * cols + c];
            out[c] = acc;
        }
    } else {
        const int64_t *in = (const int64_t *)m->data.matrix.data;
        int64_t *out = (int64_t *)result->data.vector.data;
        for (size_t c = 0; c < cols; c++) {
            int64_t acc = 0;
            for (size_t r = 0; r < rows; r++)
                acc = east_i64_add(acc, in[r * cols + c]);
            out[c] = acc;
        }
    }
    return result;
}

static EastValue *matrix_vec_mul_impl(EastValue **args, size_t n)
{
    (void)n;
    EastValue *m = args[0];
    EastValue *v = args[1];
    EastType *et = m->data.matrix.elem_type;
    if (!matrix_require_numeric("MatrixVecMul", et)) return NULL;
    size_t rows = m->data.matrix.rows;
    size_t cols = m->data.matrix.cols;
    if (v->data.vector.len != cols) {
        char msg[128];
        snprintf(msg, sizeof(msg), "MatrixVecMul dimension mismatch (%zux%zu vs length %zu)", rows,
                 cols, v->data.vector.len);
        east_builtin_error(msg);
        return NULL;
    }
    EastValue *result = east_vector_new_uninit(et, rows);
    if (!result) return east_shape_too_large("Vector");
    if (et->kind == EAST_TYPE_FLOAT) {
        const double *in = (const double *)m->data.matrix.data;
        const double *vd = (const double *)v->data.vector.data;
        double *out = (double *)result->data.vector.data;
        for (size_t r = 0; r < rows; r++) {
            double acc = 0.0;
            for (size_t c = 0; c < cols; c++)
                acc += in[r * cols + c] * vd[c];
            out[r] = acc;
        }
    } else {
        const int64_t *in = (const int64_t *)m->data.matrix.data;
        const int64_t *vd = (const int64_t *)v->data.vector.data;
        int64_t *out = (int64_t *)result->data.vector.data;
        for (size_t r = 0; r < rows; r++) {
            int64_t acc = 0;
            for (size_t c = 0; c < cols; c++)
                acc = east_i64_add(acc, east_i64_mul(in[r * cols + c], vd[c]));
            out[r] = acc;
        }
    }
    return result;
}

/* --- factory functions --- */

static BuiltinImpl matrix_rows_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_rows_impl;
}
static BuiltinImpl matrix_cols_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_cols_impl;
}
static BuiltinImpl matrix_get_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_get_impl;
}
static BuiltinImpl matrix_set_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_set_impl;
}
static BuiltinImpl matrix_get_row_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_get_row_impl;
}
static BuiltinImpl matrix_get_col_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_get_col_impl;
}
static BuiltinImpl matrix_to_vector_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_to_vector_impl;
}
static BuiltinImpl matrix_from_array_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (tp[0]) {
        if (tp[0]->kind == EAST_TYPE_INTEGER) return matrix_from_array_int;
        if (tp[0]->kind == EAST_TYPE_BOOLEAN) return matrix_from_array_bool;
    }
    return matrix_from_array_float;
}
static BuiltinImpl matrix_to_array_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_to_array_impl;
}
static BuiltinImpl matrix_transpose_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_transpose_impl;
}
static BuiltinImpl matrix_zeros_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (tp[0]) {
        if (tp[0]->kind == EAST_TYPE_INTEGER) return matrix_zeros_int;
        if (tp[0]->kind == EAST_TYPE_BOOLEAN) return matrix_zeros_bool;
    }
    return matrix_zeros_float;
}
static BuiltinImpl matrix_ones_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (tp[0]) {
        if (tp[0]->kind == EAST_TYPE_INTEGER) return matrix_ones_int;
        if (tp[0]->kind == EAST_TYPE_BOOLEAN) return matrix_ones_bool;
    }
    return matrix_ones_float;
}
static BuiltinImpl matrix_fill_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (tp[0]) {
        if (tp[0]->kind == EAST_TYPE_INTEGER) return matrix_fill_int;
        if (tp[0]->kind == EAST_TYPE_BOOLEAN) return matrix_fill_bool;
    }
    return matrix_fill_float;
}
static BuiltinImpl matrix_map_elements_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_map_elements_impl;
}
static BuiltinImpl matrix_map_rows_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_map_rows_impl;
}
static BuiltinImpl matrix_to_rows_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_to_rows_impl;
}
static BuiltinImpl matrix_from_rows_factory(EastType **tp, size_t ntp)
{
    EAST_TYPE_PARAMS(ntp, 1);
    if (tp[0]) {
        if (tp[0]->kind == EAST_TYPE_INTEGER) return matrix_from_rows_int;
        if (tp[0]->kind == EAST_TYPE_BOOLEAN) return matrix_from_rows_bool;
    }
    return matrix_from_rows_float;
}

static BuiltinImpl matrix_scale_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_scale_impl;
}
static BuiltinImpl matrix_add_scaled_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_add_scaled_impl;
}
static BuiltinImpl matrix_mul_elementwise_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_mul_elementwise_impl;
}
static BuiltinImpl matrix_row_sums_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_row_sums_impl;
}
static BuiltinImpl matrix_col_sums_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_col_sums_impl;
}
static BuiltinImpl matrix_vec_mul_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return matrix_vec_mul_impl;
}

/* --- registration --- */

void east_register_matrix_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "MatrixRows", matrix_rows_factory);
    builtin_registry_register(reg, "MatrixCols", matrix_cols_factory);
    builtin_registry_register(reg, "MatrixGet", matrix_get_factory);
    builtin_registry_register(reg, "MatrixSet", matrix_set_factory);
    builtin_registry_register(reg, "MatrixGetRow", matrix_get_row_factory);
    builtin_registry_register(reg, "MatrixGetCol", matrix_get_col_factory);
    builtin_registry_register(reg, "MatrixToVector", matrix_to_vector_factory);
    builtin_registry_register(reg, "MatrixFromArray", matrix_from_array_factory);
    builtin_registry_register(reg, "MatrixToArray", matrix_to_array_factory);
    builtin_registry_register(reg, "MatrixTranspose", matrix_transpose_factory);
    builtin_registry_register(reg, "MatrixZeros", matrix_zeros_factory);
    builtin_registry_register(reg, "MatrixOnes", matrix_ones_factory);
    builtin_registry_register(reg, "MatrixFill", matrix_fill_factory);
    builtin_registry_register(reg, "MatrixMapElements", matrix_map_elements_factory);
    builtin_registry_register(reg, "MatrixMapRows", matrix_map_rows_factory);
    builtin_registry_register(reg, "MatrixToRows", matrix_to_rows_factory);
    builtin_registry_register(reg, "MatrixFromRows", matrix_from_rows_factory);
    builtin_registry_register(reg, "MatrixScale", matrix_scale_factory);
    builtin_registry_register(reg, "MatrixAddScaled", matrix_add_scaled_factory);
    builtin_registry_register(reg, "MatrixMulElementwise", matrix_mul_elementwise_factory);
    builtin_registry_register(reg, "MatrixRowSums", matrix_row_sums_factory);
    builtin_registry_register(reg, "MatrixColSums", matrix_col_sums_factory);
    builtin_registry_register(reg, "MatrixVecMul", matrix_vec_mul_factory);
}

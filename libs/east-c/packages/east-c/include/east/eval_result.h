#ifndef EAST_EVAL_RESULT_H
#define EAST_EVAL_RESULT_H

#ifdef __cplusplus
extern "C" {
#endif

#include "location.h"
#include "values.h"

typedef enum {
    EVAL_OK,
    EVAL_RETURN,
    EVAL_BREAK,
    EVAL_CONTINUE,
    EVAL_ERROR,
} EvalStatus;

// An error's message is C text, and ends at a NUL. A NUL inside one, which a
// String may hold, stands in it as the two bytes C0 80: no String holds those,
// for they are not UTF-8, so a message goes whole through every hand that
// copies it as text. east_error_message makes a message of a String's bytes,
// and east_error_string a String of a message: whoever shows one reads it so.
typedef struct {
    EvalStatus status;
    EastValue *value;
    char *label;             // for break/continue
    char *error_message;     // for errors (above; owned)
    EastLocation *locations; // error location stack trace (owned)
    size_t num_locations;
} EvalResult;

// Convenience constructors
EvalResult eval_ok(EastValue *value);
EvalResult eval_error(const char *msg);
void eval_result_free(EvalResult *result);

// The message that says the `len` bytes at `text`; free with free(). NULL when
// memory cannot be had.
char *east_error_message(const char *text, size_t len);
// The String a message says, its NULs as themselves; NULL when memory cannot be
// had.
EastValue *east_error_string(const char *message);

#ifdef __cplusplus
}
#endif

#endif

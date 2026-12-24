#ifndef EAST_UNIT_DELTA_H
#define EAST_UNIT_DELTA_H

/*
 * A delta, as the jobs of a patch unit read it (east/unit.h): the changes to
 * many collections, a Dict whose keys are a variant with a case, an arm, for
 * each collection, and whose values are a variant of the same cases. Internal
 * to the library: unit_patch.c is its one caller.
 *
 * The mirror of TypeScript's UnitDelta (libs/east/src/runner_delta.ts), whose
 * refusals these are word for word. The keys are in order and a variant's order
 * by case first, so an arm is one run of the delta, found by the manifest's
 * fences: a job reads the segments that may hold its arm, and no other need be
 * there. Memory is a few decoded segments, whatever the delta holds.
 */

#include <east/types.h>
#include <east/unit.h>
#include <east/values.h>

#include <stdbool.h>
#include <stddef.h>

typedef struct EastUnitDelta EastUnitDelta;

/* Opens the delta whose manifest is at `path`: a Dict keyed by a variant,
 * whose values are a variant of the same cases. No segment of it is read. NULL
 * with *refusal_out the allocated sentence that says why, which a job gives
 * after its place. */
EastUnitDelta *east_unit_delta_open(const char *path, char **refusal_out);
void east_unit_delta_free(EastUnitDelta *delta);

/* Holds the delta's fences to key order, which every read of it goes by, and
 * finds why it refuses its write, where a case whose name begins with `$` says
 * so: the last such case in *case_out (borrowed from the delta's type) and the
 * first of what it says in *message_out (allocated); both NULL where none does,
 * which the fences show unread unless its first changes may be beside one.
 * False when a fence, or a segment that may hold one, cannot be read. */
bool east_unit_delta_check(EastUnitDelta *delta, const char **case_out, char **message_out);

/* The changes of one arm of a delta that a job applies: a source's, every one,
 * or what those of every source come to. */
typedef struct EastUnitDeltaArm EastUnitDeltaArm;

/* The changes `job` asks of its delta — its `arm`, `source` and `sum`, folded
 * where it has a `fold` — none of them read yet. `job` and `delta` must outlive
 * it. NULL with *refusal_out the allocated sentence that says why: no such arm,
 * or one that does not hold what is asked for. */
EastUnitDeltaArm *east_unit_delta_arm(EastUnitDelta *delta, const EastUnitPatchJob *job,
                                      char **refusal_out);
void east_unit_delta_arm_free(EastUnitDeltaArm *arm);

/* The type of the changes: a Dict, by the arm's keys — with their last field
 * `k` null where a String there is their source and the job names or sums over
 * it — of the arm's operations, or of what the one case of each holds where a
 * fold takes them. Interned. */
EastType *east_unit_delta_arm_type(const EastUnitDeltaArm *arm);

/* Whether the changes of two arms of the same delta, neither a sum, may have
 * any in common. */
bool east_unit_delta_arms_overlap(const EastUnitDeltaArm *a, const EastUnitDeltaArm *b);

typedef enum {
    EAST_UNIT_DELTA_CHANGE,     /* a change */
    EAST_UNIT_DELTA_END,        /* there is none left */
    EAST_UNIT_DELTA_UNREADABLE, /* a segment of the delta cannot be read */
    EAST_UNIT_DELTA_OVERFLOW,   /* a sum no Integer holds, which the posted message says */
} EastUnitDeltaRead;

/* Starts the arm over at its first change. */
void east_unit_delta_arm_rewind(EastUnitDeltaArm *arm);

/* The next change the job applies and the key it is under, by the base's keys
 * in key order; both borrowed until the next call for this arm. A sum of the
 * changes that differ only in their source is exact, whatever it passes on its
 * way, and one that comes to nothing is left out. */
EastUnitDeltaRead east_unit_delta_arm_next(EastUnitDeltaArm *arm, EastValue **key,
                                           EastValue **change);

/* The key, printed, of the first change of the delta that none of `arms` — the
 * changes of its jobs that do not sum, each read to its end — took, allocated;
 * NULL in *key_out when every change was taken, read off how many there are.
 * False when one was not and a segment of the delta cannot be read. */
bool east_unit_delta_untaken(EastUnitDelta *delta, EastUnitDeltaArm *const *arms, size_t num_arms,
                             char **key_out);

#endif

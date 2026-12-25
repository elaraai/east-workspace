#ifndef EAST_UNIT_FILES_H
#define EAST_UNIT_FILES_H

/*
 * The files a unit's work reads, makes and removes, shared by the runner
 * protocol (unit.c), the merge of its parts and runs (merge.c), and its patch
 * (unit_patch.c, unit_delta.c). Internal to the library.
 */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* The whole of the file at `path`, malloc'd — an empty file gives a buffer of
 * no bytes — or NULL with the message posted. */
uint8_t *east_unit_read_file(const char *path, size_t *len_out);

/* Writes `len` bytes to the file at `path`, replacing whatever was there.
 * False with the message posted. */
bool east_unit_write_file(const char *path, const uint8_t *bytes, size_t len);

/* Makes a directory a unit writes an output in, or the runs it is merged from,
 * which must hold nothing yet: every manifest in it is the unit's. False with
 * the message posted. */
bool east_unit_output_directory(const char *dir);

/* Moves the manifest directory at `from` to `to`, where there is nothing, on the
 * same disk: its objects, and then the manifest that names them. False with the
 * message posted. */
bool east_unit_move_manifest(const char *from, const char *to);

/* Removes the file at `path`, or the directory with all it holds, following no
 * link. What is not there, or cannot be removed, is left: it is a unit's own
 * leavings, which nothing reads. */
void east_unit_remove(const char *path);

#endif

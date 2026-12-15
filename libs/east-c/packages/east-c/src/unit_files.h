#ifndef EAST_UNIT_FILES_H
#define EAST_UNIT_FILES_H

/*
 * The whole-file reads and writes a unit's work makes, shared by the runner
 * protocol (unit.c) and its patch unit (unit_patch.c). Internal to the
 * library.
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

#endif

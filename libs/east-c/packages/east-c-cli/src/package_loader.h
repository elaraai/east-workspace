/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* The platform packages the runner opens at run time.
 *
 * east-c-std is linked into the binary. The others are shared libraries the
 * runner opens when a program names the package: east-c-datascience (OR-Tools,
 * XGBoost and the neural networks on libtorch) and east-c-llm (language models
 * on llama.cpp). So one published binary serves every project, and a project
 * that needs one installs it beside the binary (its npm package, or a directory
 * named by EAST_C_PACKAGE_PATH). A library links none of east-c: it binds to
 * the runtime's own symbols, which the binary exports for it, so there is one
 * runtime in the process.
 *
 * Every package's C surface is the same three functions, under a prefix of its
 * own: <prefix>_register_all, <prefix>_version and <prefix>_libraries.
 */
#ifndef EAST_CLI_PACKAGE_LOADER_H
#define EAST_CLI_PACKAGE_LOADER_H

#include <east/platform.h>

#include <stdbool.h>
#include <stddef.h>

/* A package the runner knows, whether or not it is installed. */
typedef struct {
    /* What a program names: `-p east-c-datascience`, or `-p datascience`. */
    const char *name;
    const char *shorthand;
    /* What it brings, for the usage. */
    const char *brings;
    /* The prefix of its C surface. */
    const char *prefix;
    /* The option of `make build` that builds it. */
    const char *build_option;
} EastPackageInfo;

/* An opened package. */
typedef struct {
    const EastPackageInfo *info;
    /* Registers its platform functions. */
    void (*register_all)(PlatformRegistry *reg);
    /* The east-c version it was built with. */
    const char *(*version)(void);
    /* The libraries it runs on and their state, for `east-c version`. */
    const char *(*libraries)(void);
    /* The library's path, as it was opened. */
    const char *path;
} EastPackage;

/* The packages the runner knows; `*count` of them. */
const EastPackageInfo *east_packages_known(size_t *count);

/* The package a program names, in full or by its shorthand; NULL for none. */
const EastPackageInfo *east_package_named(const char *name);

/* The directories a package library is looked for in, in order, as text for a
 * message: one path per line. `buf` is filled up to `len`. */
void east_package_search_paths(const char *package, char *buf, size_t len);

/* Opens a package, once per process, and answers its entry points. NULL when
 * it is not installed or cannot load, with the reason in `err`: how to install
 * it, or what the dynamic loader said. A library built for another east-c
 * version is refused. */
const EastPackage *east_package_open(const EastPackageInfo *info, char *err, size_t err_len);

#endif

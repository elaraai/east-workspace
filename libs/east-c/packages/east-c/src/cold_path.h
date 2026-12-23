/*
 * A function a hot path reaches only off its common case — a refusal, a rare
 * form of its input, a fresh measurement — kept out of line and out of the
 * way, so the path that calls it keeps no frame or registers for it. Private
 * to east-c.
 */
#ifndef EAST_COLD_PATH_H
#define EAST_COLD_PATH_H

#if defined(__GNUC__) || defined(__clang__)
#define EAST_COLD_PATH __attribute__((cold, noinline))
#elif defined(_MSC_VER)
#define EAST_COLD_PATH __declspec(noinline)
#else
#define EAST_COLD_PATH
#endif

#endif /* EAST_COLD_PATH_H */

/*
 * The stack guard (stack_guard.c) for a recursion over data: a decoder that
 * recurses once per level a value nests, and must stop where the thread's
 * stack is spent rather than run off it.
 *
 * A level is checked against the room the guard measured, kept where the
 * recursion keeps its state: the stack pointer read, a subtraction and a
 * comparison — no thread-local read, no frame of its own. A level outside
 * that room — the stack is spent, or the state has moved to another thread's
 * stack — measures again, and only then is the level refused. Private to
 * east-c.
 */
#ifndef EAST_STACK_GUARD_H
#define EAST_STACK_GUARD_H

#include <stdbool.h>
#include <stdint.h>

#if defined(_MSC_VER) && !defined(__clang__)
#include <intrin.h> /* _AddressOfReturnAddress */
#endif

/* The part of a stack a frame may stand in: [from, from + span). Zeroed, it
 * holds nothing, so the first check measures. */
typedef struct {
    uintptr_t from;
    uintptr_t span;
} EastStackRoom;

/* Where on the machine stack the calling function's frame is. The frame
 * address, not a local's: AddressSanitizer moves locals to a heap "fake
 * stack", where a local's address says nothing about the real stack's use. */
static inline uintptr_t east_frame_address(void)
{
#if defined(__GNUC__) || defined(__clang__)
    return (uintptr_t)__builtin_frame_address(0);
#elif defined(_MSC_VER)
    return (uintptr_t)_AddressOfReturnAddress();
#else
    volatile char probe = 0;
    return (uintptr_t)&probe;
#endif
}

/* Where on the machine stack the caller is: its stack pointer, read in one
 * instruction where the compiler allows, so the caller keeps no frame pointer
 * for it; its frame's address elsewhere. */
static inline uintptr_t east_stack_position(void)
{
#if (defined(__GNUC__) || defined(__clang__)) && defined(__x86_64__)
    uintptr_t sp;
    __asm__("mov %%rsp, %0" : "=r"(sp));
    return sp;
#elif (defined(__GNUC__) || defined(__clang__)) && defined(__aarch64__)
    uintptr_t sp;
    __asm__("mov %0, sp" : "=r"(sp));
    return sp;
#else
    return east_frame_address();
#endif
}

/* A function a recursion reaches only off its every level's path — to measure
 * again, or to refuse — kept out of line and out of the way. */
#if defined(__GNUC__) || defined(__clang__)
#define EAST_COLD_PATH __attribute__((cold, noinline))
#elif defined(_MSC_VER)
#define EAST_COLD_PATH __declspec(noinline)
#else
#define EAST_COLD_PATH
#endif

/* Measures the room again for the stack this call runs on: false when it is
 * spent, as east_stack_exhausted() says. On a stack the guard cannot measure
 * (a fiber's, or a platform's that does not say) every frame has room, as
 * east_stack_exhausted() never refuses there. Reached only when a level
 * stands outside its room. */
EAST_COLD_PATH bool east_stack_room_measure(EastStackRoom *room);

/* Whether the caller may recurse once more: it stands in the room, or the
 * room, measured again, has it. */
static inline bool east_stack_room_left(EastStackRoom *room)
{
    return east_stack_position() - room->from < room->span || east_stack_room_measure(room);
}

#endif /* EAST_STACK_GUARD_H */

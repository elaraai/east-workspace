/*
 * The stack guard (stack_guard.c) for a recursion over data: a decoder that
 * recurses once per level a value nests, and must stop where the thread's
 * stack is spent rather than run off it.
 *
 * A level is checked against the room the guard measured, kept where the
 * recursion keeps its state: a subtraction and a comparison, no thread-local
 * read. A frame outside that room — the stack is spent, or the state has
 * moved to another thread's stack — measures again, and only then is the
 * level refused. Private to east-c.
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

/* Measures the room again for the stack this call runs on: false when it is
 * spent, as east_stack_exhausted() says. On a stack the guard cannot measure
 * (a fiber's, or a platform's that does not say) every frame has room, as
 * east_stack_exhausted() never refuses there. */
bool east_stack_room_measure(EastStackRoom *room);

/* Whether the caller may recurse once more: its frame stands in the room, or
 * the room, measured again, has it. */
static inline bool east_stack_room_left(EastStackRoom *room)
{
    return east_frame_address() - room->from < room->span || east_stack_room_measure(room);
}

#endif /* EAST_STACK_GUARD_H */

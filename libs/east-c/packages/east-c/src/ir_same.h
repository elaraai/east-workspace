/*
 * Whether two programs are one (ir_same.c). Private to east-c.
 */
#ifndef EAST_IR_SAME_H
#define EAST_IR_SAME_H

#include "east/values.h"

/* Whether two IRs are the same but for where each was written and for what its
 * variables and loops are named: TypeScript's isSameProgram. The variables
 * that two functions capture correspond in the order that each lists them in;
 * the caller has compared how many each captures. False too where there is no
 * memory to tell. */
bool east_ir_same(EastValue *a, EastValue *b);

#endif /* EAST_IR_SAME_H */

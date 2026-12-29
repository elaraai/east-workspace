/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { encodeBeast2For, none, variant } from '@elaraai/east';
import { TASK_OBJECT_KIND, TaskObjectType, type TaskObject } from '@elaraai/e3-types';

/**
 * The task a test's lease names, as the bytes its repository stores: a lease's
 * host reads its task before it records an output (`touchOutput`).
 *
 * @remarks
 * Its program is an object no repository holds: the test's rack runs nothing.
 *
 * @param kind - What the task's output is: a value, unless given
 * @returns The task object's bytes
 * @example
 * const taskHash = await storage.objects.write(repo, leasedTask());
 */
export function leasedTask(kind: TaskObject['output']['kind'] = variant('value', null)): Uint8Array {
  return encodeBeast2For(TaskObjectType)({
    kind: TASK_OBJECT_KIND, body: variant('east', { program: 'f'.repeat(64), before: [] }), runner: variant('default', null),
    inputs: [], output: { path: [], kind }, role: variant('data', null), environment: none,
  });
}

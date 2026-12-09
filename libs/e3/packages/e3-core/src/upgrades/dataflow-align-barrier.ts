/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade that carries stored dataflow runs into the form that
 * holds the coordinated forward-only alignment barrier, pinned task outputs,
 * and stall counter (`alignBarrier`, `pinnedOutputs`, `alignStalls`).
 *
 * A stored state's beast2 header names the whole state type, and a decode
 * refuses a header whose type differs, so every run an earlier release stored
 * is rewritten with empty `alignBarrier`, empty `pinnedOutputs`, and
 * `alignStalls: 0n`.
 *
 * Both forms are frozen. The one it reads is the one `dataflow-force-tasks`
 * writes, as that step froze it (and `dataflow-events-apart` kept); the one it
 * writes appends the alignment barrier fields, frozen here. Nothing but an
 * upgrade reads either: the step reads what the releases before it wrote and
 * writes what it shipped, however the state changes after.
 *
 * @packageDocumentation
 */

import {
  DictType, IntegerType, StringType, StructType,
  decodeBeast2For, encodeBeast2For, isTypeValueEqual, readBeast2Type, toEastTypeValue,
  type EastTypeValue, type ValueTypeOf,
} from '@elaraai/east';
import type { StoredRunState } from '../dataflow/state-store/interfaces.js';
import type { RepositoryUpgrade } from '../storage/interfaces.js';
import { DataflowStateWithForceTasksType } from './dataflow-force-tasks.js';
import { workInParts } from './parts.js';

/** A barrier entry, as this upgrade's form holds it. */
const FrozenAlignBarrierEntryType = StructType({
  vvHash: StringType,
  contentHash: StringType,
});

/** A pinned task output, as this upgrade's form holds it. */
const FrozenPinnedOutputType = StructType({
  hash: StringType,
  versions: DictType(StringType, StringType),
});

/**
 * A run's stored state as this upgrade writes it, frozen: the form the
 * releases before it stored, widened with `alignBarrier`, `pinnedOutputs`, and
 * `alignStalls`.
 *
 * @internal
 */
export const DataflowStateWithAlignBarrierType = StructType({
  ...DataflowStateWithForceTasksType.fields,
  alignBarrier: DictType(StringType, FrozenAlignBarrierEntryType),
  pinnedOutputs: DictType(StringType, FrozenPinnedOutputType),
  alignStalls: IntegerType,
});

/** A stored run in the form before this upgrade. */
type StateBeforeAlignBarrier = ValueTypeOf<typeof DataflowStateWithForceTasksType>;
/** A stored run in the form this upgrade writes. */
type StateWithAlignBarrier = ValueTypeOf<typeof DataflowStateWithAlignBarrierType>;

const BEFORE_TYPE = toEastTypeValue(DataflowStateWithForceTasksType);
const WITH_TYPE = toEastTypeValue(DataflowStateWithAlignBarrierType);
const decodeBefore = decodeBeast2For(DataflowStateWithForceTasksType);
const encodeWith = encodeBeast2For(DataflowStateWithAlignBarrierType);

/** The name a repository's record keeps once the upgrade is applied. */
export const DATAFLOW_ALIGN_BARRIER = 'dataflow-align-barrier';

/** Whether a stored state's header names a form's type; false for bytes whose
 *  header does not read. */
function isForm(bytes: Uint8Array, type: EastTypeValue): boolean {
  try {
    return isTypeValueEqual(readBeast2Type(bytes), type);
  } catch {
    return false;
  }
}

/** A stored run in the form before this upgrade, or null for bytes of any
 *  other form, or that do not decode. */
function beforeAlignBarrier(bytes: Uint8Array): StateBeforeAlignBarrier | null {
  if (!isForm(bytes, BEFORE_TYPE)) return null;
  try {
    return decodeBefore(bytes);
  } catch {
    return null;
  }
}

/** A run of the form before this upgrade, in the form it writes: no active
 *  alignment barrier, no pinned outputs, and zero alignment stalls. */
function withAlignBarrier(state: StateBeforeAlignBarrier): StateWithAlignBarrier {
  return {
    ...state,
    alignBarrier: new Map(),
    pinnedOutputs: new Map(),
    alignStalls: 0n,
  };
}

/**
 * Rewrites every dataflow run a repository stores into the form that holds
 * `alignBarrier`, `pinnedOutputs`, and `alignStalls`: runs stored by earlier
 * releases start with empty barrier/pinned maps and zero stalls.
 *
 * @remarks
 * Every run is read as it is stored, through the repository's run state store
 * (`StorageBackend.runStates`, `ExecutionStateStore.readStored`), so the
 * upgrade goes through every backend's store alike, and written back through
 * the stored run's own `replace`. A run already in the form this upgrade
 * writes is left as it is; and so is one in neither form, which a crash or a
 * failing disk left, and which a read refuses as it did before.
 *
 * A unit of the step is a workspace: every run of it the store holds. The
 * units go in the order of the workspaces' names, one at a time, and a part
 * stops between them once its time is up, with the name of the last workspace
 * it carried as its cursor.
 */
export const dataflowAlignBarrier: RepositoryUpgrade = {
  name: DATAFLOW_ALIGN_BARRIER,
  async apply(storage, repo, at, until) {
    const byWorkspace = new Map<string, StoredRunState[]>();
    for (const stored of await storage.runStates(repo).readStored(repo)) {
      byWorkspace.set(stored.workspace, [...(byWorkspace.get(stored.workspace) ?? []), stored]);
    }
    const units = [...byWorkspace].map(([key, runs]) => ({ key, unit: runs }));
    return workInParts(units, at, until, 1, async (runs) => {
      for (const stored of runs) {
        if (isForm(stored.bytes, WITH_TYPE)) continue;
        const earlier = beforeAlignBarrier(stored.bytes);
        if (earlier !== null) await stored.replace(encodeWith(withAlignBarrier(earlier)));
      }
    });
  },
};

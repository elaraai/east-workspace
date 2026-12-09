/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade that carries stored dataflow runs into the form that
 * supports fed composite record load nodes: `DataflowGraphTaskType` gains
 * `load: Option<DataflowLoad>` and `DataflowExecutionStateType` gains
 * `loadFeeds: Dict<String, Dict<String, String>>`.
 *
 * A stored state's beast2 header names the whole state type — including the
 * nested `DataflowGraphType` inside `graph: Option<DataflowGraph>` — and a
 * decode refuses a header whose type differs. Every run an earlier release
 * stored is rewritten with `load: none` on each graph task and an empty
 * `loadFeeds` map.
 *
 * Cloud runs may keep their graph in the object store under `graphHash` rather
 * than inline in `graph`. For every upgraded run whose `graphHash` is `some`,
 * this step also upgrades the referenced graph object (writing the upgraded
 * object before replacing the run state, so a crash mid-step is idempotent).
 * Because GC only roots `graphHash` while `status === 'running'`, a missing
 * `graphHash` object on a non-running historical run clears `graphHash` to
 * `none`; on a `running` run, a missing graph object is rethrown.
 *
 * Both forms are frozen. The one it reads is the one `dataflow-align-barrier`
 * writes; the one it writes widens `graph` tasks with `load` and appends
 * `loadFeeds`.
 *
 * @packageDocumentation
 */

import {
  ArrayType, DictType, OptionType, StringType, StructType,
  decodeBeast2For, encodeBeast2For, isTypeValueEqual, none, readBeast2Type, some, toEastTypeValue,
  type EastTypeValue, type ValueTypeOf,
} from '@elaraai/east';
import type { StoredRunState } from '../dataflow/state-store/interfaces.js';
import { ObjectNotFoundError } from '../errors.js';
import type { RepositoryUpgrade } from '../storage/interfaces.js';
import { DataflowStateWithAlignBarrierType } from './dataflow-align-barrier.js';
import { workInParts } from './parts.js';

/** A run's graph in the form before this upgrade, frozen (shared with inline `graph` and `graphHash`). */
const FrozenGraphBeforeLoadsType = StructType({
  tasks: ArrayType(StructType({
    name: StringType,
    hash: StringType,
    inputs: ArrayType(StringType),
    output: StringType,
    dependsOn: ArrayType(StringType),
  })),
});

/** A composite load target on a graph task, as this upgrade's form holds it. */
const FrozenDataflowLoadType = StructType({
  record: StringType,
  source: StringType,
});

/** A run's graph in the form this upgrade writes, frozen. */
const FrozenGraphWithLoadsType = StructType({
  tasks: ArrayType(StructType({
    name: StringType,
    hash: StringType,
    inputs: ArrayType(StringType),
    output: StringType,
    dependsOn: ArrayType(StringType),
    load: OptionType(FrozenDataflowLoadType),
  })),
});

/**
 * A run's stored state as this upgrade writes it, frozen: the form
 * `dataflow-align-barrier` wrote, with `graph` tasks widened to carry `load`
 * and `loadFeeds` appended.
 *
 * @internal
 */
export const DataflowStateWithGraphLoadsType = StructType({
  ...DataflowStateWithAlignBarrierType.fields,
  graph: OptionType(FrozenGraphWithLoadsType),
  loadFeeds: DictType(StringType, DictType(StringType, StringType)),
});

type StateBeforeGraphLoads = ValueTypeOf<typeof DataflowStateWithAlignBarrierType>;
type StateWithGraphLoads = ValueTypeOf<typeof DataflowStateWithGraphLoadsType>;
type GraphBeforeLoads = ValueTypeOf<typeof FrozenGraphBeforeLoadsType>;
type GraphWithLoads = ValueTypeOf<typeof FrozenGraphWithLoadsType>;

const BEFORE_TYPE = toEastTypeValue(DataflowStateWithAlignBarrierType);
const WITH_TYPE = toEastTypeValue(DataflowStateWithGraphLoadsType);
const decodeBefore = decodeBeast2For(DataflowStateWithAlignBarrierType);
const encodeWith = encodeBeast2For(DataflowStateWithGraphLoadsType);

const BEFORE_GRAPH_TYPE = toEastTypeValue(FrozenGraphBeforeLoadsType);
const WITH_GRAPH_TYPE = toEastTypeValue(FrozenGraphWithLoadsType);
const decodeBeforeGraph = decodeBeast2For(FrozenGraphBeforeLoadsType);
const encodeWithGraph = encodeBeast2For(FrozenGraphWithLoadsType);

/** The name a repository's record keeps once the upgrade is applied. */
export const DATAFLOW_GRAPH_LOADS = 'dataflow-graph-loads';

/** Whether beast2 bytes have a header matching a form's type; false if unreadable. */
function isForm(bytes: Uint8Array, type: EastTypeValue): boolean {
  try {
    return isTypeValueEqual(readBeast2Type(bytes), type);
  } catch {
    return false;
  }
}

/** A stored run in the form before this upgrade, or null for any other/corrupt bytes. */
function beforeGraphLoads(bytes: Uint8Array): StateBeforeGraphLoads | null {
  if (!isForm(bytes, BEFORE_TYPE)) return null;
  try {
    return decodeBefore(bytes);
  } catch {
    return null;
  }
}

/** Upgrades a frozen pre-loads graph to the form with `load: none` on every task. */
function upgradeGraph(graph: GraphBeforeLoads): GraphWithLoads {
  return {
    tasks: graph.tasks.map((task) => ({ ...task, load: none })),
  };
}

/**
 * Rewrites every dataflow run a repository stores into the form that holds
 * `DataflowGraphTask.load` and `DataflowExecutionState.loadFeeds`, including
 * separately stored `graphHash` objects in the object store.
 */
export const dataflowGraphLoads: RepositoryUpgrade = {
  name: DATAFLOW_GRAPH_LOADS,
  async apply(storage, repo, at, until) {
    const byWorkspace = new Map<string, StoredRunState[]>();
    for (const stored of await storage.runStates(repo).readStored(repo)) {
      byWorkspace.set(stored.workspace, [...(byWorkspace.get(stored.workspace) ?? []), stored]);
    }
    const units = [...byWorkspace].map(([key, runs]) => ({ key, unit: runs }));
    return workInParts(units, at, until, 1, async (runs) => {
      for (const stored of runs) {
        if (isForm(stored.bytes, WITH_TYPE)) continue;
        const earlier = beforeGraphLoads(stored.bytes);
        if (earlier === null) continue;

        let graphHash = earlier.graphHash;
        if (earlier.graphHash.type === 'some') {
          const oldHash = earlier.graphHash.value;
          if (oldHash.length === 0) {
            if (earlier.status === 'running') {
              throw new ObjectNotFoundError(oldHash);
            }
            graphHash = none;
          } else {
            try {
              const graphBytes = await storage.objects.read(repo, oldHash);
              if (!isForm(graphBytes, WITH_GRAPH_TYPE)) {
                let decoded: GraphBeforeLoads | null = null;
                if (isForm(graphBytes, BEFORE_GRAPH_TYPE)) {
                  try {
                    decoded = decodeBeforeGraph(graphBytes);
                  } catch {
                    decoded = null;
                  }
                }
                if (decoded !== null) {
                  const newHash = await storage.objects.write(repo, encodeWithGraph(upgradeGraph(decoded)));
                  graphHash = some(newHash);
                } else if (earlier.status === 'running') {
                  throw new Error(`dataflow-graph-loads: running state references unreadable graphHash '${oldHash}'`);
                } else {
                  graphHash = none;
                }
              }
            } catch (err) {
              if (err instanceof ObjectNotFoundError) {
                // GC only roots graphHash while status === 'running'; historical
                // runs may have had their graph object swept already.
                if (earlier.status === 'running') throw err;
                graphHash = none;
              } else {
                throw err;
              }
            }
          }
        }

        const upgraded: StateWithGraphLoads = {
          ...earlier,
          graph: earlier.graph.type === 'some' ? some(upgradeGraph(earlier.graph.value)) : none,
          graphHash,
          loadFeeds: new Map(),
        };
        await stored.replace(encodeWith(upgraded));
      }
    });
  },
};

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `@elaraai/e3/browser` — the browser-safe authoring core.
 *
 * Re-exports every e3 authoring builder + type that is free of Node-only
 * dependencies (no `node:fs` / `node:crypto` / `yazl`) — i.e. everything on the
 * main `@elaraai/e3` entry EXCEPT the file/zip IO (`e3.export` / `export_`,
 * `sha256File`, `sha256Bytes`, `hashToPath`, `addObject`) and the default `e3`
 * object (which references `export_`).
 *
 * This exists so UI libraries (e.g. `@elaraai/e3-ui`) can import the `task`
 * builder for `ui()` without dragging `node:fs` into a browser bundle (issue
 * #99). App authors keep using the main `@elaraai/e3` entry exactly as before —
 * this is an additive, internal entry, not a replacement.
 *
 * @packageDocumentation
 */

export type {
  ArrayOutputDef,
  DataTreeDef,
  DatasetDef,
  DatasetsOf,
  DictOutputDef,
  FoldOutputDef,
  ForEachDef,
  FunctionDef,
  LoopDef,
  MutationDef,
  OutputDef,
  PartitionDef,
  RecordDef,
  RecordSourceDef,
  RecordSourceLoadDef,
  RecordSourceMutationsDef,
  SetOutputDef,
  StepDatasetDef,
  StreamInputDef,
  TaskDef,
  PackageDef,
  PackageItem,
  MergeDatasets,
} from './types.js';

// Runner selection types + pure helpers (no Node IO).
export type {
  Runner,
  FunctionRunner,
  Platform,
  EastPyPlatform,
  EastNodePlatform,
  EastCPlatform,
} from './runner.js';
export { runnerToVariant, DEFAULT_RUNNER, DEFAULT_RECORD_RUNNER } from './runner.js';

// Authoring builders + their singleton trees — all browser-safe (they build
// in-memory East IR; only `export_`/`sha256` touch node:fs, and are omitted).
export { input, inputsTree } from './input.js';
export { record, recordsTree } from './record.js';
export { recordComposite, isCompositeRecord, compositeSourceNames, compositeSolutionSources, compositeExternalSources } from './record-composite.js';
export type {
  CompositeRecordConfig, CompositeRecordDef, CompositeMutationContext, CompositeInitialOf, CompositeKeyOf, SolutionKeyOf,
  SourceBuilder, SourceDeliverySpec, SourceDraft, SourceLoadDiffFn, SourceLoadEmit, SourceLoadFn, SourceLoadOptions, SourceReadHandle, SourcesOf,
} from './record-composite.js';
export { mutation } from './mutation.js';
export { task, customTask, streamTask, partition, forEach, tasksTree } from './task.js';
export type { ForEachItemType, StreamTaskSpec, TaskSpec } from './task.js';
export { for_ as for, while_ as while } from './loop.js';
export type { ForSpec, ForStep, LoopStepResult, WhileSpec, WhileStep } from './loop.js';
export { output } from './output.js';
export { function_ } from './function.js';
export { package_ as package } from './package.js';

// An index as it is built and bound beside a record's nested series index
// (#1434): what a binding reads to know which of the indexes it lists carry
// the record's lean rows (#1435). And an index's maintenance for one row, which
// a binding carries so a page previews a drafted row's Save with the function
// the commit runs (#1437).
export { builtIndex, indexMaintenance } from './record-programs.js';
export type { IndexMaintenance } from './record-programs.js';

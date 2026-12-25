/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * e3: TypeScript SDK for authoring e3 packages.
 *
 * This package provides a fluent API for defining e3 packages in TypeScript:
 * - `e3.input()` - Define input datasets
 * - `e3.task()` - Define tasks that transform datasets
 * - `e3.streamTask()` - Define tasks that emit their output into an output
 *   kind (`e3.output.*`), their work split over `e3.partition` or `e3.forEach`
 * - `e3.for()`, `e3.while()` - Define loops: a small dataflow run once per
 *   step, each step reading the state the step before it left
 *   inputs
 * - `e3.index()` - Take an index of a record as an input of a task or a
 *   function
 * - `e3.package()` - Bundle definitions into a package
 * - `e3.export()` - Export package to a .zip bundle
 *
 * Terminology:
 * - **Dataset**: A location holding a value (leaf node in the data tree)
 * - **Tree**: A location containing datasets or nested trees (branch node)
 * - **Structure**: The shape of the data tree
 * - **Task**: A transformation that reads input datasets and produces an output dataset
 * - **Path**: An address pointing to a dataset or tree
 *
 * @example
 * ```ts
 * import { StringType, variant } from '@elaraai/east';
 * import e3 from '@elaraai/e3';
 *
 * const input_name = e3.input('name', StringType, variant('value', 'World'));
 *
 * const say_hello = e3.task(
 *   'say_hello',
 *   [input_name],
 *   ($, name) => str`Hello, ${name}!`
 * );
 *
 * // Only need to pass the final task - dependencies are collected automatically
 * const pkg = e3.package('hello_world', '1.0.0', say_hello);
 *
 * // Discoverable access to package contents
 * pkg.datasets.inputs.name;       // input dataset
 * pkg.datasets.outputs.say_hello; // output dataset
 * pkg.tasks.say_hello;            // task definition
 *
 * await e3.export(pkg, 'package.zip');
 * ```
 */

import type {
  ArrayOutputDef,
  DatasetDef,
  DataTreeDef,
  DatasetsOf,
  DictOutputDef,
  FoldOutputDef,
  ForEachDef,
  FunctionDef,
  IndexInputDef,
  InputDef,
  LoopDef,
  MergeDatasets,
  MigrationDef,
  MutationDef,
  OutputDef,
  PackageDef,
  PackageItem,
  PartitionDef,
  RecordDef,
  RecordIndexDef,
  RecordSourceDef,
  RecordSourceLoadDef,
  RecordSourceMutationsDef,
  SetOutputDef,
  StepDatasetDef,
  StreamInputDef,
  TaskDef,
} from './types.js';
import { input } from './input.js';
import { record } from './record.js';
import { recordComposite, isCompositeRecord, compositeSourceNames, compositeSolutionSources, compositeExternalSources } from './record-composite.js';
import { mutation } from './mutation.js';
import { task, customTask, streamTask, partition, forEach } from './task.js';
import { for_, while_ } from './loop.js';
import { index } from './index-input.js';
import { output } from './output.js';
import { function_ } from './function.js';
import { package_ } from './package.js';
import { export_ } from './export.js';

export type {
  ArrayOutputDef,
  DataTreeDef,
  DatasetDef,
  DatasetsOf,
  DictOutputDef,
  FoldOutputDef,
  ForEachDef,
  FunctionDef,
  IndexInputDef,
  InputDef,
  LoopDef,
  MigrationDef,
  MutationDef,
  OutputDef,
  PartitionDef,
  RecordDef,
  RecordIndexDef,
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
};

// Runner selection types — see runner.ts for the discriminated-union spec.
export type {
  Runner,
  FunctionRunner,
  InputDecode,
  Platform,
  EastPyPlatform,
  EastNodePlatform,
  EastCPlatform,
} from './runner.js';
export { runnerToVariant, DEFAULT_RUNNER, DEFAULT_RECORD_RUNNER, STANDARD_PLATFORM_BY_RUNNER, STOCK_PLATFORM_FAMILIES, STOCK_PLATFORM_SUBSETS, STOCK_PLATFORMS_BY_RUNNER, stockImplements, runnerProvides } from './runner.js';

/**
 * The e3 SDK namespace.
 *
 * Provides functions for authoring e3 packages in TypeScript.
 */
const e3 = {
  input,
  record,
  recordComposite,
  mutation,
  task,
  customTask,
  streamTask,
  partition,
  forEach,
  for: for_,
  while: while_,
  index,
  output,
  function: function_,
  package: package_,
  export: export_,
};

export default e3;

// Also export individual functions for tree-shaking
export { input, record, recordComposite, isCompositeRecord, compositeSourceNames, compositeSolutionSources, compositeExternalSources, mutation, task, customTask, streamTask, partition, forEach, for_ as for, while_ as while, index, output, function_, package_ as package, export_ as export };
export type { ForSpec, ForStep, LoopStepResult, WhileSpec, WhileStep } from './loop.js';
export type { ForEachItemType, StreamTaskSpec, TaskSpec } from './task.js';
export type {
  CompositeRecordConfig, CompositeRecordDef, CompositeMutationContext, CompositeInitialOf, CompositeKeyOf, SolutionKeyOf,
  SourceBuilder, SourceDeliverySpec, SourceDraft, SourceLoadDiffFn, SourceLoadEmit, SourceLoadFn, SourceLoadOptions, SourceReadHandle, SourcesOf,
} from './record-composite.js';
export type { IndexEntriesOf } from './index-input.js';
export { NestedUnderType } from './index-read.js';
export type {
  IndexRead, IndexReadersOf, PlainReaders, IntervalReaders, SeriesReaders, SummaryReaders, AreaReaders, EntriesReaders, NestedReaders,
  TimeWindow, KeyWindow, SummaryWindow, AreaWindow, NestedWindow, LeadingOn, LeadingArgs,
} from './index-read.js';
export type { FunctionSpec } from './function.js';

// Singleton tree definitions
export { inputsTree } from './input.js';
export { recordsTree } from './record.js';
export type { RecordConfig } from './record.js';
export type {
  IndexBuilder, NestedBuilder, MutationBuilder, MigrationBuilder, IndexDraft, MutationDraft, MigrationDraft,
  IndexesOf, MutationsOf, PlainIndexOptions, PartRunner,
} from './record-builders.js';
export { tasksTree } from './task.js';

// Utility exports
export { type EnvironmentDecl, validateEnvironmentDecl } from './environment.js';
export { captureEnvironment, canonicalPythonName, pythonInstalls, pythonLeftOut, pythonLockSettings, readRequiredDistribution, type BuiltSdists,
  type PythonSync } from './environment-capture.js';
export { sha256File, sha256Bytes, hashToPath } from './sha256.js';
export {
  readDatasetFileHeader,
  readDatasetFileType,
  DatasetFileTypeMismatchError,
  type DatasetFileHeader,
} from './dataset-file.js';
export { DatasetSourceType, type DatasetSource } from './input.js';
export { addObject } from './export.js';
export { indexBuildProgram, buildMutationProgram, isTwoPass, migrationProgram, summaryMergeProgram, sourceLoadPrimaryProgram, sourceLoadDeltaProgram, deltaTargets, indexEntryKeyType, builtIndex, indexMaintenance } from './record-programs.js';
export type { GeneratedProgram, IndexMaintenance, TwoPassFunctions } from './record-programs.js';
export type {
  IntervalIndexSpec, AreaIndexSpec, AreaIndexOf, SeriesIndexSpec, SeriesOf, SummaryIndexSpec, SummaryOf, TotalsIndexSpec, NestedSeriesIndexSpec,
  TimeTileOf,
  IndexFunction, IndexKeyOf, SummaryKeyOf, NestedKeyOf, NestedValueOf, IndexOn, ProjectionOf, EntriesOf,
} from './record-index.js';
export type {
  SeriesItems, SeriesValues, SeriesRows, SeriesRecursive, SeriesItemsOptions, SeriesValuesOptions, SeriesFoldLiteral, SeriesAggregateLiteral,
  SeriesRollupInput, SeriesCollections, SeriesCollectionFor, SeriesTimes, ItemTimeField, DictField, ChildOf, DictKeyOf, DictValueOf, PlacesOf, NestedOf,
  Misfit,
} from './record-nested.js';
export {
  RECORD_TILES, MAX_EVENT_TILES, SHORTEST_MS, TileShareType, TileFilingType, type RecordTile,
} from './record-tiles.js';

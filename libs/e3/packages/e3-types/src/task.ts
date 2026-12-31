/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Task object types for e3.
 *
 * A task object says what a task runs, on which runtime, over which datasets,
 * and what its output is: every field a mode used to be implied by is typed.
 * Task objects are stored in the object store and referenced by packages, so
 * they are content-addressed, which is what memoizes their executions.
 *
 * Input and output types are not stored here: they are the package structure's
 * at the paths the task names.
 */

import { StructType, StringType, ArrayType, IntegerType, NullType, OptionType, VariantType, EastTypeValueType, ValueTypeOf } from '@elaraai/east';
import { TreePathType } from './structure.js';
import { ProgramRunnerType } from './runner.js';
import { readStored } from './stored.js';

/** The kind tag every task object carries, which the garbage collector
 *  dispatches on. */
export const TASK_OBJECT_KIND = '$task';

/**
 * Where an input of a step task of a loop comes from.
 *
 * - `input`: the loop's own input at this position, as it was read when the
 *   loop started: the same object at every step.
 * - `state`: the state the step runs from — the loop's first state, or the
 *   state the step before left.
 * - `item`: the step's item of the collection the loop runs over.
 * - `index`: the step's index, an Integer from 0.
 * - `task`: the output of the step task at this position, which comes earlier
 *   in the loop's `tasks`.
 */
export const LoopSourceType = VariantType({
  input: IntegerType,
  state: NullType,
  item: NullType,
  index: NullType,
  task: IntegerType,
});
export type LoopSourceType = typeof LoopSourceType;
export type LoopSource = ValueTypeOf<typeof LoopSourceType>;

/**
 * A task of a loop's step: an ordinary task object, and where each of its
 * inputs comes from.
 *
 * @property name - Its name within the loop, which its logs, its progress and
 *   a rule that places it name it by, after the loop's: `<loop>.<name>`
 * @property task - The hash of its task object, whose inputs and output name
 *   no dataset path: the loop gives it each input and takes its output
 * @property inputs - Where each of its inputs comes from, in its parameter
 *   order
 */
export const LoopStepTaskType = StructType({
  name: StringType,
  task: StringType,
  inputs: ArrayType(LoopSourceType),
});
export type LoopStepTaskType = typeof LoopStepTaskType;
export type LoopStepTask = ValueTypeOf<typeof LoopStepTaskType>;

/**
 * A loop: a small dataflow run once per step, each step reading the state the
 * step before it left (`e3.for`, `e3.while`).
 *
 * @property state - The position, among the loop's inputs, of the state the
 *   first step runs from
 * @property over - The position of the collection whose items are the steps,
 *   in its order: an Array's elements, a Set's keys, or a Dict's `{ key,
 *   value }` entries. `none` for a loop that runs while its condition holds
 * @property max - The position of the Integer that bounds the steps; `none`
 *   for a loop over a collection, whose size bounds them
 * @property condition - A task of the state and the index, which returns a
 *   Boolean: run before each step, and `false` ends the loop. `none` for a
 *   loop that runs every step
 * @property tasks - The step's tasks, each after the tasks it reads
 * @property next - The position, among `tasks`, of the task whose output is
 *   the next state
 * @property part - The position of the task whose output is what the step
 *   adds to the collected output; `none` when the loop collects none
 */
export const LoopBodyType = StructType({
  state: IntegerType,
  over: OptionType(IntegerType),
  max: OptionType(IntegerType),
  condition: OptionType(LoopStepTaskType),
  tasks: ArrayType(LoopStepTaskType),
  next: IntegerType,
  part: OptionType(IntegerType),
});
export type LoopBodyType = typeof LoopBodyType;
export type LoopBody = ValueTypeOf<typeof LoopBodyType>;

/**
 * The collection of what every step of a loop added, combined by the task's
 * output kind as a split task's pieces are.
 *
 * @property loop - The hash of the loop's task object, whose steps it walks
 *   over the same inputs
 * @property type - The collected output's type, which a loop of no step
 *   writes the empty collection of
 */
export const CollectBodyType = StructType({
  loop: StringType,
  type: EastTypeValueType,
});
export type CollectBodyType = typeof CollectBodyType;
export type CollectBody = ValueTypeOf<typeof CollectBodyType>;

/**
 * The functions a unit runs before a program, in order: each `(…inputs, emit)
 * → Null` over the task's inputs, emitting entries of a Dict in any order.
 *
 * @remarks
 * The runner sorts what a function emits, in the unit's own folder, and the
 * next is given it as a Dict, before the task's inputs: `(emitted, …inputs,
 * emit) → Null`. So is the program, given what the last of them emitted. A
 * program that has to take what it makes in key order holds none of it so.
 * Empty for a program that is given the task's inputs alone.
 *
 * @property program - The hash of the function's IR bundle
 * @property merge - The hash of the `(K, V, V) → V` bundle that makes one of a
 *   key the function emits again, which is refused where there is none
 */
export const BeforeType = ArrayType(StructType({ program: StringType, merge: OptionType(StringType) }));
export type BeforeType = typeof BeforeType;
export type Before = ValueTypeOf<typeof BeforeType>;

/**
 * Every object the functions before a program name: what a package carries,
 * and what a garbage collection keeps, beside the program.
 *
 * @param before - The functions
 * @returns Their hashes, each function's and then its merge's
 *
 * @example
 * ```ts
 * const objects = [body.value.program, ...beforeObjects(body.value.before)];
 * ```
 */
export function beforeObjects(before: Before): string[] {
  return before.flatMap(({ program, merge }) => merge.type === 'some' ? [program, merge.value] : [program]);
}

/**
 * What a task runs.
 *
 * - `east`: an East program, which a stock runner executes as a unit
 *   (`exec`): `program` is the hash of its IR bundle, and `before` the
 *   functions the unit runs first ({@link BeforeType}).
 * - `command`: a command, which the custom runtime spawns. `commandIr` is the
 *   hash of the IR bundle of the East function that builds its argv,
 *   `(inputs: Array<String>, output: String) -> Array<String>`.
 * - `loop`: a small dataflow run once per step ({@link LoopBodyType}). It runs
 *   no program of its own: its step tasks do.
 * - `collect`: what the steps of a loop added, combined by the task's output
 *   kind ({@link CollectBodyType}).
 */
export const TaskBodyType = VariantType({
  east: StructType({ program: StringType, before: BeforeType }),
  command: StructType({ commandIr: StringType }),
  loop: LoopBodyType,
  collect: CollectBodyType,
});
export type TaskBodyType = typeof TaskBodyType;
export type TaskBody = ValueTypeOf<typeof TaskBodyType>;

/**
 * An input the work may be split over: `by` names the leading key fields
 * whose equal values are never split across pieces — a field, or a
 * first-field path written `a.b`. Empty when any key may start a piece.
 */
export const TaskPartitionType = StructType({ by: ArrayType(StringType) });
export type TaskPartitionType = typeof TaskPartitionType;
export type TaskPartition = ValueTypeOf<typeof TaskPartitionType>;

/**
 * How a split task's work is split over an input:
 * - `cut`: byte-range pieces (`e3.partition`), grouped by `by`
 * - `cut_case`: byte-range pieces over a single `Variant` case of a composite
 *   record source (`Dict<Variant<...>, Row>`), unwrapping `key.value` for `by`
 * - `each`: one unit per collection item (`e3.forEach`), passing the unwrapped
 *   element (`T` / `K`) or entry (`{ key: K, value: V }`)
 */
export const TaskSplitCaseType = StructType({
  by: ArrayType(StringType),
  case: StringType,
});
export type TaskSplitCaseType = typeof TaskSplitCaseType;
export type TaskSplitCase = ValueTypeOf<typeof TaskSplitCaseType>;

export const TaskSplitType = VariantType({
  cut: TaskPartitionType,
  cut_case: TaskSplitCaseType,
  each: NullType,
});
export type TaskSplitType = typeof TaskSplitType;
export type TaskSplit = ValueTypeOf<typeof TaskSplitType>;

/**
 * A dataset a task reads, and whether the work may be split over it; or an
 * index of a record, which is read through the record's dataset.
 *
 * @property path - The dataset's path: for an index, its record's
 * @property index - The index of the record at `path` the input reads, by its
 *   name on the record: the body is given the index's entries,
 *   `Dict<{ ik, k }, P>`, at the state the record holds. `none` for the dataset
 *   itself
 * @property source - For a composite record's entry index (or per-source load
 *   input), the source name whose manifest this parameter reads; `none` for
 *   plain records, composite primaries, and composite summary indexes
 * @property partition - How the work may be split over the input (`cut` /
 *   `cut_case` for byte-range pieces, `each` for one unit per collection item);
 *   `none` for one every unit reads whole, as an index always is
 */
export const TaskInputType = StructType({
  path: TreePathType,
  index: OptionType(StringType),
  source: OptionType(StringType),
  partition: OptionType(TaskSplitType),
});
export type TaskInputType = typeof TaskInputType;
export type TaskInput = ValueTypeOf<typeof TaskInputType>;

/**
 * How a task's output is made, which fixes how the parts of it that units
 * write combine.
 *
 * - `value`: the program returns it.
 * - `array`: emitted elements, concatenated in emission order.
 * - `set`: emitted elements, in any order, unioned.
 * - `dict`: emitted entries, in any order; equal keys fold with `merge`, the
 *   hash of a `(K, V, V) -> V` IR bundle, and without it are refused.
 * - `fold`: emitted values folded with `combine`, the hash of a `(T, T) -> T`
 *   IR bundle, starting at `zero`, the hash of a stored value.
 * - `patch`: emitted operations, by key, applied to the Set or the Dict that is
 *   the task's first input: the output is that collection as they leave it, or
 *   as it was where none is emitted. The program takes it as its first
 *   parameter, as it takes every input, and does not read it. With `fold`, the
 *   hash of a `(K, Option<V>, A) -> Option<V>` IR bundle, what is emitted under a
 *   key is a change `A` the value there is folded with, in place of an operation.
 *   An execution whose operations the collection refuses fails with an exit code
 *   of its own (`UNIT_REFUSED_EXIT_CODE` in `@elaraai/east`).
 * - `changes`: emitted changes to a table's rows, by key, in any order, folded
 *   with `merge` and kept as a `dict` is. An entry says what was and what is to
 *   be, so it may be of any length, where every other kind refuses an element
 *   longer than a row may be (`ELEMENT_MAX_BYTES` in `@elaraai/east`). e3 makes
 *   such tasks itself: the program of a mutation, that of a load, and the one
 *   that hands on changes stored before.
 */
export const TaskOutputKindType = VariantType({
  value: NullType,
  array: NullType,
  set: NullType,
  dict: StructType({ merge: OptionType(StringType) }),
  fold: StructType({ zero: StringType, combine: StringType }),
  patch: StructType({ fold: OptionType(StringType) }),
  changes: StructType({ merge: OptionType(StringType) }),
});
export type TaskOutputKindType = typeof TaskOutputKindType;
export type TaskOutputKind = ValueTypeOf<typeof TaskOutputKindType>;

/**
 * The programs an output of a kind is made with, beside the task's own: a
 * `dict`'s merge and a `changes`', a `fold`'s combine, a `patch`'s fold.
 *
 * @param kind - The output kind
 * @returns Their hashes
 *
 * @example
 * ```ts
 * outputPrograms(variant('patch', { fold: some(fold) })); // [fold]
 * ```
 */
export function outputPrograms(kind: TaskOutputKind): string[] {
  switch (kind.type) {
    case 'value':
    case 'array':
    case 'set': return [];
    case 'dict':
    case 'changes': return kind.value.merge.type === 'some' ? [kind.value.merge.value] : [];
    case 'fold': return [kind.value.combine];
    case 'patch': return kind.value.fold.type === 'some' ? [kind.value.fold.value] : [];
  }
}

/**
 * Every object an output kind names: what a package carries, and what a garbage
 * collection keeps, beside the task's program.
 *
 * @param kind - The output kind
 * @returns Their hashes: its programs ({@link outputPrograms}), and the value a
 *   `fold` starts at
 *
 * @example
 * ```ts
 * const objects = [body.value.program, ...outputObjects(task.output.kind)];
 * ```
 */
export function outputObjects(kind: TaskOutputKind): string[] {
  return kind.type === 'fold' ? [kind.value.zero, ...outputPrograms(kind)] : outputPrograms(kind);
}

/** Where a task's output goes, and how it is made. */
export const TaskOutputType = StructType({
  path: TreePathType,
  kind: TaskOutputKindType,
});
export type TaskOutputType = typeof TaskOutputType;
export type TaskOutput = ValueTypeOf<typeof TaskOutputType>;

/**
 * What a ui task binds as it renders.
 *
 * @property paths - Dataset paths it reads or writes through `Data.bind`,
 *   including each bound record's own path, so the record's current value is
 *   preloaded and polled like any dataset — but a record it also reads a
 *   window at a time (`pages`), which is never preloaded or polled whole
 *   (#1199).
 * @property functions - Package functions it calls through `Func.bind`.
 * @property records - Records it binds through `Record.bind`.
 * @property pages - Dataset paths it reads a window at a time through
 *   `Data.bindPaged`: declared apart from `paths` because they are never
 *   preloaded or polled whole.
 */
export const DataManifestType = StructType({
  paths: ArrayType(TreePathType),
  functions: ArrayType(StringType),
  records: ArrayType(StringType),
  pages: ArrayType(TreePathType),
});
export type DataManifestType = typeof DataManifestType;
export type DataManifest = ValueTypeOf<typeof DataManifestType>;

/**
 * What a task's output is for: `data`, or a `ui` whose output is a component
 * tree rendered against the datasets, functions and records it binds.
 */
export const TaskRoleType = VariantType({
  data: NullType,
  ui: DataManifestType,
});
export type TaskRoleType = typeof TaskRoleType;
export type TaskRole = ValueTypeOf<typeof TaskRoleType>;

/**
 * Task object stored in the object store.
 *
 * @remarks
 * Its hash is what memoizes the task's executions, and the type is part of the
 * bytes: a change to the type has every task run once more once its package is
 * exported again. A task an earlier release exported keeps its bytes, and so
 * its executions ({@link decodeTaskObject}).
 *
 * @example
 * ```ts
 * import { none, variant } from '@elaraai/east';
 *
 * const task: TaskObject = {
 *   kind: TASK_OBJECT_KIND,
 *   body: variant('east', { program: '5e7a3b...', before: [] }),
 *   runner: variant('default', null),
 *   inputs: [{ path: [variant('field', 'inputs'), variant('field', 'sales')], index: none, source: none, partition: none }],
 *   output: { path: [variant('field', 'tasks'), variant('field', 'totals'), variant('field', 'output')], kind: variant('value', null) },
 *   role: variant('data', null),
 *   environment: none,
 * };
 * ```
 */
export const TaskObjectType = StructType({
  /** Always {@link TASK_OBJECT_KIND}. */
  kind: StringType,
  /** What the task runs. */
  body: TaskBodyType,
  /** The runtime it runs on; `default` when its author named none. A `custom`
   *  runner's command is informational: the body's command IR is what spawns. */
  runner: ProgramRunnerType,
  /** The datasets it reads, in the order its program takes them. */
  inputs: ArrayType(TaskInputType),
  /** Where its output goes, and how it is made. */
  output: TaskOutputType,
  /** What its output is for. */
  role: TaskRoleType,
  /** Hash of the {@link EnvironmentSpecType} object it executes in; `none`
   *  for the stock runtime image. */
  environment: OptionType(StringType),
});
export type TaskObjectType = typeof TaskObjectType;

export type TaskObject = ValueTypeOf<typeof TaskObjectType>;

const readTask = readStored(TaskObjectType);

/**
 * Decode a `TaskObject` from BEAST2 bytes, whichever release exported it
 * ({@link readStored}).
 *
 * @param data - the stored bytes
 * @returns the task object
 * @throws {Error} When the bytes do not read as a task object: one of a form
 *   too old to, whose package is exported again.
 */
export function decodeTaskObject(data: Uint8Array): TaskObject {
  let task: TaskObject;
  try {
    task = readTask(data);
  } catch (err) {
    throw new Error(
      `the task object does not decode: the package was exported by an older e3 SDK — re-export it with the current one ` +
      `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
  if (task.kind !== TASK_OBJECT_KIND) {
    throw new Error(`the object is not a task object: its kind is '${task.kind}', not '${TASK_OBJECT_KIND}'`);
  }
  return task;
}

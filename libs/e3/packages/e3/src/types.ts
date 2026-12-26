/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Types for e3 package definitions.
 *
 * Terminology:
 * - **Dataset**: A location holding a value (leaf node in the data tree)
 * - **Data tree**: A location containing datasets or nested trees (branch node)
 * - **Path**: An address pointing to a dataset or tree
 * - **Structure**: The shape of the data tree (what trees/datasets exist and their types)
 * - **Task**: A transformation that reads input datasets and produces an output dataset
 */

import type { ArrayType, AsyncEastIR, DictType, EastIR, EastType, ExprType, FunctionType, NullType, SetType, ValueTypeOf, variant } from '@elaraai/east';

/**
 * A function's IR bundle, whatever its signature — what a definition keeps,
 * and export links and encodes. Its inputs and output are its IR's: the type
 * names none, so any function's bundle is one.
 */
export type IRBundle = EastIR<EastType[], EastType>;

/** An async function's IR bundle, whatever its signature (see {@link IRBundle}). */
export type AsyncIRBundle = AsyncEastIR<EastType[], EastType>;
import type { MigrationForm, MutationForm, RecordNestedDecl, TaskRole, TreePath } from '@elaraai/e3-types';
import type { DatasetSource } from './input.js';
import type { Runner } from './runner.js';
import type { EnvironmentDecl } from './environment.js';
import type { IndexReadersOf } from './index-read.js';

/**
 * A tree definition.
 *
 * Trees are branch nodes in the data tree that contain datasets or nested trees.
 * In MVP, we have two fixed trees: `.inputs` and `.outputs`.
 */
export interface DataTreeDef {
  readonly kind: 'datatree';
  /** Tree name (final segment of the path) */
  readonly name: string;
  /** Full path in the data tree */
  readonly path: TreePath;
  /** Dependencies: all trees this tree depends on */
  readonly deps: Set<DataTreeDef>;
}

/**
 * A dataset definition.
 *
 * Datasets are locations in the data tree that hold values. They can be:
 * - Input datasets at `.inputs.${name}` (created by e3.input)
 * - Output datasets at `.outputs.${name}` (created by tasks)
 *
 * @typeParam T - The East type of the dataset value
 */
export interface DatasetDef<T extends EastType = EastType, Path extends TreePath = TreePath> {
  readonly kind: 'dataset';
  /** Dataset name (final segment of the path) */
  readonly name: string;
  /** Full path in the data tree */
  readonly path: Path;
  /** East type of the dataset value */
  readonly type: T;
  /**
   * An inline initial value that travels IN the package.
   *
   * @remarks
   * Not the input surface — `e3.input` writes {@link source}. This carries
   * `record()`'s initial state, which is not path-initialisable.
   */
  readonly default?: ValueTypeOf<T>;
  /**
   * Where the initial value comes from, for an input declared with
   * `e3.input(name, type, source)`.
   *
   * @remarks
   * A `value` source is exported exactly like {@link default} was. A `file`
   * source leaves the package ref `unassigned` and records a descriptor in
   * `PackageObjectType.sources`, which deploy resolves — the bytes never travel
   * in the bundle.
   */
  readonly source?: DatasetSource<T>;
  /** Whether this dataset can be written to by users */
  readonly writable: boolean;
  /** Dependencies: all trees, datasets and tasks this dataset depends on */
  readonly deps: Set<DataTreeDef | DatasetDef | TaskDef>;
}

/**
 * An input the work of an `e3.streamTask` may be split over — what
 * `e3.partition` returns.
 *
 * @typeParam T - The East type of the dataset, a collection
 */
export interface PartitionDef<T extends EastType = EastType> {
  readonly kind: 'partition';
  /** The dataset. The body receives one piece of it, typed as the whole. */
  readonly dataset: DatasetDef<T>;
  /**
   * Leading key fields, in order: rows with equal values of them are never
   * split across pieces. The last may be a first-field path, `'at.day'`.
   * Empty when each row is its own group.
   */
  readonly by: readonly string[];
}

/**
 * An input an `e3.streamTask` runs once per element or entry over — what
 * `e3.forEach` returns.
 *
 * @typeParam T - The East type of the dataset, a collection (Array, Set or Dict)
 */
export interface ForEachDef<T extends EastType = EastType> {
  readonly kind: 'forEach';
  /** The dataset. The body receives one unwrapped element (`T` for an Array,
   *  `K` for a Set) or entry (`{ key: K, value: V }` for a Dict). */
  readonly dataset: DatasetDef<T>;
}

/**
 * A dataset a loop gives each of its steps — what `e3.for` and `e3.while` hand
 * their body as `step.state`, `step.item` and `step.index`.
 *
 * It is no dataset of a workspace: a task of the step reads it as an input, and
 * the loop gives the task the step's value for it. Read outside the body it was
 * handed to, it is refused, naming its loop.
 *
 * @typeParam T - The East type of the value a step reads
 */
export interface StepDatasetDef<T extends EastType = EastType> extends DatasetDef<T> {
  /** The loop whose step it is, and which of the step's values it is: the
   *  state the step runs from, its item of the collection the loop runs over,
   *  or its index. */
  readonly step: { readonly loop: string; readonly slot: 'state' | 'item' | 'index' };
}

/**
 * Where an input of a step task comes from: the loop's own input at a
 * position among its inputs as a task object lists them, the step's state,
 * item or index, or the output of the step task at a position among the
 * loop's tasks.
 */
export type LoopSourceDef =
  | { readonly kind: 'input'; readonly at: number }
  | { readonly kind: 'state' }
  | { readonly kind: 'item' }
  | { readonly kind: 'index' }
  | { readonly kind: 'task'; readonly at: number };

/** A task of a loop's step, and where each of its inputs comes from, in its
 *  parameter order. */
export interface LoopStepTaskDef {
  /** Its name within the loop. */
  readonly name: string;
  /** The task, as `e3.task`, `e3.streamTask` or `e3.customTask` defined it. */
  readonly task: TaskDef;
  /** Where each of its inputs comes from. */
  readonly inputs: readonly LoopSourceDef[];
}

/**
 * What a loop runs: its step's tasks, and how the step's values reach them.
 * Positions among the loop's inputs are those of its task object's inputs.
 */
export interface LoopBodyDef {
  /** The position of the input holding the state the first step runs from. */
  readonly state: number;
  /** The position of the collection whose items are the steps; `null` for a
   *  loop that runs while its condition holds. */
  readonly over: number | null;
  /** The position of the Integer that bounds the steps; `null` for a loop
   *  over a collection. */
  readonly max: number | null;
  /** The task that says, before each step, whether the step runs; `null` for
   *  a loop that runs every step. */
  readonly condition: LoopStepTaskDef | null;
  /** The step's tasks, each after the tasks it reads. */
  readonly tasks: readonly LoopStepTaskDef[];
  /** The position, among {@link tasks}, of the task whose output is the next
   *  state. */
  readonly next: number;
  /** The position of the task whose output is what the step adds to the
   *  collected output; `null` when the loop collects none. */
  readonly part: number | null;
}

/**
 * A loop — what `e3.for` and `e3.while` return: a small dataflow run once per
 * step, each step reading the state the step before it left.
 *
 * It is one task, or two. {@link task} is the loop: its output is the state
 * its last step left. When the loop was given an output kind, {@link collect}
 * is a second task, which combines what every step added by that kind.
 * `e3.package` takes the loop, or either dataset.
 *
 * @typeParam S - The East type of the state
 * @typeParam O - The East type of the collected output, or `undefined` when
 *   the loop collects none
 */
export interface LoopDef<S extends EastType = EastType, O extends EastType | undefined = EastType | undefined> {
  readonly kind: 'loop';
  /** The loop's name: its task's. */
  readonly name: string;
  /** The state the last step left: the output of the loop's task, at
   *  `.tasks.${name}.output`. */
  readonly state: DatasetDef<S>;
  /** What every step added, combined by the output kind: the output of the
   *  loop's second task, at `.tasks.${name}_output.output`. `undefined` when
   *  the loop was given no output kind. */
  readonly output: [O] extends [undefined] ? undefined : [O] extends [EastType] ? DatasetDef<O> : DatasetDef | undefined;
  /** The loop's task. */
  readonly task: TaskDef<S>;
  /** The task that collects what the steps added; `undefined` when the loop
   *  was given no output kind. */
  readonly collect: [O] extends [undefined] ? undefined : [O] extends [EastType] ? TaskDef<O> : TaskDef | undefined;
}

/**
 * An input of an `e3.streamTask`: a dataset, an index of a record
 * ({@link IndexInputDef}), a dataset marked with `e3.partition`
 * ({@link PartitionDef}), or a collection marked with `e3.forEach`
 * ({@link ForEachDef}).
 */
export type StreamInputDef = InputDef | PartitionDef | ForEachDef;

/**
 * An index of a record as an input of a task, a stream task or a function —
 * what `e3.index` returns.
 *
 * The body is given the index's entries, a `Dict<{ ik, k }, P>` opened lazily
 * and frozen as any input is: `ik` the index's key, `k` the row's, and `P` what
 * the index carries. It reads them by key, by size, by a loop, and by `range`
 * and `prefix`, each at the cost of the entries it reaches.
 *
 * @typeParam T - The East type of the index's entries, the body's parameter
 * @typeParam D - The index, as `record.indexes.<name>` types it, which says its kind
 */
export interface IndexInputDef<T extends EastType = EastType, D extends RecordIndexDef = RecordIndexDef> {
  readonly kind: 'index';
  /** The index, as its record carries it by name. */
  readonly index: D;
  /** The record the index is over: the dataset the input is read through, at
   *  the state it holds, and what `e3.package` collects for it. */
  readonly record: RecordDef;
  /** The type of the index's entries, as the record's state holds them:
   *  `Dict<{ ik, k }, P>`. */
  readonly type: T;
  /**
   * An expression of the index's entries with its kind's readers on it: its
   * reads, each of the rows its words say, once (`IndexRead`). An
   * `e3.function` with a spec and an `e3.streamTask` give the body its
   * parameter so already; this gives the same over any other expression of
   * the index's type, the parameter of a task's own function among them.
   *
   * @param entries - An expression of the index's entries: {@link type}
   * @returns The same expression, still the entries, with the readers of the index's kind; one that carries them
   *   already, as it is
   * @throws {Error} When the expression is not of the index's entries' type, naming both, or carries the readers of
   *   another index whose entries have the same type, naming that index
   */
  read(entries: ExprType<T>): ExprType<T> & IndexReadersOf<D>;
}

/**
 * What a task or a function reads: a dataset, or an index of a record
 * ({@link IndexInputDef}).
 */
export type InputDef = DatasetDef | IndexInputDef;

/**
 * An output kind collecting elements in the order they are emitted — what
 * `e3.output.array` returns.
 *
 * @typeParam T - The element type
 */
export interface ArrayOutputDef<T extends EastType = EastType> {
  readonly kind: 'array';
  /** The output dataset's type. */
  readonly type: ArrayType<T>;
  /** `emit`'s type: `emit(t)`. */
  readonly emit: FunctionType<[T], NullType>;
}

/**
 * An output kind collecting the distinct elements emitted — what
 * `e3.output.set` returns.
 *
 * @typeParam T - The element type
 */
export interface SetOutputDef<T extends EastType = EastType> {
  readonly kind: 'set';
  /** The output dataset's type. */
  readonly type: SetType<T>;
  /** `emit`'s type: `emit(t)`. */
  readonly emit: FunctionType<[T], NullType>;
}

/**
 * An output kind collecting entries by key — what `e3.output.dict` returns.
 *
 * @typeParam K - The key type
 * @typeParam V - The value type
 */
export interface DictOutputDef<K extends EastType = EastType, V extends EastType = EastType> {
  readonly kind: 'dict';
  /** The output dataset's type. */
  readonly type: DictType<K, V>;
  /** `emit`'s type: `emit(k, v)`. */
  readonly emit: FunctionType<[K, V], NullType>;
  /** `(K, V, V) -> V`, folding the values of equal keys in input order. Absent
   *  when a repeated key is an error. */
  readonly merge?: IRBundle;
}

/**
 * An output kind folding every emitted value into one — what
 * `e3.output.fold` returns.
 *
 * @typeParam T - The folded value's type
 */
export interface FoldOutputDef<T extends EastType = EastType> {
  readonly kind: 'fold';
  /** The output dataset's type. */
  readonly type: T;
  /** `emit`'s type: `emit(t)`. */
  readonly emit: FunctionType<[T], NullType>;
  /** The value the fold starts from, an identity of {@link combine}. */
  readonly zero: ValueTypeOf<T>;
  /** `(T, T) -> T`, associative. */
  readonly combine: IRBundle;
}

/**
 * What an `e3.streamTask` emits into. The kind fixes `emit`'s signature and
 * how the parts of the output combine.
 */
export type OutputDef = ArrayOutputDef | SetOutputDef | DictOutputDef | FoldOutputDef;

/**
 * A task definition.
 *
 * Tasks are transformations that read from input datasets and write to an
 * output dataset. When input datasets change, the task re-runs automatically.
 *
 * @typeParam TOutput - The East type of the output dataset
 */
export interface TaskDef<TOutput extends EastType = EastType, Path extends TreePath = TreePath> {
  readonly kind: 'task';
  /** Task name */
  readonly name: string;
  /**
   * What runs: an East program, which `e3.task` and `e3.streamTask` define,
   * or a custom task's command, an East function from the staged input and
   * output paths to the argv. Each is kept as its EastIR bundle, so export
   * keeps its source map. A loop (`e3.for`, `e3.while`) runs its step's tasks,
   * and the task that collects what a loop's steps added names the loop.
   */
  readonly body:
    | { readonly kind: 'east'; readonly program: IRBundle | AsyncIRBundle }
    | { readonly kind: 'command'; readonly command: EastIR<[string[], string], string[]> }
    | { readonly kind: 'loop'; readonly loop: LoopBodyDef }
    | { readonly kind: 'collect'; readonly loop: TaskDef };
  /** The inputs, in the body's parameter order: each a dataset, or an index of
   *  a record. A `streamTask`'s may include datasets marked with `e3.partition`
   *  or `e3.forEach`. */
  readonly inputs: readonly StreamInputDef[];
  /** Output dataset this task writes to (at `.tasks.${name}.output`) */
  readonly output: DatasetDef<TOutput, Path>;
  /** The output kind a `streamTask` emits into. Absent when the body returns
   *  the output. */
  readonly outputKind?: OutputDef;
  /** A data task, or a UI task with the data its surface reads. */
  readonly role: TaskRole;
  /** Dependencies: all trees, datasets and tasks this task depends on */
  readonly deps: Set<DataTreeDef | DatasetDef | TaskDef>;
  /**
   * The runner the body runs on. Undefined for a task that names none, which
   * runs on the runtime of the e3 that runs it: export writes it as `default`.
   * A custom task, whose command is what runs, and a loop, which runs no
   * program of its own, have none either: export writes each as the `custom`
   * runtime with an empty command.
   */
  readonly runner?: Runner;
  /**
   * Execution environment declaration; resolved to a content-addressed
   * EnvironmentSpec at export time. Undefined ⇒ the stock runtime image.
   */
  readonly environment?: EnvironmentDecl;
}

/**
 * A function definition.
 *
 * Functions are named, typed callables stored in a package and invoked by
 * name with argument values (CLI / HTTP API). A function may read datasets
 * of the workspace it is called through — its {@link inputs}, as a task's
 * are declared — beside the arguments its caller passes, and list the records
 * among them a call may lay unsaved edits over, its {@link drafts}. It is
 * still no node of the dataflow: it has no output, nothing reruns when an
 * input changes, and its result is returned inline to the caller, nothing
 * persisted.
 *
 * @typeParam Args - The East types of the arguments a caller passes
 * @typeParam Output - The East type of the return value
 * @typeParam Drafted - Whether it lists a record in {@link drafts}, as its
 *   type says it: `false` for none, `true` for at least one, and `boolean`
 *   where its declaration does not say. What binds a function to a page reads
 *   it, since a call of a function that lists a record takes drafts and a
 *   call of one that lists none does not. It is a flag, and not the listed
 *   records' types, so that the type of a definition a module exports is one
 *   its declaration file can write: `FunctionDef<[StringType], IntegerType, true>`.
 *   It is declared `out`: a definition that says is one that does not say,
 *   and never the reverse, which TypeScript does not work out for itself
 *   from a flag read only where {@link drafts} is typed by it
 */
export interface FunctionDef<
  Args extends readonly EastType[] = readonly EastType[],
  Output extends EastType = EastType,
  out Drafted extends boolean = boolean,
> {
  readonly kind: 'function';
  /** Function name (unique within the package) */
  readonly name: string;
  /** The function, as its IR bundle: its parameters are the inputs' types,
   *  in {@link inputs} order, then the arguments'. */
  readonly body: IRBundle | AsyncIRBundle;
  /** What a call reads from the workspace it runs in — each a dataset, or an
   *  index of a record — each dataset pinned at its hash when the call
   *  launches; empty for a function that reads none. */
  readonly inputs: readonly InputDef[];
  /** The records a call may pass drafts of — calls of a record's mutations
   *  that are not committed, laid over it for that call alone — each once,
   *  and each a record one of the {@link inputs} reads, itself or by an index
   *  of it; empty for a function that takes none. */
  readonly drafts: [Drafted] extends [true] ? readonly [RecordDef, ...RecordDef[]]
    : [Drafted] extends [false] ? readonly []
    : readonly RecordDef[];
  /** The types of the arguments a caller passes, after the inputs. */
  readonly argTypes: Args;
  /** Return type */
  readonly outputType: Output;
  /** Runtime the body runs on. Undefined for a function that names none, which
   *  runs on the runtime of the e3 that runs its call. */
  readonly runner?: Runner;
  /**
   * Execution environment declaration; resolved to a content-addressed
   * EnvironmentSpec at export time. Undefined ⇒ the stock runtime image.
   */
  readonly environment?: EnvironmentDecl;
  /** The inputs and every tree, dataset and task they depend on, which
   *  `e3.package` collects as it collects a task's. Empty for a function that
   *  reads nothing. */
  readonly deps: Set<DataTreeDef | DatasetDef | TaskDef>;
}

/**
 * A record definition.
 *
 * A record is a root dataset whose writes go through {@link MutationDef
 * mutations} rather than blind replace. It *is a* {@link DatasetDef} (so it is
 * accepted everywhere a dataset is — task inputs, `e3.ui` reads — and flows
 * through the structure/ref/deploy machinery), mounted at `.records.${name}`
 * with `writable: false` so raw `e3 set` is rejected. An initial value rides
 * `DatasetDef.default`, and deploy mints the genesis commit from it; a record
 * declared without one is unassigned until its first state is committed from
 * outside, which is then its genesis (see `record`).
 *
 * A record is declared whole — `e3.record(name, type, { initial, indexes,
 * mutations, migrations })` — and holds its indexes and its mutations by name,
 * each typed as declared, and its migrations in the order they run.
 *
 * @typeParam T - The East type of the record state
 * @typeParam Path - Its path in the package's tree
 * @typeParam I - Its indexes by name, as declared
 * @typeParam M - Its mutations by name, as declared
 */
/**
 * An external load source declared on a composite record (`source.load` / `source.loadDiff`).
 */
export interface RecordSourceLoadDef {
  readonly kind: 'load';
  /** Source name (unique identifier on the composite record). */
  readonly name: string;
  /** Per-source key type `K_s`. */
  readonly keyType: EastType;
  /** Delivery payload (or upstream feed dataset) East type. */
  readonly deliveryType: EastType;
  /** Upstream dataset feeding this source in the dataflow; absent for manual `e3 load`. */
  readonly feed?: DatasetDef;
  /** `'patch'` for incremental `source.load` (`emit.set`/`emit.delete`); `'replace'` for snapshot `source.loadDiff`. */
  readonly mode: 'patch' | 'replace';
  /** Compiled author load function IR bundle. */
  readonly body: IRBundle;
  /** Compiled author load function expression for program composition. */
  readonly fn: { toIR(): unknown };
  /** Optional Stage 1 partition specification. */
  readonly partition?: { readonly by: readonly string[] };
  /** Runtime the load program runs on. */
  readonly runner: Runner;
}

/**
 * A solution mutable source declared on a composite record (`source.mutations`).
 */
export interface RecordSourceMutationsDef {
  readonly kind: 'mutations';
  /** Source name (unique identifier on the composite record). */
  readonly name: string;
  /** Per-source key type `K_s`. */
  readonly keyType: EastType;
}

/** One declared source of a composite record. */
export type RecordSourceDef = RecordSourceMutationsDef | RecordSourceLoadDef;

export interface RecordDef<
  T extends EastType = EastType,
  Path extends TreePath = TreePath,
  I extends object = Record<string, RecordIndexDef>,
  M extends object = Record<string, MutationDef>,
  S extends Readonly<Record<string, RecordSourceDef>> | undefined = Readonly<Record<string, RecordSourceDef>> | undefined,
> extends DatasetDef<T, Path> {
  /** Discriminant distinguishing a record from a plain dataset. */
  readonly recordKind: 'record';
  /** Mutations that may write this record, by name. */
  readonly mutations: M;
  /** Secondary indexes over this record, by name. */
  readonly indexes: I;
  /** Migrations of this record, in chain order: the steps a deploy runs over
   *  a workspace's state that has not applied them. */
  readonly migrations: readonly MigrationDef[];
  /** Declared sources for a composite record (`e3.recordComposite`); absent for a plain `e3.record`. */
  readonly sources?: S;
  /** Per-source initial rows for a composite record (solution sources only); absent when unassigned or plain. */
  readonly initialSources?: Readonly<Record<string, ReadonlyMap<unknown, unknown>>>;
}

/**
 * A secondary index over a record — a second canonical collection whose sort
 * order IS a query order.
 *
 * A record is paged and patched in its primary key order and nothing else, but
 * the views over one have more than one order: by an attribute of the row, by
 * a related entity a row names many of, by time across every key. An index
 * closes that without a new storage structure — it is a collection
 * `Dict<{ik, k}, P>` stored as a segment manifest exactly like the primary,
 * maintained inside the same commit, and read with the same paging machinery.
 *
 * Declared in its record's `indexes`, by the `index` builder; the record
 * carries it by its name.
 *
 * @typeParam Name - The index name (literal type)
 * @typeParam T - The owning record's state type
 * @typeParam IK - The index key an entry sorts under
 * @typeParam P - The covering projection's type (`NullType` when there is none)
 * @typeParam On - The row fields in index order, or undefined for a computed key
 * @typeParam Carried - What its entries carry as its record builds it
 *   (`builtIndex`): `P`, except that beside a nested series index or an
 *   entries index of the record an index that carries nothing, or the row,
 *   carries the lean row, typed as the row. What a body's parameter for the
 *   index, and its readers' reads, are typed by
 */
export interface RecordIndexDef<
  Name extends string = string,
  T extends EastType = EastType,
  IK extends EastType = EastType,
  P extends EastType = EastType,
  On extends readonly string[] | undefined = readonly string[] | undefined,
  Carried extends EastType = P,
> {
  readonly kind: 'recordIndex';
  /** Index name — unique on the record, and never `primary`, which names the
   *  record's own collection wherever an index is selected. */
  readonly name: Name;
  /** The record this index is over. */
  readonly record: RecordDef<T>;
  /** Row fields in key order for a field index — a generated index's leading
   *  fields, its key's `on`, none when it lists none (#1432); undefined for a
   *  computed key. Authoring metadata: the generated key function remains the
   *  stored contract. */
  readonly on: On;
  /** Interval endpoints for an overlap index. Its key is `{ on, node, at }`:
   *  the leading fields under `on`, the tree node an entry is filed at and the
   *  instant it is ordered by (#1432). Authoring metadata only: ordinary
   *  maintained index programs store it. */
  readonly interval?: { readonly from: string; readonly to: string } | undefined;
  /** The box an area index files rows by: its fields, whether `x`, `y` is its
   *  centre or its minimum corner, and the finest cell's side, a power of two.
   *  Its key is `{ on, area }`, the cell's code beside the leading fields
   *  (#1432). Authoring metadata only: ordinary maintained index programs
   *  store it. */
  readonly area?: {
    readonly x: string;
    readonly y: string;
    readonly width?: string;
    readonly height?: string;
    readonly at: 'corner' | 'centre';
    readonly cell: number;
  } | undefined;
  /** What a series index files a record's events by (#1039): the field naming
   *  the key an event is on, its start and end fields, and the time tile, its
   *  finest level. Its key is `{ on, key, level, tile }`: each event filed
   *  once, at the level its length fits, or once a year past a year (#1433).
   *  It `carries` the row, or, declared with a `value`, what that gives of the
   *  row: a struct holding the event's start and end beside whatever a view
   *  draws an event from (#1710). Its `order` is the order of its key's parts:
   *  `'key'`, a key's events together, as above; or `'time'`, `{ on, level,
   *  tile, key, past }`, a tile's events together in their keys' order, which
   *  a run of neighbouring keys reads as one range a level a tile, through its
   *  last key by `past` (#1710). Authoring metadata only: ordinary maintained
   *  index programs store it. */
  readonly series?: {
    readonly key: string; readonly from: string; readonly to: string; readonly tile: 'day' | 'week' | 'month' | 'quarter' | 'year';
    readonly carries: 'row' | 'value';
    readonly order: 'key' | 'time';
  } | undefined;
  /** What a summary index totals a record's events by (#1039): the same
   *  fields and tile as a series index's. It holds, under each key and tile,
   *  `{ on, key, tile }`, how many rows touch the tile and the milliseconds of
   *  it they cover — or, with no `key`, the record's totals (`index.totals`,
   *  #1732), under each tile, `{ on, tile }`; its {@link keyFn} is a row's
   *  contributions, `(K, V) -> Dict<IK, Totals>`, and its value type `Totals`. */
  readonly summary?: { readonly key?: string; readonly from: string; readonly to: string; readonly tile: 'day' | 'week' | 'month' | 'quarter' | 'year' } | undefined;
  /** A nested series index's span (#1438): the record's totals of the
   *  collections its nested series index files, and the periods they are kept
   *  at, finest first. It holds, under each collection's place, each period
   *  and each tile of the period its items or values touch, how many of them
   *  touch the tile and the milliseconds of it its items cover — kept as a
   *  summary's totals are, an item counted once in each tile of a period it
   *  touches — so a collection's first and last tile held at a period are its
   *  span, and its tiles' counts how much it holds in each. Its {@link keyFn}
   *  is a row's tiles, `(K, V) -> Dict<{ collection, level, tile }, Totals>`,
   *  and its value type `Totals`. `touched` is what a row's patch touched of
   *  the row, `(V, V, Patch) -> Variant<{ replaced, unchanged, touched: {
   *  held, next } }>`: the row before and after, holding the items and values
   *  the patch names and no other, which a write keeps the totals by. They are
   *  sums, so what the touched items took away and gave is what the whole
   *  rows' difference is. Built beside its nested series index, never
   *  declared. */
  readonly span?: {
    readonly of: string;
    readonly tiles: readonly ('day' | 'week' | 'month' | 'quarter' | 'year')[];
    readonly touched: { toIR(): unknown };
  } | undefined;
  /** What a nested series index files (#1434): every collection the record's
   *  rows nest, as written; its tile; the periods each node's totals are kept
   *  at, its `summary`, finest first, and none where it keeps none; the
   *  periods the record's totals are kept at, its `totals`, finest first
   *  ({@link span}); its declaration as an East value, the field names as
   *  data, which the binding reads (#1435); the lean row, `(K, V) -> V`, which
   *  the record's other indexes carry beside it in place of none or the row
   *  (`builtIndex`); and a write's entries by its patch, `(K, V, V, Patch) ->
   *  Variant<{ whole, changed: { before, after } }>`, given the row before and
   *  after and the patch between them, which a write maintains the index by
   *  where the patch can say what it touched. Its key is e3-types'
   *  `NestedEntryKeyType`, its value `NestedEntryType`, and its {@link keyFn}
   *  a row's entries, `(K, V) -> Dict<IK, P>`. */
  readonly nested?: {
    readonly collections: unknown;
    readonly tile: 'day' | 'week' | 'month' | 'quarter' | 'year';
    readonly summary: readonly ('day' | 'week' | 'month' | 'quarter' | 'year')[];
    readonly totals: readonly ('day' | 'week' | 'month' | 'quarter' | 'year')[];
    readonly declaration: RecordNestedDecl;
    readonly lean: { toIR(): unknown };
    readonly byPatch: { toIR(): unknown };
    /** A lean row filled with entries read of it, `(K, V, Array<{ ik, value }>) → V` (#1438): what a reader of the index's cells draws a row with. */
    readonly fill: { toIR(): unknown };
    /** Its span (#1438): the record's totals, each collection's tiles at each period across the record's rows, an index of the record's beside it ({@link span}). */
    readonly span: RecordIndexDef;
  } | undefined;
  /** What an entries index files (#1521): the Dict field of the record's rows
   *  it files entry by entry, each under its own key and carrying its own
   *  value, as written, which a binding reads; the row with that field emptied,
   *  `(K, V) -> V`, which the record's other indexes carry in place of none or
   *  the row (`builtIndex`); and its lean rows, the record's rows by key with
   *  the field emptied — an index of the record's beside it, built with it and
   *  never declared, named by e3-types' `entriesRowsName`. Its {@link keyFn} is
   *  a row's entries, `(K, V) -> Dict<IK, P>`, the field as the row holds it;
   *  its key type the field's key and its value type the field's value. */
  readonly entries?: {
    readonly field: string;
    readonly lean: { toIR(): unknown };
    readonly rows: RecordIndexDef<string, T>;
  } | undefined;
  /** `(K, V) -> IK`, or `(K, V) -> Set<IK>` when {@link multi} — or, for a
   *  summary, `(K, V) -> Dict<IK, Totals>`, and for a nested series index or an
   *  entries index a row's entries, `(K, V) -> Dict<IK, P>`. Kept as the
   *  expression so export can compose it into the generated programs, which
   *  reach it through its IR alone — so no call signature is claimed here. */
  readonly keyFn: { toIR(): unknown };
  /** `(K, V) -> P`, the covering projection; absent when the index carries no
   *  value. */
  readonly valueFn?: { toIR(): unknown };
  /** A summary's merge, `({ik, k}, Totals, Totals) -> Totals`: a build's
   *  pieces hold the same keys, and a key's totals across them are their sum.
   *  Absent for any other index. */
  readonly mergeFn?: { toIR(): unknown };
  /** Declared with `keys` rather than `key`: one entry per element of the
   *  returned set, so a row naming five resources appears under five keys. */
  readonly multi: boolean;
  /** `IK`. */
  readonly keyType: IK;
  /** `P`; `NullType` when the index carries no value. */
  readonly valueType: P;
  /** Its types that no property of it holds, for TypeScript alone: never set.
   *  `carried` is what its entries carry as its record builds it, which its
   *  own declaration cannot say: it turns on the record's other indexes. */
  readonly types?: { readonly carried: Carried };
  /** Runtime the index's functions run on; defaults to DEFAULT_RECORD_RUNNER, east-c. */
  readonly runner: Runner;
}

/**
 * A mutation definition — the write half of the function machinery (CQRS;
 * {@link FunctionDef} is the read half).
 *
 * A mutation is a pure East reducer `(State, ...Args) => State` that runs
 * server-side in a compare-and-swap retry loop. Its output type is the owning
 * record's type, so there is no separate return type. Declared in its record's
 * `mutations`, by the `mutation` builder; the record carries it by its name.
 *
 * @typeParam Name - The mutation name (literal type)
 * @typeParam T - The owning record's state type
 * @typeParam Args - The EXTRA positional parameter types (after the state)
 */
export interface MutationDef<
  Name extends string = string,
  T extends EastType = EastType,
  Args extends readonly EastType[] = readonly EastType[],
> {
  readonly kind: 'mutation';
  /** Mutation name (unique within the owning record) — a literal type so
   *  consumers (e.g. `Record.bind`) can key a typed handle field by it. */
  readonly name: Name;
  /** The record this mutation writes. */
  readonly record: RecordDef<T>;
  /** Which write form this is: a reducer over the whole state, a body writing
   *  through an `edit` capability, or a client-supplied patch. */
  readonly form: MutationForm;
  /** The author's body; absent for the `patch` form, which has none. */
  readonly body?: IRBundle | AsyncIRBundle;
  /** The EXTRA positional parameter types (the state type comes from the record). */
  readonly argTypes: Args;
  /** The body as an expression, kept beside its IR so export can compose it
   *  into the generated program rather than re-deriving it from the IR. The
   *  program reaches it through its IR alone, so no call signature is claimed
   *  here. */
  readonly fn?: { toIR(): unknown };
  /** Runtime the mutation's program runs on; defaults to DEFAULT_RECORD_RUNNER, east-c. */
  readonly runner: Runner;
}

/**
 * A migration definition — one step of a record's migration chain, which a
 * deploy runs over a workspace's state that has not applied it.
 *
 * Declared in its record's `migrations`, by the `migration` builder, the list's
 * order its chain; the record carries the chain.
 *
 * @typeParam Name - The migration name (literal type)
 * @typeParam T - The owning record's declared state type
 * @typeParam From - The record's type before the step
 * @typeParam To - The record's type after it
 */
export interface MigrationDef<
  Name extends string = string,
  T extends EastType = EastType,
  From extends EastType = EastType,
  To extends EastType = EastType,
> {
  readonly kind: 'migration';
  /** Migration name: an identifier unique on the record, by which a
   *  workspace records that it has applied the step. */
  readonly name: Name;
  /** The record this migration changes. */
  readonly record: RecordDef<T>;
  /** Which form this is: the whole state, a collection's rows, or its keys. */
  readonly form: MigrationForm;
  /** The record's type before the step. */
  readonly from: From;
  /** The record's type after it. */
  readonly to: To;
  /** The author's function, as its IR bundle. */
  readonly body: IRBundle;
  /** The function as an expression, kept beside its IR so export can compose
   *  it into the program a `rows` or `rekey` step runs, which reaches it
   *  through its IR alone — so no call signature is claimed here. */
  readonly fn: { toIR(): unknown };
  /** Runtime the step runs on; defaults to DEFAULT_RECORD_RUNNER, east-c. */
  readonly runner: Runner;
}

/**
 * An item that can be passed to e3.package().
 */
export type PackageItem = DataTreeDef | DatasetDef | TaskDef;

/**
 * Extracts the dataset definitions from a package item (such as an input dataset, or task output)
 */
export type DatasetsOf<Item extends PackageItem | PackageDef<Record<string, unknown>>> =
  Item extends PackageDef<infer Ds> ? Ds :
  Item extends DatasetDef<infer T, infer P> ? DatasetAtPath<P, T> :
  Item extends TaskDef<infer T, infer P> ? DatasetAtPath<P, T> :
  Item extends DataTreeDef ? unknown :
  never;

export type DatasetAtPath<Path extends TreePath, T extends EastType, FullPath extends TreePath = Path> =
  Path extends [infer First, ...infer Rest extends TreePath] ?
    First extends variant<"field", infer Name extends string> ?
      { [K in Name]: DatasetAtPath<Rest, T, FullPath> }
      : never
  : DatasetDef<T, FullPath>

/** Convert a union of types to their intersection (distributed conditional trick). */
type UnionToIntersection<U> =
  (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;

/** Merge all Datasets from the listed package items.
 *
 * Uses `TItems[number]` to derive the union of element types in O(1) recursion,
 * then intersects via `UnionToIntersection`. Avoids deep recursive intersections
 * that hit TS2589 at large item counts (e.g. 100+ tasks in one package).
 *
 * For non-tuple arrays (e.g. `TaskDef[]` from a spread), `TItems[number]` is the
 * element type and `DatasetsOf` falls through to its non-tuple-path branch.
 * The empty-tuple case widens to `Record<string, unknown>`.
 */
export type MergeDatasets<TItems extends (PackageItem | PackageDef<Record<string, unknown>>)[]> =
  TItems extends readonly [] ? Record<string, unknown>
  : UnionToIntersection<DatasetsOf<TItems[number]>>;


/**
 * A package definition.
 *
 * Packages bundle datasets and tasks into a deployable unit.
 * Provides discoverable access to contents via typed properties.
 *
 * @typeParam TInputs - Input dataset types
 * @typeParam TOutputs - Output dataset types
 * @typeParam TTasks - Task definitions
 *
 * @example
 * ```ts
 * // Access package contents
 * const inputDataset = pkg.datasets.inputs.myInput;
 * const outputDataset = pkg.datasets.outputs.myOutput;
 * const task = pkg.tasks.myTask;
 * ```
 */
export interface PackageDef<Datasets extends Record<string, unknown>> {
  readonly kind: 'package';
  /** Package name */
  readonly name: string;
  /** Package version */
  readonly version: string;
  /** Datasets organized by tree (inputs/outputs) */
  readonly datasets: Datasets;
  /** All contents of the package (trees, datasets, tasks) */
  readonly contents: Array<PackageItem>;
  /** Named functions, by name. Functions are not part of `contents` — they
   *  never enter the data tree — but their inputs, and what those depend on,
   *  are. */
  readonly functions: Record<string, FunctionDef>;
  /** Records, by name, each carrying its assembled mutations, indexes and
   *  migrations. A record's dataset is also in `contents` (records are
   *  datasets); this map is the separate channel for emitting the
   *  RecordObject and the objects it names. */
  readonly records: Record<string, RecordDef>;
}

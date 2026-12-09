/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Package definitions for e3.
 */

import { nameProblem, pathToString } from '@elaraai/e3-types';
import type {
  DatasetDef,
  FunctionDef,
  LoopDef,
  PackageDef,
  PackageItem,
  RecordDef,
  StepDatasetDef,
  StreamInputDef,
  TaskDef,
} from './types.js';
import { isRecord } from './record.js';
import { isCompositeRecord } from './record-composite.js';

/**
 * Creates a package definition from items.
 *
 * Automatically collects all dependencies from the provided items.
 * You only need to pass the "top-level" items - all inputs, intermediate
 * tasks, and datasets they depend on are included automatically, a
 * function's inputs among them.
 *
 * Organizes items into a discoverable structure:
 * - `pkg.datasets.inputs.*` - Input datasets
 * - `pkg.datasets.outputs.*` - Output datasets
 * - `pkg.tasks.*` - Tasks
 *
 * @param name - Package name
 * @param version - Package version
 * @param items - Items to include (datasets, tasks, loops)
 * @returns A PackageDef with typed access to contents
 * @throws {Error} When the name or the version cannot be a file name — a
 *   repository keeps the package at `packages/<name>/<version>` — or when given
 *   a record's index, mutation or migration apart from its record: a record is
 *   declared whole, its parts in `e3.record`, and a package takes the record;
 *   when anything it collects reads a dataset of a loop's step outside the
 *   loop's body; or when a task is named as the task that collects a loop's
 *   output is
 *
 * @example
 * ```ts
 * const input_name = e3.input('name', StringType, variant('value', 'World'));
 * const say_hello = e3.task('say_hello', [input_name], ...);
 *
 * // Only need to pass the final task - input_name is included automatically
 * const pkg = e3.package('hello_world', '1.0.0', say_hello);
 *
 * // Typed access to contents
 * const nameInput = pkg.datasets.inputs.name;
 * const helloOutput = pkg.datasets.outputs.say_hello;
 * const helloTask = pkg.tasks.say_hello;
 * ```
 */
/** A package's datasets as a tree: under each name, a dataset or a tree of more. */
interface DatasetTree {
  [name: string]: DatasetTree | DatasetDef;
}

// NOTE: the return is deliberately `PackageDef<Record<string, unknown>>`, NOT
// `PackageDef<MergeDatasets<TItems>>`. The precise merged-datasets map (used only
// for the optional `pkg.datasets.tasks.x.output` typed-access convenience) inlines
// every task's full dataset type; with rich task outputs that map exceeds tsc's
// type-serialization limit, so `export default e3.package(...)` failed with TS7056
// and forced authors to hand-annotate. Access datasets via the exported
// task/input consts (`myTask.output`, `myInput.path`) instead — fully typed.
export function package_(
  name: string,
  version: string,
  ...items: (PackageItem | FunctionDef | LoopDef | PackageDef<Record<string, unknown>>)[]
): PackageDef<Record<string, unknown>> {
  for (const [kind, value] of [['package', name], ['package version', version]] as const) {
    const problem = nameProblem(kind, value);
    if (problem !== null) throw new Error(`e3.package: the ${kind} name ${JSON.stringify(value)} ${problem}`);
  }

  // Recursively collect all items and their transitive dependencies
  const all_items = new Set<PackageItem>();
  const visited = new Set<PackageItem>();
  // Functions never enter the data tree — collected by name, separately
  // from all_items — but their inputs and what those depend on do, as a
  // task's do.
  const functions: Record<string, FunctionDef> = {};
  // Records are datasets, so they ride `all_items`, each whole with its parts;
  // an imported package's records arrive here as well.
  const importedRecords: Record<string, RecordDef> = {};

  // `reader` is what is being collected for: the task, or the item given,
  // that a refusal of what it reads names.
  function collect(item: PackageItem, reader: string): void {
    if (visited.has(item)) return;
    visited.add(item);

    // A dataset of a loop's step is no workspace dataset: the loop gives it to
    // the step's tasks, and nothing outside the loop's body reads it or what
    // a step task makes of it.
    const step = item.kind === 'dataset' ? (item as Partial<StepDatasetDef>).step : undefined;
    if (step !== undefined) {
      throw new Error(
        `e3.package '${name}': ${reader} reads the step's ${step.slot} of loop '${step.loop}' outside the loop's body — ` +
        `a step's datasets, and what its tasks make, are read inside the body: outside it, read the loop's state or its output`,
      );
    }
    const here = item.kind === 'task' ? `task '${item.name}'` : reader;

    // First collect all dependencies recursively
    for (const dep of item.deps) {
      collect(dep, here);
    }

    // Then add this item (ensures topological order)
    all_items.add(item);
  }

  for (const item of items) {
    if (item.kind === "package") {
      for (const dep of item.contents) {
        all_items.add(dep);
      }
      Object.assign(functions, item.functions);
      Object.assign(importedRecords, item.records);
    } else if (item.kind === "function") {
      functions[item.name] = item;
      for (const dep of item.deps) collect(dep, `function '${item.name}'`);
    } else if (item.kind === "loop") {
      // A loop is its task, and the task that collects its output when it has one
      collect(item.task, `task '${item.task.name}'`);
      if (item.collect !== undefined) collect(item.collect, `task '${item.collect.name}'`);
    } else {
      refusePart(name, item);
      collect(item, item.kind === 'task' ? `task '${item.name}'` : `'${item.name}'`);
    }
  }

  // The package's datasets as a tree, each under its path's names; each tree
  // kept by its path too, the root's ''.
  const datasets: DatasetTree = {};
  const trees = new Map<string, DatasetTree>([['', datasets]]);
  const tasks: Record<string, TaskDef> = {};

  // all_items is in topological order by construction: a tree before what it holds
  for (const item of all_items) {
    if (item.kind === 'datatree' || item.kind === 'dataset') {
      const parentPath = pathToString(item.path.slice(0, -1));
      const parent = trees.get(parentPath);
      if (parent === undefined) {
        throw new Error(`Parent tree not found in package(): '${parentPath}'`);
      }
      if (item.kind === 'datatree') {
        // the only tree type is struct for now
        const tree: DatasetTree = {};
        parent[item.name] = tree;
        trees.set(pathToString(item.path), tree);
      } else {
        parent[item.name] = item;
      }
    } else if (item.kind === 'task') {
      // TODO - check task inputs and output exist with correct types?
      // The task that collects a loop's output is named after its loop, which
      // a task of the package's own may be named too
      const named = tasks[item.name];
      if (named !== undefined && named !== item && (named.body.kind === 'collect' || item.body.kind === 'collect')) {
        const collects = named.body.kind === 'collect' ? named : item;
        const loop = collects.body.kind === 'collect' ? collects.body.loop.name : '';
        throw new Error(
          `e3.package '${name}': task '${item.name}' is named as the task that collects the output of loop '${loop}' is — rename the task, or the loop`,
        );
      }
      tasks[item.name] = item;
    }
  }

  // Each record whole, as `e3.record` / `e3.recordComposite` declared it.
  const records: Record<string, RecordDef> = { ...importedRecords };
  for (const item of all_items) {
    if (isRecord(item)) records[item.name] = item;
  }

  // Validate composite external source task-name clashes (both fed and manual loads)
  // and dependency cycles (including through e3.partition, e3.forEach, e3.index, and fed loads).
  checkCompositeNameClashes(name, records, tasks);
  checkDependencyCycles(name, tasks, records);

  return {
    kind: 'package',
    name,
    version,
    datasets,
    contents: [...all_items],
    functions,
    records,
  };
}

/** Extracts the dataset keypath read by any task input (plain dataset, partition, forEach, or index). */
function readPath(input: StreamInputDef): string {
  if (input.kind === 'partition' || input.kind === 'forEach') return pathToString(input.dataset.path);
  if (input.kind === 'index') return pathToString(input.record.path);
  return pathToString(input.path);
}

/**
 * Refuses any task named `<record>.<source>` for any external source of a
 * composite record (both fed and manual `e3 load`), since `<record>.<source>`
 * is the canonical load node address.
 */
function checkCompositeNameClashes(
  pkgName: string,
  records: Readonly<Record<string, RecordDef>>,
  tasks: Readonly<Record<string, TaskDef>>,
): void {
  for (const rec of Object.values(records)) {
    if (!isCompositeRecord(rec)) continue;
    for (const [sourceName, sourceDef] of Object.entries(rec.sources)) {
      if (sourceDef.kind !== 'load') continue;
      const reserved = `${rec.name}.${sourceName}`;
      if (Object.hasOwn(tasks, reserved)) {
        throw new Error(
          `e3.package '${pkgName}': task '${reserved}' clashes with external load source '${sourceName}' of composite record '${rec.name}' — rename the task`,
        );
      }
    }
  }
}

/**
 * Refuses any cycle in the package dependency graph (tasks and fed external
 * loads of composite records).
 */
function checkDependencyCycles(
  pkgName: string,
  tasks: Readonly<Record<string, TaskDef>>,
  records: Readonly<Record<string, RecordDef>>,
): void {
  // Edges: datasetPath -> upstream datasetPaths it depends on (via producing task or fed load).
  const edges = new Map<string, { readonly label: string; readonly upstream: string }[]>();
  const addEdge = (fromPath: string, label: string, upstream: string) => {
    let list = edges.get(fromPath);
    if (list === undefined) {
      list = [];
      edges.set(fromPath, list);
    }
    list.push({ label, upstream });
  };
  for (const task of Object.values(tasks)) {
    const outPath = pathToString(task.output.path);
    for (const input of task.inputs) {
      addEdge(outPath, `task '${task.name}'`, readPath(input));
    }
  }
  for (const rec of Object.values(records)) {
    if (!isCompositeRecord(rec)) continue;
    const recPath = pathToString(rec.path);
    for (const [sourceName, sourceDef] of Object.entries(rec.sources)) {
      if (sourceDef.kind !== 'load' || sourceDef.feed === undefined) continue;
      addEdge(recPath, `load '${rec.name}.${sourceName}'`, pathToString(sourceDef.feed.path));
    }
  }

  // 3-color DFS: 0/absent = unvisited, 1 = visiting, 2 = done.
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (node: string): void => {
    state.set(node, 1);
    stack.push(node);
    for (const { label, upstream } of edges.get(node) ?? []) {
      const s = state.get(upstream);
      if (s === 1) {
        const start = stack.indexOf(upstream);
        const cycle = [...stack.slice(start), upstream].join(' -> ');
        throw new Error(`e3.package '${pkgName}': dependency cycle detected via ${label}: ${cycle}`);
      }
      if (s === undefined) visit(upstream);
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const node of edges.keys()) {
    if (state.get(node) === undefined) visit(node);
  }
}

/** What each part of a record is called, by its kind. */
const PART_WORDS: Readonly<Record<string, string>> = { recordIndex: 'index', mutation: 'mutation', migration: 'migration' };

/**
 * Refuses a record's part given apart from its record, naming the record: its
 * parts are declared in `e3.record`, and a package takes the record whole.
 *
 * @param name - The package
 * @param item - What it was given
 * @throws {Error} When the item is an index, a mutation or a migration
 */
function refusePart(name: string, item: unknown): void {
  const part = item as { readonly kind: string; readonly name: string; readonly record?: { readonly name: string } };
  const words = PART_WORDS[part.kind];
  if (words === undefined) return;
  throw new Error(
    `e3.package '${name}': the ${words} '${part.name}' is part of record '${part.record?.name}' — a record is declared ` +
    `whole, its ${words === 'index' ? 'indexes' : `${words}s`} in e3.record, so pass the record`,
  );
}

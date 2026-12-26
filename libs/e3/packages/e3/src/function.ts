/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Named function definitions for e3 packages.
 *
 * `e3.function` declares a named, typed function stored in a package and
 * invoked by name with argument values over the CLI (`e3 call`) and HTTP
 * API. It is e3's "stored procedure" / RPC method: not part of the dataflow
 * graph, and its result is returned inline to the caller — nothing durable
 * is written by a call. A function may declare inputs, as a stream task
 * does: datasets of the workspace a call reads, each pinned at its hash,
 * beside the arguments its caller passes. It may list the records among them
 * a call may lay unsaved edits over, its drafts: the call reads each with its
 * drafts laid over it, and saves nothing.
 */

import { validateEnvironmentDecl, type EnvironmentDecl } from './environment.js';
import type {
  AsyncFunctionExpr,
  AsyncFunctionType,
  BlockBuilder,
  CallableAsyncFunctionExpr,
  CallableFunctionExpr,
  EastType,
  ExprType,
  FunctionExpr,
  FunctionType,
  SubtypeExprOrValue,
} from '@elaraai/east';
import { East, Expr } from '@elaraai/east';
import type { DatasetDef, DataTreeDef, FunctionDef, InputDef, RecordDef, StreamInputDef, TaskDef } from './types.js';
import { runnerToVariant, type FunctionRunner } from './runner.js';
import { isRecord } from './record.js';
import { refusePartitioned, type InputExprs } from './task.js';
import { bindInputParams, expandedInputCount, expandedInputs, inputDataset } from './index-input.js';

/** The expression a function's body receives for each argument. */
type ArgExprs<T extends readonly EastType[]> = {
  [K in keyof T]: ExprType<T[K]>;
};

/** The records a function's inputs read, which its `drafts` may list: a record
 *  among them, and the record of an index among them. An index names its
 *  record's type loosely, so with any index among the inputs the list takes
 *  any record, and the definition checks each against the inputs. */
type RecordsOf<Inputs extends readonly InputDef[]> =
  | Extract<Inputs[number], { readonly recordKind: 'record' }>
  | ([Extract<Inputs[number], { readonly kind: 'index' }>] extends [never] ? never : RecordDef);

/**
 * Whether a function's spec lists a record in `drafts`, as its definition's
 * type says it ({@link FunctionDef}'s `Drafted`): `false` for none, `true`
 * for at least one, and `boolean` where the list is no tuple, so that its
 * length is not known.
 *
 * @typeParam Listed - The spec's `drafts`, as listed
 */
type DraftedOf<Listed extends readonly unknown[]> =
  number extends Listed['length'] ? boolean
  : Listed extends readonly [] ? false
  : true;

/**
 * The declaration half of a function with inputs ({@link function_}'s
 * `(name, spec, fn)` form); the body comes last as the `fn` argument.
 *
 * @typeParam Inputs - The datasets a call reads from its workspace
 * @typeParam Args - The types of the arguments a caller passes
 * @typeParam Output - The return type
 * @typeParam Listed - The records it lists in `drafts`, as a tuple: none
 *   unless named, so a spec declared apart from its call names them to list
 *   any (`FunctionSpec<[typeof jobs], [], IntegerType, [typeof jobs]>`)
 */
export interface FunctionSpec<
  Inputs extends readonly InputDef[],
  Args extends EastType[],
  Output extends EastType,
  Listed extends readonly RecordsOf<Inputs>[] = readonly [],
> {
  /** What each call reads from the workspace it runs in, in the body's
   *  parameter order before the arguments: an input, a task's output or a
   *  record of the package, or an index of a record (`e3.index`), whose
   *  parameter is the index's entries. Each dataset is read as it is stored as
   *  the call starts, pinned at its hash: one after another, waiting for no
   *  run, so a call during a run may read one before the run rewrites it and
   *  another after. The inputs of one record, the record and any of its
   *  indexes, are read at one state of it. */
  readonly inputs: [...Inputs];
  /** The records a call may pass drafts of, each a record one of `inputs`
   *  reads: the record itself, or an index of it, which then holds the drafts
   *  as it would after the Save. A
   *  draft is a call of one of the record's mutations that is not committed:
   *  a call reads a drafted record with its drafts laid over it, its indexes
   *  holding them as they would after the Save, and saves nothing. Listing a
   *  record says the body is fit to run over edits nobody has saved, so a
   *  function that sends a message or writes elsewhere lists none. Omitted, a
   *  call takes no draft. */
  readonly drafts?: readonly [...Listed];
  /** The types of the arguments a caller passes, after the inputs. */
  readonly args: [...Args];
  /** The return type. */
  readonly output: Output;
  /** Runtime the body runs on, as for a task: omitted, the runtime of the e3
   *  that runs the call, with its standard library. A stock runtime: the
   *  `custom` one takes no inputs. */
  readonly runner?: FunctionRunner;
  /** Execution environment declaration, as for a task. */
  readonly environment?: EnvironmentDecl;
  /** Build the body with `East.asyncFunction`, for platform calls that are
   *  async; a sync `East.function` otherwise. */
  readonly async?: boolean;
}

/**
 * Defines a named function stored in a package.
 *
 * The body is an ordinary East function (sync or async); its signature IS
 * the argument list — `argTypes` / `outputType` are inferred from the East
 * function, so there is no separate type array to keep in sync. It reads
 * nothing of the workspace: a function that does declares `inputs`, in the
 * `(name, spec, fn)` form.
 *
 * Unlike a task, a function creates no dataset tree nodes and no command IR:
 * its body IR is stored directly as a content object, its signature lives on
 * the function object, and the executor builds the runner argv directly at
 * call time (which is what enables a request-time runner override).
 *
 * @typeParam Name - Function name (literal type)
 * @typeParam Args - The argument types: the East function's parameters
 * @typeParam Output - Return type
 * @param name - Function name (unique within the package)
 * @param fn - The East function body. Pure compute — no dataset reads; may
 *   be async (platform calls / IO).
 * @param config - Optional runner selection. Only the known runtimes are
 *   allowed — including `custom` (symmetric with tasks; the command must
 *   speak the runner CLI convention, see {@link FunctionRunner}). A function
 *   that names no runner runs on the runtime of the e3 that runs its call,
 *   with that runtime's standard library.
 * @returns A FunctionDef to pass to `e3.package`
 * @throws {Error} When the name is empty or the runner is not a known one.
 *
 * @example
 * ```ts
 * const forecast = e3.function(
 *   'forecast',
 *   East.function([IntegerType, FloatType], FloatType, ($, periods, growthRate) => {
 *     ...
 *   }),
 *   { runner: { runtime: 'east-py', platforms: ['east-py-datascience'] } },
 * );
 *
 * const pkg = e3.package('planning', '1.0.0', forecast);
 * ```
 */
export function function_<Name extends string, Args extends EastType[], Output extends EastType>(
  name: Name,
  fn: FunctionExpr<Args, Output>
    | CallableFunctionExpr<Args, Output>
    | AsyncFunctionExpr<Args, Output>
    | CallableAsyncFunctionExpr<Args, Output>,
  config?: { runner?: FunctionRunner, environment?: EnvironmentDecl },
): FunctionDef<Args, Output, false>;
/**
 * Defines a named function that reads the workspace as well: the `inputs` it
 * declares, as a stream task declares them, beside the `args` its caller
 * passes.
 *
 * The body's parameters are the inputs, in `inputs` order, then the
 * arguments, in `args` order: the SDK builds the East function from their
 * types, an async one with `async: true`. An input is what a task takes — an
 * input, a task's output or a record of the package, or an index of a record
 * (`e3.index`), whose parameter is the index's entries — and `e3.package`
 * collects each with what it depends on, an index's record with it. The
 * function is still no node of the dataflow: nothing reruns when an input
 * changes.
 *
 * A call through a workspace reads each input as it is stored as the call
 * starts, pinned at its hash, and its result names each path and hash — and,
 * for an index, the index, with the hash its record was pinned at. The
 * inputs are read one after another, waiting for no run, so a call during a
 * run may read one input before the run rewrites it and another after; the
 * inputs of one record, the record and any of its indexes, are read at one
 * state of it. The
 * caller passes the arguments alone. An input not assigned — one nothing has
 * set, a task's output no run has produced since the deploy — makes the call
 * `invalid`, naming it, and nothing runs. The package route, which has no
 * workspace, refuses such a function.
 *
 * `drafts` lists the records among the inputs a call may lay unsaved edits
 * over. A draft is a call of one of the record's mutations that is not
 * committed: a call passes its drafts in order, reads each drafted record
 * with them laid over it — its rows, and its indexes as they would hold them
 * after the Save — and saves nothing. Listing a record is the author's word
 * that the body is fit to run over edits nobody has saved; a call that passes
 * a draft of a record the function does not list is `invalid`.
 *
 * @typeParam Name - Function name (literal type)
 * @typeParam Inputs - The datasets a call reads
 * @typeParam Args - The argument types a caller passes
 * @typeParam Output - Return type
 * @typeParam Listed - The records listed in `drafts`, as listed: the
 *   definition's type says whether there is any, which a page's bind reads
 * @param name - Function name (unique within the package)
 * @param spec - The inputs, the records a call may draft, the argument types
 *   and the return type, and the runner, environment and `async`
 *   ({@link FunctionSpec})
 * @param fn - The body: given the inputs, then the arguments, it returns the
 *   result
 * @returns A FunctionDef to pass to `e3.package`
 * @throws {Error} When the name is empty or the runner is not a known one, an
 *   input is marked with `e3.partition` or `e3.forEach` (a call runs as one
 *   unit), the runner is the `custom` runtime with inputs, or `drafts` lists
 *   what is no record, or a record none of the inputs reads — itself, or by an
 *   index of it — naming it.
 *
 * @example
 * ```ts
 * const prices = e3.input('prices', DictType(StringType, FloatType));
 *
 * const quote = e3.function('quote', {
 *   inputs: [prices],
 *   args: [ArrayType(OrderLineType)],
 *   output: FloatType,
 * }, ($, prices, lines) => lines.sum(($, line) => prices.get(line.sku).multiply(line.quantity.toFloat())));
 *
 * // Called through a workspace, with the order alone:
 * //   e3 call . -w dev quote '[(sku="bolt", quantity=4)]'
 * const pkg = e3.package('planning', '1.0.0', quote);
 * ```
 *
 * @example
 * ```ts
 * const jobs = e3.record('jobs', DictType(StringType, JobType), {
 *   initial: new Map(),
 *   mutations: (mutation) => ({ patch: mutation.patch() }),
 * });
 *
 * // How many jobs a press holds. `drafts` says a call may lay unsaved edits over jobs.
 * const jobsOn = e3.function('jobs_on', {
 *   inputs: [jobs],
 *   drafts: [jobs],
 *   args: [StringType],
 *   output: IntegerType,
 * }, ($, jobs, press) => {
 *   const count = $.let(0n);
 *   $.for(jobs, ($, job) => {
 *     $.if(East.equal(job.press, press), ($) => { $.assign(count, count.add(1n)); });
 *   });
 *   return count;
 * });
 *
 * // As saved, then with an unsaved edit laid over jobs: nothing is saved.
 * //   e3 call . -w dev jobs_on '"P1"'
 * //   e3 call . -w dev jobs_on '"P1"' --draft jobs.patch ./edit.east
 * ```
 */
export function function_<
  Name extends string,
  Inputs extends readonly InputDef[],
  Args extends EastType[],
  Output extends EastType,
  Listed extends readonly RecordsOf<Inputs>[] = readonly [],
>(
  name: Name,
  spec: FunctionSpec<Inputs, Args, Output, Listed>,
  fn: ($: BlockBuilder<Output>, ...params: [...InputExprs<Inputs>, ...ArgExprs<Args>]) => SubtypeExprOrValue<NoInfer<Output>> | void,
): FunctionDef<Args, Output, DraftedOf<Listed>>;
export function function_(
  name: string,
  second: FunctionExpr<EastType[], EastType> | AsyncFunctionExpr<EastType[], EastType> | FunctionSpec<InputDef[], EastType[], EastType, readonly RecordDef[]>,
  third?: { runner?: FunctionRunner, environment?: EnvironmentDecl } | (($: BlockBuilder<EastType>, ...params: Expr[]) => unknown),
): FunctionDef {
  if (!name) {
    throw new Error('e3.function requires a non-empty name');
  }
  if (second instanceof Expr) {
    const config = third as { runner?: FunctionRunner, environment?: EnvironmentDecl } | undefined;
    return define(name, second, [], [], config?.runner, config?.environment);
  }

  const spec = second;
  refusePartitioned(`e3.function '${name}'`, spec.inputs as readonly StreamInputDef[], 'and a call runs as one unit');
  const inputs: readonly InputDef[] = spec.inputs;
  if (inputs.length > 0 && spec.runner?.runtime === 'custom') {
    throw new Error(
      `e3.function '${name}': the custom runtime takes no inputs — ` +
      `read them on a stock runtime (east-node, east-py, east-c), or pass them as arguments`
    );
  }
  const drafts = draftedRecords(`e3.function '${name}'`, spec.drafts ?? [], inputs);

  // East gives the body an expression of each expanded parameter's type:
  // the inputs' (with composite entry indexes expanded per source), then the arguments'.
  const body = third as ($: BlockBuilder<EastType>, ...params: unknown[]) => unknown;
  const parameters: EastType[] = [...expandedInputs(inputs).map((e) => e.type), ...spec.args];
  const bodyFn = spec.async === true
    ? East.asyncFunction(parameters, spec.output, ($, ...params) => body($, ...bindInputParams(inputs, params)) as never)
    : East.function(parameters, spec.output, ($, ...params) => body($, ...bindInputParams(inputs, params)) as never);
  return define(name, bodyFn, inputs, drafts, spec.runner, spec.environment);
}

/**
 * The records a function lists in `drafts`, each once, in the order listed.
 *
 * @param owner - The function, as a refusal names it: `e3.function 'x'`
 * @param listed - Its `drafts`, as declared
 * @param inputs - Its inputs
 * @returns The records
 * @throws {Error} Naming the entry: one that is no record, or a record none
 *   of the inputs reads, itself or by an index of it
 */
function draftedRecords(owner: string, listed: readonly unknown[], inputs: readonly InputDef[]): RecordDef[] {
  const read = inputs.map(inputDataset);
  const records: RecordDef[] = [];
  for (const entry of listed) {
    if (!isRecord(entry)) {
      const named = (entry as { readonly name?: unknown } | null | undefined)?.name;
      throw new Error(
        `${owner}: ${typeof named === 'string' ? `'${named}', listed in drafts,` : 'an entry of drafts'} is no record — ` +
        `a draft is a call of a record's mutation that is not committed, so only an e3.record takes one`
      );
    }
    if (!read.includes(entry)) {
      throw new Error(
        `${owner}: the record '${entry.name}', listed in drafts, is read by none of its inputs — ` +
        `list it in inputs too, or an index of it, and a call reads it with its drafts laid over it`
      );
    }
    if (!records.includes(entry)) records.push(entry);
  }
  return records;
}

/**
 * The definition of a function: its body's IR and signature, the inputs it
 * reads, which come first among its parameters, the records among them a
 * call may draft, and what the inputs depend on.
 */
function define(
  name: string,
  fn: FunctionExpr<EastType[], EastType> | AsyncFunctionExpr<EastType[], EastType>,
  inputs: readonly InputDef[],
  drafts: readonly RecordDef[],
  runner: FunctionRunner | undefined,
  environment: EnvironmentDecl | undefined,
): FunctionDef {
  if (environment) validateEnvironmentDecl(environment, name);
  // Validate eagerly so a bad runner fails at definition time, not export time.
  runnerToVariant(runner);

  // Keep the full EastIR bundle (IR + source map) so export.ts can encode
  // with encodeEastIR and preserve source locations.
  const eastIR = fn.toIR();
  const fnType = Expr.type<FunctionType<EastType[], EastType> | AsyncFunctionType<EastType[], EastType>>(fn);

  // An index's record is collected as any input is.
  const deps = new Set<DataTreeDef | DatasetDef | TaskDef>();
  for (const input of inputs.map(inputDataset)) {
    for (const dep of input.deps) deps.add(dep);
    deps.add(input);
  }

  return {
    kind: 'function',
    name,
    body: eastIR,
    inputs,
    drafts,
    argTypes: fnType.inputs.slice(expandedInputCount(inputs)),
    outputType: fnType.output,
    runner,
    environment,
    deps,
  };
}

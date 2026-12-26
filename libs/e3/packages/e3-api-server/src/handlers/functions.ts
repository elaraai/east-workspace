/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Handlers for named package functions.
 *
 * A call through a package — the package route's, with no workspace — reduces
 * to the graph-free `runDetached` primitive: the caller's values → run a body
 * IR on a runner → return the result inline. Nothing durable is written — no
 * output object, no execution record, no logs, no dataset ref. A call through
 * a workspace is kept instead, as the calls handlers file and run it
 * (`handlers/calls.ts`).
 * Named functions are author-published IR (same trust as a deployed task),
 * which any caller the route admits runs on the function's own runner; a
 * runner the caller names instead is held to its grant (e3-core's
 * `functionRunnerRefusal`).
 * One-shot, whose IR is the caller's, runs through e3-core's `oneShotExecute`
 * under the grant the host gives the caller (routes/functions.ts), and so does
 * a split call's launch, which runs as a job the client polls.
 */

import { ArrayType, none, some, variant } from '@elaraai/east';
import {
  packageRead,
  PermissionDeniedError,
  TaskNotFoundError,
  detachedToExecuteResult,
  functionRunnerRefusal,
  invalidExecuteResult,
  programRuntime,
  resolveExecuteLimits,
  resolveJobLimits,
  splitCallInvalid,
  splitCallPlatformFree,
  splitCallPrepare,
  splitCallResult,
} from '@elaraai/e3-core/portable';
import type {
  DefaultRunner, DetachedArg, ExecuteCeilings, OneShotGrant, SplitCallJob, SplitCallStore, StorageBackend, TaskRunner,
} from '@elaraai/e3-core/portable';
import { type FunctionObject, type PackageObject, decodeFunctionObject, inputLabel, pathToString } from '@elaraai/e3-types';
import { sendSuccess, sendError } from '../beast2.js';
import { errorToVariant } from '../errors.js';
import {
  FunctionSignatureType,
  ExecuteResultType,
  PackageJobResponseType,
  SplitCallStatusType,
  type ExecuteResult,
  type FunctionCallRequest,
  type FunctionSignature,
  type SplitCallRequest,
  type SplitCallStatus,
} from '../types.js';

/**
 * Resolve a named function in a package to its FunctionObject.
 *
 * @throws {TaskNotFoundError} If the function doesn't exist (functions are
 *   named callables; the wire format has no separate function_not_found tag —
 *   adding one would reorder ErrorType's sorted variant tags, a breaking
 *   wire change).
 */
async function resolveFunction(
  storage: StorageBackend,
  repoPath: string,
  pkgName: string,
  version: string,
  fnName: string
): Promise<FunctionObject> {
  const pkg = await packageRead(storage, repoPath, pkgName, version);
  const fnHash = pkg.functions.get(fnName);
  if (!fnHash) {
    throw new TaskNotFoundError(`function '${fnName}' in ${pkgName}@${version}`);
  }
  return decodeFunctionObject(await storage.objects.read(repoPath, fnHash));
}

/** A function's signature, as list and describe answer it: what its object
 *  says of it, under its name, and what a call of it runs on here. */
function signatureOf(name: string, fnObj: FunctionObject, byDefault: DefaultRunner): FunctionSignature {
  return {
    name,
    inputs: fnObj.inputs,
    drafts: fnObj.drafts,
    argTypes: fnObj.argTypes,
    outputType: fnObj.outputType,
    runner: fnObj.runner,
    runtime: programRuntime(fnObj.runner, byDefault),
  };
}

/**
 * The arguments a call through the package hands its runner: each value as
 * its bytes. The call has no workspace to read from, so a function that reads
 * inputs, and a dataset argument, are `invalid`, each saying where to call the
 * function instead.
 */
function callArguments(fnName: string, fnObj: FunctionObject, args: FunctionCallRequest['args']): DetachedArg[] | ExecuteResult {
  if (fnObj.inputs.length > 0) {
    return invalidExecuteResult(
      `'${fnName}' reads ${fnObj.inputs.map((input) => inputLabel(input)).join(', ')} from the workspace it is called through, `
      + `and a call through the package has none: call it through a workspace it is deployed to, at …/workspaces/<ws>/functions/${fnName}`
    );
  }
  const values: DetachedArg[] = [];
  for (const [i, arg] of args.entries()) {
    if (arg.type === 'dataset') {
      return invalidExecuteResult(
        `Argument ${i} is the dataset ${pathToString(arg.value)}, and a call through the package has no workspace to read it from: `
        + `call the function through a workspace it is deployed to, at …/workspaces/<ws>/functions/${fnName}`
      );
    }
    values.push(arg.value);
  }
  return values;
}

/**
 * Execute a resolved named function through the package: arity check → no
 * draft → the caller's runner, when it names one → its arguments, each a
 * value → read bodyIr → runDetached. Never throws for execution outcomes —
 * only for storage/infra errors, and a runner the caller's grant does not
 * allow.
 *
 * A draft is refused `invalid`: a draft is laid over a record of a workspace,
 * in a state the call the workspace keeps holds for as long as it is kept, and
 * a call through the package reads no workspace and keeps nothing.
 */
async function executeFunction(
  storage: StorageBackend,
  repoPath: string,
  runner: TaskRunner,
  fnName: string,
  fnObj: FunctionObject,
  req: FunctionCallRequest,
  syncDeadlineMs: number | undefined,
  ceilings: ExecuteCeilings | undefined,
  grant: OneShotGrant,
  signal?: AbortSignal,
  verbose?: boolean
): Promise<ExecuteResult> {
  // Signature validation: arity — the arguments alone, never the inputs the
  // server reads — is checked here, before anything runs. Per-element type
  // errors surface as a runtime decode failure (`failed`) from the runner.
  if (req.args.length !== fnObj.argTypes.length) {
    return invalidExecuteResult(
      `Expected ${fnObj.argTypes.length} argument(s), got ${req.args.length}`
    );
  }
  if (req.drafts.length > 0) {
    return invalidExecuteResult(
      `The call passes ${req.drafts.length} draft(s), and a call through the package reads no workspace to lay one over: `
      + `start it as a call a workspace keeps, at …/workspaces/<ws>/functions/${fnName}`
    );
  }
  if (req.runner.type === 'some') {
    const refusal = functionRunnerRefusal(fnObj.runner, req.runner.value, grant);
    if (refusal !== null) return invalidExecuteResult(refusal);
  }
  const args = callArguments(fnName, fnObj, req.args);
  if (!Array.isArray(args)) return args;

  const bodyIr = await storage.objects.read(repoPath, fnObj.bodyIr);
  const limits = resolveExecuteLimits(req.limits, {
    ...(syncDeadlineMs !== undefined && { syncDeadlineMs }),
    ...(ceilings !== undefined && { ceilings }),
  });

  const result = await runner.runDetached(
    {
      bodyIr,
      args,
      runner: req.runner.type === 'some' ? req.runner.value : fnObj.runner,
      limits,
      environment: fnObj.environment.type === 'some' ? fnObj.environment.value : undefined,
    },
    { signal, storage, verbose }
  );
  // A call through the package read nothing of a workspace
  return detachedToExecuteResult(result, []);
}

// =============================================================================
// Named function handlers
// =============================================================================

/**
 * List a package's functions with their signatures, the package named by its
 * name and version: the package route's.
 *
 * @param storage - Storage backend
 * @param repoPath - The repository
 * @param pkgName - The package
 * @param version - Its version
 * @param byDefault - What the repository's runner runs a function on whose
 *   author named no runner, which a signature's `runtime` names
 * @returns The response: each function's signature, or the error
 */
export async function listPackageFunctions(
  storage: StorageBackend,
  repoPath: string,
  pkgName: string,
  version: string,
  byDefault: DefaultRunner,
): Promise<Response> {
  try {
    return await listFunctionsOf(storage, repoPath, await packageRead(storage, repoPath, pkgName, version), byDefault);
  } catch (err) {
    return sendError(ArrayType(FunctionSignatureType), errorToVariant(err));
  }
}

/**
 * List the functions of a package in hand with their signatures: what the
 * workspace routes answer for the package a workspace names by its hash, which
 * a call through it runs, whatever a name and a version name now.
 *
 * @param storage - Storage backend
 * @param repoPath - The repository
 * @param pkg - The package, decoded
 * @param byDefault - What the repository's runner runs a function on whose
 *   author named no runner, which a signature's `runtime` names
 * @returns The response: each function's signature
 *
 * @example
 * ```ts
 * const { hash } = await workspaceGetPackage(storage, repoPath, 'production');
 * return listFunctionsOf(storage, repoPath, await packageObjectRead(storage, repoPath, hash), runner.defaultRunner);
 * ```
 */
export async function listFunctionsOf(storage: StorageBackend, repoPath: string, pkg: PackageObject, byDefault: DefaultRunner): Promise<Response> {
  try {
    const signatures: FunctionSignature[] = [];
    for (const [name, fnHash] of pkg.functions) {
      signatures.push(signatureOf(name, decodeFunctionObject(await storage.objects.read(repoPath, fnHash)), byDefault));
    }
    return sendSuccess(ArrayType(FunctionSignatureType), signatures);
  } catch (err) {
    return sendError(ArrayType(FunctionSignatureType), errorToVariant(err));
  }
}

/**
 * Describe a single function (signature) so dynamic callers can encode args,
 * the package named by its name and version: the package route's.
 *
 * @param storage - Storage backend
 * @param repoPath - The repository
 * @param pkgName - The package
 * @param version - Its version
 * @param fnName - The function
 * @param byDefault - What the repository's runner runs a function on whose
 *   author named no runner, which the signature's `runtime` names
 * @returns The response: its signature, or the error
 */
export async function describePackageFunction(
  storage: StorageBackend,
  repoPath: string,
  pkgName: string,
  version: string,
  fnName: string,
  byDefault: DefaultRunner,
): Promise<Response> {
  try {
    const fnObj = await resolveFunction(storage, repoPath, pkgName, version, fnName);
    return sendSuccess(FunctionSignatureType, signatureOf(fnName, fnObj, byDefault));
  } catch (err) {
    return sendError(FunctionSignatureType, errorToVariant(err));
  }
}

/**
 * Describe a function of a package in hand: what the workspace routes answer
 * for the package a workspace names by its hash ({@link listFunctionsOf}).
 *
 * @param storage - Storage backend
 * @param repoPath - The repository
 * @param pkg - The package, decoded
 * @param fnName - The function
 * @param byDefault - What the repository's runner runs a function on whose
 *   author named no runner, which the signature's `runtime` names
 * @returns The response: its signature; or `task_not_found`, naming it
 *
 * @example
 * ```ts
 * return describeFunctionOf(storage, repoPath, await packageObjectRead(storage, repoPath, hash), 'jobs_on', runner.defaultRunner);
 * ```
 */
export async function describeFunctionOf(
  storage: StorageBackend, repoPath: string, pkg: PackageObject, fnName: string, byDefault: DefaultRunner,
): Promise<Response> {
  try {
    const fnHash = pkg.functions.get(fnName);
    if (fnHash === undefined) throw new TaskNotFoundError(`function '${fnName}'`);
    return sendSuccess(FunctionSignatureType, signatureOf(fnName, decodeFunctionObject(await storage.objects.read(repoPath, fnHash)), byDefault));
  } catch (err) {
    return sendError(FunctionSignatureType, errorToVariant(err));
  }
}

/**
 * Call a named function synchronously: resolve → validate arity → run →
 * 200 ExecuteResult. The call's limits are held to the host's ceilings, and its
 * timeout under the host's sync deadline too, so the caller gets a structured
 * `timed_out` instead of a transport cut. It runs within the request, on
 * `runner`, and keeps nothing: the package route's, and that alone. A call
 * through a workspace is kept, and runs where the host runs calls
 * (`callFunctionInWorkspace`), its function the one the workspace's deployed
 * package holds. A call that passes a draft is `invalid`, and nothing runs:
 * only a call a workspace keeps lays one.
 *
 * @remarks
 * A call that names no runner runs the function on its own, whatever the
 * caller's grant. One that names a runner is refused the `custom` runtime
 * (`invalid`), and a platform package the function's own runner does not
 * load unless the grant is `any` (`permission_denied`, `path` `runner`).
 *
 * The caller passes the arguments, each a value. The call has no workspace to
 * read from: a function that reads inputs, and a dataset argument, are
 * `invalid`, each saying where to call the function instead, and nothing
 * runs.
 *
 * @param storage - Storage backend
 * @param repoPath - The repository
 * @param runner - The repository's task runner
 * @param pkgName - The package
 * @param version - Its version
 * @param fnName - The function
 * @param req - The arguments, and any runner and limits the caller names
 * @param verbose - Pass `-v` to a stock runner
 * @param syncDeadlineMs - The host's deadline for a sync call, under its
 *   request timeout (default 120 000 ms)
 * @param grant - The caller's one-shot grant, which decides whether its call
 *   may give the function a platform package the function does not load:
 *   only `any` may (default `platform_free`)
 * @param ceilings - The most the call may ask for (default: a server's, a
 *   10-minute timeout, a 1 MiB result and 256 KiB of logs)
 * @returns The call's result, or the error that stopped it
 */
export async function callFunctionSync(
  storage: StorageBackend,
  repoPath: string,
  runner: TaskRunner,
  pkgName: string,
  version: string,
  fnName: string,
  req: FunctionCallRequest,
  verbose?: boolean,
  syncDeadlineMs?: number,
  grant: OneShotGrant = 'platform_free',
  ceilings?: ExecuteCeilings,
): Promise<Response> {
  try {
    const fnObj = await resolveFunction(storage, repoPath, pkgName, version, fnName);
    const result = await executeFunction(storage, repoPath, runner, fnName, fnObj, req, syncDeadlineMs, ceilings, grant, undefined, verbose);
    return sendSuccess(ExecuteResultType, result);
  } catch (err) {
    return sendError(ExecuteResultType, errorToVariant(err));
  }
}

// =============================================================================
// Split call handlers
// =============================================================================

/** Options for {@link startSplitCall}. */
export interface StartSplitCallOptions {
  /** The most a request may ask for (default: a server's). */
  ceilings?: ExecuteCeilings;
  /** Whether the job only explains the call: it plans the call's pieces, and
   *  runs no unit. */
  explain?: boolean;
}

/**
 * Launch a split call, as a job the client polls; or an explain of one, a job
 * that plans its pieces.
 *
 * @remarks
 * The launch applies the caller's grant, pins the call's dataset arguments and
 * writes what the job runs (e3-core `splitCallPrepare`), then files the job and
 * dispatches it to the compute the store chooses. An explain launches the same
 * way, and its job plans the pieces as the run would, which a run that
 * follows plans again, finding the pieces it stored: the request does no more
 * than the launch's small writes. A request found
 * wrong is filed as a job already `completed` with its `invalid` result, so
 * every call's result, whatever it is, comes back through the poll. The job
 * records whether a caller whose grant is `platform_free` may poll it
 * (e3-core `splitCallPlatformFree`).
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param repo - The repository's name, which the job is filed under
 * @param workspace - The workspace whose datasets the call reads
 * @param request - The call
 * @param grant - What the caller may run: the grant the host's auth gave it
 * @param splitCallStore - Where the job is filed, and dispatched from
 * @param options - The ceilings the call's limits are held to, and whether
 *   the job only explains it
 * @returns The response: the job's id, or the error — `permission_denied`
 *   (`path` `one-shot`) for a caller whose grant does not run the call
 */
export async function startSplitCall(
  storage: StorageBackend,
  repoPath: string,
  repo: string,
  workspace: string,
  request: SplitCallRequest,
  grant: OneShotGrant,
  splitCallStore: SplitCallStore,
  options: StartSplitCallOptions = {},
): Promise<Response> {
  try {
    const { ceilings } = options;
    const launched = await splitCallPrepare(storage, repoPath, workspace, request, { grant, ...(ceilings !== undefined && { ceilings }) });
    const id = globalThis.crypto.randomUUID();
    const filed = {
      repo,
      workspace,
      explain: options.explain ?? false,
      platformFree: splitCallPlatformFree(request, grant),
      createdAt: new Date(),
    };
    if ('outcome' in launched) {
      const limits = resolveJobLimits(request.limits, ceilings);
      await splitCallStore.create(id, {
        ...filed,
        task: '',
        inputs: [],
        objects: [],
        then: none,
        first: none,
        limits: { timeoutMs: BigInt(limits.timeoutMs), maxResultBytes: BigInt(limits.maxResultBytes), maxLogBytes: BigInt(limits.maxLogBytes) },
        read: [],
        status: variant('completed', splitCallInvalid(launched)),
      });
      return sendSuccess(PackageJobResponseType, { id });
    }
    await splitCallStore.create(id, {
      ...filed,
      task: launched.task,
      inputs: [...launched.inputs],
      objects: launched.objects.map((index) => BigInt(index)),
      then: launched.then === null ? none : some(launched.then),
      first: launched.first === null ? none : some(BigInt(launched.first)),
      limits: {
        timeoutMs: BigInt(launched.limits.timeoutMs),
        maxResultBytes: BigInt(launched.limits.maxResultBytes),
        maxLogBytes: BigInt(launched.limits.maxLogBytes),
      },
      read: [...launched.read],
      status: variant('processing', none),
    });
    await splitCallStore.execute(id, repo);
    return sendSuccess(PackageJobResponseType, { id });
  } catch (err) {
    return sendError(PackageJobResponseType, errorToVariant(err));
  }
}

/**
 * The split call a caller may poll, or cancel: `null` when the workspace
 * launched no such job.
 *
 * @remarks
 * A caller whose grant is `none` polls no job, and one whose grant is
 * `platform_free` only a job its record lets it (`platformFree`): a result
 * persists and is found by its id, so a reader never reads that of a call only
 * an elevated grant could run.
 *
 * @throws {PermissionDeniedError} (`path` `one-shot`) For a caller whose grant
 *   does not poll the job
 */
async function pollableSplitCall(
  splitCallStore: SplitCallStore,
  repo: string,
  workspace: string,
  id: string,
  grant: OneShotGrant,
): Promise<SplitCallJob | null> {
  if (grant === 'none') throw new PermissionDeniedError('one-shot');
  const job = await splitCallStore.get(id);
  if (job === null || job.repo !== repo || job.workspace !== workspace) return null;
  if (grant === 'platform_free' && !job.platformFree) throw new PermissionDeniedError('one-shot');
  return job;
}

/** The answer to a workspace that launched no split call `id`. */
function noSplitCall(workspace: string, id: string): Response {
  return sendError(SplitCallStatusType, variant('internal', {
    message: `workspace '${workspace}' has no split call '${id}'`,
  }));
}

/** A split call's status, as a poll answers it: a finished call's value read
 *  from the store. */
async function splitCallStatusOf(storage: StorageBackend, repoPath: string, job: SplitCallJob): Promise<SplitCallStatus> {
  const status = job.status;
  switch (status.type) {
    case 'processing':
      return variant('processing', status.value);
    case 'failed':
      return variant('failed', status.value);
    case 'planned':
      return variant('planned', status.value);
    case 'cancelled':
      return variant('cancelled', null);
    case 'completed': {
      const result = await splitCallResult(storage, repoPath, status.value, job.read, Number(job.limits.maxResultBytes));
      return variant('completed', { result, output: status.value.output, report: status.value.report });
    }
  }
}

/**
 * A split call's status: how far its job has got, its result, the pieces an
 * explain planned, why e3 could not run it, or that it was cancelled.
 *
 * @remarks
 * A job's record holds hashes: a finished call's value is read from the store
 * and answered inline up to the call's `maxResultBytes`, a collection spliced,
 * and over that the result is `too_large` and names the assembled output, which
 * the caller reads by its hash.
 *
 * A caller whose grant is `none` polls no job, and one whose grant is
 * `platform_free` only a job its record lets it (`platformFree`): a result
 * persists and is found by its id, so a reader never reads that of a call only
 * an elevated grant could run.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param splitCallStore - Where the job is filed
 * @param repo - The repository's name
 * @param workspace - Workspace name
 * @param id - The job's id
 * @param grant - What the caller may run: the grant the host's auth gave it
 * @returns The response: the status; or the error — `permission_denied`
 *   (`path` `one-shot`) for a caller whose grant does not poll the job, and
 *   `internal` when this workspace launched no such job
 */
export async function getSplitCallStatus(
  storage: StorageBackend,
  repoPath: string,
  splitCallStore: SplitCallStore,
  repo: string,
  workspace: string,
  id: string,
  grant: OneShotGrant,
): Promise<Response> {
  try {
    const job = await pollableSplitCall(splitCallStore, repo, workspace, id, grant);
    if (job === null) return noSplitCall(workspace, id);
    return sendSuccess(SplitCallStatusType, await splitCallStatusOf(storage, repoPath, job));
  } catch (err) {
    return sendError(SplitCallStatusType, errorToVariant(err));
  }
}

/**
 * Cancel a split call: a job still `processing` ends `cancelled`, and the
 * job's processor stops its units once it finds it so; one that has ended is
 * left as it is.
 *
 * @remarks
 * Whoever may poll the job may cancel it, by the rule
 * {@link getSplitCallStatus} polls by. The store writes the cancel only while
 * the job runs, in one step with its check, so a cancel never overwrites a
 * result, nor a result a cancel. The units that finished stay cached, so a
 * relaunch is served them.
 *
 * @param storage - Storage backend
 * @param repoPath - Repository identifier
 * @param splitCallStore - Where the job is filed
 * @param repo - The repository's name
 * @param workspace - Workspace name
 * @param id - The job's id
 * @param grant - What the caller may run: the grant the host's auth gave it
 * @returns The response: the job's status after the cancel, as a poll answers
 *   it — `cancelled`, or the status it had ended with; or the error, as
 *   {@link getSplitCallStatus} answers it
 */
export async function cancelSplitCall(
  storage: StorageBackend,
  repoPath: string,
  splitCallStore: SplitCallStore,
  repo: string,
  workspace: string,
  id: string,
  grant: OneShotGrant,
): Promise<Response> {
  try {
    let job = await pollableSplitCall(splitCallStore, repo, workspace, id, grant);
    if (job === null) return noSplitCall(workspace, id);
    if (job.status.type === 'processing') {
      if (await splitCallStore.updateStatus(id, variant('cancelled', null))) {
        job = { ...job, status: variant('cancelled', null) };
      } else {
        // It ended as the cancel came: answered as it ended.
        job = await splitCallStore.get(id) ?? job;
      }
    }
    return sendSuccess(SplitCallStatusType, await splitCallStatusOf(storage, repoPath, job));
  } catch (err) {
    return sendError(SplitCallStatusType, errorToVariant(err));
  }
}

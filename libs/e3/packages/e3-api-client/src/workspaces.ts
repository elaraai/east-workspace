/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { ArrayType, NullType, OptionType, encodeBeast2For, decodeBeast2For, some, none, variant } from '@elaraai/east';
import {
  WorkspaceStateType,
  type WorkspaceState,
  PackageJobResponseType,
  pathToString,
  type PackageExportProgress,
  type TreePath,
} from '@elaraai/e3-types';
import type {
  InputPolicy, LockStatus, SchemaPolicy, WorkspaceDeployProgress, WorkspaceDeployResult, WorkspaceInfo, WorkspaceStatusResult,
} from './types.js';
import {
  WorkspaceInfoType,
  WorkspaceCreateRequestType,
  WorkspaceCopyRequestType,
  WorkspaceDeployRequestType,
  WorkspaceDeployStatusType,
  WorkspaceStatusResultType,
  WorkspaceExportRequestType,
  LockStatusType,
  ResponseType,
} from './types.js';
import { BEAST2_CONTENT_TYPE } from '@elaraai/e3-types';
import {
  get, getConditional, post, del, decodeResponse, fetchWithAuth, fetchWithProgress, parseErrorBody, retryingRefusal, ApiError,
  type RequestOptions,
} from './http.js';
import { JOB_POLL_MAX_MS, JOB_POLL_MIN_MS, pollExport } from './packages.js';

/**
 * List all workspaces in the repository.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param options - Request options including auth token
 * @returns Array of workspace info
 * @throws {ApiError} On application-level errors
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceList(url: string, repo: string, options: RequestOptions): Promise<WorkspaceInfo[]> {
  return get(url, `/repos/${encodeURIComponent(repo)}/workspaces`, ArrayType(WorkspaceInfoType), options);
}

/**
 * Create a new empty workspace.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param options - Request options including auth token
 * @returns Created workspace info
 * @throws {ApiError} On application-level errors
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceCreate(url: string, repo: string, name: string, options: RequestOptions): Promise<WorkspaceInfo> {
  return post(
    url,
    `/repos/${encodeURIComponent(repo)}/workspaces`,
    { name },
    WorkspaceCreateRequestType,
    WorkspaceInfoType,
    options
  );
}

/**
 * Copy a workspace within its repository: the target becomes the source as it
 * is now — its deployed package and every dataset ref, each record's head and
 * indexes and each task's output with them, so nothing needs to run again.
 *
 * @remarks
 * The copy writes refs only, so it costs what the workspace has of datasets,
 * never what they weigh. Nothing in the source changes, and a write to either
 * workspace afterwards leaves the other as it was. A target that exists is
 * replaced whole, its runs with it. The server holds the source shared, so
 * its work goes on, and the target exclusively, as a deploy does.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param from - The workspace copied
 * @param to - The workspace it is copied to, made or replaced
 * @param options - Request options including auth token
 * @returns The target, as the workspace list gives it
 * @throws {ApiError} `workspace_not_found` for a source that does not exist,
 *   `workspace_locked` for a target a dataflow runs in or something else
 *   holds, or a source held exclusively, `invalid_name` for a name no
 *   workspace can have, or a target that is the source, and
 *   `workspace_conflict` for a target another writer made meanwhile, where the
 *   copy stopped part way: copy again
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceCopy(url: string, repo: string, from: string, to: string, options: RequestOptions): Promise<WorkspaceInfo> {
  return post(
    url,
    `/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(from)}/copy`,
    { to },
    WorkspaceCopyRequestType,
    WorkspaceInfoType,
    options
  );
}

/**
 * A workspace as it is, as a bundle (`WorkspaceBundleType`): its package,
 * every dataset's ref, the executions its tasks' outputs come from, and every
 * object those reach — what {@link workspaceBundleImport} makes the workspace
 * from again, in another repository or another e3.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param options - Request options including auth token
 * @returns The bundle's bytes
 * @throws {ApiError} On application-level errors: a workspace that does not
 *   exist, has no package deployed, or is held by a deploy or a removal
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceBundle(url: string, repo: string, name: string, options: RequestOptions): Promise<Uint8Array> {
  const response = await fetchWithAuth(`${url}/api/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(name)}/bundle`, {
    method: 'GET',
    headers: { 'Accept': BEAST2_CONTENT_TYPE },
  }, options);
  if (!response.ok) throw parseErrorBody(await response.text(), `http_${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Makes a workspace from a bundle ({@link workspaceBundle}): the workspace the
 * bundle was written from, as it was, under a name no workspace of the
 * repository has. Its tasks' outputs read up to date by the executions the
 * bundle carries, and it names no run of its own.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - The workspace to make: a name no workspace has
 * @param bundle - The bundle's bytes
 * @param options - Request options including auth token
 * @returns The workspace made
 * @throws {ApiError} On application-level errors: `workspace_exists`;
 *   `package_exists` when the repository holds the bundle's package's name and
 *   version as another package; `bundle_invalid` for bytes that are no bundle,
 *   are cut short, or leave out an object the repository does not hold
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceBundleImport(url: string, repo: string, name: string, bundle: Uint8Array, options: RequestOptions): Promise<WorkspaceInfo> {
  const response = await fetchWithAuth(`${url}/api/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(name)}/bundle`, {
    method: 'POST',
    headers: { 'Content-Type': BEAST2_CONTENT_TYPE, 'Accept': BEAST2_CONTENT_TYPE },
    body: bundle,
  }, options);
  return decodeResponse(response, WorkspaceInfoType);
}

/**
 * Get workspace state (deployed package info and current root hash).
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param options - Request options including auth token
 * @returns Workspace state
 * @throws {ApiError} On application-level errors
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceGet(url: string, repo: string, name: string, options: RequestOptions): Promise<WorkspaceState> {
  return get(
    url,
    `/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(name)}`,
    WorkspaceStateType,
    options
  );
}

/** What {@link workspaceStatus} answers for. */
export interface WorkspaceStatusQuery {
  /**
   * The datasets to answer for, such as those a view binds. The answer then
   * holds those the workspace has, and the tasks that produce them, each with
   * the status the whole workspace's answer gives it; a path that names no
   * dataset of the workspace is left out. The whole workspace when omitted or
   * empty.
   */
  paths?: readonly TreePath[];
}

/** The path of a workspace's status, with the datasets a query names. */
function statusPath(repo: string, name: string, query: WorkspaceStatusQuery): string {
  const params = new URLSearchParams();
  for (const path of query.paths ?? []) params.append('path', pathToString(path));
  const search = params.toString();
  return `/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(name)}/status${search === '' ? '' : `?${search}`}`;
}

/**
 * Get comprehensive workspace status including datasets, tasks, and lock info.
 *
 * Use this to poll for execution progress after calling dataflowExecuteLaunch().
 * A poll that follows a few datasets asks for those (`query.paths`), and costs
 * the server what it follows rather than the workspace. One that asks again
 * and again asks conditionally ({@link workspaceStatusSince}), and is told
 * when nothing changed.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param options - Request options including auth token
 * @param query - The datasets to answer for; the whole workspace when omitted
 * @returns Workspace status with datasets, tasks, and summary
 * @throws {ApiError} On application-level errors
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceStatus(
  url: string,
  repo: string,
  name: string,
  options: RequestOptions,
  query: WorkspaceStatusQuery = {},
): Promise<WorkspaceStatusResult> {
  return get(url, statusPath(repo, name, query), WorkspaceStatusResultType, options);
}

/** A workspace's status, with the tag it was answered under. */
export interface WorkspaceStatusAnswer {
  /** The status */
  readonly status: WorkspaceStatusResult;
  /** The answer's `ETag`, which the next ask sends back; `null` when the
   *  server named none */
  readonly etag: string | null;
}

/**
 * Get workspace status conditionally: the status with its `ETag`, or `null`
 * when the server says the status answered under `etag` is current.
 *
 * @remarks
 * The server's tag names the workspace's status revision, which moves with
 * every write of a dataset ref, of the workspace's record, of any execution
 * record of the repository, and with the workspace's lock. A poll that
 * holds the last answer's tag asks with it: while nothing has moved, the
 * server answers `304 Not Modified`, reading the revision and nothing else
 * of the workspace. The tag does not name the runner's view of an execution
 * recorded running, so a poll that must notice a runner gone asks
 * unconditionally (`etag` `null`) now and then.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param etag - The tag of the last status the poll was given; `null` for
 *   none, which asks unconditionally
 * @param options - Request options including auth token
 * @param query - The datasets to answer for; the whole workspace when omitted
 * @returns The status and its tag, or `null` when the status answered under
 *   `etag` is current
 * @throws {ApiError} On application-level errors
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceStatusSince(
  url: string,
  repo: string,
  name: string,
  etag: string | null,
  options: RequestOptions,
  query: WorkspaceStatusQuery = {},
): Promise<WorkspaceStatusAnswer | null> {
  const answer = await getConditional(url, statusPath(repo, name, query), WorkspaceStatusResultType, etag, options);
  return answer === null ? null : { status: answer.value, etag: answer.etag };
}

/**
 * What holds a workspace exclusively, and how far that operation says it has
 * got.
 *
 * @remarks
 * A workspace deployed for the first time has no status until its deploy
 * ends: {@link workspaceStatus} answers `workspace_not_deployed` meanwhile. Its
 * lock says a deploy holds it, and how far the deploy has got with its file
 * sources and its records.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param options - Request options including auth token
 * @returns The lock's state and what its holder last reported, or null when
 *   nothing holds the workspace exclusively
 * @throws {ApiError} On application-level errors
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceLockStatus(url: string, repo: string, name: string, options: RequestOptions): Promise<LockStatus | null> {
  const status = await get(
    url,
    `/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(name)}/lock`,
    OptionType(LockStatusType),
    options
  );
  return status.type === 'some' ? status.value : null;
}

/**
 * Remove a workspace.
 *
 * @remarks
 * A workspace a run that is stopping still holds is refused with a
 * `Retry-After`, which the client waits out ({@link retryingRefusal}).
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param options - Request options including auth token
 * @throws {ApiError} On application-level errors: `workspace_locked` while
 *   something else holds the workspace
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceRemove(url: string, repo: string, name: string, options: RequestOptions): Promise<void> {
  await retryingRefusal('workspace_locked', () => del(
    url,
    `/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(name)}`,
    NullType,
    options
  ), options);
}

/**
 * Options for a workspace deploy.
 */
export interface WorkspaceDeployOptions {
  /** What the deploy does with a record it cannot keep as it is (default
   *  `migrate`). */
  schema?: SchemaPolicy;
  /** What the deploy does with an input someone set: keep it while its type
   *  is the package's (`keep-edited`, the default), or give it the package's
   *  value (`reset`). */
  inputs?: InputPolicy;
  /** Whether a record the package no longer declares may be dropped, with its
   *  state and history (default false). */
  allowDropRecords?: boolean;
  /** Say what the deploy would do, and write nothing (default false). */
  plan?: boolean;
  /** Called with the job's progress each time a poll finds it running. */
  onProgress?: (progress: WorkspaceDeployProgress) => void;
  signal?: AbortSignal;
}

/**
 * Deploy a package to a workspace.
 *
 * @remarks
 * The server runs the deploy as a job, since one that migrates a record, or
 * builds an index over one, can outlast a request. This starts the job and
 * polls it until it answers: 100 ms apart at first, backing off to a second.
 * A workspace a run that is stopping still holds is refused with a
 * `Retry-After`, which the client waits out before it starts the job
 * ({@link retryingRefusal}).
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param name - Workspace name
 * @param packageRef - Package reference (name or name@version)
 * @param options - Request options including auth token
 * @param deployOptions - What the deploy does with a record it cannot keep and
 *   with an input someone set, whether it only plans, and its progress and
 *   cancellation
 * @returns What the deploy decided for each record, index and input, and the
 *   inputs it left unassigned
 * @throws {ApiError} When the server does not start the deploy, such as for a
 *   package the repository does not hold
 * @throws {AuthError} On 401 Unauthorized
 * @throws {Error} When the deploy fails, refuses a record, or stops part way
 *   since another writer changed what it had read: its message says to deploy
 *   again
 */
export async function workspaceDeploy(
  url: string,
  repo: string,
  name: string,
  packageRef: string,
  options: RequestOptions,
  deployOptions: WorkspaceDeployOptions = {},
): Promise<WorkspaceDeployResult> {
  const path = `/repos/${encodeURIComponent(repo)}/workspaces/${encodeURIComponent(name)}/deploy`;
  const { id } = await retryingRefusal('workspace_locked', () => post(
    url,
    path,
    {
      packageRef,
      schema: variant(deployOptions.schema ?? 'migrate', null),
      inputs: variant(deployOptions.inputs ?? 'keep-edited', null),
      allowDropRecords: deployOptions.allowDropRecords ?? false,
      plan: deployOptions.plan ?? false,
    },
    WorkspaceDeployRequestType,
    PackageJobResponseType,
    options,
  ), options);

  for (let wait = JOB_POLL_MIN_MS; ; wait = Math.min(wait * 2, JOB_POLL_MAX_MS)) {
    deployOptions.signal?.throwIfAborted();
    const status = await get(url, `${path}/${encodeURIComponent(id)}`, WorkspaceDeployStatusType, options);
    if (status.type === 'completed') return status.value;
    if (status.type === 'failed') throw new Error(`Workspace deploy failed: ${status.value.message}`);
    deployOptions.onProgress?.(status.value);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/**
 * Options for workspace export progress reporting.
 */
export interface WorkspaceExportOptions {
  name?: string;
  version?: string;
  onProgress?: (progress: PackageExportProgress) => void;
  onDownloadProgress?: (downloaded: number, total: number) => void;
  signal?: AbortSignal;
}

/**
 * Export workspace as a package zip archive.
 *
 * Uses the async transfer protocol: POST to trigger → poll for progress → download.
 *
 * @param url - Base URL of the e3 API server
 * @param repo - Repository name
 * @param workspace - Workspace name
 * @param options - Request options including auth token
 * @param exportOptions - Optional progress callbacks
 * @returns Zip archive as bytes
 * @throws {ApiError} On application-level errors
 * @throws {AuthError} On 401 Unauthorized
 */
export async function workspaceExport(
  url: string,
  repo: string,
  workspace: string,
  options: RequestOptions,
  exportOptions?: WorkspaceExportOptions,
): Promise<Uint8Array> {
  const repoEncoded = encodeURIComponent(repo);
  const wsEncoded = encodeURIComponent(workspace);
  const signal = exportOptions?.signal;

  // 1. Trigger workspace export
  const encodeReq = encodeBeast2For(WorkspaceExportRequestType);
  const body = encodeReq({
    name: exportOptions?.name ? some(exportOptions.name) : none,
    version: exportOptions?.version ? some(exportOptions.version) : none,
  });
  const triggerRes = await fetchWithAuth(`${url}/api/repos/${repoEncoded}/workspaces/${wsEncoded}/export`, {
    method: 'POST',
    headers: {
      'Content-Type': BEAST2_CONTENT_TYPE,
      'Accept': BEAST2_CONTENT_TYPE,
    },
    body,
    signal,
  }, options);

  if (!triggerRes.ok) throw new Error(`Workspace export failed: ${triggerRes.status} ${triggerRes.statusText}`);

  const triggerBuffer = new Uint8Array(await triggerRes.arrayBuffer());
  const decodeTrigger = decodeBeast2For(ResponseType(PackageJobResponseType));
  const triggerResult = decodeTrigger(triggerBuffer) as { type: 'success'; value: { id: string } } | { type: 'error'; value: { type: string; value: string } };
  if (triggerResult.type === 'error') throw new ApiError(triggerResult.value.type, triggerResult.value.value);

  // 2. Poll for result
  const status = await pollExport(url, repoEncoded, triggerResult.value.id, options, exportOptions?.onProgress, signal);

  if (status.type === 'failed') {
    throw new Error(`Workspace export failed: ${status.value.message}`);
  }
  if (status.type !== 'completed') {
    throw new Error('Unexpected job status');
  }

  const { downloadUrl } = status.value;

  // 3. Download zip (no auth — URL may be a presigned S3 URL)
  return fetchWithProgress(downloadUrl, exportOptions?.onDownloadProgress, signal, options.fetch, options.retry);
}


/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { Beast2LimitError, variant, some, none, type EastType } from '@elaraai/east';
import type { Context } from 'hono';
import {
  RepoNotFoundError,
  RepositoryUpgradePendingError,
  InvalidNameError,
  WorkspaceNotFoundError,
  WorkspaceNotDeployedError,
  WorkspaceExistsError,
  WorkspaceConflictError,
  WorkspaceLockError,
  PackageNotFoundError,
  PackageExistsError,
  PackageInvalidError,
  WorkspaceBundleInvalidError,
  DatasetNotFoundError,
  DatasetPathError,
  PayloadTooLargeError,
  RecordHistoryDepthError,
  RecordLoadIdUsedError,
  RecordSourceNotFoundError,
  RecordSourceNotLoadedError,
  DatasetTypeMismatchError,
  TaskNotFoundError,
  ExecutionNotFoundError,
  ObjectNotFoundError,
  DataflowError,
  DataflowAbortedError,
  PermissionDeniedError,
} from '@elaraai/e3-core/portable';
import { sendError } from './beast2.js';
import type { Error } from './types.js';

/**
 * Map an e3-core error to an HTTP status code.
 */
export function errorToHttpStatus(err: unknown): number {
  if (err instanceof RepoNotFoundError) return 404;
  // Transient: the upgrade applies once the work it waits for has finished.
  if (err instanceof RepositoryUpgradePendingError) return 503;
  if (err instanceof InvalidNameError) return 400;
  if (err instanceof WorkspaceNotFoundError) return 404;
  if (err instanceof WorkspaceNotDeployedError) return 409;
  if (err instanceof WorkspaceExistsError) return 409;
  if (err instanceof WorkspaceConflictError) return 409;
  if (err instanceof WorkspaceLockError) return 409;
  if (err instanceof PackageNotFoundError) return 404;
  if (err instanceof PackageExistsError) return 409;
  if (err instanceof PackageInvalidError) return 422;
  if (err instanceof WorkspaceBundleInvalidError) return 422;
  if (err instanceof DatasetNotFoundError) return 404;
  if (err instanceof DatasetPathError) return 400;
  if (err instanceof Beast2LimitError) return 400;
  if (err instanceof RecordHistoryDepthError) return 400;
  if (err instanceof PayloadTooLargeError) return 413;
  // A write refused at the door is the client's payload, not a server fault.
  if (err instanceof DatasetTypeMismatchError) return 422;
  if (err instanceof TaskNotFoundError) return 404;
  if (err instanceof ExecutionNotFoundError) return 404;
  if (err instanceof ObjectNotFoundError) return 404;
  if (err instanceof DataflowError) return 500;
  if (err instanceof DataflowAbortedError) return 500;
  if (err instanceof PermissionDeniedError) return 403;
  if (err instanceof RecordSourceNotFoundError) return 404;
  if (err instanceof RecordSourceNotLoadedError) return 409;
  if (err instanceof RecordLoadIdUsedError) return 409;
  return 500;
}

/**
 * Map an e3-core error to a JSON error type string.
 */
function errorToType(err: unknown): string {
  if (err instanceof RepoNotFoundError) return 'repository_not_found';
  if (err instanceof RepositoryUpgradePendingError) return 'repository_upgrade_pending';
  if (err instanceof InvalidNameError) return 'invalid_name';
  if (err instanceof WorkspaceNotFoundError) return 'workspace_not_found';
  if (err instanceof WorkspaceNotDeployedError) return 'workspace_not_deployed';
  if (err instanceof WorkspaceExistsError) return 'workspace_exists';
  if (err instanceof WorkspaceConflictError) return 'workspace_conflict';
  if (err instanceof WorkspaceLockError) return 'workspace_locked';
  if (err instanceof PackageNotFoundError) return 'package_not_found';
  if (err instanceof PackageExistsError) return 'package_exists';
  if (err instanceof PackageInvalidError) return 'package_invalid';
  if (err instanceof WorkspaceBundleInvalidError) return 'bundle_invalid';
  if (err instanceof DatasetNotFoundError) return 'dataset_not_found';
  if (err instanceof DatasetPathError) return 'bad_request';
  if (err instanceof Beast2LimitError) return 'bad_request';
  if (err instanceof RecordHistoryDepthError) return 'history_depth_exceeded';
  if (err instanceof PayloadTooLargeError) return 'payload_too_large';
  if (err instanceof DatasetTypeMismatchError) return 'dataset_type_mismatch';
  if (err instanceof TaskNotFoundError) return 'task_not_found';
  if (err instanceof ExecutionNotFoundError) return 'execution_not_found';
  if (err instanceof ObjectNotFoundError) return 'object_not_found';
  if (err instanceof DataflowError) return 'dataflow_error';
  if (err instanceof DataflowAbortedError) return 'dataflow_aborted';
  if (err instanceof PermissionDeniedError) return 'permission_denied';
  if (err instanceof RecordSourceNotFoundError) return 'record_source_not_found';
  if (err instanceof RecordSourceNotLoadedError) return 'record_source_not_loaded';
  if (err instanceof RecordLoadIdUsedError) return 'record_load_id_used';
  return 'internal';
}

/**
 * Send a JSON error response with an appropriate HTTP status code.
 *
 * Use this for routes that return raw data (not BEAST2-wrapped result types)
 * on success, so errors need a different content type and status code.
 */
export function sendJsonError(err: unknown): Response {
  const status = errorToHttpStatus(err);
  const type = errorToType(err);
  const message = err instanceof Error ? err.message : String(err);
  return new Response(JSON.stringify({ error: { type, message } }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** How long, in seconds, a client is told to wait before it asks again of a
 *  repository an upgrade waits on. */
const UPGRADE_RETRY_AFTER_S = 5;

/**
 * The answer to a request of a repository that owes store upgrades: 503 JSON
 * `repository_upgrade_pending`, naming the steps and why they wait, with a
 * `Retry-After`.
 *
 * @remarks
 * The repository gate answers so, and so does a route that opens the
 * repository itself, whatever its success's type: a client retries the
 * request, and then raises `repository_upgrade_pending`.
 *
 * @param err - The open's refusal
 * @returns The response
 */
export function sendUpgradePending(err: RepositoryUpgradePendingError): Response {
  const refused = sendJsonError(err);
  refused.headers.set('Retry-After', String(UPGRADE_RETRY_AFTER_S));
  return refused;
}

/**
 * Whether `err` is an HTTP-level request refusal (`PayloadTooLargeError` -> 413,
 * `Beast2LimitError` / `DatasetPathError` / `RecordHistoryDepthError` -> 400,
 * a load's `RecordSourceNotFoundError` -> 404, `RecordSourceNotLoadedError` /
 * `RecordLoadIdUsedError` -> 409, `WorkspaceConflictError` -> 409) that routes
 * answer with JSON error status codes rather than a 200 BEAST2 `internal` error
 * envelope.
 *
 * @param err - Caught error
 * @returns `true` when `err` should be answered via {@link sendJsonError}
 */
export function isRequestRefusal(err: unknown): boolean {
  return (
    err instanceof PayloadTooLargeError ||
    err instanceof Beast2LimitError ||
    err instanceof DatasetPathError ||
    err instanceof RecordHistoryDepthError ||
    err instanceof RecordSourceNotFoundError ||
    err instanceof RecordSourceNotLoadedError ||
    err instanceof RecordLoadIdUsedError ||
    err instanceof WorkspaceConflictError
  );
}

/**
 * Answer an error from a BEAST2-envelope route: returns a JSON HTTP error
 * (`413` / `400` / `404` / `409`) for request-level refusals ({@link isRequestRefusal}), and
 * otherwise encodes `errorToVariant(err)` in the route's BEAST2 `ResponseType`.
 *
 * @param type - The route's BEAST2 success payload type
 * @param err - Caught error
 * @returns The HTTP response
 */
export function sendRouteError<T extends EastType>(type: T, err: unknown): Response {
  if (isRequestRefusal(err)) return sendJsonError(err);
  return sendError(type, errorToVariant(err));
}

/**
 * Shared Hono `app.onError` handler for e3 HTTP apps (`createServer()` and
 * custom hosts mounting `@elaraai/e3-api-server/portable` routes): maps
 * uncaught request-level refusals (`PayloadTooLargeError` -> 413,
 * `Beast2LimitError` / `DatasetPathError` / `RecordHistoryDepthError` -> 400)
 * via {@link sendJsonError}, delegates Hono `HTTPException`-like responses,
 * and falls back to 500 `Internal Server Error`.
 *
 * @param err - Uncaught route error
 * @param c - Hono context
 * @returns The HTTP error response
 */
export function e3ErrorHandler(err: globalThis.Error, c: Context): Response {
  if (isRequestRefusal(err)) return sendJsonError(err);
  if ('getResponse' in err && typeof err.getResponse === 'function') {
    return (err as { getResponse(): Response }).getResponse();
  }
  return c.text('Internal Server Error', 500);
}

/**
 * Convert an e3-core error to an API error variant.
 */
export function errorToVariant(err: unknown): Error {
  if (err instanceof RepoNotFoundError) {
    return variant('repository_not_found', { repo: err.repo });
  }
  if (err instanceof InvalidNameError) {
    return variant('invalid_name', { kind: err.kind, name: err.value, message: err.message });
  }
  if (err instanceof WorkspaceNotFoundError) {
    return variant('workspace_not_found', { workspace: err.workspace });
  }
  if (err instanceof WorkspaceNotDeployedError) {
    return variant('workspace_not_deployed', { workspace: err.workspace });
  }
  if (err instanceof WorkspaceExistsError) {
    return variant('workspace_exists', { workspace: err.workspace });
  }
  if (err instanceof WorkspaceLockError) {
    return variant('workspace_locked', {
      workspace: err.workspace,
      holder: err.holder && err.holder.pid !== undefined
        ? variant('known', {
            pid: BigInt(err.holder.pid),
            acquiredAt: err.holder.acquiredAt,
            bootId: err.holder.bootId ? some(err.holder.bootId) : none,
            command: err.holder.command ? some(err.holder.command) : none,
          })
        : variant('unknown', null),
    });
  }
  if (err instanceof PackageNotFoundError) {
    return variant('package_not_found', {
      packageName: err.packageName,
      version: err.version ? some(err.version) : none,
    });
  }
  if (err instanceof PackageExistsError) {
    return variant('package_exists', {
      packageName: err.packageName,
      version: err.version,
    });
  }
  if (err instanceof PackageInvalidError) {
    return variant('package_invalid', { reason: err.message });
  }
  if (err instanceof WorkspaceBundleInvalidError) {
    return variant('bundle_invalid', { reason: err.message });
  }
  if (err instanceof DatasetNotFoundError) {
    return variant('dataset_not_found', {
      workspace: err.workspace,
      path: err.path,
    });
  }
  if (err instanceof DatasetTypeMismatchError) {
    return variant('dataset_type_mismatch', {
      workspace: err.workspace,
      path: err.path,
      message: err.message,
    });
  }
  if (err instanceof TaskNotFoundError) {
    return variant('task_not_found', { task: err.task });
  }
  if (err instanceof ExecutionNotFoundError) {
    return variant('execution_not_found', { task: err.task });
  }
  if (err instanceof ObjectNotFoundError) {
    return variant('object_not_found', { hash: err.hash });
  }
  if (err instanceof DataflowError) {
    return variant('dataflow_error', { message: err.message });
  }
  if (err instanceof DataflowAbortedError) {
    return variant('dataflow_aborted', null);
  }
  if (err instanceof PermissionDeniedError) {
    return variant('permission_denied', { path: err.path });
  }

  // Fallback for unknown errors
  const message = err instanceof Error ? err.message : String(err);
  return variant('internal', { message });
}

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * `e3 load` command — load a manual delivery into an external source of a
 * composite record through the durable per-source FIFO queue.
 *
 * Usage:
 *   e3 load <repo> -w <ws> <record>.<source> ./delivery.beast2
 *   e3 load <repo> -w <ws> <record>.<source> ./delivery.east|.json|.csv
 *   e3 load <repo> -w <ws> <record>.<source> -                (stdin)
 *   e3 load <repo> -w <ws> <record>.<source> @.inputs.erp     (existing dataset)
 *   e3 load <repo> -w <ws> <record>.<source> --from-file ./huge.beast2
 *   e3 load <repo> -w <ws> <record>.<source> --hash <sha256>
 */

import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import {
  decodeCsvFor,
  fromJSONFor,
  parseFor,
  some,
  type EastTypeValue,
  type StructTypeValue,
} from '@elaraai/east';
import {
  COMPOSITE_SOURCE_NAME,
  MAX_LOAD_BYTES,
  encodeDatasetBlob,
  parseDatasetPath,
  type RecordLoadState,
  type TreePath,
} from '@elaraai/e3-types';
import { readDatasetFileHeader, sha256File } from '@elaraai/e3';
import {
  InProcessRecordLoadDispatch,
  LocalStorage,
  LocalTaskRunner,
  checkHash,
  loadIsTerminal,
  objectAdoptFile,
  recordLoadSubmit,
  resolveManualSourceDeliveryType,
  storeDatasetBytes,
  touchReachable,
  withRunningWork,
  workspaceGetDatasetHash,
  type Budget,
} from '@elaraai/e3-core';
import {
  datasetGetStatus as datasetGetStatusRemote,
  recordLoadUpload,
  recordLoadUploadStream,
  workspaceRecordDescribe,
  workspaceRecordLoad,
  workspaceRecordLoadStart,
} from '@elaraai/e3-api-client';
import { actor, exitError, formatError, parseRepoLocation, type RepoLocation } from '../utils.js';
import { resolveDatasetPath } from '../path-resolver.js';
import { fileTransferSource } from '../file-transfer-source.js';
import { createProgress } from '../progress.js';
import { commitText, hashDelivery, intakeReporter } from '../intake.js';
import { commandBudget, refuseRemoteBudget, type BudgetFlags } from './budget.js';

/** CLI options for `e3 load`. */
export interface LoadCommandOptions extends BudgetFlags {
  workspace?: string;
  fromFile?: string;
  hash?: string;
  wait?: boolean;
  force?: boolean;
  verbose?: boolean;
  json?: boolean;
}

/** Parses `<record>.<source>` into its record and source names. */
export function parseLoadSpec(spec: string): { record: string; source: string } {
  const parts = spec.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid load target '${spec}'. Expected <record>.<source> (e.g. orders.erp)`);
  }
  const [record, source] = parts as [string, string];
  if (!COMPOSITE_SOURCE_NAME.test(source)) {
    throw new Error(`Invalid composite source name '${source}' in '${spec}'`);
  }
  return { record, source };
}

async function readStdinUtf8(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

/** Parses text delivery input (`.east`, `.json`, `.csv`, or `-` stdin) into BEAST2 bytes. */
export function parseDeliveryText(ext: string, raw: Buffer, deliveryType: EastTypeValue): Uint8Array {
  let value: unknown;
  switch (ext) {
    case '.east': {
      const parsed = parseFor(deliveryType)(raw.toString('utf-8'));
      if (!parsed.success) throw new Error(`Failed to parse .east delivery: ${parsed.error}`);
      value = parsed.value;
      break;
    }
    case '.json': {
      const jsonVal: unknown = JSON.parse(raw.toString('utf-8'));
      value = fromJSONFor(deliveryType)(jsonVal);
      break;
    }
    case '.csv': {
      if (deliveryType.type !== 'Array') {
        throw new Error('CSV delivery requires a source whose deliveryType is an Array of Struct');
      }
      const elem = deliveryType.value as EastTypeValue;
      if (elem.type !== 'Struct') {
        throw new Error('CSV delivery requires a source whose deliveryType is an Array of Struct');
      }
      value = decodeCsvFor(elem as StructTypeValue)(raw);
      break;
    }
    case '-': {
      const text = raw.toString('utf-8').trim();
      const eastParsed = parseFor(deliveryType)(text);
      if (eastParsed.success) {
        value = eastParsed.value;
      } else {
        try {
          const jsonVal: unknown = JSON.parse(text);
          value = fromJSONFor(deliveryType)(jsonVal);
        } catch (jsonErr) {
          const jsonMsg = jsonErr instanceof Error ? jsonErr.message : String(jsonErr);
          throw new Error(`Failed to parse stdin delivery as East (${eastParsed.error}) or JSON (${jsonMsg})`);
        }
      }
      break;
    }
    default:
      throw new Error(`Unsupported delivery extension '${ext}'. Use .beast2, .east, .json, .csv, -, @<dataset>, --from-file, or --hash`);
  }
  return encodeDatasetBlob(deliveryType, value);
}

async function resolveRemoteManualSource(
  location: Extract<RepoLocation, { type: 'remote' }>,
  ws: string,
  record: string,
  source: string,
): Promise<{ deliveryType: EastTypeValue; address: string }> {
  const sig = await workspaceRecordDescribe(location.baseUrl, location.repo, ws, record, { token: location.token });
  const src = sig.sources.find((s) => s.name === source);
  if (src === undefined) {
    throw new Error(`Record '${record}' does not declare source '${source}'`);
  }
  if (!src.external) {
    throw new Error(`Source '${source}' of record '${record}' is a solution mutation source, not an external load source`);
  }
  if (src.feed.type === 'some') {
    throw new Error(`Source '${source}' of record '${record}' is fed by the dataflow — run 'e3 dataflow run' instead of manual 'e3 load'`);
  }
  if (src.deliveryType.type === 'none') {
    throw new Error(`Server did not report deliveryType for '${record}.${source}' — upgrade the server`);
  }
  return {
    deliveryType: src.deliveryType.value,
    address: `.records.${record}.${source}`,
  };
}

/** Resolves an `@<dataset>` reference (`@name`, `@ws.name`, or `@.<storage.path>`) to its dataset content hash. */
export async function resolveDatasetHashRef(
  location: RepoLocation,
  ws: string,
  atSpec: string,
): Promise<string> {
  const raw = atSpec.slice(1);
  if (raw.length === 0) {
    throw new Error("Invalid dataset reference '@'. Expected @<name>, @<ws>.<name>, or @.<storage.path>");
  }
  let targetWs: string;
  let targetPath: TreePath;
  let label: string;
  if (raw.startsWith('.')) {
    const parsed = parseDatasetPath(`${ws}${raw}`);
    if (parsed.path.length === 0) {
      throw new Error(`Invalid dataset reference '${atSpec}'`);
    }
    targetWs = parsed.ws;
    targetPath = parsed.path;
    label = `${ws}${raw}`;
  } else {
    const pathSpec = raw.includes('.') ? raw : `${ws}.${raw}`;
    const resolved = await resolveDatasetPath(location, pathSpec);
    targetWs = resolved.ws;
    targetPath = resolved.path;
    label = pathSpec;
  }
  if (location.type === 'local') {
    const { refType, hash } = await workspaceGetDatasetHash(new LocalStorage(), location.path, targetWs, targetPath);
    if (refType !== 'value' || hash === null) {
      throw new Error(`Dataset '${label}' is ${refType} — cannot use as a load delivery`);
    }
    return hash;
  }
  const status = await datasetGetStatusRemote(location.baseUrl, location.repo, targetWs, targetPath, { token: location.token });
  if (status.refType !== 'value' || status.hash.type === 'none') {
    throw new Error(`Dataset '${label}' is ${status.refType} — cannot use as a load delivery`);
  }
  return status.hash.value;
}

function stateToJson(id: string, state: RecordLoadState): Record<string, unknown> {
  switch (state.type) {
    case 'queued':
      return { id, state: 'queued' };
    case 'running':
      return { id, state: 'running' };
    case 'committed':
      return {
        id,
        state: 'committed',
        commitHash: state.value.commitHash,
        stateHash: state.value.stateHash,
        cached: state.value.cached,
      };
    case 'noop':
      return {
        id,
        state: 'noop',
        ...(state.value.commitHash.type === 'some' ? { commitHash: state.value.commitHash.value } : {}),
        stateHash: state.value.stateHash,
        cached: state.value.cached,
      };
    case 'invalid':
      return { id, state: 'invalid', message: state.value.message };
    case 'failed':
      return { id, state: 'failed', exitCode: Number(state.value.exitCode), stderr: state.value.stderr };
    case 'conflict':
      return {
        id,
        state: 'conflict',
        attempts: Number(state.value.attempts),
        ...(state.value.detail.type === 'some' ? { detail: state.value.detail.value } : {}),
      };
    case 'cancelled':
      return {
        id,
        state: 'cancelled',
        ...(state.value.by.type === 'some' ? { by: state.value.by.value } : {}),
      };
    case 'lost':
      return { id, state: 'lost', message: state.value.message };
  }
}

function renderLoadAnswer(id: string, state: RecordLoadState, asJson: boolean, exitCodeOnCancel = 1): void {
  if (asJson) {
    console.log(JSON.stringify(stateToJson(id, state), null, 2));
    if (state.type === 'cancelled') {
      process.exit(exitCodeOnCancel);
    }
    if (
      state.type === 'failed'
      || state.type === 'invalid'
      || state.type === 'conflict'
      || state.type === 'lost'
    ) {
      process.exit(1);
    }
    return;
  }

  switch (state.type) {
    case 'queued':
      console.log(`Queued ${id}`);
      return;
    case 'running':
      console.log(`Running ${id}`);
      return;
    case 'committed':
      console.log(`Committed ${state.value.commitHash}${state.value.cached ? ' (cached)' : ''}`);
      return;
    case 'noop':
      console.log(`No-op (unchanged${state.value.cached ? ', cached' : ''})`);
      return;
    case 'invalid':
      exitError(`Load invalid: ${state.value.message}`);
      return;
    case 'failed': {
      const stderr = state.value.stderr;
      if (stderr.trim()) {
        process.stderr.write(stderr);
        if (!stderr.endsWith('\n')) process.stderr.write('\n');
      }
      exitError(`Load failed (exit code ${String(state.value.exitCode)})`);
      return;
    }
    case 'conflict': {
      const detail = state.value.detail.type === 'some' ? `: ${state.value.detail.value}` : '';
      exitError(`Load conflicted after ${String(state.value.attempts)} attempts${detail}`);
      return;
    }
    case 'cancelled':
      console.error(`Error: Load ${id} cancelled`);
      process.exit(exitCodeOnCancel);
      return;
    case 'lost':
      exitError(`Load ${id} lost: ${state.value.message}`);
      return;
  }
}

async function resolveDeliveryLocal(
  storage: LocalStorage,
  repoPath: string,
  ws: string,
  record: string,
  source: string,
  fileArg: string | undefined,
  options: LoadCommandOptions,
  budget: Budget,
  signal: AbortSignal,
): Promise<{ deliveryHash: string; deliveryBytes?: bigint }> {
  if (options.hash !== undefined) {
    checkHash('object hash', options.hash);
    return { deliveryHash: options.hash };
  }
  if (fileArg !== undefined && fileArg.startsWith('@')) {
    const hash = await resolveDatasetHashRef({ type: 'local', path: repoPath }, ws, fileArg);
    return { deliveryHash: hash };
  }

  const { deliveryType, address } = await resolveManualSourceDeliveryType(storage, repoPath, ws, record, source);
  const runner = new LocalTaskRunner(repoPath, budget);
  const beast2Path = options.fromFile ?? (fileArg !== undefined && extname(fileArg).toLowerCase() === '.beast2' ? fileArg : undefined);

  if (beast2Path !== undefined) {
    const { size } = await stat(beast2Path);
    if (BigInt(size) > MAX_LOAD_BYTES) {
      throw new Error(`Delivery '${beast2Path}' (${size} bytes) exceeds maximum load size ${MAX_LOAD_BYTES} bytes`);
    }
    readDatasetFileHeader(beast2Path, `manual load '${address}'`, deliveryType);
    const intake = options.json ? null : intakeReporter(createProgress());
    const sources = { count: 1, bytes: size };
    try {
      const result = await withRunningWork(storage, repoPath, async () => {
        signal.throwIfAborted();
        const adopted = await objectAdoptFile(storage, repoPath, beast2Path, {
          declared: { subject: `manual load '${address}'`, type: deliveryType },
          runner,
          ...(intake !== null ? { onProgress: (p) => intake.report({ path: `${record}.${source}`, file: beast2Path, sources, ...p }) } : {}),
          link: false,
        });
        await touchReachable(storage, repoPath, [adopted.hash]);
        return adopted;
      });
      intake?.report({
        path: `${record}.${source}`,
        file: beast2Path,
        sources,
        phase: 'done',
        bytes: result.size,
        total: result.size,
        taken: result.taken,
        ...(result.runners !== undefined && { runners: result.runners }),
        ...(result.fallback !== undefined && { fallback: result.fallback }),
      });
      return { deliveryHash: result.hash, deliveryBytes: BigInt(result.size) };
    } catch (err) {
      intake?.fail();
      throw err;
    }
  }

  const raw = fileArg === '-'
    ? Buffer.from(await readStdinUtf8(), 'utf-8')
    : await readFile(fileArg!);
  const ext = fileArg === '-' ? '-' : extname(fileArg!).toLowerCase();
  const blob = parseDeliveryText(ext, raw, deliveryType);
  if (BigInt(blob.byteLength) > MAX_LOAD_BYTES) {
    throw new Error(`Encoded delivery (${blob.byteLength} bytes) exceeds maximum load size ${MAX_LOAD_BYTES} bytes`);
  }
  const deliveryHash = await withRunningWork(storage, repoPath, async () => {
    signal.throwIfAborted();
    const hash = await storeDatasetBytes(storage, repoPath, blob);
    await touchReachable(storage, repoPath, [hash]);
    return hash;
  });
  return { deliveryHash, deliveryBytes: BigInt(blob.byteLength) };
}

async function resolveDeliveryRemote(
  location: Extract<RepoLocation, { type: 'remote' }>,
  ws: string,
  record: string,
  source: string,
  fileArg: string | undefined,
  options: LoadCommandOptions,
  signal: AbortSignal,
): Promise<{ deliveryHash: string; deliveryBytes?: bigint }> {
  if (options.hash !== undefined) {
    checkHash('object hash', options.hash);
    return { deliveryHash: options.hash };
  }
  if (fileArg !== undefined && fileArg.startsWith('@')) {
    const hash = await resolveDatasetHashRef(location, ws, fileArg);
    return { deliveryHash: hash };
  }

  const { deliveryType, address } = await resolveRemoteManualSource(location, ws, record, source);
  const beast2Path = options.fromFile ?? (fileArg !== undefined && extname(fileArg).toLowerCase() === '.beast2' ? fileArg : undefined);

  if (beast2Path !== undefined) {
    const { size } = await stat(beast2Path);
    if (BigInt(size) > MAX_LOAD_BYTES) {
      throw new Error(`Delivery '${beast2Path}' (${size} bytes) exceeds maximum load size ${MAX_LOAD_BYTES} bytes`);
    }
    readDatasetFileHeader(beast2Path, `manual load '${address}'`, deliveryType);
    const step = options.json ? null : createProgress().step(`uploading ${record}.${source} from ${beast2Path}`);
    try {
      signal.throwIfAborted();
      const hash = step !== null
        ? await hashDelivery(beast2Path, size, `${record}.${source}`, step)
        : await sha256File(beast2Path);
      signal.throwIfAborted();
      step?.update(`uploading ${record}.${source} from ${beast2Path}`);
      const uploaded = await recordLoadUploadStream(
        location.baseUrl,
        location.repo,
        ws,
        record,
        source,
        fileTransferSource(beast2Path, size, hash),
        { token: location.token, signal },
        step !== null
          ? { onCommitProgress: (progress) => step.update(`uploaded ${record}.${source}, and ${commitText(progress)}`) }
          : {},
      );
      step?.done(`uploaded ${record}.${source}`);
      return { deliveryHash: uploaded.hash, deliveryBytes: uploaded.size };
    } catch (err) {
      step?.fail();
      throw err;
    }
  }

  const raw = fileArg === '-'
    ? Buffer.from(await readStdinUtf8(), 'utf-8')
    : await readFile(fileArg!);
  const ext = fileArg === '-' ? '-' : extname(fileArg!).toLowerCase();
  const blob = parseDeliveryText(ext, raw, deliveryType);
  if (BigInt(blob.byteLength) > MAX_LOAD_BYTES) {
    throw new Error(`Encoded delivery (${blob.byteLength} bytes) exceeds maximum load size ${MAX_LOAD_BYTES} bytes`);
  }
  const uploaded = await recordLoadUpload(
    location.baseUrl,
    location.repo,
    ws,
    record,
    source,
    blob,
    { token: location.token, signal },
  );
  return { deliveryHash: uploaded.hash, deliveryBytes: uploaded.size };
}

/** `e3 load` entry point. */
export async function loadCommand(
  repoArg: string,
  spec: string,
  fileArg: string | undefined,
  options: LoadCommandOptions = {},
): Promise<void> {
  const ctrl = new AbortController();
  let interrupted = false;
  let cancelActiveLocal: (() => void) | undefined;
  const onSigInt = (): void => {
    interrupted = true;
    ctrl.abort(new Error('Interrupted'));
    cancelActiveLocal?.();
  };
  process.once('SIGINT', onSigInt);
  try {
    if (!options.workspace) {
      exitError('e3 load requires --workspace (records hold live workspace state)');
    }
    const sourcesProvided = Number(fileArg !== undefined) + Number(options.fromFile !== undefined) + Number(options.hash !== undefined);
    if (sourcesProvided === 0) {
      exitError('Provide a delivery file (or - / @<dataset>), --from-file <path>, or --hash <sha256>');
    }
    if (sourcesProvided > 1) {
      exitError('Specify only one of <file>, --from-file, or --hash');
    }

    const { record, source } = parseLoadSpec(spec);
    const location = await parseRepoLocation(repoArg);
    const ws = options.workspace;
    const wait = options.wait !== false;
    const asJson = options.json === true;

    if (location.type === 'local') {
      if (!wait) {
        exitError('--no-wait is only supported for remote repositories (a local repository has no background load worker)');
      }
      const storage = new LocalStorage();
      const budget = commandBudget(options);
      const { deliveryHash, deliveryBytes } = await resolveDeliveryLocal(
        storage, location.path, ws, record, source, fileArg, options, budget, ctrl.signal,
      );

      const job = await recordLoadSubmit(storage, location.path, ws, record, source, deliveryHash, {
        actor: actor(),
        ...(deliveryBytes !== undefined ? { deliveryBytes } : {}),
        force: options.force === true,
        verbose: options.verbose === true,
      });

      const runner = new LocalTaskRunner(location.path, budget);
      const dispatch = new InProcessRecordLoadDispatch({
        storage,
        getRepoPath: () => location.path,
        getRunner: () => runner,
        stopAfterJobId: job.id,
        ...(options.verbose === true ? { onStderr: (chunk: string) => { process.stderr.write(chunk); } } : {}),
      });

      cancelActiveLocal = () => {
        void storage.loads.requestCancel(location.path, ws, job.id, { by: some(actor()), at: new Date() })
          .then(() => dispatch.cancel(location.path, ws, job.id))
          .catch(() => {});
      };
      if (interrupted) cancelActiveLocal();
      try {
        let current = await dispatch.execute(location.path, ws, record, source, job.id, { waitMs: 60_000, signal: ctrl.signal });
        while (current === null || !loadIsTerminal(current.state)) {
          current = await dispatch.wait(location.path, ws, job.id, { waitMs: 5_000 })
            ?? await storage.loads.get(location.path, ws, job.id);
          if (current === null) exitError(`Load ${job.id} disappeared before completing`);
        }
        renderLoadAnswer(current.id, current.state, asJson, interrupted ? 130 : 1);
      } catch (err) {
        // The queue could not be read, and the command says so: the load it
        // sent is not left to run when it can be
        await storage.loads.requestCancel(location.path, ws, job.id, { by: some(actor()), at: new Date() }).catch(() => null);
        throw err;
      } finally {
        cancelActiveLocal = undefined;
        void dispatch.close();
      }
      return;
    }

    refuseRemoteBudget(options);
    const { deliveryHash } = await resolveDeliveryRemote(location, ws, record, source, fileArg, options, ctrl.signal);
    const req = {
      deliveryHash,
      actor: some(actor()),
      force: options.force === true,
      verbose: options.verbose === true,
    };

    if (!wait) {
      const answer = await workspaceRecordLoadStart(
        location.baseUrl, location.repo, ws, record, source, req, { token: location.token, signal: ctrl.signal }, { waitMs: 0 },
      );
      renderLoadAnswer(answer.id, answer.state, asJson);
      return;
    }

    const answer = await workspaceRecordLoad(
      location.baseUrl,
      location.repo,
      ws,
      record,
      source,
      req,
      { token: location.token, signal: ctrl.signal },
    );
    renderLoadAnswer(answer.id, answer.state, asJson, interrupted ? 130 : 1);
  } catch (err) {
    if (interrupted) {
      if (options.json === true) {
        console.log(JSON.stringify({ state: 'cancelled' }, null, 2));
      } else {
        console.error('Error: Load cancelled');
      }
      process.exit(130);
    }
    exitError(formatError(err));
  } finally {
    process.off('SIGINT', onSigInt);
  }
}

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DateTimeType, equalFor } from '@elaraai/east';
import { isProcessAlive, readReplacedFile, type DetachedSpec, type StorageBackend } from '@elaraai/e3-core';
import { ExecutionOwnerType, type ExecutionOwner } from '@elaraai/e3-types';
import type { OpenRackRunnerOptions, RackEnvironmentEvent, RackPlacementEvent, RackPolicy, RackRunnerHandle } from '@elaraai/e3-rack';
// The protocol's entry alone, which loads no hub, route or TLS
import { PLACEMENT_RECORD_DIR, PLACEMENT_RECORD_MAX_BYTES, decodePlacementRecord, leaseReserve, placementRecordFile, ranLocally,
  type RackPlacementRecord } from '@elaraai/e3-rack/protocol';
import { formatSize } from '../format.js';

/** Rack flags shared by dataflow run and watch, and by run and call, which take `--rack` alone. */
export interface RackFlags {
  /** Enables or disables rack routing for this invocation. */
  rack?: boolean;
  /** Disables capacity spill; infrastructure fallback remains available. */
  rackOnly?: boolean;
}

/** Rejects rack flags on remote repository URLs before resolving credentials. */
export function refuseRemoteRack(repo: string, flags: RackFlags): void {
  if (/^https?:\/\//.test(repo) && (flags.rack !== undefined || flags.rackOnly)) {
    throw new Error('rack delegation applies to local repositories — a server decides where its own work runs');
  }
  if (flags.rackOnly && flags.rack === false) throw new Error('--rack-only and --no-rack cannot be combined');
}

/**
 * Whether the invocation asks for a rack itself, with `--rack` or
 * `--rack-only`, whatever the repository's policy says.
 *
 * @param flags - The invocation's rack flags
 * @returns True when it names one of them
 */
export function rackAsked(flags: RackFlags): boolean {
  return flags.rack === true || flags.rackOnly === true;
}

/** Resolves the invocation override, then the repository's enabled policy. */
export async function rackEnabled(repo: string, flags: RackFlags): Promise<boolean> {
  if (flags.rackOnly) return true;
  if (flags.rack !== undefined) return flags.rack;
  try {
    // The rack package is loaded only once a policy may enable it.
    const { loadPolicy } = await import('@elaraai/e3-rack');
    return (await loadPolicy(repo)).enabled;
  } catch (error) {
    console.warn(`Rack policy: ${error instanceof Error ? error.message : String(error)}; running locally`);
    return false;
  }
}

/**
 * Opens a run's rack attachment, loading the rack package for it: a command
 * that runs nothing on a rack never loads the hub, its routes or its TLS.
 */
export async function openRack(options: OpenRackRunnerOptions): Promise<RackRunnerHandle> {
  const { openRackRunner } = await import('@elaraai/e3-rack');
  return openRackRunner(options);
}

/** A time as a placement line says it: `0.4 s` under ten seconds, `90 s` past. */
function seconds(ms: number): string {
  const s = ms / 1000;
  return s < 10 ? `${Math.round(s * 10) / 10} s` : `${Math.round(s)} s`;
}

/**
 * The line a run prints for a placement event, when it prints one:
 * - `[RACK] train → rack-a (cap 16 GB)` when a rack claims a task (split
 *   progress already describes its units);
 * - `[RACK] score outgrew its 3 GB cap on rack-a: runs again under 4.5 GB`
 *   for a unit its rack stopped at its cap, and `[RACK] train failed:
 *   memory-limit-exceeded (cap 16 GB); raise --memory-limit or --size` for a
 *   whole task, which e3 does not run again;
 * - `[RACK] score stopped on rack-a at 2 GB, its host short of memory: runs
 *   again reserving 2 GB` for a unit its rack stopped to keep its host from
 *   running out;
 * - `[RACK] train input transfer retried (2 of 5): connection reset`;
 * - `[RACK] train waiting: needs 1 core and 4 GB, rack-a has 0 cores and 1 GB
 *   free` for work queued with no rack having room for it, a task's or a
 *   unit's alike, once: what it reserves, which is what a rack waits to have
 *   free (its cap is what it may grow to), and a GPU when it asks for one;
 * - `[LOCAL] train (input-transfer-failed: connection reset)` for a rack's
 *   work that this machine runs after all, with the rack's reason when its
 *   result gave one, a task's or a unit's alike;
 * - `[LOCAL] score (memory-limit-exceeded: needs 3 GB, limit 2 GB)` for a
 *   piece whose cap would pass its rule's memory limit;
 * - `[LOCAL] scan (fetch-bound: 903 MB ≈ 90 s to fetch, ran 19 s)` for a
 *   task or a unit whose inputs the racks do not hold would take longer to
 *   fetch over their link than it last ran, a unit's too; `≈ 7 s to fetch at
 *   an assumed 1 Gbit/s` while the hub has not measured the link;
 * - `[LOCAL] fit (environment:native-package:fastfit)` for a task whose
 *   environment cannot go to a rack, and `[LOCAL] fit
 *   (no-rack-for-environment:py)` where no rack composes environments.
 *
 * A command that names one piece of work and asks for a rack for it (`e3 run
 * --rack`, `e3 call --rack`) is told every reason its work runs here
 * (`everyReason`): `[LOCAL] fn:read_config (host-coupled:fs_read_file)` too.
 *
 * @param event - The event
 * @param everyReason - Whether every reason work runs here is printed, not
 *   only those of a rack's work that ran here after all
 * @returns The line, or undefined for an event a run does not print
 */
export function rackPlacementLine(event: RackPlacementEvent, everyReason = false): string | undefined {
  if (event.kind === 'retried') return `  [RACK] ${event.taskName} ${event.retry.transfer} transfer retried (${event.retry.attempt} of ${event.retry.of}): ${event.retry.cause}`;
  if (event.kind === 'waiting') {
    const cores = (n: number) => `${n} ${n === 1 ? 'core' : 'cores'}`;
    const gpus = (n: number) => `${n} ${n === 1 ? 'GPU' : 'GPUs'}`;
    const needs = `${cores(event.needs.cores)}${event.needs.gpu ? `, a GPU` : ''} and ${formatSize(leaseReserve(event.needs))}`;
    const free = event.free === undefined ? 'no free slot'
      : `${cores(event.free.cores)}${event.needs.gpu ? `, ${gpus(event.free.gpus)}` : ''} and ${formatSize(event.free.memoryBytes)} free`;
    return `  [RACK] ${event.taskName} waiting: needs ${needs}, ${event.rackLabel} has ${free}`;
  }
  if (event.kind === 'stopped') {
    return `  [RACK] ${event.taskName} stopped on ${event.rackLabel} at ${formatSize(event.peakBytes)}, its host short of memory: runs again reserving ${formatSize(event.againBytes)}`;
  }
  if (event.kind === 'outgrew') {
    return event.againBytes !== undefined
      ? `  [RACK] ${event.taskName} outgrew its ${formatSize(event.capBytes)} cap on ${event.rackLabel}: runs again under ${formatSize(event.againBytes)}`
      : `  [RACK] ${event.taskName} failed: memory-limit-exceeded (cap ${formatSize(event.capBytes)}); raise --memory-limit or --size`;
  }
  if (event.where === 'rack') {
    return event.role === 'unit' ? undefined : `  [RACK] ${event.taskName} → ${event.rackLabel}${event.needs === undefined ? '' : ` (cap ${formatSize(event.needs.memoryBytes)})`}`;
  }
  if (event.detail?.code === 'memory-limit-exceeded' && event.detail.needsBytes !== undefined && event.detail.limitBytes !== undefined) {
    return `  [LOCAL] ${event.taskName} (memory-limit-exceeded: needs ${formatSize(event.detail.needsBytes)}, limit ${formatSize(event.detail.limitBytes)})`;
  }
  if (event.fetch !== undefined) {
    const { bytes, fetchMs, ranMs, measured } = event.fetch;
    return `  [LOCAL] ${event.taskName} (${event.reason}: ${formatSize(bytes)} ≈ ${seconds(fetchMs)} to fetch${measured ? '' : ' at an assumed 1 Gbit/s'}, ran ${seconds(ranMs)})`;
  }
  if (event.detail !== undefined) return `  [LOCAL] ${event.taskName} (${event.reason.replace(/^fallback:/, '')})`;
  if (event.role === 'unit') return undefined;
  // A rack's work that ran here after all, by the rule a run's summary counts by
  return everyReason || ranLocally(event) ? `  [LOCAL] ${event.taskName} (${event.reason})` : undefined;
}

/**
 * What a command that names one piece of work says of where it runs, once it
 * asked for a rack for it: each placement's line, every reason it runs here
 * among them ({@link rackPlacementLine}).
 *
 * @param print - Where a line goes: a run's progress, or, for a call whose
 *   value goes to stdout, the terminal's stderr
 * @returns The placement sink
 */
export function commandPlacement(print: (line: string) => void): (event: RackPlacementEvent) => void {
  return (event) => {
    const line = rackPlacementLine(event, true);
    if (line !== undefined) print(line);
  };
}

/**
 * Opens the rack session of a command that names one piece of work and asks
 * for a rack for it (`e3 run --rack`, `e3 call --rack`): its work is a rack's
 * whatever the repository's policy selects, and every line of where it runs,
 * and of an environment built for it, goes where the command prints.
 *
 * @param options - The repository, what the rack's activity view names the
 *   work by, the session's label, the command's budget, whether the work is
 *   kept for a rack, the signal that ends its wait and its lease, the policy
 *   when the command has read it already, and where a line goes: a run's
 *   progress, or, for a call whose value goes to stdout, the terminal's stderr
 * @returns The session's handle
 * @throws The signal's reason, when it stopped the session's opening: the
 *   command's work then runs nowhere, and is not said to run here
 */
export async function openCommandRack(
  options: Pick<OpenRackRunnerOptions, 'repoPath' | 'workspace' | 'storage' | 'label' | 'budget' | 'rackOnly' | 'signal' | 'policy'> & { print: (line: string) => void },
): Promise<RackRunnerHandle> {
  const { print, ...session } = options;
  const rack = await openRack({ ...session, selected: true, onPlacement: commandPlacement(print), onEnvironment: (event) => print(rackEnvironmentLine(event)), log: print });
  if (rack.unattached !== undefined) options.signal?.throwIfAborted();
  return rack;
}

/** Where `e3 call --rack` takes a call, read before anything of it runs. */
export type RackCallPlan =
  /** To a rack, under the policy its session is opened with, and with the
   *  time a rule that names it gives it, when one does */
  | { readonly kind: 'rack'; readonly policy: RackPolicy; readonly timeoutMs: number | null }
  /** Here, as the line says, with the time a rule gives it, when one does */
  | { readonly kind: 'here'; readonly line: string; readonly timeoutMs: number | null };

/**
 * Where a call kept for a rack (`e3 call --rack`) goes, read from the
 * repository's rack policy before anything of the call runs or any rack
 * session is opened: a call no rack may run (a program that reaches the host,
 * a custom runner, an environment no rack installs) runs here at once,
 * saying why, and starts no hub and waits for no rack. A rule that names the
 * call (`fn:<name>`) gives it its time, which the drafts it lays here and its
 * function share, wherever it runs.
 *
 * @param repoPath - The repository
 * @param storage - Its storage, which holds the environment the call declares
 * @param name - The function's name, or its IR file's
 * @param spec - The call: its program, runner and environment are judged
 * @returns Where it goes, and its rule's time
 * @example
 * const plan = await planRackCall(repoPath, storage, 'score', spec);
 * if (plan.kind === 'here') console.error(plan.line);
 */
export async function planRackCall(repoPath: string, storage: StorageBackend, name: string, spec: DetachedSpec): Promise<RackCallPlan> {
  const taskName = `fn:${name}`;
  const here = (reason: string, timeoutMs: number | null = null): RackCallPlan =>
    ({ kind: 'here', line: rackPlacementLine({ kind: 'placed', taskName, role: 'call', where: 'local', reason }, true)!, timeoutMs });
  const { EligibilityEvaluator, loadPolicy, rackCallTimeoutMs } = await import('@elaraai/e3-rack');
  let policy: RackPolicy;
  try {
    policy = await loadPolicy(repoPath);
  } catch (error) {
    // A policy that does not read opens no session, as a session's opening says
    return here(`no-rack-session: ${error instanceof Error ? error.message : String(error)}`);
  }
  const timeoutMs = rackCallTimeoutMs(policy, name);
  const verdict = await new EligibilityEvaluator(policy, { selected: true })
    .evaluateCall({ repo: repoPath, spec, options: { storage, functionName: name }, settings: {} }, storage);
  return verdict.eligible ? { kind: 'rack', policy, timeoutMs } : here(verdict.reason, timeoutMs);
}

/**
 * What a command that names one piece of work says when it opened no rack
 * session, whose work then ran here without a placement of its own: nothing
 * of work that did not run, as a run the cache answered did not.
 *
 * @param rack - The command's rack handle: why its session was not opened,
 *   when it was not
 * @param name - The work's name: a task's, or a call's `fn:<name>`
 * @param ran - Whether the work ran
 * @returns The line, or undefined when there is none to print
 * @example
 * const line = unattachedLine(rack, 'train', !result.cached);
 * if (line !== undefined) console.log(line);
 */
export function unattachedLine(rack: Pick<RackRunnerHandle, 'unattached'>, name: string, ran: boolean): string | undefined {
  return rack.unattached !== undefined && ran ? `  [LOCAL] ${name} (no-rack-session: ${rack.unattached})` : undefined;
}

/**
 * The line a run prints when an environment's layers are built for a rack:
 * - `[ENV] 3f9a2b1c0d4e for x86_64-manylinux_2_28: building`, when the
 *   repository keeps none for the platform yet;
 * - `[ENV] 3f9a2b1c0d4e built in 48 s: 4 layers, 2.1 GB (1 new)`, once it does;
 * - `[ENV] 3f9a2b1c0d4e for x86_64-manylinux_2_28 over py-datascience: building`
 *   and `[ENV] 3f9a2b1c0d4e built in 41 s: 2 layers, 6.2 MB (2 new), 31
 *   distributions from the tier`, for one built over the tier image its rack
 *   boots it over, without what that image holds.
 *
 * A run whose repository keeps the layers already prints neither.
 *
 * @param event - The event
 * @returns The line
 */
export function rackEnvironmentLine(event: RackEnvironmentEvent): string {
  const name = event.envHash.slice(0, 12);
  if (event.kind === 'building') return `  [ENV] ${name} for ${event.platform}${event.over === undefined ? '' : ` over ${event.over}`}: building`;
  const fromTier = event.fromTier === undefined ? '' : `, ${event.fromTier} ${event.fromTier === 1 ? 'distribution' : 'distributions'} from the tier`;
  return `  [ENV] ${name} built in ${Math.round(event.ms / 1000)} s: ${event.layers} ${event.layers === 1 ? 'layer' : 'layers'}, ${formatSize(event.bytes)} (${event.fresh} new)${fromTier}`;
}

/** Prints an environment event's line. */
export function printRackEnvironment(event: RackEnvironmentEvent): void {
  console.log(rackEnvironmentLine(event));
}

/** Prints a placement event's line, when a run prints one for it. */
export function printRackPlacement(event: RackPlacementEvent): void {
  const line = rackPlacementLine(event);
  if (line !== undefined) console.log(line);
}

/**
 * How long the answer to whether a placement record's writer lives stands,
 * in ms, while the record is the same one: a reader that reads every second
 * asks it at most this often, and on each new record (on macOS each ask starts
 * `ps` and `sysctl`). A writer killed since is taken as gone at most this much
 * later.
 */
export const PLACEMENT_WRITER_CHECK_MS = 2_000;

/** Whether two writers are the same process. */
const sameWriter = equalFor(ExecutionOwnerType);
/** Whether two records were written at the same instant. */
const sameInstant = equalFor(DateTimeType);

/** The last answer for each record file: of which writer and record, when it was asked, and what it was. */
const writerChecks = new Map<string, { owner: ExecutionOwner; at: Date; checkedAt: number; alive: boolean }>();

/** How {@link readRackPlacement} asks whether a writer lives, the time, and the most it reads; e3-core's, the clock's and {@link PLACEMENT_RECORD_MAX_BYTES} unless given. */
export interface ReadRackPlacementOptions {
  /** Whether the process of that pid, start time and boot id lives */
  readonly alive?: (pid: number, pidStartTime: number, bootId: string) => Promise<boolean>;
  /** A clock in ms that only moves forward, by which an answer's age is told; the process's monotonic clock unless given */
  readonly now?: () => number;
  /** The most bytes a record is read at; {@link PLACEMENT_RECORD_MAX_BYTES} unless given */
  readonly maxBytes?: number;
}

/**
 * Where a local repository's latest rack run of a workspace placed its work:
 * the placement record that run keeps in `rack/placement/<workspace>.beast2`,
 * which e3-ui reads to say where each task runs.
 *
 * @remarks
 * A record is the run's while its writer lives, or once it says it is final;
 * one that is not final whose writer has exited is no record: that run was
 * killed before it could say how it ended. Whether the writer lives is asked
 * once for each record it writes, and again once
 * {@link PLACEMENT_WRITER_CHECK_MS} has passed. Which run a record is of is
 * the reader's to match (`runId`). The file is read as e3-core reads every
 * file it replaces, in its turn ({@link readReplacedFile}), unless it is
 * larger than any record ({@link PLACEMENT_RECORD_MAX_BYTES}); nothing is
 * written.
 *
 * @param repoPath - The local repository
 * @param workspace - The workspace
 * @param options - How a writer's life is asked, the time, and the most bytes read; for tests
 * @returns The record, or null when there is none, the file cannot be read
 *   (a directory at its path, say) or does not read as a record, it is larger
 *   than any record, or its writer died before its final write; never throws
 * @example
 * const record = await readRackPlacement(repoPath, 'main');
 * if (record !== null && record.runId === state.runId) draw(record);
 */
export async function readRackPlacement(repoPath: string, workspace: string, options: ReadRackPlacementOptions = {}): Promise<RackPlacementRecord | null> {
  const file = join(repoPath, ...PLACEMENT_RECORD_DIR, placementRecordFile(workspace));
  try {
    if ((await stat(file)).size > (options.maxBytes ?? PLACEMENT_RECORD_MAX_BYTES)) return null;
    const record = decodePlacementRecord(await readReplacedFile(file));
    if (record === null || record.final) return record;
    const now = (options.now ?? (() => performance.now()))();
    const held = writerChecks.get(file);
    let alive: boolean;
    if (held !== undefined && sameWriter(held.owner, record.owner) && sameInstant(held.at, record.at) && now - held.checkedAt < PLACEMENT_WRITER_CHECK_MS) {
      alive = held.alive;
    } else {
      const { pid, pidStartTime, bootId } = record.owner;
      alive = await (options.alive ?? isProcessAlive)(Number(pid), Number(pidStartTime), bootId);
      writerChecks.set(file, { owner: record.owner, at: record.at, checkedAt: now, alive });
    }
    return alive ? record : null;
  } catch {
    // No file (ENOENT), or one that cannot be read: no record
    return null;
  }
}

/** Prints what the run's rack work came to, when any went to a rack or came back from one. */
export async function printRackSummary(rack: RackRunnerHandle): Promise<void> {
  const { describeRackSummary } = await import('@elaraai/e3-rack');
  const line = describeRackSummary(rack.takeSummary());
  if (line !== undefined) console.log(line);
}

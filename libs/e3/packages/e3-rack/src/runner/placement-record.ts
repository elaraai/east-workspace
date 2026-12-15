/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A rack run's placement record, kept as the run goes: the board that folds
 * its placement events into one entry per task, and the recorder that writes
 * it to the repository's `rack/placement/<workspace>.beast2` for the terminal
 * UI to read.
 */

import { readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { none, some, variant } from '@elaraai/east';
import { atomicWriteFile, processOwner } from '@elaraai/e3-core';
import type { ExecutionOwner } from '@elaraai/e3-types';
import type { CapacitySnapshot } from '../protocol/control.js';
import { ranLocally, type RackPlacementEvent } from '../protocol/placement.js';
import { PLACEMENT_RECORD_DIR, encodePlacementRecord, placementRecordFile, type RackPlacementRecord, type RackPlacementTask } from '../protocol/placement-record.js';
import { leaseReserve } from '../protocol/task-envelope.js';
import { compatibleRacks } from './capacity.js';
import { RackTally } from './summary.js';

/** Where a task is, as the record says it. */
type Where = RackPlacementTask['where'];

/** One task on the board: a whole task where its latest placement put it, or
 *  a split task's units, each place's latest and the counts. */
type BoardEntry =
  | { readonly kind: 'whole'; readonly where: Where }
  | { readonly kind: 'units'; rack?: Where; queued?: Where; fellBack?: Where; onRack: number; ranHere: number };

/** What a record says of the run besides its placements. */
export interface RackPlacementRecordMeta {
  /** The run's id: its run state's, which the dataflow poll answers as `runId` */
  readonly runId: string;
  /** The workspace it runs */
  readonly workspace: string;
  /** The process that runs it */
  readonly owner: ExecutionOwner;
  /** Whether the run's rack work has ended: written as its session closes */
  readonly final: boolean;
  /** When the record is written */
  readonly at: Date;
}

/**
 * The placements of a run, one entry per task, as its placement events put
 * them: what its placement record lists.
 *
 * @remarks
 * A call's events are no task's, and leave the board as it is; they are
 * counted in its summary all the same, as the run's tally counts them.
 * - `waiting`: the task is `queued`, asking what its lease asks (its cores,
 *   what it reserves and a GPU), on the rack with the most memory free, which
 *   has `free`; a unit's lease is an open wait of its task until a rack
 *   claims it or the unit leaves it.
 * - `placed` on a rack: the task is on that rack; a unit's claim closes its
 *   wait and counts once, though its work is leased again (`again`).
 * - `placed` here, of a rack's work (`ranLocally`): the task fell back, by
 *   its reason less `fallback:`; a unit's closes the wait of the lease it
 *   leaves and counts.
 * - `placed` here otherwise: a whole task is no rack's, and has no entry.
 * - `outgrew`, `stopped` and `retried` change no entry.
 *
 * @example
 * const board = new RackPlacementBoard();
 * board.add({ kind: 'placed', taskName: 'train', role: 'task', where: 'rack', rackLabel: 'rack-a', leaseId: 'l1' });
 * const record = board.record({ runId, workspace: 'main', owner, final: false, at: new Date() }, session.capacity());
 */
export class RackPlacementBoard {
  private readonly entries = new Map<string, BoardEntry>();
  /** Each unit's open wait: its lease, and the task it is a unit of */
  private readonly waits = new Map<string, string>();
  private readonly tally = new RackTally();

  /**
   * Puts one placement event on the board.
   * @param event - A placement event of the run
   * @param at - When it happened: since when its task is where it says
   */
  add(event: RackPlacementEvent, at: Date = new Date()): void {
    this.tally.add(event);
    if (event.role === 'call') return;
    const name = event.taskName;
    if (event.kind === 'waiting') {
      const free = event.free;
      const queued: Where = variant('queued', {
        rack: event.rackLabel, cores: BigInt(event.needs.cores), memory: BigInt(Math.round(leaseReserve(event.needs))), gpu: event.needs.gpu,
        free: free === undefined ? none : some({ cores: BigInt(free.cores), memoryBytes: BigInt(Math.round(free.memoryBytes)), gpus: BigInt(free.gpus) }),
        since: at,
      });
      if (event.role === 'unit') {
        this.waits.set(event.leaseId, name);
        this.units(name).queued = queued;
      } else this.entries.set(name, { kind: 'whole', where: queued });
      return;
    }
    if (event.kind !== 'placed') return;
    if (event.where === 'rack') {
      const rack: Where = variant('rack', { rack: event.rackLabel, since: at });
      if (event.role === 'unit') {
        this.waits.delete(event.leaseId);
        if (event.replacedLeaseIds !== undefined) {
          for (const id of event.replacedLeaseIds) this.waits.delete(id);
        }
        const units = this.units(name);
        units.rack = rack;
        if (event.again !== true) units.onRack++;
      } else this.entries.set(name, { kind: 'whole', where: rack });
      return;
    }
    const fellBack: Where = variant('fell_back', { reason: event.reason.replace(/^fallback:/, '') });
    if (event.role === 'unit') {
      if (event.leaseId !== undefined) this.waits.delete(event.leaseId);
      if (event.replacedLeaseIds !== undefined) {
        for (const id of event.replacedLeaseIds) this.waits.delete(id);
      }
      if (!ranLocally(event)) return;
      const units = this.units(name);
      units.fellBack = fellBack;
      units.ranHere++;
      return;
    }
    if (ranLocally(event)) this.entries.set(name, { kind: 'whole', where: fellBack });
    else this.entries.delete(name);
  }

  /** The entry of a split task's units, made when it has none. */
  private units(name: string): Extract<BoardEntry, { kind: 'units' }> {
    const held = this.entries.get(name);
    if (held?.kind === 'units') return held;
    const made: Extract<BoardEntry, { kind: 'units' }> = { kind: 'units', onRack: 0, ranHere: 0 };
    this.entries.set(name, made);
    return made;
  }

  /**
   * The run's placement record as the board holds it now.
   *
   * @param meta - The run, its owner, whether the record is final, and when
   *   it is written
   * @param capacity - The session's latest snapshot: its compatible racks, by
   *   their resources when they admit by them, and by their slots; and
   *   how many of the session's leases a rack holds now
   * @returns The record
   */
  record(meta: RackPlacementRecordMeta, capacity: CapacitySnapshot): RackPlacementRecord {
    const open = new Map<string, number>();
    for (const task of this.waits.values()) open.set(task, (open.get(task) ?? 0) + 1);
    const tasks = [...this.entries].flatMap(([task, entry]): RackPlacementTask[] => {
      if (entry.kind === 'whole') return [{ task, where: entry.where, units: none }];
      const queued = open.get(task) ?? 0;
      // On a rack while any unit is, else waiting while any waits, else fallen back
      const where = entry.rack ?? (queued > 0 ? entry.queued : undefined) ?? entry.fellBack ?? entry.queued;
      return where === undefined ? [] : [{ task, where, units: some({ rack: BigInt(entry.onRack), queued: BigInt(queued), fellBack: BigInt(entry.ranHere) }) }];
    });
    const summary = this.tally.peek();
    return {
      ...meta,
      racks: compatibleRacks(capacity).map((rack) => ({
        label: rack.label,
        resources: rack.resources.type === 'some'
          ? some({ total: rack.resources.value, free: rack.free.type === 'some' ? rack.free.value : rack.resources.value })
          : none,
        slots: { total: rack.capacity, busy: rack.busy },
      })),
      claimed: capacity.mine.claimed,
      tasks,
      summary: {
        placed: summary.placed.map((rack) => ({ rackLabel: rack.rackLabel, tasks: BigInt(rack.tasks), units: BigInt(rack.units), calls: BigInt(rack.calls) })),
        waited: BigInt(summary.waited), longestWaitMs: BigInt(Math.round(summary.longestWaitMs)), ranAgain: BigInt(summary.ranAgain),
        transfersRetried: BigInt(summary.transfersRetried), ranLocally: BigInt(summary.ranLocally),
      },
    };
  }
}

/** The least time between two writes of a run's placement record, in ms. */
export const PLACEMENT_WRITE_GAP_MS = 500;

/** The most time between two writes of a run's placement record while its
 *  rack work goes on, in ms: its racks' capacity follows the session. */
export const PLACEMENT_REFRESH_MS = 5_000;

/** The timers a recorder writes by; the process's own unless given. */
export interface PlacementRecorderClock {
  /** Now, in ms since the epoch */
  now(): number;
  /** Calls `fn` after `ms` */
  setTimeout(fn: () => void, ms: number): unknown;
  /** Cancels a timer `setTimeout` made */
  clearTimeout(handle: unknown): void;
}

/** The process's own timers, which keep no process alive. */
const processClock: PlacementRecorderClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** What a {@link RackPlacementRecorder} keeps a record of, and where. */
export interface RackPlacementRecorderOptions {
  /** The local repository */
  readonly repoPath: string;
  /** The workspace the run runs */
  readonly workspace: string;
  /** The run's placements */
  readonly board: RackPlacementBoard;
  /** The session's latest capacity snapshot, served without a round trip */
  readonly capacity: () => CapacitySnapshot;
  /** Told once when a write fails */
  readonly log?: (line: string) => void;
  /** The timers it writes by; the process's own unless given */
  readonly clock?: PlacementRecorderClock;
  /** Writes the file; unless given, e3-core's `atomicWriteFile`, the first
   *  time after removing a killed writer's stage of the same record */
  readonly write?: (file: string, bytes: Uint8Array) => Promise<void>;
  /** Names the process that runs the run; e3-core's `processOwner` unless given */
  readonly owner?: () => Promise<ExecutionOwner>;
}

/**
 * Keeps a run's placement record in `rack/placement/<workspace>.beast2`,
 * from its {@link start} until its {@link close}.
 *
 * @remarks
 * One write at a time, each the whole record, staged and renamed over the
 * file (`atomicWriteFile`), so a reader sees the last record or the one
 * before. A change writes no sooner than {@link PLACEMENT_WRITE_GAP_MS} after
 * the last write, and the changes between two writes are one write: at most
 * two writes a second, however many units the run has. While the run goes on
 * it writes at least every {@link PLACEMENT_REFRESH_MS}, so its racks'
 * capacity follows the session's snapshot; and it writes once more as it
 * closes, `final`. Nothing is written before the run's id is known; what was
 * placed before then is on the board, and in the first write. A write that
 * fails is told once, and never fails the run; the next is tried as usual.
 * The first write removes first what a writer of the same workspace's record
 * killed between its write and its rename left staged (`<file>.<rand>.partial`),
 * which nothing else sweeps: a workspace has one run at a time, so no stage
 * of it is in use then.
 *
 * @example
 * const recorder = new RackPlacementRecorder({ repoPath, workspace: 'main', board, capacity: () => session.capacity(), log: console.log });
 * recorder.start(handle.id);
 * // on each placement: board.add(event); recorder.changed();
 * await recorder.close();
 */
export class RackPlacementRecorder {
  /** The record's file */
  readonly file: string;
  private readonly clock: PlacementRecorderClock;
  private runId: string | undefined;
  private owner: Promise<ExecutionOwner> | undefined;
  private timer: unknown;
  private dueAt = Infinity;
  private lastAt = -Infinity;
  private writing: Promise<void> | null = null;
  private again = false;
  private closed = false;
  private told = false;
  private swept = false;

  /** @param options - The repository, the workspace, the board and the session's snapshot */
  constructor(private readonly options: RackPlacementRecorderOptions) {
    this.file = join(options.repoPath, ...PLACEMENT_RECORD_DIR, placementRecordFile(options.workspace));
    this.clock = options.clock ?? processClock;
  }

  /**
   * Starts keeping the record of a run, and writes it now.
   * @param runId - The run's id, as its orchestrator's handle names it
   */
  start(runId: string): void {
    if (this.closed) return;
    this.runId = runId;
    this.owner ??= (this.options.owner ?? processOwner)();
    this.plan(this.clock.now());
  }

  /** Says the board changed: the record is written once the gap since the last write has passed. */
  changed(): void {
    this.plan(this.lastAt + PLACEMENT_WRITE_GAP_MS);
  }

  /**
   * Stops keeping the record: cancels the next write, waits for one under
   * way, and writes the record once more, `final`, when the run was started.
   * @returns Once the last write is done, or has failed
   */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.cancel();
    await this.writing;
    if (this.runId !== undefined) await this.write(true);
  }

  /** Writes at `at`, or sooner when a write is due sooner already. */
  private plan(at: number): void {
    if (this.closed || this.runId === undefined) return;
    const now = this.clock.now();
    const due = Math.max(at, now);
    if (due >= this.dueAt) return;
    this.cancel();
    this.dueAt = due;
    this.timer = this.clock.setTimeout(() => {
      this.timer = undefined;
      this.dueAt = Infinity;
      this.flush();
    }, due - now);
  }

  private cancel(): void {
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    this.dueAt = Infinity;
  }

  /** Writes now, or once the write under way is done. */
  private flush(): void {
    if (this.writing !== null) { this.again = true; return; }
    this.lastAt = this.clock.now();
    this.writing = this.write(false).finally(() => {
      this.writing = null;
      const again = this.again;
      this.again = false;
      this.plan(this.lastAt + (again ? PLACEMENT_WRITE_GAP_MS : PLACEMENT_REFRESH_MS));
    });
  }

  /** Removes what a killed writer of this workspace's record left staged: once, before the first write. */
  private async sweep(): Promise<void> {
    if (this.swept) return;
    this.swept = true;
    const dir = dirname(this.file);
    const prefix = `${basename(this.file)}.`;
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (name.startsWith(prefix) && name.endsWith('.partial')) await rm(join(dir, name), { force: true }).catch(() => {});
    }
  }

  /** The file writer unless one is given: a killed writer's stage removed, then e3-core's `atomicWriteFile`. */
  private readonly writeFile = async (file: string, bytes: Uint8Array): Promise<void> => {
    await this.sweep();
    await atomicWriteFile(file, bytes);
  };

  private async write(final: boolean): Promise<void> {
    try {
      const owner = await this.owner!;
      const record = this.options.board.record({ runId: this.runId!, workspace: this.options.workspace, owner, final, at: new Date(this.clock.now()) },
        this.options.capacity());
      await (this.options.write ?? this.writeFile)(this.file, encodePlacementRecord(record));
    } catch (error) {
      if (this.told) return;
      this.told = true;
      this.options.log?.(`Rack placement record not written (${this.file}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Execution & step-phase model shared by the dashboard, the header's running
 * pill and the task view: each step's latest event, distinct-step progress
 * (never over-counting reactive re-runs), the launch settling guard, rack
 * placement reconciliation ({@link currentPlaces}), the unified
 * {@link StepPhase} state machine across regular tasks, fed loads and rack
 * placement, and the live feed rows ({@link liveRows}).
 *
 * @packageDocumentation
 */

import { IntegerType, StringType, equalFor, lessFor, some } from '@elaraai/east';
import type { DataflowEvent, WorkspaceStatusResult } from '@elaraai/e3-api-client';
import type { RackPlacementRecord, RackPlacementTask } from '@elaraai/e3-cli/internal';
import type { Glyphs } from '../render/glyphs.js';
import { compareInstants } from '../render/text.js';
import type { ExecutionData } from '../state/actions.js';
import { eventCell, loopPlace, placementPlace, rackWaitCell, splitPlace, unitPlace, waitCell, type StatusCell } from './status.js';

type TaskInfo = WorkspaceStatusResult['tasks'][number];

const sameString = equalFor(StringType);
const lessInt = lessFor(IntegerType);

/** Whether two run ids name the same run. */
export function sameRunId(a: string, b: string): boolean {
    return sameString(a, b);
}

/**
 * The latest event of each step (task or fed load), in order of first
 * appearance. A unit's requeue is not a step's event, so it never stands for
 * its step.
 *
 * @param events - The execution's events
 * @returns One event per distinct step
 */
export function latestPerTask(events: readonly DataflowEvent[]): DataflowEvent[] {
    const order: string[] = [];
    const latest = new Map<string, DataflowEvent>();
    for (const event of events) {
        if (event.type === 'requeued') continue;
        const task = event.value.task;
        if (!latest.has(task)) order.push(task);
        latest.set(task, event);
    }
    return order.map(task => latest.get(task)!);
}

/**
 * Whether an execution is stopping (locally requested via `/stop` or reported
 * as `stopping` by the server).
 *
 * @param execution - The workspace's execution data
 * @returns `true` while stopping
 */
export function isStopping(execution: ExecutionData | undefined): boolean {
    return execution !== undefined && (execution.stopping || execution.state?.status.type === 'stopping');
}

/**
 * Whether an execution is settling after a launch: `/run` has been issued, and
 * the execution poll has not yet reported the new run as running or stopping
 * (even when an earlier completed run's state is still held in the store).
 *
 * @param execution - The workspace's execution data
 * @returns `true` while waiting for the newly launched run to appear
 */
export function isSettling(execution: ExecutionData | undefined): boolean {
    const status = execution?.state?.status.type;
    return execution !== undefined && execution.settling && status !== 'running' && status !== 'stopping';
}

/**
 * Whether an execution is live (running, settling after a launch, or stopping).
 *
 * @param execution - The workspace's execution data
 * @returns `true` while live
 */
export function isExecutionLive(execution: ExecutionData | undefined): boolean {
    return execution !== undefined && (execution.state?.status.type === 'running' || execution.settling || isStopping(execution));
}

/**
 * Distinct-step progress of a live run: counts distinct steps whose latest
 * non-requeue event is terminal (not `start`), returning `0` while settling or
 * before step totals are known so a previous completed run's events never bleed
 * into a newly launched run and `done` never exceeds `total`.
 *
 * @param execution - The workspace's execution data
 * @param total - Total steps in the workspace
 * @param latestEvents - Pre-computed {@link latestPerTask} when available
 * @param knownTasks - Optional set of step names in the current workspace status
 * @returns `{ done, total }`
 */
export function runProgress(
    execution: ExecutionData | undefined,
    total: number,
    latestEvents?: readonly DataflowEvent[],
    knownTasks?: ReadonlySet<string>,
): { done: number; total: number } {
    const bound = Math.max(0, total);
    if (execution === undefined || isSettling(execution) || bound === 0) return { done: 0, total: bound };
    const latest = latestEvents ?? latestPerTask(execution.events);
    const ended = latest.filter(e => e.type !== 'start' && e.type !== 'requeued' && (knownTasks === undefined || knownTasks.has(e.value.task))).length;
    return { done: Math.min(ended, bound), total: bound };
}

/** Each task's entry of a rack run's placement record, by its name. */
export type Places = ReadonlyMap<string, RackPlacementTask>;

/** Whether an entry is a whole task queued for a rack: its wait has a row of its own, and its STATUS reads `queued`. */
export function queuedWhole(entry: RackPlacementTask | undefined): entry is RackPlacementTask & { where: { type: 'queued' } } {
    return entry !== undefined && entry.units.type === 'none' && entry.where.type === 'queued';
}

/**
 * Unified phase of a dataflow step (regular task or fed load) combining its
 * workspace status, latest execution event and live rack placement.
 */
export type StepPhase =
    | { kind: 'queued-rack'; place: RackPlacementTask & { where: { type: 'queued' } }; since: Date | null }
    | { kind: 'running'; place: RackPlacementTask | undefined; since: Date | null }
    | { kind: 'waiting'; reason: string }
    | { kind: 'settled'; status: TaskInfo['status']; event: DataflowEvent | undefined };

/**
 * Resolves a step's display phase from its status, latest event and live rack
 * placement.
 *
 * @param task - The step's status entry
 * @param event - Its latest execution event, if any
 * @param place - Its live rack placement entry, if any
 * @returns The unified phase
 */
export function stepPhaseOf(task: TaskInfo, event: DataflowEvent | undefined, place: RackPlacementTask | undefined): StepPhase {
    if (queuedWhole(place)) {
        const since = task.status.type === 'in-progress' && task.status.value.startedAt.type === 'some' ? task.status.value.startedAt.value
            : event?.type === 'start' ? event.value.timestamp
            : place.where.value.since;
        return { kind: 'queued-rack', place, since };
    }
    if (task.status.type === 'in-progress') {
        const since = task.status.value.startedAt.type === 'some' ? task.status.value.startedAt.value
            : event?.type === 'start' ? event.value.timestamp
            : place !== undefined && place.where.type !== 'fell_back' ? place.where.value.since
            : null;
        return { kind: 'running', place, since };
    }
    if (task.status.type === 'waiting') {
        return { kind: 'waiting', reason: task.status.value.reason };
    }
    return { kind: 'settled', status: task.status, event };
}

/**
 * Where each task of a rack run is, as the dashboard draws it: the run's
 * placement record's entries, less the waits the run's own newer word shows
 * are over. The record is written at most twice a second and read once a
 * second, so it can lag the run's events and its tasks' statuses. A task
 * waits for no rack once it has ended (its latest event is no start), while
 * its status says it is in progress, after the run, and while the run is
 * stopping, which starts nothing more: such a task waiting whole has no
 * entry, and such a split task's units count none queued.
 *
 * @param record - The run's placement record, or null for none
 * @param waits - Whether a wait can still stand: the run is live and not stopping
 * @param latest - Each task's latest event
 * @param statuses - Each task's status
 * @returns The entries, by task
 */
export function currentPlaces(
    record: RackPlacementRecord | null,
    waits: boolean,
    latest: ReadonlyMap<string, DataflowEvent>,
    statuses: ReadonlyMap<string, TaskInfo['status']>,
): Places {
    const places = new Map<string, RackPlacementTask>();
    for (const entry of record?.tasks ?? []) {
        const event = latest.get(entry.task);
        const over = !waits || (event !== undefined && event.type !== 'start');
        if (queuedWhole(entry)) {
            if (over || statuses.get(entry.task)?.type === 'in-progress') continue;
        } else if (over && entry.units.type === 'some' && lessInt(0n, entry.units.value.queued)) {
            places.set(entry.task, { ...entry, units: some({ ...entry.units.value, queued: 0n }) });
            continue;
        }
        places.set(entry.task, entry);
    }
    return places;
}

/** Whether an event's row opens the task's logs. */
export function opensLogs(event: DataflowEvent): boolean {
    return event.type === 'failed' || event.type === 'error';
}

/**
 * A row of the execution panel: a task's latest event, a unit requeued, or a
 * task or unit waiting for room in the server's budget.
 *
 * @property cell - The glyph, tone and word, and the detail at the row's right
 * @property task - The task
 * @property place - After the task's name: the unit (`piece 5 of 8`), a split task's progress, or a loop's (`11 of 96 steps`); `''` for none
 * @property timestamp - When it happened, or began
 * @property running - Whether it is a running task's start, whose right shows the spinner and its age
 * @property logs - Whether `⏎` opens the task's logs
 */
export interface FeedRow {
    cell: StatusCell;
    task: string;
    place: string;
    timestamp: Date;
    running: boolean;
    logs: boolean;
}

/** An event's row, with nothing after the task's name. */
export function eventRow(event: DataflowEvent, g: Glyphs): FeedRow {
    const cell = eventCell(event, g);
    return { cell, task: cell.task, place: '', timestamp: cell.timestamp, running: event.type === 'start', logs: opensLogs(event) };
}

/**
 * The rows of the live panel, in the order each happened or began: each
 * task's latest event, a split task's start naming its progress, a loop's
 * naming its steps, and, in a rack run, where the task is; each unit's
 * latest requeue; each task or unit
 * waiting for room, whose wait takes the place of the start of a task that
 * waits whole; and each task waiting whole for a rack with room, whose wait
 * takes the place of its start too.
 *
 * @param execution - The execution
 * @param latest - Each task's latest event
 * @param g - The glyph set
 * @param places - Where each task of the run is, by its rack run's placement record ({@link currentPlaces}): none for a run without one
 * @param racks - The record's racks, whose free resources a wait for a rack says
 * @returns The rows
 */
export function liveRows(
    execution: ExecutionData,
    latest: readonly DataflowEvent[],
    g: Glyphs,
    places: Places = new Map(),
    racks: RackPlacementRecord['racks'] = [],
): FeedRow[] {
    const state = execution.state;
    const budget = state !== null && state.budget.type === 'some' ? state.budget.value : null;
    const waiting = state?.waiting ?? [];
    const splits = new Map((state?.splits ?? []).map(split => [split.task, split] as const));
    // A server of this release names each loop in flight; a poll read from elsewhere may name none
    const loops = new Map((state?.loops ?? []).map(loop => [loop.task, loop] as const));
    const waitsWhole = new Set(waiting.filter(wait => wait.unit.type === 'none').map(wait => wait.task));
    const rows: FeedRow[] = [];
    for (const event of latest) {
        if (event.type === 'start' && (waitsWhole.has(event.value.task) || queuedWhole(places.get(event.value.task)))) continue;
        const split = event.type === 'start' ? splits.get(event.value.task) : undefined;
        const loop = event.type === 'start' ? loops.get(event.value.task) : undefined;
        const entry = places.get(event.value.task);
        const place = [
            split === undefined ? '' : splitPlace(split, g.sep),
            loop === undefined ? '' : loopPlace(loop),
            entry === undefined ? '' : placementPlace(entry, g.sep),
        ].filter(part => part !== '');
        rows.push({ ...eventRow(event, g), place: place.join(` ${g.sep} `) });
    }
    // A unit requeued more than once shows its latest.
    const requeues = new Map<string, FeedRow>();
    for (const event of execution.events) {
        if (event.type !== 'requeued') continue;
        const place = unitPlace(event.value.unit, g.sep);
        requeues.set(`${event.value.task} ${place}`, { ...eventRow(event, g), place });
    }
    rows.push(...requeues.values());
    for (const wait of waiting) {
        rows.push({
            cell: waitCell(wait, budget, g),
            task: wait.task,
            place: wait.unit.type === 'some' ? unitPlace(wait.unit.value, g.sep) : '',
            timestamp: wait.since,
            running: false,
            logs: false,
        });
    }
    // A task waiting whole for a rack, while it has not ended
    const ended = new Set(latest.filter(event => event.type !== 'start').map(event => event.value.task));
    for (const entry of places.values()) {
        if (!queuedWhole(entry) || ended.has(entry.task)) continue;
        const queued = entry.where.value;
        rows.push({ cell: rackWaitCell(queued, g, racks), task: entry.task, place: '', timestamp: queued.since, running: false, logs: false });
    }
    return rows.sort((a, c) => compareInstants(a.timestamp, c.timestamp));
}

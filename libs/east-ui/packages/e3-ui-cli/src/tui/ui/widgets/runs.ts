/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Runs tab — `taskExecutionList` (the latest page of the task's runs,
 * every attempt among them) newest first: status, started, duration, peak
 * memory, exit code, the inputs hash
 * (`← current` on the newest when the task is up to date); `⏎` expands the selected
 * run's input hashes, paired with the task's input paths. A retry after a
 * failure and a forced re-run each add a row under the same inputs hash.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from '@elaraai/east';
import type { ExecutionListItem, TaskDetails } from '@elaraai/e3-api-client';
import { dottedPath } from '../../api.js';
import { breakpoint, columnPlan } from '../../render/layout.js';
import { compareInstants, formatDuration, formatSize, formatStamp, hashMid, hashTiny } from '../../render/text.js';
import type { Glyphs } from '../../render/glyphs.js';
import { historyStatusCell } from '../../model/status.js';
import { loadOfTask, type TuiState } from '../../state/actions.js';
import { b, d, t, type Line } from '../lines.js';
import { renderTable, withScrollbar, type TableRow } from '../shell/widgets.js';

/** Rows the header lines, the dashed rule and the table header take. */
export const RUNS_CHROME_ROWS = 4;

/**
 * The runs of a task, newest first.
 *
 * @param state - The store state
 * @param ws - The workspace
 * @param task - The task
 * @returns The runs
 */
export function runsOf(state: TuiState, ws: string, task: string): ExecutionListItem[] {
    return [...(state.data.executions[ws]?.[task] ?? [])].sort((a, c) => compareInstants(c.startedAt, a.startedAt));
}

/**
 * The table rows.
 *
 * @param runs - The runs, newest first
 * @param current - Whether the newest run is the task's current output
 * @param g - The glyph set
 * @returns The rows
 */
export function runRows(runs: readonly ExecutionListItem[], current: boolean, g: Glyphs): TableRow[] {
    return runs.map((run, i) => {
        const cell = historyStatusCell(run.status.type, g);
        return {
            cells: {
                status: { text: `${cell.glyph} ${cell.word}`, tone: cell.tone },
                started: formatStamp(run.startedAt),
                duration: run.duration.type === 'some' ? formatDuration(Number(run.duration.value)) : '—',
                peak: run.peakBytes.type === 'some' ? formatSize(Number(run.peakBytes.value)) : '—',
                exit: run.exitCode.type === 'some' ? String(run.exitCode.value) : '—',
                inputs: hashMid(run.inputsHash),
                note: i === 0 && current ? `${g.left} current` : '',
            },
        };
    });
}

const sameString = equalFor(StringType);

/**
 * The name the expanded run gives one of the task's inputs: its dataset's path,
 * an input's by its bare name, and for an index or composite source of a record
 * the index/source before it.
 *
 * @param input - One of the task's inputs
 * @returns `params`, `.tasks.features.output`, `erp of .records.orders`, or `jobs_by_press of .records.jobs`
 */
export function runInputName(input: Pick<TaskDetails['inputs'][number], 'path' | 'index'> & { source?: TaskDetails['inputs'][number]['source'] }): string {
    const name = dottedPath(input.path).replace(/^\.inputs\./, '');
    if (name === '') return '';
    if (input.index.type === 'some' && input.source?.type === 'some') return `${input.index.value}[${input.source.value}] of ${name}`;
    if (input.source?.type === 'some') return `${input.source.value} of ${name}`;
    return input.index.type === 'some' ? `${input.index.value} of ${name}` : name;
}

/**
 * Renders the Runs tab: the table, then the expanded run's input hashes.
 *
 * @param state - The store state
 * @param ws - The workspace
 * @param task - The task
 * @param visible - Rows under the table header
 * @param width - The row width including the scrollbar column
 * @param g - The glyph set
 * @returns The lines (the table header first)
 */
export function renderRuns(state: TuiState, ws: string, task: string, visible: number, width: number, g: Glyphs): Line[] {
    const v = state.view;
    const ui = v.kind === 'task' ? v.runs : { sel: 0, top: 0, expanded: false };
    const runs = runsOf(state, ws, task);
    const status = state.data.status[ws]?.result.tasks.find(x => sameString(x.name, task))?.status.type;
    const rows = runRows(runs, status === 'up-to-date', g);
    const table = renderTable(columnPlan('runs', breakpoint(state.size)), rows, ui.sel, ui.top, visible, width - 1, g);
    const header = table[0]!;
    const body = table.slice(1);
    if (runs.length === 0) {
        const load = loadOfTask(state, ws, task);
        const declared = load === null ? undefined : state.data.records[ws]?.[load.record]?.signature?.sources.find(s => sameString(s.name, load.source));
        const isManual = load !== null && declared !== undefined && declared.feed.type === 'none'
            && !(state.data.graph[ws]?.tasks.some(t => sameString(t.name, task)) ?? false);
        body.push([t('  '), d(state.data.executions[ws]?.[task] === undefined ? 'loading…' : isManual ? 'no runs yet' : 'no runs yet — r runs the dataflow')]);
    }
    if (ui.expanded) {
        const run = runs[ui.sel];
        if (run !== undefined) {
            const inputs = state.data.taskDetails[ws]?.[task]?.inputs ?? [];
            const pairs = run.inputHashes.map((h, i) => {
                const input = inputs[i];
                const label = input === undefined ? '' : runInputName(input);
                return `${label === '' ? `#${i + 1}` : label} ${hashTiny(h)}`;
            });
            body.push([t(' ')]);
            body.push([t(' '), b(g.bullet, 'brand'), t(` ${hashMid(run.inputsHash)} = sha256 of the inputs (${pairs.join(', ')}) `), d(`${g.sep} ${g.enter} collapses`)]);
        }
    }
    while (body.length < visible) body.push([t(' '.repeat(width - 1))]);
    return [header, ...withScrollbar(body.slice(0, visible), width, runs.length, visible, ui.top, g)];
}

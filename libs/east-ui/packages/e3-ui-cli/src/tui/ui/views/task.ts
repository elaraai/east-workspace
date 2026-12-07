/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The task view — the tab strip and the title lines, then the tab's body:
 * Output (the value tree over `.tasks.<task>.output` with its states — no
 * output yet, too large, not indexed, loading, error), Stdout and Stderr
 * (the log view over one stream; the Stderr tab carries its line count),
 * Runs (the execution history) and, for a `ui` task, Reads (its manifest).
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from '@elaraai/east';
import type { DataflowLoad } from '@elaraai/e3-types';
import { dottedPath } from '../../api.js';
import { compactType } from '../../model/types.js';
import { eventCell, historyStatusCell, taskStatusCell } from '../../model/status.js';
import { registerListModel } from '../../model/index.js';
import { registerViewHooks } from '../../controller.js';
import { isSettling, latestPerTask } from '../../model/execution.js';
import { agoShort, displayWidth, formatDuration, formatInt, formatSize, hashMid, hashShort, hashTiny } from '../../render/text.js';
import { isLogTab, loadOfTask, taskTabsOf, type DatasetData, type TaskTab, type TuiState } from '../../state/actions.js';
import { countLines } from '../../data/logs.js';
import { blank, d, b, lrLine, rule, t, type Line, type RenderCtx } from '../lines.js';
import { centredBlock, tabStrip, tabStripHits } from '../shell/widgets.js';
import type { Hit, Pane } from '../frame.js';
import { clickTree, renderTreeRows, scrollTree, treeCommand, treeContext, treeFooter, treeKey, treeModel, treeOpen, treeToolbar, TREE_CHROME_ROWS } from '../widgets/tree.js';
import { logsCommand, logsContext, logsFooter, logsKey, logsTop, renderLogLines, scrollLogs, streamLine } from '../widgets/logs.js';
import { RUNS_CHROME_ROWS, renderRuns, runsOf } from '../widgets/runs.js';
import { manifestOf, manifestSummary, openRead, readRows, renderReads } from '../widgets/reads.js';
import { registerView } from './index.js';

const sameString = equalFor(StringType);

/** The tabs of a task (`reads` only for a `ui` task; no `output` for a composite load). */
export function taskTabs(state: TuiState, ws: string, task: string): TaskTab[] {
    return taskTabsOf(state, ws, task);
}

const TAB_LABELS: Record<TaskTab, string> = { output: 'Output', stdout: 'Stdout', stderr: 'Stderr', runs: 'Runs', reads: 'Reads' };

/** The tab strip's labels — `Stderr` carries its line count once the stream has any (`Stderr (12)`). */
export function taskTabLabels(state: TuiState, ws: string, task: string, tabs: TaskTab[]): string[] {
    return tabs.map(tab => {
        if (tab !== 'stderr') return TAB_LABELS[tab];
        const n = countLines(state.data.logs[ws]?.[task]?.stderr?.text ?? '');
        return n > 0 ? `Stderr (${formatInt(n)})` : 'Stderr';
    });
}

/** The title line's right side: `DATA TASK · ● UP-TO-DATE · cached · 38.4s · inputs 4be1…a9`, or `LOAD · …` for a composite load. */
export function taskTitle(state: TuiState, ws: string, task: string, ctx: RenderCtx): Line {
    const g = ctx.g;
    const load = loadOfTask(state, ws, task);
    const ui = load === null && taskTabs(state, ws, task).includes('reads');
    const info = state.data.status[ws]?.result.tasks.find(x => sameString(x.name, task));
    const out: Line = [d(load !== null ? 'LOAD' : `${ui ? 'UI' : 'DATA'} TASK`)];
    const newest = runsOf(state, ws, task)[0];
    if (info === undefined) {
        if (load !== null) {
            if (newest !== undefined) {
                const cell = historyStatusCell(newest.status.type, g);
                out.push(d(` ${g.sep} `), b(`${cell.glyph} ${cell.word.toUpperCase()}`, cell.tone));
                if (newest.duration.type === 'some') out.push(d(` ${g.sep} ${formatDuration(Number(newest.duration.value))}`));
                out.push(d(` ${g.sep} inputs ${hashMid(newest.inputsHash)}`));
                return out;
            }
            if (state.data.executions[ws]?.[task] !== undefined) {
                const declared = state.data.records[ws]?.[load.record]?.signature?.sources.find(s => sameString(s.name, load.source));
                const inGraph = state.data.graph[ws]?.tasks.some(t => sameString(t.name, task)) === true;
                const isManual = declared !== undefined && declared.feed.type === 'none' && !inGraph;
                out.push(d(isManual ? ` ${g.sep} manual load ${g.sep} no runs yet` : ` ${g.sep} no runs yet`));
                return out;
            }
        }
        out.push(d(` ${g.sep} `), t('…'));
        return out;
    }
    const cell = taskStatusCell(info.status, g);
    out.push(d(` ${g.sep} `), b(`${cell.glyph} ${cell.word.toUpperCase()}`, cell.tone));
    if (cell.detail !== '') out.push(d(` ${g.sep} ${cell.detail}`));
    if (ui) {
        const manifest = manifestOf(state.data.taskDetails[ws]?.[task]);
        if (manifest !== null) out.push(d(` ${g.sep} ${manifestSummary(manifest, g)}`));
        return out;
    }
    const execution = state.data.execution[ws];
    const event = info.status.type === 'in-progress' || isSettling(execution)
        ? undefined
        : latestPerTask(execution?.events ?? []).find(e => sameString(e.value.task, task));
    if (event !== undefined && (event.type === 'complete' || event.type === 'failed')) out.push(d(` ${g.sep} ${formatDuration(event.value.duration)}`));
    else if (event !== undefined && event.type === 'cached' && cell.detail !== 'cached') out.push(d(` ${g.sep} ${eventCell(event, g).word}`));
    if (newest !== undefined) out.push(d(` ${g.sep} inputs ${hashMid(newest.inputsHash)}`));
    return out;
}

/** The second line for a composite load step: `.records.orders · source erp · String key · feed .inputs.erp_raw` (or `manual load`). */
export function loadLine(state: TuiState, ws: string, task: string, load: DataflowLoad, ctx: RenderCtx): Line {
    const g = ctx.g;
    const declared = state.data.records[ws]?.[load.record]?.signature?.sources.find(s => sameString(s.name, load.source));
    const graphNode = state.data.graph[ws]?.tasks.find(t => sameString(t.name, task));
    const statusTask = state.data.status[ws]?.result.tasks.find(t => sameString(t.name, task));
    const feed = declared?.feed.type === 'some' ? dottedPath(declared.feed.value)
        : graphNode?.inputs[0] ?? statusTask?.inputs[0] ?? null;
    const parts: string[] = [`.records.${load.record}`, `source ${load.source}`];
    if (declared !== undefined) parts.push(`${compactType(declared.keyType)} key`);
    parts.push(feed !== null ? `feed ${feed}` : 'manual load');
    return [t(' '), d(parts.join(` ${g.sep} `))];
}

/** The second line: `.tasks.forecast.output · Dict<String, Struct> · 1,240,000 entries · 84.2 MB · c71e0d92aa10`. */
export function datasetLine(data: DatasetData | undefined, path: string, ui: boolean, ctx: RenderCtx): Line {
    const g = ctx.g;
    const parts: string[] = [path];
    if (data?.type != null) {
        parts.push(compactType(data.type, ui));
        const mode = data.mode;
        const noun = data.type.type === 'Dict' ? 'entries' : 'items';
        if (mode.kind === 'paged') parts.push(`${formatInt(mode.totalRows)} ${noun}`);
        else if (mode.kind === 'inline' && (mode.root.type === 'array' || mode.root.type === 'dict')) {
            const n = mode.root.type === 'array' ? mode.root.value.items.length : mode.root.value.entries.length;
            parts.push(`${formatInt(n)} ${noun}`);
        }
    }
    if (data !== undefined && data.hash !== null) {
        parts.push(formatSize(data.size));
        parts.push(ui ? hashTiny(data.hash) : hashShort(data.hash));
    }
    return [t(' '), d(parts.join(` ${g.sep} `))];
}

/** The Output tab body under the dashed rule: the tree window and its footer, or a state screen. */
export function renderOutput(state: TuiState, ws: string, task: string, ctx: RenderCtx): Line[] {
    const g = ctx.g;
    const width = ctx.layout.columns;
    const rows = Math.max(1, ctx.layout.bodyRows - TREE_CHROME_ROWS);
    const tctx = treeContext(state);
    const data = tctx?.data;
    const name = task;
    const screen = (glyph: string, tone: 'pos' | 'neg' | 'warn' | 'muted' | 'info', title: string, body: string[]): Line[] => {
        const block = centredBlock(glyph, tone, title, body, width);
        while (block.length < rows + 1) block.push(blank(width));
        return block.slice(0, rows + 1);
    };
    if (data === undefined || data.mode.kind === 'loading') return screen(g.loading, 'muted', 'LOADING', [data === undefined ? 'reading the dataset status' : 'fetching the value']);
    const typeText = data.type !== null ? compactType(data.type) : '?';
    switch (data.mode.kind) {
        case 'unset':
            return screen(g.empty, 'muted', 'NO OUTPUT YET', [`${name} has not produced a value`, 'r  run the dataflow']);
        case 'null':
            return screen(g.empty, 'muted', 'NULL', [`${name} produced a null value`]);
        case 'too-large':
            return screen(g.half, 'warn', 'TOO LARGE TO SHOW INLINE', [
                `${name} ${g.sep} ${typeText} ${g.sep} ${formatSize(data.size)} — not a collection, so it cannot be paged`,
                `s  save to ${name}.beast2        e3 dataset get ${ws}.${name}`,
            ]);
        case 'not-indexed':
            return screen(g.half, 'warn', 'NOT INDEXED', [
                `${name} ${g.sep} this value predates paged storage (dataset_not_indexed)`,
                `re-run the producing task to re-write it    s save${data.mode.loadable ? `    ${g.enter} load whole value (${formatSize(data.size)})` : ''}`,
            ]);
        case 'error':
            return screen(g.cross, 'neg', 'COULD NOT LOAD', [data.mode.message, 'R  retry    s save']);
        default:
            break;
    }
    if (tctx === null) return [];
    const model = treeModel(data, tctx.tree, tctx.editable);
    if (model === null) return screen(g.cross, 'neg', 'COULD NOT LOAD', ['the value is not a tree']);
    const loading = data.mode.kind === 'paged' ? data.mode.loading : [];
    const body = renderTreeRows(model, tctx.tree, loading, rows, width, g);
    body.push(treeFooter(model, tctx.tree, loading, rows, width, g, 's save .beast2'));
    return body;
}

registerListModel('task', (state, layout) => {
    if (state.view.kind !== 'task') return { count: 0, visible: 0 };
    const { ws, task, tab } = state.view;
    if (tab === 'runs') return { count: runsOf(state, ws, task).length, visible: Math.max(1, layout.bodyRows - RUNS_CHROME_ROWS) };
    if (tab === 'reads') {
        const manifest = manifestOf(state.data.taskDetails[ws]?.[task]);
        return { count: manifest === null ? 0 : readRows(manifest).length, visible: Math.max(1, layout.bodyRows - TREE_CHROME_ROWS + 1) };
    }
    const tctx = treeContext(state);
    if (tctx === null) return { count: 0, visible: 0 };
    const model = treeModel(tctx.data, tctx.tree, tctx.editable);
    return { count: model?.total ?? 0, visible: Math.max(1, layout.bodyRows - TREE_CHROME_ROWS) };
});

registerView('task', (state, ctx) => {
    if (state.view.kind !== 'task') return { body: [], hints: { left: '', right: '' } };
    const { ws, task } = state.view;
    const load = loadOfTask(state, ws, task);
    const tab: TaskTab = load !== null && (state.view.tab === 'output' || state.view.tab === 'reads') ? 'stdout' : state.view.tab;
    const g = ctx.g;
    const width = ctx.layout.columns;
    const tabs = taskTabs(state, ws, task);
    const labels = taskTabLabels(state, ws, task, tabs);
    const ui = load === null && tabs.includes('reads');
    const active = tabs.indexOf(tab);
    const body: Line[] = [
        lrLine(tabStrip(task, labels, active, g), [...taskTitle(state, ws, task, ctx), t(' ')], width),
        load !== null ? loadLine(state, ws, task, load, ctx) : datasetLine(state.data.dataset[ws]?.[`.tasks.${task}.output`], `.tasks.${task}.output`, ui, ctx),
        rule(width, g.dashed),
    ];
    const hits: Hit[] = tabStripHits(task, labels, g).map(h => ({ row: 0, x0: h.x0, x1: h.x1, target: { kind: 'tab', index: h.index } }));
    const others = (except: TaskTab | null): string => tabs.map((name, i) => (name === except ? null : `${i + 1} ${name}`)).filter(x => x !== null).join('  ');
    // The mouse hint yields when the line is full (a `ui` task's five tabs at 120 columns).
    const mouseHint = (left: string): string => (state.mouse && displayWidth(left) + 20 <= width ? `wheel ${g.sep} drag ${g.thumb}` : '');
    const polled = state.data.polledAt !== null ? `polled ${agoShort(state.data.polledAt, ctx.now)}` : '';
    if (tab === 'output') {
        body.push(...renderOutput(state, ws, task, ctx));
        const data = state.data.dataset[ws]?.[`.tasks.${task}.output`];
        const shown = data?.mode.kind === 'inline' || data?.mode.kind === 'paged';
        const tctx = treeContext(state);
        const model = tctx === null ? null : treeModel(tctx.data, tctx.tree, tctx.editable);
        let pane: Pane | undefined;
        if (tctx !== null && model !== null) {
            const rows = Math.max(1, ctx.layout.bodyRows - TREE_CHROME_ROWS);
            const top = Math.max(0, Math.min(tctx.tree.top, Math.max(0, model.total - rows)));
            for (let i = top; i < Math.min(model.total, top + rows); i++) {
                const at = model.at(i);
                hits.push({ row: 3 + (i - top), x0: 0, x1: width - 1, target: { kind: 'tree', flat: i, twistX: at?.kind === 'model' ? 1 + 2 * at.row.depth : null } });
            }
            pane = { top: 3, rows, total: model.total, visible: rows, scrollTop: top };
            const footer = 3 + rows;
            const toolbar = `${g.expanded} expand all  ${g.collapsed} collapse all  s save .beast2 `;
            const start = width - toolbar.length;
            const word = (text: string, action: 'expandAll' | 'collapseAll' | 'save'): void => {
                const at = toolbar.indexOf(text);
                if (at >= 0) hits.push({ row: footer, x0: start + at, x1: start + at + text.length, target: { kind: 'toolbar', action } });
            };
            word(`${g.expanded} expand all`, 'expandAll');
            word(`${g.collapsed} collapse all`, 'collapseAll');
            word('s save .beast2', 'save');
        }
        const left = shown ? `${g.up}${g.down} move   ${g.right} expand   ${g.left} collapse   /find <key>   /goto <row|%>   s save   ${others('output')}` : `${others('output')}   esc back`;
        return { body, hits, pane, hints: { left, right: mouseHint(left) } };
    }
    if (isLogTab(tab)) {
        const lctx = logsContext(state, tab);
        if (lctx !== null) {
            body.push(streamLine(lctx, state, width, g));
            body.push(...renderLogLines(lctx, width, g));
            body.push(logsFooter(lctx, width, g));
            const follow = lctx.ui.follow ? `${g.dot} on` : `${g.empty} off`;
            const pane: Pane = { top: 4, rows: lctx.visible, total: lctx.lines.length, visible: lctx.visible, scrollTop: logsTop(lctx) };
            return { body, hits, pane, hints: { left: `${g.up}${g.down} scroll   G end   F follow ${follow}   s save   c copy   ${others(tab)}`, right: polled } };
        }
    }
    if (tab === 'runs') {
        const runs = runsOf(state, ws, task);
        const visible = Math.max(1, ctx.layout.bodyRows - RUNS_CHROME_ROWS);
        body.push(...renderRuns(state, ws, task, visible, width, g));
        const top = state.view.runs.top;
        for (let i = top; i < Math.min(runs.length, top + visible); i++) hits.push({ row: 4 + (i - top), x0: 0, x1: width - 1, target: { kind: 'list', index: i } });
        const pane: Pane = { top: 4, rows: visible, total: runs.length, visible, scrollTop: top };
        return { body, hits, pane, hints: { left: `${g.up}${g.down} move   ${g.enter} inputs   ${others('runs')}`, right: `${formatInt(runs.length)} execution${runs.length === 1 ? '' : 's'}` } };
    }
    if (tab === 'reads') {
        const manifest = manifestOf(state.data.taskDetails[ws]?.[task]);
        const visible = Math.max(1, ctx.layout.bodyRows - TREE_CHROME_ROWS + 1);
        const reads = renderReads(manifest, state.view.reads.sel, state.view.reads.top, visible, width, g);
        body.push(...reads.lines);
        reads.rowLines.forEach((line, index) => {
            if (line >= reads.top && line < reads.top + visible) hits.push({ row: 3 + (line - reads.top), x0: 0, x1: width - 1, target: { kind: 'list', index } });
        });
        const pane: Pane = { top: 3, rows: visible, total: reads.total, visible, scrollTop: reads.top };
        return { body, hits, pane, hints: { left: `${g.up}${g.down} move   ${g.enter} open   ${others('reads')}`, right: '' } };
    }
    body.push(blank(width));
    return { body, hits, hints: { left: others(null), right: '' } };
});

registerViewHooks('task', {
    click: (target, event, state, controller) => {
        if (state.view.kind !== 'task') return false;
        if (state.view.tab === 'output') {
            if (target.kind === 'tree') { clickTree(state, controller, target.flat, target.twistX !== null && event.x === target.twistX); return true; }
            if (target.kind === 'toolbar') {
                if (target.action === 'save') void controller.execute('/save');
                else treeToolbar(state, controller, target.action);
                return true;
            }
        }
        return false;
    },
    scroll: (to, state, controller) => {
        if (state.view.kind !== 'task') return false;
        if (state.view.tab === 'output') { scrollTree(state, controller, to); return true; }
        if (isLogTab(state.view.tab)) { scrollLogs(state, controller, to); return true; }
        return false;
    },
    open: (state, controller) => {
        if (state.view.kind !== 'task') return;
        if (state.view.tab === 'output') treeOpen(state, controller);
        else if (state.view.tab === 'runs') controller.dispatch({ type: 'runs/expand', expanded: !state.view.runs.expanded });
        else if (state.view.tab === 'reads') openRead(state, controller);
    },
    tree: (action, state, controller) => (state.view.kind === 'task' && state.view.tab === 'output' ? treeKey(action, state, controller) : false),
    key: (action, state, controller) => {
        if (state.view.kind !== 'task') return false;
        if (isLogTab(state.view.tab)) return logsKey(action, state, controller);
        if (state.view.tab !== 'output') return false;
        if (action.kind === 'back' || action.kind === 'save' || action.kind === 'next' || action.kind === 'prev') return treeKey(action, state, controller);
        if (action.kind === 'toggle' && state.data.dataset[state.view.ws]?.[`.tasks.${state.view.task}.output`]?.mode.kind === 'not-indexed') return treeOpen(state, controller);
        return false;
    },
    command: async (command, state, controller) => {
        if (state.view.kind !== 'task') return false;
        if (state.view.tab === 'output') return treeCommand(command, state, controller);
        if (isLogTab(state.view.tab)) return logsCommand(command, state, controller);
        return false;
    },
});

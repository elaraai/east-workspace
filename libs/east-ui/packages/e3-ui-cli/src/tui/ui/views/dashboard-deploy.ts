/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Deploy-in-progress view helpers for the workspace dashboard: while a deploy
 * holds the workspace lock, renders the DEPLOY header and the INPUTS / RECORDS
 * intake and migration tables.
 *
 * @packageDocumentation
 */

import type { DeployProgress, LockStatus } from '@elaraai/e3-api-client';
import type { Glyphs } from '../../render/glyphs.js';
import { columnPlan, type Breakpoint } from '../../render/layout.js';
import { formatDuration, formatSize } from '../../render/text.js';
import { intakeCell, recordDeployCell, statusText } from '../../model/status.js';
import { b, blank, d, lrLine, t, type Line } from '../lines.js';
import { sectionLine, tableLine, tablePlan, type TableRow } from '../shell/widgets.js';

/** Context needed to render a deploy-in-progress column. */
export interface DeployViewCtx {
    g: Glyphs;
    now: number;
    columns: number;
    bp: Breakpoint;
}

/** The lock, when a deploy holds the workspace; null otherwise. */
export function deployOf(lock: LockStatus | null | undefined): LockStatus | null {
    return lock !== undefined && lock !== null && lock.state.operation.type === 'deployment' ? lock : null;
}

/** How far a deploy says it has got, once it has reported. */
export function deployProgressOf(lock: LockStatus): DeployProgress | null {
    return lock.progress.type === 'some' && lock.progress.value.type === 'deployment' ? lock.progress.value.value : null;
}

/**
 * The DEPLOY header's right side — what the deploy is doing and how far it has
 * got: `◔ TAKING IN · 2 of 6 files · 134.9 of 202.4 MB · 14.3 MB/s · ~5.2s left`
 * while its files come in, then `◔ MIGRATING` or `◔ BUILDING INDEXES` while a
 * record's step runs, and `◔ FINISHING` once its files and records are done.
 *
 * @param progress - What the deploy last reported
 * @param dctx - The dashboard context
 * @returns The spans
 */
export function deployPhase(progress: DeployProgress, dctx: DeployViewCtx): Line {
    const { sep, quarter } = dctx.g;
    const files = progress.files;
    const done = files.filter(file => file.step.type === 'done').length;
    const total = files.reduce((sum, file) => sum + Number(file.total), 0);
    const plural = `${files.length} file${files.length === 1 ? '' : 's'}`;
    if (done < files.length) {
        // The bytes past their hash: a file taking in, and every file in.
        const moved = files.reduce((sum, file) => sum + (file.step.type === 'done' ? Number(file.total) : file.step.type === 'taking_in' ? Number(file.bytes) : 0), 0);
        // `134.9 of 202.4 MB`: the unit once when both share it.
        const whole = formatSize(total);
        const part = formatSize(moved);
        const unit = whole.slice(whole.indexOf(' '));
        const seconds = (dctx.now - progress.startedAt.getTime()) / 1000;
        const rate = seconds > 0 ? moved / seconds : 0;
        const pace = rate > 0 ? ` ${sep} ${formatSize(rate)}/s ${sep} ~${formatDuration(((total - moved) / rate) * 1000)} left` : '';
        return [b(`${quarter} TAKING IN`, 'info'), d(` ${sep} ${done} of ${plural} ${sep} ${part.endsWith(unit) ? part.slice(0, -unit.length) : part} of ${whole}${pace}`)];
    }
    const running = progress.records.find(record => record.step.type === 'migrating' || record.step.type === 'indexing')?.step.type;
    const head = running === 'migrating' ? 'MIGRATING' : running === 'indexing' ? 'BUILDING INDEXES' : 'FINISHING';
    return [b(`${quarter} ${head}`, 'info'), ...(files.length > 0 ? [d(` ${sep} took in ${plural} ${sep} ${formatSize(total)}`)] : [])];
}

/**
 * The column while a deploy holds the workspace: the DEPLOY header, then the
 * normal screen's tables by type — INPUTS, a row per file source the deploy
 * takes in, and RECORDS, a row per record it deploys — each row with the step
 * the deploy is at with it.
 *
 * @param lock - The deploy's lock
 * @param dctx - The dashboard context
 * @returns The lines
 */
export function deployLines(lock: LockStatus, dctx: DeployViewCtx): Line[] {
    const g = dctx.g;
    const width = dctx.columns - 1;
    const progress = deployProgressOf(lock);
    if (progress === null) return [lrLine([t(' '), b('DEPLOY')], [b(`${g.quarter} STARTING`, 'info'), t(' ')], width)];
    const lines: Line[] = [lrLine([t(' '), b('DEPLOY')], [...deployPhase(progress, dctx), t(' ')], width)];
    const table = (title: string, kind: 'deployInputs' | 'deployRecords', rows: TableRow[]): void => {
        if (rows.length === 0) return;
        const plan = tablePlan(columnPlan(kind, dctx.bp), rows, width);
        lines.push(blank(width), sectionLine(title, '', width), tableLine(plan, null, false, width, g), ...rows.map(row => tableLine(plan, row, false, width, g)));
    };
    table('INPUTS', 'deployInputs', progress.files.map(file => {
        const cell = intakeCell(file, g);
        return { cells: { name: file.path.split('/').pop() ?? file.path, status: { text: statusText(cell, ' '), tone: cell.tone }, size: formatSize(Number(file.total)) } };
    }));
    table('RECORDS', 'deployRecords', progress.records.map(record => {
        const cell = recordDeployCell(record, g);
        const path = record.plan.record;
        return { cells: { name: path.split('/').pop() ?? path, status: { text: statusText(cell), tone: cell.tone }, indexes: record.indexes.length > 0 ? record.indexes.join(', ') : '—' } };
    }));
    return lines;
}

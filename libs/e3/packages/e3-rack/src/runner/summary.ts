/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { ranLocally, type RackPlacementEvent } from '../protocol/placement.js';

/** What a run's rack work came to. */
export interface RackRunSummary {
  /** The work racks claimed, by rack, in the order each first claimed some:
   *  each task, unit or call once, by the rack that first claimed it, though
   *  it was leased again */
  readonly placed: ReadonlyArray<{ readonly rackLabel: string; readonly tasks: number; readonly units: number; readonly calls: number }>;
  /** The leases that were queued with no rack having room for them */
  readonly waited: number;
  /** The longest any of them waited for a rack to claim it, in ms */
  readonly longestWaitMs: number;
  /** The units their rack stopped, at their cap or for its host's memory,
   *  which ran again */
  readonly ranAgain: number;
  /** The tries of transfers that failed and were followed by another */
  readonly transfersRetried: number;
  /** The work a rack was to run that this machine ran after all */
  readonly ranLocally: number;
}

/**
 * Counts a run's placement events into its summary.
 *
 * @example
 * const tally = new RackTally();
 * tally.add(event);
 * console.log(describeRackSummary(tally.take()));
 */
export class RackTally {
  private placed = new Map<string, { tasks: number; units: number; calls: number }>();
  private waited = 0;
  private longestWaitMs = 0;
  private ranAgain = 0;
  private transfersRetried = 0;
  private ranLocally = 0;

  /**
   * Counts one event.
   * @param event - A placement event of the run
   */
  add(event: RackPlacementEvent): void {
    if (event.kind === 'retried') { this.transfersRetried++; return; }
    if (event.kind === 'waiting') { this.waited++; return; }
    if (event.kind === 'outgrew') { if (event.againBytes !== undefined) this.ranAgain++; return; }
    if (event.kind === 'stopped') { this.ranAgain++; return; }
    if (event.where === 'rack') {
      if (event.waitedMs !== undefined) this.longestWaitMs = Math.max(this.longestWaitMs, event.waitedMs);
      // Work leased again was counted when it was first claimed
      if (event.again === true) return;
      const rack = this.placed.get(event.rackLabel) ?? { tasks: 0, units: 0, calls: 0 };
      if (event.role === 'task') rack.tasks++; else if (event.role === 'call') rack.calls++; else rack.units++;
      this.placed.set(event.rackLabel, rack);
    } else if (ranLocally(event)) this.ranLocally++;
  }

  /**
   * Takes what was counted since the last take: a session that serves several
   * runs, as a watch's does, sums each one up on its own.
   * @returns The summary
   */
  take(): RackRunSummary {
    const summary = this.peek();
    this.placed = new Map(); this.waited = 0; this.longestWaitMs = 0; this.ranAgain = 0; this.transfersRetried = 0; this.ranLocally = 0;
    return summary;
  }

  /**
   * What was counted since the last take, without taking it: a run's
   * placement record says it as the run goes.
   * @returns The summary
   */
  peek(): RackRunSummary {
    return { placed: [...this.placed].map(([rackLabel, counts]) => ({ rackLabel, ...counts })),
      waited: this.waited, longestWaitMs: this.longestWaitMs, ranAgain: this.ranAgain, transfersRetried: this.transfersRetried, ranLocally: this.ranLocally };
  }
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A run's rack work as the line a run ends with.
 *
 * @param summary - The run's summary
 * @returns Such as `Rack summary: 100 units on rack-a · 44 waited for capacity
 *   (longest 38 s) · 1 ran again · 2 transfers retried · 0 ran locally`, or
 *   `1 call on rack-a`, or undefined when no work went to a rack or came back
 *   from one
 *
 * @example
 * const line = describeRackSummary(rack.takeSummary());
 * if (line !== undefined) console.log(line);
 */
export function describeRackSummary(summary: RackRunSummary): string | undefined {
  if (summary.placed.length === 0 && summary.ranLocally === 0 && summary.transfersRetried === 0 && summary.waited === 0) return undefined;
  const placed = summary.placed.map((rack) =>
    `${[rack.tasks > 0 ? count(rack.tasks, 'task') : '', rack.units > 0 ? count(rack.units, 'unit') : '', rack.calls > 0 ? count(rack.calls, 'call') : '']
      .filter(Boolean).join(' and ')} on ${rack.rackLabel}`);
  const waited = `${summary.waited} waited for capacity${summary.waited > 0 ? ` (longest ${Math.round(summary.longestWaitMs / 1000)} s)` : ''}`;
  return `Rack summary: ${[...(placed.length > 0 ? placed : ['nothing ran on a rack']), waited, `${summary.ranAgain} ran again`,
    `${count(summary.transfersRetried, 'transfer')} retried`, `${summary.ranLocally} ran locally`].join(' · ')}`;
}

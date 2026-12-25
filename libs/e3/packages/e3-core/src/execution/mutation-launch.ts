/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's patch, staged beside its program on this machine: what a local
 * launch applies the program's delta with, in the program's own process
 * (#1990, #2100).
 *
 * Every collection the write may change is staged before the program runs, as
 * its manifest, unread (`record-launch.ts` names them). Which of them it
 * changes only the delta says, and the runner reads that: it asks for the
 * segments the changes land in, and a fetcher of the patch's own places each,
 * whatever the store. So a Save opens and links what it changes, not what the
 * record holds.
 *
 * Once the unit has run, only the jobs that changed something are stored.
 *
 * @packageDocumentation
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { UnitStepResult } from '@elaraai/east';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { planLaunch, type LaunchPlan } from '../record-launch.js';
import { storePatchOutputFile } from '../store-collection-file.js';
import type { StorageBackend } from '../storage/interfaces.js';
import type { LaunchTargets, MutationApply } from './interfaces.js';
import { giveDirectory, type ProcessSettings } from './processExec.js';
import { SegmentFetcher } from './segment-fetch.js';
import { UNIT_EMITTED_FILE, type PatchJob } from './unit-forms.js';

/**
 * The patch of one launch, staged in the launch's directory.
 *
 * @example
 * ```ts
 * const patch = await MutationPatch.stage(storage, repo, dir, targets, {});
 * const unit = await stageRunUnit(storage, repo, dir, task, inputs, threads, true, patch.jobs);
 * // … the unit runs, and its runner records `result` …
 * const apply = patch.refused(result.outcome) ?? await patch.store(result.steps);
 * await patch.stop();
 * ```
 */
export class MutationPatch {
  private constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    private readonly dir: string,
    private readonly plan: LaunchPlan,
    private readonly fetcher: SegmentFetcher,
  ) {}

  /**
   * Stages the patch of what a program emits, and starts placing what its
   * runner asks for.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param dir - The launch's directory
   * @param targets - What the program's output is applied to
   * @param owner - The user and group the runner runs as
   * @returns The patch
   * @throws {Error} When a collection's manifest, or an index's object, cannot be
   *   read.
   */
  static async stage(
    storage: StorageBackend, repo: string, dir: string, targets: LaunchTargets, owner: Pick<ProcessSettings, 'uid' | 'gid'>,
  ): Promise<MutationPatch> {
    const plan = await planLaunch(storage, repo, targets, UNIT_EMITTED_FILE);
    const fetcher = new SegmentFetcher(storage, repo, true, 'patch');
    await eachAtMost(plan.jobs, OBJECT_CONCURRENCY, async ({ base, job }) => {
      const file = path.join(dir, job.base);
      const segments = `${file}.segments`;
      await fs.mkdir(segments);
      // The runner asks for a segment by writing there
      await giveDirectory(segments, owner);
      await storage.objects.materialize(repo, base, file, { link: true });
      fetcher.addManifest(base, file);
    });
    for (const [name, ir] of plan.folds) await fs.writeFile(path.join(dir, name), ir);
    fetcher.start();
    return new MutationPatch(storage, repo, dir, plan, fetcher);
  }

  /** The jobs of the unit's patch, in the order a refusal is answered in. */
  get jobs(): PatchJob[] {
    return this.plan.jobs.map(({ job }) => job);
  }

  /** Why the record refuses the write, or `null` where its unit ended
   *  otherwise. */
  get refused(): LaunchPlan['refused'] {
    return this.plan.refused;
  }

  /**
   * Stores what the patch wrote.
   *
   * @param steps - What the unit's runner recorded of its steps, the patch the
   *   last
   * @returns The record's manifests
   * @throws {Error} When a job that changed something wrote no manifest, or one
   *   the store refuses. One that cannot be stored is thrown once every other
   *   has settled, so nothing reads the launch's directory after.
   */
  async store(steps: readonly UnitStepResult[]): Promise<MutationApply> {
    const unchanged = new Set(steps.at(-1)?.unchanged.map(Number));
    const manifests = new Map<number, string>();
    await eachAtMost([...this.plan.jobs.keys()].filter((at) => !unchanged.has(at)), OBJECT_CONCURRENCY, async (at) => {
      const { base, job } = this.plan.jobs[at]!;
      const manifest = await this.fetcher.manifest(path.join(this.dir, job.base));
      manifests.set(at, await storePatchOutputFile(this.storage, this.repo, { stored: base, manifest }, path.join(this.dir, job.output)));
    });
    return this.plan.stored(manifests);
  }

  /** What the patch was applied to, as the log of a launch that failed says it. */
  get said(): LaunchPlan['said'] {
    return this.plan.said;
  }

  /** Stops placing segments, once those in flight have landed. */
  stop(): Promise<void> {
    return this.fetcher.stop();
  }
}

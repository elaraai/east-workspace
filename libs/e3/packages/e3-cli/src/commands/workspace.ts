/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3 workspace commands - Workspace management
 */

import {
  workspaceCopy,
  workspaceCreate,
  workspaceDeploy,
  workspaceExport,
  workspaceList,
  workspaceRemove,
  workspaceGetState,
  workspaceStatus,
  packageImport,
  recordLoadPlanLine,
  packageRead,
  packageZipOpen,
  LocalStorage,
  WorkspaceExistsError,
  type TaskStatus,
  type WorkspaceStatusResult,
  LocalTaskRunner,
  type Budget,
  type InputPlan,
  type InputPolicy,
  type OutputsKept,
  type RecordIndexPlan,
  type RecordLoadPlan,
  type RecordPlan,
  type SchemaPolicy,
  type StorageBackend,
} from '@elaraai/e3-core';
import {
  workspaceCopy as workspaceCopyRemote,
  workspaceCreate as workspaceCreateRemote,
  workspaceDeploy as workspaceDeployRemote,
  workspaceExport as workspaceExportRemote,
  workspaceList as workspaceListRemote,
  workspaceRemove as workspaceRemoveRemote,
  workspaceStatus as workspaceStatusRemote,
  packageImport as packageImportRemote,
  packageGet as packageGetRemote,
  datasetSetStream,
  ApiError,
} from '@elaraai/e3-api-client';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DateTimeType, printFor, type EastTypeValue } from '@elaraai/east';
import e3, { DatasetFileTypeMismatchError, readDatasetFileHeader, sha256File } from '@elaraai/e3';
import { treePath, type ApiTaskStatus, type PackageObject, type TreePath } from '@elaraai/e3-types';
import { parseRepoLocation, parsePackageSpec, resolvePackageVersion, formatError, exitError, type RepoLocation } from '../utils.js';
import { loadPackageFile } from './load-package.js';
import { createProgress, formatBytes, type Progress } from '../progress.js';
import { deployJobText, intakeReporter, uploadReporter } from '../intake.js';
import { fileTransferSource } from '../file-transfer-source.js';
import { commandBudget, refuseRemoteBudget, type BudgetFlags } from './budget.js';
import { readFunctionManifests } from './function-manifests.js';

export const workspaceCommand = {
  /**
   * Create an empty workspace.
   */
  async create(repoArg: string, name: string): Promise<void> {
    try {
      const location = await parseRepoLocation(repoArg);

      if (location.type === 'local') {
        const storage = new LocalStorage();
        await workspaceCreate(storage, location.path, name);
      } else {
        await workspaceCreateRemote(location.baseUrl, location.repo, name, { token: location.token });
      }

      console.log(`Created workspace: ${name}`);
      console.log('Deploy a package with: e3 workspace deploy <repo> <ws> <pkg>[@<ver>]');
    } catch (err) {
      exitError(formatError(err));
    }
  },

  /**
   * Copy a workspace within its repository: the target becomes the source as
   * it is now — its package, its inputs, its records' heads and indexes and its
   * tasks' outputs — made, or replaced whole, its refs only written.
   */
  async copy(repoArg: string, from: string, to: string): Promise<void> {
    try {
      const location = await parseRepoLocation(repoArg);

      if (location.type === 'local') {
        await workspaceCopy(new LocalStorage(), location.path, from, to);
      } else {
        await workspaceCopyRemote(location.baseUrl, location.repo, from, to, { token: location.token });
      }

      console.log(`Copied workspace ${from} to ${to}`);
    } catch (err) {
      exitError(formatError(err));
    }
  },

  /**
   * Deploy a package to a workspace.
   *
   * Three modes:
   *   - With `pkgSpec`: deploy an already-imported package by name[@version].
   *   - With `--from-zip <path>`: import the zip first, create the workspace if
   *     missing, then deploy. Replaces the legacy `workspace import` command.
   *   - With `--from-source <file.ts>`: bundle the source into a package, then
   *     deploy it as `--from-zip` does.
   *
   * A package's `file` sources are read on THIS machine in every mode: a local
   * deploy adopts them, a remote one checks each before touching the remote
   * workspace and uploads it after the deploy. `--skip-file-sources` leaves them
   * unset instead.
   *
   * A deploy says what it decides for each record, index and input: `--schema`
   * says what it does with a record it cannot keep as it is, `--inputs` what it
   * does with an input someone set, `--allow-drop-records` lets it drop a
   * record the package no longer declares, and `--plan` says it all and writes
   * nothing. A server runs the deploy as a job, which this polls.
   *
   * A plan from a zip or a source imports nothing: locally it reads the package
   * from the zip where it is, and a server, which plans only a package it
   * holds, is refused one, naming the import that comes first.
   */
  async deploy(
    repoArg: string,
    ws: string,
    pkgSpec: string | undefined,
    options: BudgetFlags & {
      fromZip?: string; fromSource?: string; functions?: string[]; quiet?: boolean; skipFileSources?: boolean;
      schema?: string; inputs?: string; allowDropRecords?: boolean; plan?: boolean;
    } = {},
  ): Promise<void> {
    try {
      const modes = [pkgSpec, options.fromZip, options.fromSource].filter(Boolean);
      if (modes.length === 0) {
        exitError('Provide a package spec (e.g. hello@1.0.0), --from-zip <path>, or --from-source <file.ts>');
      }
      if (modes.length > 1) {
        exitError('Provide exactly one of: package spec, --from-zip, --from-source');
      }

      const location = await parseRepoLocation(repoArg);
      const schema = schemaPolicy(options.schema);
      const inputs = inputPolicy(options.inputs);
      if (location.type === 'remote') refuseRemoteBudget(options);

      const progress = createProgress({ quiet: options.quiet === true });
      const target: DeployTarget = {
        location, repoArg, ws, progress, skipFileSources: options.skipFileSources === true,
        ...(schema !== undefined && { schema }),
        ...(inputs !== undefined && { inputs }),
        allowDropRecords: options.allowDropRecords === true,
        plan: options.plan === true,
        ...(location.type === 'local' && { budget: commandBudget(options) }),
      };

      // --from-source mode: bundle the TS source into a package, then import + deploy
      if (options.fromSource) {
        // Refused before the source is bundled: the zip it becomes is gone
        // once the command ends, so the refusal cannot name it.
        if (target.plan && location.type === 'remote') {
          exitError(
            `--plan writes nothing, and a server plans only a package it holds: export ${options.fromSource}'s package ` +
            `to a zip with e3.export, import it with \`e3 package import ${repoArg} <zip>\`, then plan with ` +
            `\`e3 workspace deploy ${repoArg} ${ws} <name>@<version> --plan\``,
          );
        }
        await deployFromSource(target, options.fromSource, options.functions ?? []);
        return;
      }

      // --from-zip mode: import then deploy
      if (options.fromZip) {
        await deployFromZip(target, options.fromZip);
        return;
      }

      // A bare name deploys the greatest version the repository holds, resolved
      // here, so the package this command checks the file sources of is exactly
      // the one deployed
      const { name, version: named } = parsePackageSpec(pkgSpec!);
      const version = await resolvePackageVersion(location, name, named);

      if (location.type === 'local') {
        await deployLocal(target, new LocalStorage(), location.path, name, version);
      } else {
        await deployRemote(target, name, version);
      }

      // The version deployed, which a bare name does not say
      if (!target.plan) console.log(`Deployed ${name}@${version} to workspace: ${ws}`);
    } catch (err) {
      exitError(formatError(err));
    }
  },

  /**
   * Export workspace as a package.
   */
  async export(
    repoArg: string,
    ws: string,
    zipPath: string,
    options: { name?: string; version?: string; quiet?: boolean }
  ): Promise<void> {
    try {
      const location = await parseRepoLocation(repoArg);
      // Step-level progress on stderr (#311); stdout keeps the machine summary.
      const progress = createProgress({ quiet: options.quiet === true });

      if (location.type === 'local') {
        const storage = new LocalStorage();
        const result = await workspaceExport(storage, location.path, ws, zipPath, options.name, options.version);

        if (!progress.quiet) {
          console.log(`Exported workspace ${ws} as ${result.name}@${result.version}`);
          console.log(`  Output: ${zipPath}`);
          console.log(`  Package hash: ${result.packageHash.slice(0, 12)}...`);
          console.log(`  Objects: ${result.objectCount}`);
        }
      } else {
        // Remote export - async transfer protocol with progress
        const step = progress.step(`exporting workspace ${ws}`);
        let zipBytes;
        try {
          zipBytes = await workspaceExportRemote(
            location.baseUrl, location.repo, ws,
            { token: location.token },
            {
              name: options.name,
              version: options.version,
              onProgress: (p) => {
                if (p.type === 'exporting') {
                  step.update(`exporting… ${p.value.objectsProcessed} objects`);
                } else if (p.type === 'pending' || p.type === 'uploading') {
                  step.update('exporting… waiting for server');
                }
              },
              onDownloadProgress: (downloaded, total) => {
                step.update(`downloading ${formatBytes(downloaded)}/${formatBytes(total)}`);
              },
            },
          );
        } catch (err) {
          step.fail();
          throw err;
        }
        writeFileSync(zipPath, zipBytes);
        step.done(`exported workspace ${ws} (${formatBytes(zipBytes.length)})`);

        if (!progress.quiet) {
          console.log(`Exported workspace ${ws}`);
          console.log(`  Output: ${zipPath}`);
          console.log(`  Size: ${zipBytes.length} bytes`);
        }
      }
    } catch (err) {
      exitError(formatError(err));
    }
  },


  /**
   * List workspaces.
   */
  async list(repoArg: string): Promise<void> {
    try {
      const location = await parseRepoLocation(repoArg);

      if (location.type === 'local') {
        const storage = new LocalStorage();
        const workspaces = await workspaceList(storage, location.path);

        if (workspaces.length === 0) {
          console.log('No workspaces');
          return;
        }

        console.log('Workspaces:');
        for (const ws of workspaces) {
          const state = await workspaceGetState(storage, location.path, ws);
          if (state) {
            console.log(`  ${ws} (${state.packageName}@${state.packageVersion})`);
          } else {
            console.log(`  ${ws} (not deployed)`);
          }
        }
      } else {
        // Remote - workspaceListRemote returns WorkspaceInfo[] with package info
        const workspaces = await workspaceListRemote(location.baseUrl, location.repo, { token: location.token });

        if (workspaces.length === 0) {
          console.log('No workspaces');
          return;
        }

        console.log('Workspaces:');
        for (const info of workspaces) {
          if (info.deployed && info.packageName.type === 'some') {
            const pkgVersion = info.packageVersion.type === 'some' ? info.packageVersion.value : 'unknown';
            console.log(`  ${info.name} (${info.packageName.value}@${pkgVersion})`);
          } else {
            console.log(`  ${info.name} (not deployed)`);
          }
        }
      }
    } catch (err) {
      exitError(formatError(err));
    }
  },

  /**
   * Remove a workspace.
   */
  async remove(repoArg: string, ws: string): Promise<void> {
    try {
      const location = await parseRepoLocation(repoArg);

      if (location.type === 'local') {
        const storage = new LocalStorage();
        await workspaceRemove(storage, location.path, ws);
        console.log(`Removed workspace: ${ws}`);
        console.log('Run `e3 repo gc` to reclaim disk space');
      } else {
        await workspaceRemoveRemote(location.baseUrl, location.repo, ws, { token: location.token });
        console.log(`Removed workspace: ${ws}`);
      }
    } catch (err) {
      exitError(formatError(err));
    }
  },

  /**
   * Show detailed workspace status.
   */
  async status(repoArg: string, ws: string): Promise<void> {
    try {
      const location = await parseRepoLocation(repoArg);

      let status: WorkspaceStatusResult;

      if (location.type === 'local') {
        const storage = new LocalStorage();
        status = await workspaceStatus(storage, new LocalTaskRunner(location.path), location.path, ws);
      } else {
        const remoteStatus = await workspaceStatusRemote(location.baseUrl, location.repo, ws, { token: location.token });
        // Convert remote status to local format
        status = {
          workspace: remoteStatus.workspace,
          lock: remoteStatus.lock.type === 'some' ? {
            pid: Number(remoteStatus.lock.value.pid),
            acquiredAt: remoteStatus.lock.value.acquiredAt,
            operation: remoteStatus.lock.value.command.type === 'some' ? remoteStatus.lock.value.command.value : undefined,
          } : null,
          datasets: remoteStatus.datasets.map(d => ({
            path: d.path,
            status: { type: d.status.type },
            hash: d.hash.type === 'some' ? d.hash.value : null,
            isTaskOutput: d.isTaskOutput,
            producedBy: d.producedBy.type === 'some' ? d.producedBy.value : null,
          })),
          records: remoteStatus.records,
          tasks: remoteStatus.tasks.map(t => ({
            name: t.name,
            hash: t.hash,
            status: remoteTaskStatus(t.status),
            inputs: t.inputs,
            output: t.output,
            dependsOn: t.dependsOn,
            peakBytes: t.peakBytes.type === 'some' ? Number(t.peakBytes.value) : null,
            stopped: t.stopped.type === 'some' ? t.stopped.value : null,
          })),
          summary: {
            datasets: {
              total: Number(remoteStatus.summary.datasets.total),
              unset: Number(remoteStatus.summary.datasets.unset),
              stale: Number(remoteStatus.summary.datasets.stale),
              upToDate: Number(remoteStatus.summary.datasets.upToDate),
            },
            tasks: {
              total: Number(remoteStatus.summary.tasks.total),
              upToDate: Number(remoteStatus.summary.tasks.upToDate),
              ready: Number(remoteStatus.summary.tasks.ready),
              waiting: Number(remoteStatus.summary.tasks.waiting),
              inProgress: Number(remoteStatus.summary.tasks.inProgress),
              failed: Number(remoteStatus.summary.tasks.failed),
              error: Number(remoteStatus.summary.tasks.error),
              staleRunning: Number(remoteStatus.summary.tasks.staleRunning),
            },
          },
        };
      }

      console.log(`Workspace: ${status.workspace}`);
      console.log('');

      // Lock status
      if (status.lock) {
        console.log('Lock:');
        console.log(`  Held by PID ${status.lock.pid}`);
        console.log(`  Since: ${printFor(DateTimeType)(status.lock.acquiredAt)} UTC`);
        if (status.lock.operation) {
          console.log(`  Operation: ${status.lock.operation}`);
        }
        console.log('');
      }

      // Summary
      console.log('Summary:');
      console.log(`  Datasets: ${status.summary.datasets.upToDate} up-to-date, ${status.summary.datasets.stale} stale, ${status.summary.datasets.unset} unset`);

      // Build task summary line - only include non-zero counts
      const taskParts: string[] = [];
      if (status.summary.tasks.upToDate > 0) taskParts.push(`${status.summary.tasks.upToDate} up-to-date`);
      if (status.summary.tasks.ready > 0) taskParts.push(`${status.summary.tasks.ready} ready`);
      if (status.summary.tasks.waiting > 0) taskParts.push(`${status.summary.tasks.waiting} waiting`);
      if (status.summary.tasks.inProgress > 0) taskParts.push(`${status.summary.tasks.inProgress} in-progress`);
      if (status.summary.tasks.failed > 0) taskParts.push(`${status.summary.tasks.failed} failed`);
      if (status.summary.tasks.error > 0) taskParts.push(`${status.summary.tasks.error} error`);
      if (status.summary.tasks.staleRunning > 0) taskParts.push(`${status.summary.tasks.staleRunning} stale-running`);
      console.log(`  Tasks: ${taskParts.join(', ') || 'none'}`);
      console.log('');

      // Tasks section
      if (status.tasks.length > 0) {
        console.log('Tasks:');
        for (const task of status.tasks) {
          const statusStr = formatTaskStatus(task.status);
          console.log(`  ${task.name}: ${statusStr}`);
          if (task.dependsOn.length > 0) {
            console.log(`    depends on: ${task.dependsOn.join(', ')}`);
          }
        }
        console.log('');
      }

      // Datasets section (only show non-up-to-date ones for brevity)
      const nonUpToDate = status.datasets.filter(d => d.status.type !== 'up-to-date');
      if (nonUpToDate.length > 0) {
        console.log('Datasets needing attention:');
        for (const dataset of nonUpToDate) {
          const statusStr = dataset.status.type === 'unset' ? 'unset' : 'stale';
          const producer = dataset.producedBy ? ` (from ${dataset.producedBy})` : ' (input)';
          console.log(`  ${dataset.path}: ${statusStr}${producer}`);
        }
      } else if (status.datasets.length > 0) {
        console.log('All datasets up-to-date');
      }
    } catch (err) {
      exitError(formatError(err));
    }
  },
};

/** Where a deploy lands and how it treats file sources — shared by every mode. */
interface DeployTarget {
  location: RepoLocation;
  /** The repository argument as the user gave it, for the commands we print. */
  repoArg: string;
  ws: string;
  progress: Progress;
  /** Leave the package's `file` sources unset instead of reading them. */
  skipFileSources: boolean;
  /** What the deploy does with a record it cannot keep as it is; its
   *  default, `migrate`, when absent. */
  schema?: SchemaPolicy;
  /** What the deploy does with an input someone set; its default,
   *  `keep-edited`, when absent. */
  inputs?: InputPolicy;
  /** Let the deploy drop a record the package no longer declares. */
  allowDropRecords: boolean;
  /** Say what the deploy would do, and write nothing. */
  plan: boolean;
  /** The budget a local deploy's migrations, index builds and intake units
   *  take from. */
  budget?: Budget;
}

/**
 * The `--schema` policy a command was given, or undefined when it was given
 * none.
 *
 * @param value - The option's value
 * @returns The policy
 */
export function schemaPolicy(value: string | undefined): SchemaPolicy | undefined {
  if (value === undefined) return undefined;
  if (value === 'migrate' || value === 'fail' || value === 'reset') return value;
  exitError(`--schema takes migrate, fail or reset, not '${value}'`);
}

/**
 * The `--inputs` policy a command was given, or undefined when it was given
 * none.
 *
 * @param value - The option's value
 * @returns The policy
 */
export function inputPolicy(value: string | undefined): InputPolicy | undefined {
  if (value === undefined) return undefined;
  if (value === 'reset' || value === 'keep-edited') return value;
  exitError(`--inputs takes reset or keep-edited, not '${value}'`);
}

/** What a deploy decided for a record, as a line the CLI prints. */
export function recordPlanLine(plan: RecordPlan): string {
  const { action } = plan;
  switch (action.type) {
    case 'mint': return `mint record ${plan.record}`;
    case 'keep': return `keep record ${plan.record}${action.value.deploy ? ', with a $deploy commit: the package under it changed' : ''}`;
    case 'migrate': return `migrate record ${plan.record}: ${action.value.steps.join(', ')}`;
    case 'reset': return `reset record ${plan.record}: it ${action.value.reason}`;
    case 'unassign': return `unassign record ${plan.record}, for its first state to be committed again: it ${action.value.reason}`;
    case 'drop': return `drop record ${plan.record}, with its state and history`;
    case 'refused': return `refuse record ${plan.record}: it ${action.value.reason}`;
    case 'unassigned': return `leave record ${plan.record} unassigned: the package declares no initial value, so its first state is committed from outside`;
  }
}

/**
 * How a record a deploy left unassigned gets its first state, where the deploy
 * went: `e3 seed` for a local repository, which takes a local one; a server's
 * host commits it through its own intake.
 *
 * @param target - The deploy
 * @param records - The records' ref paths, such as `records/orders`
 * @returns The lines to print
 */
export function seedHint(target: Pick<DeployTarget, 'location' | 'repoArg' | 'ws'>, records: readonly string[]): string[] {
  if (records.length === 0) return [];
  if (target.location.type === 'remote') {
    return [`A server's host commits a record's first state through its own intake (e3 seed takes a local repository).`];
  }
  return records.map((record) => {
    const name = record.split('/').pop() ?? record;
    return `Commit ${name}'s first state with: e3 seed ${target.repoArg} ${name} <file.beast2> -w ${target.ws}`;
  });
}

/** What a deploy decided for an input, as a line the CLI prints. */
export function inputPlanLine(plan: InputPlan): string {
  const { action } = plan;
  switch (action.type) {
    case 'package': return `give input ${plan.input} the package's value`;
    case 'keep': return `keep input ${plan.input}, as it was set in the workspace`;
    case 'reset': return `reset input ${plan.input}: it ${action.value.reason}`;
    case 'file': return action.value.taken
      ? `take input ${plan.input} from its file, ${action.value.path}`
      : `leave input ${plan.input} unset for its file, ${action.value.path}, which this deploy does not read`;
    case 'drop': return `drop input ${plan.input}, with its value`;
  }
}

/** How many of the tasks whose outputs a deploy kept its line names. */
const KEPT_NAMED = 10;

/**
 * What a deploy says of the task outputs it kept from earlier runs, as a line
 * the CLI prints.
 *
 * @param tasks - The tasks whose outputs it kept, in dependency order
 * @returns The line, or null when it kept none
 */
export function outputsKeptLine(tasks: readonly string[]): string | null {
  if (tasks.length === 0) return null;
  const named = tasks.length <= KEPT_NAMED ? tasks.join(', ')
    : `${tasks.slice(0, KEPT_NAMED).join(', ')} and ${tasks.length - KEPT_NAMED} more`;
  return `kept ${tasks.length} task ${tasks.length === 1 ? 'output' : 'outputs'} from earlier runs: ${named}`;
}

/**
 * What a deploy says when it stopped short of keeping every task output it
 * could have — its time ran out, or the store failed it — as a line the CLI
 * prints. The deploy itself succeeded.
 *
 * @param kept - What the deploy kept
 * @returns The line, or null when it did not stop short
 */
export function outputsStoppedLine(kept: OutputsKept): string | null {
  if (kept.stopped === null) return null;
  const left = kept.left === 1 ? '1 task' : `${kept.left} tasks`;
  return `kept no more task outputs (${kept.stopped}); ${left} left for the next run`;
}

/**
 * What a deploy says about each record, index and input it decides for: every
 * decision under `--plan`, and otherwise the ones that change something or
 * keep what someone set.
 *
 * @remarks
 * A local deploy says each as it decides it, before the migration or index
 * build it names runs, since those are the parts of a deploy that take
 * minutes. A server's job reports them all once it has finished. Once it has
 * said them, a deploy that kept an input someone set names the flag that
 * resets it, one under `--inputs reset` that reset one says how to keep it,
 * and a record left unassigned, or sent back to it, names how its first state
 * is committed where the deploy went ({@link seedHint}).
 *
 * @param target - The deploy
 * @returns Where the deploy's decisions go, the end of a deploy, and the end of
 *   a plan, which fails when the deploy would be refused
 */
function deployReporter(target: DeployTarget): {
  onRecordPlan: (plan: RecordPlan) => void;
  onRecordLoad: (plan: RecordLoadPlan) => void;
  onRecordIndex: (plan: RecordIndexPlan) => void;
  onInputPlan: (plan: InputPlan) => void;
  onOutputsKept: (kept: OutputsKept) => void;
  endDeploy: () => void;
  endPlan: () => void;
} {
  let refused = 0;
  let resetByPolicy = 0;
  let kept = 0;
  const unassigned: string[] = [];
  const endDeploy = (): void => {
    if (resetByPolicy > 0) console.log('Deploy without --inputs reset to keep the inputs people set.');
    if (kept > 0) {
      console.log(target.plan
        ? "The deploy keeps the inputs people set; deploy with --inputs reset to give them the package's values."
        : "Kept the inputs people set; deploy with --inputs reset to give them the package's values.");
    }
    for (const line of seedHint(target, unassigned)) console.log(line);
  };
  return {
    onRecordPlan: (plan) => {
      const action = plan.action.type;
      if (action === 'refused') refused++;
      if (action === 'unassigned' || action === 'unassign') unassigned.push(plan.record);
      if (target.plan || action === 'migrate' || action === 'reset' || action === 'unassign' || action === 'drop' || action === 'unassigned') {
        console.log(`  ${recordPlanLine(plan)}`);
      }
    },
    onRecordLoad: (plan) => { console.log(`  ${recordLoadPlanLine(plan)}`); },
    onRecordIndex: (plan) => {
      if (target.plan || plan.action.type !== 'keep') console.log(`  ${plan.action.type} index ${plan.record}.${plan.index}`);
    },
    onInputPlan: (plan) => {
      const action = plan.action.type;
      if (plan.action.type === 'reset' && plan.action.value.policy) resetByPolicy++;
      if (action === 'keep') kept++;
      if (target.plan || action === 'keep' || action === 'reset' || action === 'drop') console.log(`  ${inputPlanLine(plan)}`);
    },
    onOutputsKept: (kept) => {
      const line = outputsKeptLine(kept.tasks);
      if (line !== null) console.log(`  ${line}`);
      const short = outputsStoppedLine(kept);
      if (short !== null) console.log(`  ${short}`);
    },
    endDeploy,
    endPlan: () => {
      endDeploy();
      if (refused > 0) exitError(`the deploy would be refused: ${refused === 1 ? 'a record' : `${refused} records`}, above`);
      console.log('A plan: nothing was written.');
    },
  };
}

/**
 * Deploy an imported package to a LOCAL workspace, saying what the deploy
 * decides for each record, index and input, and the task outputs it kept from
 * earlier runs; with `--plan`, only saying what it decides. A plan's package
 * may be read through a view of a zip, which the repository does not hold.
 *
 * @remarks
 * The package's `file` sources are taken in as many at a time as the budget
 * has cores, each saying how far it has got: intake units on the runners take
 * each in, in pieces, their runner processes taking cores from the budget.
 */
async function deployLocal(target: DeployTarget, storage: StorageBackend, repoPath: string, name: string, version: string): Promise<void> {
  const report = deployReporter(target);
  const intake = intakeReporter(target.progress);
  try {
    await workspaceDeploy(storage, repoPath, target.ws, name, version, {
      resolveFileSources: !target.skipFileSources,
      runner: new LocalTaskRunner(repoPath, target.budget),
      ...(target.schema !== undefined && { schema: target.schema }),
      ...(target.inputs !== undefined && { inputs: target.inputs }),
      allowDropRecords: target.allowDropRecords,
      plan: target.plan,
      onRecordPlan: report.onRecordPlan,
      onRecordLoad: report.onRecordLoad,
      onRecordIndex: report.onRecordIndex,
      onInputPlan: report.onInputPlan,
      onOutputsKept: report.onOutputsKept,
      sourceConcurrency: target.budget?.cores ?? 1,
      onSourceProgress: (progress) => intake.report(progress),
    });
  } catch (err) {
    intake.fail();
    throw err;
  }
  if (target.plan) {
    report.endPlan();
    return;
  }
  report.endDeploy();
  if (target.skipFileSources) {
    reportSkippedFileSources(target, fileSourcesOf(await packageRead(storage, repoPath, name, version)));
  }
}

/**
 * The warnings a server's deploy answered that the CLI prints: each, but one
 * about an input of the package's `file` sources, which the CLI says itself
 * as it sends the file, or as it leaves it unset under `--skip-file-sources`.
 * A server's deploy warns, among others, when it stopped short of keeping
 * every task output it could have, and says when a load takes the code the
 * deploy changes, which its plan says too.
 *
 * @param warnings - The deploy's warnings, as its result carries them
 * @param fileSources - The names of the package's `file`-source inputs
 * @returns The lines to print
 */
export function remoteDeployWarnings(warnings: readonly string[], fileSources: readonly string[]): string[] {
  return warnings.filter((warning) => !fileSources.some((name) => warning.startsWith(`input '${name}' `)));
}

/** A package's path-initialised input, as a deploy completes it. */
interface FileSource {
  /** The input's name (`table`), as `<ws>.<name>` paths spell it. */
  name: string;
  /** Its dataset path (`.inputs.table`). */
  treePath: TreePath;
  /** The absolute path recorded when the package was exported. */
  file: string;
  /** The type the package declares for the input. */
  type: EastTypeValue;
}

/**
 * The `file` sources a package declares, with each input's dataset path and
 * declared type.
 */
function fileSourcesOf(pkg: PackageObject): FileSource[] {
  const sources: FileSource[] = [];
  for (const [refPath, source] of pkg.sources) {
    const { path: datasetPath, structure } = treePath(pkg.data.structure, ...refPath.split('/'));
    if (structure.type !== 'value') {
      throw new Error(`the package declares a file source for '${refPath}', which is not a dataset`);
    }
    sources.push({
      name: refPath.split('/').pop() ?? refPath,
      treePath: datasetPath,
      file: source.value.path,
      type: structure.value.type,
    });
  }
  return sources;
}

/**
 * Check a `file` source on this machine — readable, indexed where the input is a
 * collection, and of the type the package declares — so a remote deploy that
 * could not complete fails before it touches the remote workspace, as a local
 * deploy fails before its wipe.
 */
function checkFileSource(target: DeployTarget, source: FileSource): void {
  try {
    readDatasetFileHeader(source.file, `input '${source.name}'`, source.type);
  } catch (err) {
    if (err instanceof DatasetFileTypeMismatchError) throw err;
    throw new Error(
      `${err instanceof Error ? err.message : String(err)} — a file source is read on the machine that deploys the package: ` +
      `deploy from where the delivery is, or pass --skip-file-sources and set it afterwards with ` +
      `e3 dataset set ${target.repoArg} ${target.ws}.${source.name} --from-file <path>`
    );
  }
}

/** Name the inputs a `--skip-file-sources` deploy left unset, and how to set each. */
function reportSkippedFileSources(target: DeployTarget, sources: FileSource[]): void {
  if (target.progress.quiet) return;
  for (const source of sources) {
    console.log(
      `Left ${target.ws}.${source.name} unset (file source ${source.file}); set it with: ` +
      `e3 dataset set ${target.repoArg} ${target.ws}.${source.name} --from-file ${source.file}`
    );
  }
}

/** How many file sources a remote deploy uploads at once. */
const UPLOAD_CONCURRENCY = 4;

/**
 * Deploy an imported package to a REMOTE workspace, completing its `file`
 * sources from this machine; with `--plan`, only saying what it would do.
 *
 * @remarks
 * The server runs the deploy as a job, which this polls, saying what the job
 * says it is doing — migrating a record, building an index — and what it
 * decided for each record, index and input once it has finished.
 *
 * A `file` source names a path on the machine that exported the package, and
 * the server never opens it: it leaves those inputs unassigned. So each source
 * is checked HERE before the remote workspace is touched, the server deploys,
 * and each delivery is then streamed over the dataset transfer protocol, whose
 * commit runs the same validation a local deploy's adopt does. The transfer
 * dedups on the hash, so a redeploy whose delivery has not changed costs one
 * round trip and no bytes. The deliveries are uploaded a few at a time, as a
 * local deploy takes them in side by side, one live line naming those in
 * flight: how far each hash has got, then what the server's commit is doing
 * with it. The first failure is reported at once. A plan writes nothing, so it
 * reads no source.
 */
async function deployRemote(target: DeployTarget, name: string, version: string): Promise<void> {
  const { location, ws, progress } = target;
  if (location.type !== 'remote') throw new Error('deployRemote needs a remote repository');
  const auth = { token: location.token };

  const sources = fileSourcesOf(await packageGetRemote(location.baseUrl, location.repo, name, version, auth));
  if (!target.skipFileSources && !target.plan) {
    for (const source of sources) checkFileSource(target, source);
  }

  const doing = target.plan ? 'planning' : 'deploying';
  const deployStep = progress.step(`${doing} ${name}@${version} to workspace ${ws}`);
  let result;
  try {
    result = await workspaceDeployRemote(location.baseUrl, location.repo, ws, `${name}@${version}`, auth, {
      ...(target.schema !== undefined && { schema: target.schema }),
      ...(target.inputs !== undefined && { inputs: target.inputs }),
      allowDropRecords: target.allowDropRecords,
      plan: target.plan,
      onProgress: (p) => {
        const now = p.type === 'pending' ? 'waiting for server'
          : p.value.type === 'some' ? deployJobText(p.value.value) : 'running on the server';
        deployStep.update(`${doing}… ${now}`);
      },
    });
  } catch (err) {
    deployStep.fail();
    throw err;
  }
  deployStep.done(`${target.plan ? 'planned' : 'deployed'} ${name}@${version} to workspace ${ws}`);

  const report = deployReporter(target);
  for (const plan of result.records) report.onRecordPlan(plan);
  for (const plan of result.indexes) report.onRecordIndex(plan);
  for (const plan of result.inputs) report.onInputPlan(plan);
  const warnings = remoteDeployWarnings(result.warnings, sources.map((source) => source.name));
  if (target.plan) {
    for (const line of warnings) console.log(`  ${line}`);
    report.endPlan();
    return;
  }
  report.endDeploy();
  for (const line of warnings) console.log(`  ${line}`);

  if (target.skipFileSources) {
    reportSkippedFileSources(target, sources);
    return;
  }
  if (sources.length === 0) return;
  const sized = sources.map((source) => ({
    source,
    size: readDatasetFileHeader(source.file, `input '${source.name}'`, source.type).size,
  }));
  const upload = uploadReporter(progress, sized.length, sized.reduce((sum, { size }) => sum + size, 0));
  let next = 0;
  let failed = false;
  const uploader = async (): Promise<void> => {
    // Files are claimed one at a time; once one fails the rest are left unsent.
    for (let index = next++; index < sized.length && !failed; index = next++) {
      const { source, size } = sized[index]!;
      const file = upload.start(source.name, size);
      try {
        const hash = await sha256File(source.file, (read) => file.hashing(read));
        file.sending();
        await datasetSetStream(
          location.baseUrl, location.repo, ws, source.treePath,
          fileTransferSource(source.file, size, hash),
          auth,
          { onCommitProgress: (intake) => file.committing(intake) },
        );
        file.done(`uploaded ${ws}.${source.name} (${formatBytes(size)}, ${hash.slice(0, 12)}...)`);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  try {
    // The first failure is reported without waiting on the uploads in flight,
    // which end with the command.
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, sized.length) }, uploader));
  } catch (err) {
    upload.fail();
    throw err;
  }
}

/**
 * Import a zip, ensure the workspace exists, and deploy; with `--plan`, say
 * what the deploy would do, and import nothing.
 *
 * Used by `workspace deploy --from-zip` and `--from-source`.
 *
 * @remarks
 * A plan writes nothing, so it imports nothing. Locally it reads the package
 * from the zip where it is, through a view of the repository with the zip laid
 * over it, and creates no workspace: it plans every record of a missing one as
 * minted. A server plans only a package it holds, so a plan against one is
 * refused, naming the import that comes first.
 */
async function deployFromZip(target: DeployTarget, zipPath: string): Promise<void> {
  const { location, repoArg, ws, progress } = target;
  if (target.plan) {
    const zip = await packageZipOpen(zipPath);
    try {
      if (location.type === 'remote') {
        throw new Error(
          `--plan writes nothing, and a server plans only a package it holds: import ${zipPath} with ` +
          `\`e3 package import ${repoArg} ${zipPath}\`, then plan with ` +
          `\`e3 workspace deploy ${repoArg} ${ws} ${zip.name}@${zip.version} --plan\``,
        );
      }
      progress.phase(`read ${zip.name}@${zip.version} (${zip.objectCount} objects), importing nothing`);
      await deployLocal(target, zip.view(new LocalStorage()), location.path, zip.name, zip.version);
    } finally {
      zip.close();
    }
    return;
  }

  let name: string;
  let version: string;
  let packageHash: string;
  let objectCount: number;

  if (location.type === 'local') {
    const storage = new LocalStorage();
    const step = progress.step(`importing ${path.basename(zipPath)}`);
    const result = await packageImport(storage, location.path, zipPath);
    name = result.name;
    version = result.version;
    packageHash = result.packageHash;
    objectCount = result.objectCount;
    step.done(`imported ${name}@${version} (${objectCount} objects)`);

    try {
      await workspaceCreate(storage, location.path, ws);
    } catch (err) {
      if (!(err instanceof WorkspaceExistsError)) throw err;
    }
    await deployLocal(target, storage, location.path, name, version);
  } else {
    const zipBytes = readFileSync(zipPath);
    // Upload + server-side import progress (#311) — byte counter while the
    // zip streams up, then the server's per-object import counter.
    const step = progress.step(`uploading package (${formatBytes(zipBytes.byteLength)})`);
    let result;
    try {
      result = await packageImportRemote(
        location.baseUrl, location.repo, new Uint8Array(zipBytes),
        { token: location.token },
        {
          onUploadProgress: (uploaded, total) => {
            step.update(`uploading package ${formatBytes(uploaded)}/${formatBytes(total)}`);
          },
          onProgress: (p) => {
            if (p.type === 'importing') {
              step.update(`importing… ${p.value.objectsProcessed} objects processed`);
            } else if (p.type === 'pending' || p.type === 'downloading') {
              step.update('importing… waiting for server');
            }
          },
        },
      );
    } catch (err) {
      step.fail();
      throw err;
    }
    name = result.name;
    version = result.version;
    packageHash = result.packageHash;
    objectCount = Number(result.objectCount);
    step.done(`imported ${name}@${version} (${objectCount} objects)`);

    try {
      await workspaceCreateRemote(location.baseUrl, location.repo, ws, { token: location.token });
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'workspace_exists')) throw err;
    }
    await deployRemote(target, name, version);
  }

  if (!progress.quiet) {
    console.log(`Imported ${name}@${version}`);
    console.log(`  Package hash: ${packageHash.slice(0, 12)}...`);
    console.log(`  Objects: ${objectCount}`);
    console.log(`Deployed to workspace: ${ws}`);
  }
}

/**
 * Bundle a TypeScript source file into a package, then import and deploy it via
 * the same path as `--from-zip` (so local and remote repos both work).
 *
 * Used by `workspace deploy --from-source`.
 */
async function deployFromSource(
  target: DeployTarget,
  sourceFile: string,
  functions: string[],
): Promise<void> {
  const { progress } = target;
  // Step-level progress (#311): compile and per-member capture are the
  // dominant, previously-silent costs of a multi-package deploy.
  const compileStep = progress.step(`compiling ${sourceFile}`);
  let loaded;
  try {
    loaded = await loadPackageFile(path.resolve(sourceFile));
  } catch (err) {
    compileStep.fail();
    throw err;
  }
  const { pkg } = loaded;
  compileStep.done(`compiled ${sourceFile} (${pkg.name}@${pkg.version})`);
  const tempZip = path.join(os.tmpdir(), `e3-deploy-${Date.now()}.zip`);
  try {
    const captureStep = progress.step('capturing package');
    try {
      await e3.export(pkg, tempZip, {
        functions: readFunctionManifests(functions),
        // The exports run on this machine whatever the repository, a package
        // a process: a remote deploy's on the CPUs here.
        ...(target.budget !== undefined && { cores: target.budget.cores }),
        onEvent: (e) => {
          if (e.kind === 'capture') {
            progress.phase(`captured ${e.member} (${e.tool}, ${formatBytes(e.bytes)})`);
          } else if (e.kind === 'functions') {
            progress.phase(e.cached
              ? `reused ${e.count} function(s) of ${e.package}, unchanged since its last export`
              : `exported ${e.count} function(s) of ${e.package} (${e.tool})`);
          }
        },
      });
    } catch (err) {
      captureStep.fail();
      throw err;
    }
    captureStep.done(`captured package ${pkg.name}@${pkg.version}`);
    await deployFromZip(target, tempZip);
  } finally {
    try {
      unlinkSync(tempZip);
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * A task's status as a server answers it, in the form a local status takes.
 *
 * @param status - The status the server answered
 * @returns The local status
 */
export function remoteTaskStatus(status: ApiTaskStatus): TaskStatus {
  switch (status.type) {
    case 'up-to-date':
      return { type: 'up-to-date', cached: status.value.cached };
    case 'ready':
      return { type: 'ready' };
    case 'waiting':
      return { type: 'waiting', reason: status.value.reason };
    case 'in-progress':
      return {
        type: 'in-progress',
        pid: status.value.pid.type === 'some' ? Number(status.value.pid.value) : undefined,
        startedAt: status.value.startedAt.type === 'some' ? status.value.startedAt.value : undefined,
      };
    case 'failed':
      return {
        type: 'failed',
        exitCode: Number(status.value.exitCode),
        completedAt: status.value.completedAt.type === 'some' ? status.value.completedAt.value : undefined,
      };
    case 'error':
      return {
        type: 'error',
        message: status.value.message,
        completedAt: status.value.completedAt.type === 'some' ? status.value.completedAt.value : undefined,
      };
    case 'stale-running':
      return {
        type: 'stale-running',
        pid: status.value.pid.type === 'some' ? Number(status.value.pid.value) : undefined,
        startedAt: status.value.startedAt.type === 'some' ? status.value.startedAt.value : undefined,
      };
  }
}

/**
 * Format task status for display.
 */
export function formatTaskStatus(status: TaskStatus): string {
  switch (status.type) {
    case 'up-to-date':
      return status.cached ? 'up-to-date (cached)' : 'up-to-date';
    case 'ready':
      return 'ready to run';
    case 'waiting':
      return `waiting (${status.reason})`;
    case 'in-progress':
      return status.pid ? `in-progress (PID ${status.pid})` : 'in-progress';
    case 'failed':
      return `FAILED (exit code ${status.exitCode})`;
    case 'error':
      return `ERROR: ${status.message}`;
    case 'stale-running':
      return `stale-running (PID ${status.pid} no longer exists)`;
    default:
      return 'unknown';
  }
}

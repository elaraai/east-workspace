/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3 watch command - Live development with auto-deploy on save
 *
 * Usage:
 *   e3 watch . dev ./src/my-package.ts
 *   e3 watch . dev ./src/my-package.ts --start
 *   e3 watch . dev ./src/my-package.ts --start --abort-on-change
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import e3 from '@elaraai/e3';
import type { PackageDef } from '@elaraai/e3';
import {
  packageImport,
  workspaceCreate,
  workspaceGetState,
  workspaceDeploy,
  recordLoadPlanLine,
  DataflowAbortedError,
  LocalStorage,
  LocalOrchestrator,
  type TaskCompletedCallback,
  LocalTaskRunner,
  RecordDeployRefusedError,
} from '@elaraai/e3-core';
import { openRepo, formatError, exitError } from '../utils.js';
import { loadPackageFile } from './load-package.js';
import { readFunctionManifests } from './function-manifests.js';
import { commandBudget, type BudgetFlags } from './budget.js';
import { inputPlanLine, inputPolicy, outputsStoppedLine, recordPlanLine, schemaPolicy } from './workspace.js';
import { describeUnset } from './start.js';
import { formatSize } from '../format.js';
import type { RackRunnerHandle } from '@elaraai/e3-rack';
import { openRack, rackAsked, rackEnabled, refuseRemoteRack, printRackEnvironment, printRackPlacement, printRackSummary, type RackFlags } from './rack-options.js';

interface WatchOptions extends BudgetFlags, RackFlags {
  start?: boolean;
  abortOnChange?: boolean;
  /** What each deploy does with a record it cannot keep as it is. */
  schema?: string;
  /** What each deploy does with an input someone set. */
  inputs?: string;
  /** Function manifests resolving `East.importFunction` references (#628). */
  functions?: string[];
}

/**
 * The hints a watch prints after each save's deploy about the inputs people
 * set: that the deploy reset some under `--inputs reset`, on each save that
 * resets one, since each loses what someone set; and that it kept them, once a
 * watch, since every save keeps them alike.
 *
 * @returns What a save's deploy says: given how many inputs it reset by its
 *   policy and how many it kept, the lines to print
 */
export function watchInputHints(): (save: { readonly resetByPolicy: number; readonly kept: number }) => string[] {
  let keptSaid = false;
  return ({ resetByPolicy, kept }) => {
    const lines: string[] = [];
    if (resetByPolicy > 0) lines.push('Restart the watch without --inputs reset to keep the inputs people set.');
    if (kept > 0 && !keptSaid) {
      keptSaid = true;
      lines.push("Kept the inputs people set; restart the watch with --inputs reset to give them the package's values.");
    }
    return lines;
  };
}

/**
 * Format timestamp for log output
 */
function timestamp(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

/**
 * Watch a TypeScript file and auto-deploy on changes.
 *
 * Argument order matches the "thing you're focused on" being first:
 *   e3 watch <source> <repo> <workspace>
 */
export async function watchCommand(
  sourceFile: string,
  repoArg: string,
  workspace: string,
  options: WatchOptions
): Promise<void> {
  refuseRemoteRack(repoArg, options);
  if (rackAsked(options) && !options.start) exitError('--rack requires --start for e3 watch');
  const repoPath = await openRepo(repoArg);
  const absoluteSourcePath = path.resolve(sourceFile);
  const schema = schemaPolicy(options.schema);
  const inputs = inputPolicy(options.inputs);
  // One budget for the watch: the runner processes of its runs and of each
  // deploy's index builds take from it.
  const budget = commandBudget(options);
  const runner = new LocalTaskRunner(repoPath, budget);
  const inputHints = watchInputHints();

  // Validate source file exists
  if (!fs.existsSync(absoluteSourcePath)) {
    exitError(`Source file not found: ${absoluteSourcePath}`);
  }

  console.log(`Watching: ${sourceFile}`);
  console.log(`Repository: ${repoPath}`);
  console.log(`Target workspace: ${workspace}`);
  if (options.start) {
    console.log(`Auto-start: enabled (budget: ${budget.cores} ${budget.cores === 1 ? 'core' : 'cores'}, ${formatSize(budget.memory)})`);
    if (options.abortOnChange) {
      console.log(`Abort on change: enabled`);
    }
  }
  console.log('');

  // State for managing concurrent execution
  let isExecuting = false;
  let pendingReload = false;
  let currentAbortController: AbortController | null = null;
  let rack: RackRunnerHandle | undefined;
  let rackOpened = false;
  let currentRun: Promise<void> | undefined;
  let stopping = false;

  /**
   * Load, export, import, and deploy the package
   */
  async function deployPackage(): Promise<{ name: string; version: string; watchedFiles: string[] } | null> {
    // Load package from TypeScript file
    let pkg: PackageDef<Record<string, unknown>>;
    let watchedFiles: string[];
    try {
      const result = await loadPackageFile(absoluteSourcePath);
      pkg = result.pkg;
      watchedFiles = result.watchedFiles;
      console.log(`[${timestamp()}] Loaded: ${pkg.name}@${pkg.version} (${watchedFiles.length} files)`);
    } catch (err) {
      console.log(`[${timestamp()}] Error loading package:`);
      console.log(`  ${formatError(err)}`);
      return null;
    }

    // Export to temp zip
    const tempZip = path.join(os.tmpdir(), `e3-watch-${Date.now()}.zip`);
    try {
      await e3.export(pkg, tempZip, { functions: readFunctionManifests(options.functions ?? []), cores: budget.cores });
    } catch (err) {
      console.log(`[${timestamp()}] Error exporting package:`);
      console.log(`  ${formatError(err)}`);
      return null;
    }

    // Import into repository
    const deployStorage = new LocalStorage();
    try {
      await packageImport(deployStorage, repoPath, tempZip);
    } catch (err) {
      console.log(`[${timestamp()}] Error importing package:`);
      console.log(`  ${formatError(err)}`);
      return null;
    } finally {
      // Clean up temp file
      try {
        fs.unlinkSync(tempZip);
      } catch {
        // Ignore cleanup errors
      }
    }

    // Ensure workspace exists
    try {
      await workspaceGetState(deployStorage, repoPath, workspace);
    } catch {
      // Workspace doesn't exist, create it
      try {
        await workspaceCreate(deployStorage, repoPath, workspace);
        console.log(`[${timestamp()}] Created workspace: ${workspace}`);
      } catch (err) {
        console.log(`[${timestamp()}] Error creating workspace:`);
        console.log(`  ${formatError(err)}`);
        return null;
      }
    }

    // Deploy to workspace
    let resetByPolicy = 0;
    let kept = 0;
    try {
      await workspaceDeploy(deployStorage, repoPath, workspace, pkg.name, pkg.version, {
        runner,
        ...(schema !== undefined && { schema }),
        ...(inputs !== undefined && { inputs }),
        // A migration, and a changed index declaration's rebuild, run on this
        // save — the parts of a redeploy that can take minutes, so each is
        // said up front — and so is a record left, or sent back to,
        // unassigned, whose dependents wait until its first state is
        // committed.
        onRecordPlan: (plan) => {
          const { type } = plan.action;
          if (type === 'migrate' || type === 'reset' || type === 'unassign' || type === 'unassigned') console.log(`[${timestamp()}] ${recordPlanLine(plan)}`);
        },
        // A load whose code this save changed may keep the rows its earlier
        // code made, which whoever changed it would otherwise look for
        onRecordLoad: (plan) => { console.log(`[${timestamp()}] ${recordLoadPlanLine(plan)}`); },
        onRecordIndex: (plan) => {
          if (plan.action.type !== 'keep') console.log(`[${timestamp()}] ${plan.action.type} index ${plan.record}.${plan.index}`);
        },
        // An input someone set that this save resets or drops loses what
        // they set, so it is said too; one it keeps is counted, and said once
        // a watch.
        onInputPlan: (plan) => {
          if (plan.action.type === 'reset' && plan.action.value.policy) resetByPolicy++;
          if (plan.action.type === 'keep') kept++;
          if (plan.action.type === 'reset' || plan.action.type === 'drop') console.log(`[${timestamp()}] ${inputPlanLine(plan)}`);
        },
        // A keep of the task outputs cut short leaves the rest to the run
        onOutputsKept: (kept) => {
          const short = outputsStoppedLine(kept);
          if (short !== null) console.log(`[${timestamp()}] ${short}`);
        },
      });
      console.log(`[${timestamp()}] Deployed to workspace: ${workspace}`);
      for (const line of inputHints({ resetByPolicy, kept })) console.log(`  ${line}`);
    } catch (err) {
      console.log(`[${timestamp()}] Error deploying:`);
      console.log(`  ${formatError(err)}`);
      // A record whose type changed on this save has no migration yet, which
      // while developing is usually the point: the watch can reset it.
      if (err instanceof RecordDeployRefusedError && schema !== 'reset') {
        console.log(`  Restart the watch with --schema=reset to reset a record the deploy cannot keep:`);
        console.log(`  e3 watch ${sourceFile} ${repoArg} ${workspace} --schema=reset`);
      }
      return null;
    }

    return { name: pkg.name, version: pkg.version, watchedFiles };
  }

  const storage = new LocalStorage();

  /**
   * Execute the dataflow in the workspace using orchestrator
   */
  async function runDataflow(signal: AbortSignal): Promise<void> {
    console.log(`[${timestamp()}] Starting dataflow...`);

    const stateStore = storage.runStates(repoPath);
    const orchestrator = new LocalOrchestrator(stateStore);

    try {
      if (!rackOpened) {
        rackOpened = true;
        if (await rackEnabled(repoPath, options)) {
          rack = await openRack({ repoPath, workspace, storage, budget, label: `e3 watch ${workspace} (pid ${process.pid})`,
            rackOnly: options.rackOnly, signal, onPlacement: printRackPlacement, onEnvironment: printRackEnvironment, log: console.log, run: {} });
          console.log(`Rack: ${rack.describe(formatSize)}`);
        }
      } else await rack?.refreshSlots();
      let handedBack = 0;
      const handle = await orchestrator.start(storage, repoPath, workspace, {
        runner: rack?.runner ?? runner,
        width: budget.cores + (rack?.rackSlots ?? 0),
        signal,
        onTaskStart: (name) => {
          console.log(`  [START] ${name}`);
        },
        onTaskComplete: (taskResult: TaskCompletedCallback) => {
          const status = taskResult.state === 'success' ? 'DONE' :
                        taskResult.state === 'failed' ? 'FAIL' :
                        taskResult.state === 'skipped' ? 'SKIP' :
                        taskResult.state === 'cancelled' ? 'CANCELLED' : 'ERR';
          const cached = taskResult.cached ? ' (cached)' : '';
          const duration = taskResult.duration > 0 ? ` [${taskResult.duration}ms]` : '';
          console.log(`  [${status}] ${taskResult.name}${cached}${duration}`);
        },
        onTaskWaiting: (name, inputs) => {
          console.log(`  [WAIT] ${name}: ${describeUnset(inputs)}`);
        },
        onTaskHandedBack: (name, reason) => {
          handedBack++;
          console.log(`  [BACK] ${name}: its runner handed it back (${reason})`);
        },
      });

      const result = await orchestrator.wait(handle);

      if (result.success) {
        const waiting = result.waiting === 0 ? ''
          : handedBack > 0 ? `, ${result.waiting} waiting, ${handedBack} of them handed back by their runner`
            : `, ${result.waiting} waiting on an input that is not set`;
        console.log(`[${timestamp()}] Dataflow complete (${result.executed} executed, ${result.cached} cached${waiting})`);
      } else {
        console.log(`[${timestamp()}] Dataflow failed (${result.failed} failed)`);
      }
    } catch (err) {
      if (err instanceof DataflowAbortedError) {
        console.log(`[${timestamp()}] Dataflow aborted`);
      } else {
        console.log(`[${timestamp()}] Dataflow error:`);
        console.log(`  ${formatError(err)}`);
      }
    } finally {
      // Each run's rack work is summed up on its own, however the run ended,
      // and the rack's run it was granted ends with it: the watch then waits
      // holding no rack's slot
      if (rack !== undefined) {
        await rack.endRun();
        await printRackSummary(rack);
      }
    }
  }

  /**
   * Handle a file change event
   */
  async function handleChange(): Promise<void> {
    if (stopping) return;
    if (isExecuting) {
      pendingReload = true;
      if (options.abortOnChange && currentAbortController) {
        console.log(`[${timestamp()}] File changed, aborting current execution...`);
        currentAbortController.abort();
      } else {
        console.log(`[${timestamp()}] File changed (queued, execution in progress)`);
      }
      return;
    }

    isExecuting = true;
    pendingReload = false;

    console.log(`[${timestamp()}] File changed, reloading...`);

    const deployed = await deployPackage();

    if (deployed) {
      setupWatchers(deployed.watchedFiles);
      if (options.start) {
        currentAbortController = new AbortController();
        currentRun = runDataflow(currentAbortController.signal);
        await currentRun;
        currentAbortController = null;
      }
    }
    // Note: Don't reset watchers on failure - keep watching existing files
    // so we can recover when the error is fixed

    isExecuting = false;

    // Process queued reload if any
    if (pendingReload && !stopping) {
      console.log(`[${timestamp()}] Processing queued reload...`);
      await handleChange();
    } else {
      console.log(`[${timestamp()}] Waiting for changes...`);
    }
  }

  // Track file watchers for all source files
  const watchers = new Map<string, fs.FSWatcher>();
  let debounceTimer: NodeJS.Timeout | null = null;

  function setupWatchers(files: string[]) {
    if (stopping) return;
    // Close all existing watchers — fs.watch on Linux breaks after
    // atomic saves (write-to-temp + rename) because the inode changes.
    for (const [, watcher] of watchers) {
      watcher.close();
    }
    watchers.clear();

    // Create fresh watchers for all files
    for (const filePath of files) {
      if (fs.existsSync(filePath)) {
        const watcher = fs.watch(filePath, () => {
          if (debounceTimer) {
            clearTimeout(debounceTimer);
          }
          debounceTimer = setTimeout(() => {
            handleChange().catch(err => {
              console.log(`[${timestamp()}] Unexpected error:`);
              console.log(`  ${formatError(err)}`);
            });
          }, 100);
        });
        watchers.set(filePath, watcher);
      }
    }
  }

  // Install handlers before the first run so a rack claim during the initial
  // deploy receives the same cancellation and session cleanup as later runs.
  const cleanup = () => {
    if (stopping) {
      // A second signal stops at once: the run's abort was requested, and the
      // hub's sweep ends a session its process left.
      console.log('\nStopping now.');
      process.exit(130);
    }
    stopping = true;
    console.log('\nStopping watch... (a second signal stops at once)');
    for (const watcher of watchers.values()) watcher.close();
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    currentAbortController?.abort();
    void (async () => {
      try { await currentRun; } finally { await rack?.close(); }
      process.exit(0);
    })().catch((error: unknown) => exitError(formatError(error)));
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('SIGHUP', cleanup);

  // Initial load
  console.log(`[${timestamp()}] Initial load...`);
  isExecuting = true;

  const deployed = await deployPackage();

  if (deployed) {
    setupWatchers(deployed.watchedFiles);
    if (options.start) {
      currentAbortController = new AbortController();
      currentRun = runDataflow(currentAbortController.signal);
      await currentRun;
      currentAbortController = null;
    }
  } else {
    // Even if deploy failed, watch the source file so we can recover
    setupWatchers([absoluteSourcePath]);
  }

  isExecuting = false;
  if (pendingReload && !stopping) await handleChange();
  console.log(`[${timestamp()}] Ready. Waiting for changes...`);
  console.log('');

  // Debug: show what files are being watched
  console.log(`Watching ${watchers.size} files:`);
  for (const file of watchers.keys()) {
    console.log(`  - ${file}`);
  }

  // Keep process alive - the fs.watch handlers should do this,
  // but use setInterval as backup
  setInterval(() => {}, 1000 * 60 * 60);  // 1 hour intervals
}

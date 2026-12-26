#!/usr/bin/env -S node --stack-size=8192

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3 CLI - East Execution Engine command-line interface
 *
 * Top-level command tree:
 *
 *   repo      create | remove | status | gc | list
 *   package   import | export | list | remove
 *   workspace create | copy | remove | list | status | deploy | export
 *   dataset   get | set | list | status | find
 *   task      logs | list
 *   dataflow  run
 *   auth      login | logout | status | token | whoami
 *   rack      enroll | list | remove | status | config | policy | hub | stop
 *   run       <pkg.task> <inputs...> -o <out>     (ad-hoc)
 *   call      <pkg.fn> [args...] [-o <out>]       (named functions, or --ir <file>)
 *   watch     <source> [<ws>]
 *   convert   <input> [...]
 *
 * Every command that takes <repo> accepts a local path or http(s) URL — the
 * transport is detected from the argument.
 */

import { createRequire } from 'node:module';
import { Command } from 'commander';
import { configureFramePool } from '@elaraai/east';
import { DEFAULT_KEEP_DAYS, DEFAULT_KEEP_RUNS, DOOR_FRAME_WORKERS } from '@elaraai/e3-core';

const require = createRequire(import.meta.url);
const packageJson = require('../../package.json') as { version: string };

import { repoCommand } from './commands/repo.js';
import { packageCommand } from './commands/package.js';
import { workspaceCommand } from './commands/workspace.js';
import { listCommand } from './commands/list.js';
import { getCommand } from './commands/get.js';
import { setCommand } from './commands/set.js';
import { startCommand } from './commands/start.js';
import { runCommand } from './commands/run.js';
import { callCommand } from './commands/call.js';
import { mutateCommand } from './commands/mutate.js';
import { loadCommand } from './commands/load.js';
import { seedCommand } from './commands/seed.js';
import { historyCommand } from './commands/history.js';
import { compactCommand } from './commands/compact.js';
import { reindexCommand } from './commands/reindex.js';
import { verifyCommand } from './commands/verify.js';
import { logsCommand, DEFAULT_TAIL_LINES } from './commands/logs.js';
import { datasetStatusCommand } from './commands/dataset-status.js';
import { findCommand } from './commands/find.js';
import { convertCommand } from './commands/convert.js';
import { watchCommand } from './commands/watch.js';
import { createAuthCommand } from './commands/auth.js';
import { createRackCommand } from './commands/rack.js';
import { completionCommand } from './commands/completion.js';
import { installCommand as completionInstall, uninstallCommand as completionUninstall } from './commands/completion-install.js';
import { completeCommand } from './commands/complete.js';
import { withDefaultRepo, defaultRepoArg } from './utils.js';

// The store door frames on two workers; a command that runs units caps them
// from its budget.
configureFramePool({ workers: DOOR_FRAME_WORKERS });

// The budget every command that runs units takes, for a local repository: a
// server runs the work under its own.
const JOBS = ['-j, --jobs <n>', 'Cores: runner processes to keep in flight, a task or a unit each (local repositories; default: $E3_JOBS, else the CPUs available to e3)'] as const;
const MEMORY = ['--memory <size>', 'Memory those runner processes may reserve between them, as 8G or 512M (local repositories; default: $E3_MEMORY, else the memory available to e3, less a reserve for e3 and the OS)'] as const;

// What a deploy does with a record it cannot keep as it is.
const SCHEMA = ['--schema <policy>', "What to do with a record the deploy cannot keep as it is: migrate (run the migrations the workspace has not applied; the default), fail (run none, and refuse) or reset (reset it to the package's initial value)"] as const;

// What a deploy does with an input someone set.
const INPUTS = ['--inputs <policy>', "What to do with an input someone set in the workspace: keep-edited (keep it while its type is the package's; the default) or reset (give it the package's value)"] as const;

const program = new Command();

program
  .name('e3')
  .description('East Execution Engine - Execute tasks across multiple runtimes')
  .version(packageJson.version);

// ---------------------------------------------------------------------------
// repo
// ---------------------------------------------------------------------------
program
  .command('repo')
  .description('Repository operations')
  .addCommand(
    new Command('create')
      .description('Create a new repository')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .option('--exist-ok', 'Succeed without error if the repository already exists')
      .action(withDefaultRepo(repoCommand.create))
  )
  .addCommand(
    new Command('remove')
      .description('Remove a repository')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .option('-r, --recursive', 'Remove all workspaces first')
      .action(withDefaultRepo(repoCommand.remove))
  )
  .addCommand(
    new Command('status')
      .description('Show repository status')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .action(withDefaultRepo(repoCommand.status))
  )
  .addCommand(
    new Command('gc')
      .description('Remove the run and execution history the repository no longer keeps, and unreferenced objects')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .option('--dry-run', 'Report what would be deleted without deleting')
      .option('--min-age <ms>', 'Minimum file age in ms before deletion', '60000')
      .option('--keep-runs <n>', `Runs of each workspace to keep however old, the latest first, with the executions they used (default: ${DEFAULT_KEEP_RUNS})`)
      .option('--keep-days <d>', `Days of runs and executions to keep however many (default: ${DEFAULT_KEEP_DAYS})`)
      .action(withDefaultRepo(repoCommand.gc))
  )
  .addCommand(
    new Command('list')
      .description('List repositories on a server')
      .argument('<server>', 'Server URL (e.g., http://localhost:3000)')
      .action(repoCommand.list)
  );

// ---------------------------------------------------------------------------
// package
// ---------------------------------------------------------------------------
program
  .command('package')
  .description('Package operations')
  .addCommand(
    new Command('import')
      .description('Import package from .zip file')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<zipPath>', 'Path to .zip file')
      .option('--quiet', 'Suppress progress and success output (errors only)')
      .action(withDefaultRepo(packageCommand.import))
  )
  .addCommand(
    new Command('export')
      .description('Export package to .zip file')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<pkg>', 'Package name[@version]')
      .argument('<zipPath>', 'Output .zip path')
      .option('--quiet', 'Suppress progress and success output (errors only)')
      .action(withDefaultRepo(packageCommand.export))
  )
  .addCommand(
    new Command('list')
      .description('List installed packages')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .action(withDefaultRepo(packageCommand.list))
  )
  .addCommand(
    new Command('remove')
      .description('Remove a package')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<pkg>', 'Package name[@version]')
      .action(withDefaultRepo(packageCommand.remove))
  );

// ---------------------------------------------------------------------------
// workspace
// ---------------------------------------------------------------------------
program
  .command('workspace')
  .description('Workspace operations')
  .addCommand(
    new Command('create')
      .description('Create an empty workspace')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<name>', 'Workspace name')
      .action(withDefaultRepo(workspaceCommand.create))
  )
  .addCommand(
    new Command('copy')
      .description('Copy a workspace within its repository: the target becomes the source as it is now — its package, inputs, records and task outputs — made, or replaced whole')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<from>', 'The workspace copied')
      .argument('<to>', 'The workspace it is copied to')
      .action(withDefaultRepo(workspaceCommand.copy))
  )
  .addCommand(
    new Command('deploy')
      .description('Deploy a package to a workspace')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .argument('[pkg]', 'Package name[@version] (omit when using --from-zip / --from-source)')
      .option('--from-zip <path>', 'Import the zip and deploy (creates the workspace if needed)')
      .option('--from-source <path>', 'Bundle a TypeScript source file into a package, then import and deploy (creates the workspace if needed)')
      .option('--functions <path...>', 'Function manifests (east-py / east-node export-functions) for East.importFunction packages built elsewhere; a package of this uv or npm workspace is exported and linked by itself')
      .option('--skip-file-sources', "Deploy without reading the package's file sources; those inputs stay unset until `e3 dataset set --from-file`")
      .option(...SCHEMA)
      .option(...INPUTS)
      .option('--allow-drop-records', 'Drop a record the package no longer declares, with its state and history')
      .option('--plan', 'Say what the deploy would do to each record, index and input, and write nothing')
      .option('--quiet', 'Suppress progress and success output (errors only)')
      .option('-j, --jobs <n>', "Cores: the package's file sources taken in at once, and runner processes for their intake units and its migrations and index builds, and with --from-source the workspace packages exporting their functions at once (local repositories; default: $E3_JOBS, else the CPUs available to e3)")
      .option(...MEMORY)
      .action(withDefaultRepo(workspaceCommand.deploy))
  )
  .addCommand(
    new Command('export')
      .description('Export workspace as a package')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .argument('<zipPath>', 'Output .zip path')
      .option('--name <name>', 'Package name (default: deployed package name)')
      .option('--version <version>', 'Package version (default: auto-generated)')
      .option('--quiet', 'Suppress progress and success output (errors only)')
      .action(withDefaultRepo(workspaceCommand.export))
  )
  .addCommand(
    new Command('list')
      .description('List workspaces')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .action(withDefaultRepo(workspaceCommand.list))
  )
  .addCommand(
    new Command('remove')
      .description('Remove a workspace')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .action(withDefaultRepo(workspaceCommand.remove))
  )
  .addCommand(
    new Command('status')
      .description('Show detailed workspace status (tasks, datasets, locks)')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .action(withDefaultRepo(workspaceCommand.status))
  );

// ---------------------------------------------------------------------------
// dataset
// ---------------------------------------------------------------------------
program
  .command('dataset')
  .description('Dataset operations within a workspace')
  .addCommand(
    new Command('get')
      .description('Print a dataset value or write it to a file (path: <ws>.<name>)')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<path>', 'Dataset path (<ws>.<name>)')
      .option('-f, --format <format>', 'Output format: east, json, beast2 (default: east, or beast2 when -o ends with .beast2)')
      .option('-o, --output <path>', 'Write output to a file instead of stdout (streams O(1) RAM for beast2)')
      .action(withDefaultRepo(getCommand))
  )
  .addCommand(
    new Command('set')
      .description('Set a dataset value from a file (path: <ws>.<name>)')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<path>', 'Dataset path (<ws>.<name>)')
      .argument('[file]', 'Path to .east, .beast2, .json, or .csv file')
      .option('--type <typespec>', 'Inline .east type specification (required for .json/.csv)')
      .option('--type-file <path>', 'Read .east type specification from a file (alternative to --type)')
      .option('--from-file <path>', 'Take an existing .beast2 file in as the value — read a segment at a time, never whole, and never modified')
      .option('-j, --jobs <n>', 'Cores: runner processes --from-file takes the file in on, a piece each (local repositories; default: $E3_JOBS, else the CPUs available to e3)')
      .option(...MEMORY)
      .action(withDefaultRepo(setCommand))
  )
  .addCommand(
    new Command('list')
      .description('List dataset paths in a workspace')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .option('-l, --long', 'Show kind/type/status/size columns')
      .action(withDefaultRepo(listCommand))
  )
  .addCommand(
    new Command('status')
      .description('Show status of a single dataset')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<path>', 'Dataset path (<ws>.<name>)')
      .action(withDefaultRepo(datasetStatusCommand))
  )
  .addCommand(
    new Command('find')
      .description('Search dataset names by substring or glob pattern')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .argument('<pattern>', 'Substring or glob (`*`, `?`)')
      .action(withDefaultRepo(findCommand))
  );

// ---------------------------------------------------------------------------
// task
// ---------------------------------------------------------------------------
program
  .command('task')
  .description('Task operations within a workspace')
  .addCommand(
    new Command('list')
      .description('List tasks in a workspace with execution status')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .action((repo: string | undefined, ws: string) => logsCommand(defaultRepoArg(repo), ws, {}))
  )
  .addCommand(
    new Command('logs')
      .description('View logs for a task')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('[path]', 'Task path (<ws>.<task>)')
      .option('-n, --lines <n>', `Show the last <n> lines (default: ${DEFAULT_TAIL_LINES})`)
      .option('--all', 'Show the whole log instead of the last lines')
      .option('--follow', 'Follow log output')
      .option('--execution <ref>', "View one execution's logs by <taskHash>/<inputsHash>/<executionId>, as a split task's log names its units (local repositories)")
      .action(withDefaultRepo(logsCommand))
  );

// ---------------------------------------------------------------------------
// dataflow
// ---------------------------------------------------------------------------
program
  .command('dataflow')
  .description('Workspace dataflow execution')
  .addCommand(
    new Command('run')
      .description('Execute the workspace dataflow')
      .argument('[repo]', 'Repository path or URL (default: $E3_REPO or .)')
      .argument('<ws>', 'Workspace name')
      .option('--filter <task>', 'Run only this task, by its exact name, and the tasks it depends on')
      .option(...JOBS)
      .option(...MEMORY)
      .option('--force', "Re-execute every task the run runs, even where the cache holds its result (with --filter, the filter's task)")
      .option('--force-task <task>', 'Re-execute this task, by its exact name, even where the cache holds its result; repeat it for each task to force',
        (task: string, tasks: string[] | undefined): string[] => [...(tasks ?? []), task])
      .option('-v, --verbose', "Pass -v to each task's runner (timing/perf to stderr)")
      .option('--rack', 'Delegate eligible tasks to this machine\'s enrolled rack')
      .option('--no-rack', 'Run locally even when the repository rack policy is enabled')
      .option('--rack-only', 'Wait for rack capacity instead of spilling locally; an unhealthy rack is given two minutes, and a failed transfer one more lease, before work runs locally. ' +
        'Work the policy keeps here, such as a split task\'s merges under --merges local, still runs here')
      .action(withDefaultRepo(startCommand))
  );

// ---------------------------------------------------------------------------
// auth
// ---------------------------------------------------------------------------
program.addCommand(createAuthCommand());
program.addCommand(createRackCommand());

// ---------------------------------------------------------------------------
// run (ad-hoc) — uses pkg.task dot syntax
// ---------------------------------------------------------------------------
program
  .command('run')
  .description('Run a task ad-hoc from a package (task: pkg.task or pkg@version.task)')
  .argument('<repo>', 'Repository path or URL')
  .argument('<task>', 'Task specifier: pkg.task or pkg@version.task')
  .argument('[inputs...]', 'Input file paths (.beast2)')
  .option('-o, --output <path>', 'Output file path')
  .option('--force', 'Force re-execution even if cached')
  .option('-v, --verbose', "Pass -v to the runner (timing/perf to stderr)")
  .option(...JOBS)
  .option(...MEMORY)
  .option('--rack', "Run the task's body on this machine's enrolled rack, whatever the rack policy selects (a rule that names the task still sizes it, and a split task's merges run where its --merges says)")
  .option('--rack-only', 'Wait for rack capacity instead of running locally when the racks are full; an unhealthy rack is given two minutes, and a failed transfer one more lease, before the task runs locally. ' +
    'A split task\'s merges under --merges local still run here')
  .action(runCommand);

// ---------------------------------------------------------------------------
// call — named package functions, or a function from its IR file
// (graph-free, persists nothing)
// ---------------------------------------------------------------------------
program
  .command('call')
  .description('Call a named package function (function: pkg.fn or pkg@version.fn), or a function from its IR file (--ir)')
  .argument('<repo>', 'Repository path or URL')
  .argument('[fn]', 'Function specifier: pkg.fn or pkg@version.fn (with --workspace: fn); with --ir, the first argument')
  .argument('[args...]', 'Arguments: .east literals or .beast2/.json/.east file paths, and with --workspace a dataset of the workspace as @<keypath> (e.g. @.inputs.sales)')
  .option('-w, --workspace <ws>', 'Call against the package deployed in a workspace, whose datasets an argument may name')
  .option('-o, --output <path>', 'Write the result to a .beast2 file instead of printing')
  .option(
    '--draft <draft...>',
    'With --workspace: lay an unsaved edit over a record the function reads, and save nothing: <record>.<mutation> then its arguments, '
    + "as e3 mutate takes them. Repeatable, laid in order; written after the call's own arguments",
  )
  .option('-v, --verbose', "Pass -v to the runner (timing/perf to stderr; local or remote)")
  .option('--ir <file>', "Call the function an IR file holds (.beast2, or .json / .east as a runner reads one), its signature read from the IR; through a server, a workspace's one-shot call (needs -w)")
  .option('--runner <runtime>', "The runtime an --ir function runs on: east-c (the default), east-node or east-py, with that runtime's standard platform package")
  .option('--platform <package>', "A platform package an --ir function's runtime loads, in place of its standard one, given with --runner; repeat it for each, or name none for none",
    (name: string, names: string[] | undefined): string[] => [...(names ?? []), name])
  .option(...JOBS)
  .option(...MEMORY)
  .option('--rack', "Run the call on this machine's enrolled rack, whatever the rack policy selects (a rule that names fn:<name> still sizes it)")
  .option('--rack-only', 'Wait for rack capacity instead of running locally when the racks are full; an unhealthy rack is given two minutes before the call runs locally')
  .action(callCommand);

// ---------------------------------------------------------------------------
// mutate — apply a mutation to a record (the only write door; audited commit)
// ---------------------------------------------------------------------------
program
  .command('mutate')
  .description('Apply a mutation to a record (mutation: record.mutation)')
  .argument('<repo>', 'Repository path or URL')
  .argument('<mutation>', 'Mutation specifier: record.mutation')
  .argument('[args...]', 'Arguments: .east literals or .beast2/.json/.east file paths')
  .option('-w, --workspace <ws>', 'Workspace holding the record (required)')
  .option('-v, --verbose', "Pass -v to the reducer's runner (timing/perf to stderr; local or remote)")
  .option(...JOBS)
  .option(...MEMORY)
  .action(mutateCommand);

// ---------------------------------------------------------------------------
// load — load a manual delivery into an external source of a composite record
// ---------------------------------------------------------------------------
program
  .command('load')
  .description('Load a delivery into a manual external source of a composite record (target: record.source)')
  .argument('<repo>', 'Repository path or URL')
  .argument('<target>', 'Source specifier: record.source')
  .argument('[file]', 'Delivery file (.beast2, .east, .json, .csv), - for stdin, or @<dataset> for an existing dataset')
  .option('-w, --workspace <ws>', 'Workspace holding the record (required)')
  .option('--from-file <path>', 'Stream an existing .beast2 delivery file without reading it whole')
  .option('--hash <sha256>', 'Load a delivery object already stored in the repository by SHA-256 hash')
  .option('--no-wait', 'Enqueue the load and return immediately with its load id')
  .option('--force', 'Bypass the execution cache for this load')
  .option('-v, --verbose', "Pass -v to the load's runner (timing/perf to stderr; local or remote)")
  .option('--json', 'Print the load result as JSON')
  .option(...JOBS)
  .option(...MEMORY)
  .action(loadCommand);

// ---------------------------------------------------------------------------
// seed — a record's first state, from a beast2 file, for a record declared
// with no initial value
// ---------------------------------------------------------------------------
program
  .command('seed')
  .description("Commit a record's first state from a .beast2 file, as its $init: for a record declared with no initial value, which is unassigned until then (local repositories)")
  .argument('<repo>', 'Repository path')
  .argument('<record>', 'Record name')
  .argument('<file>', "A .beast2 file of the record's type, taken in as a deploy takes a file source in: never read whole, never modified")
  .option('-w, --workspace <ws>', 'Workspace holding the record (required)')
  .option(...JOBS)
  .option(...MEMORY)
  .action(seedCommand);

// ---------------------------------------------------------------------------
// history — a record's commit history (newest first)
// ---------------------------------------------------------------------------
program
  .command('history')
  .description("Show a record's commit history (newest first)")
  .argument('<repo>', 'Repository path or URL')
  .argument('<record>', 'Record name')
  .option('-w, --workspace <ws>', 'Workspace holding the record (required)')
  .option('--limit <n>', 'Maximum number of commits to show')
  .option('--from <hash>', 'Commit hash to start the walk at (page cursor)')
  .option('--delta', "Show what each commit changed, per target (local repositories)")
  .action(historyCommand);

// ---------------------------------------------------------------------------
// compact — drop a record's prior commit chain (state unchanged)
// ---------------------------------------------------------------------------
program
  .command('compact')
  .description("Compact a record's history (drops the prior chain; state unchanged)")
  .argument('<repo>', 'Repository path or URL')
  .argument('<record>', 'Record name')
  .option('-w, --workspace <ws>', 'Workspace holding the record (required)')
  .action(compactCommand);

// ---------------------------------------------------------------------------
// reindex — rebuild a record's secondary indexes from its primary
// ---------------------------------------------------------------------------
program
  .command('reindex')
  .description("Rebuild a record's secondary indexes from its primary (the state is unchanged)")
  .argument('<repo>', 'Repository path')
  .argument('<record>', 'Record name')
  .option('-w, --workspace <ws>', 'Workspace holding the record (required)')
  .option('--index <name>', 'Rebuild one index (default: every index the record declares)')
  .option('-v, --verbose', "Pass -v to the index programs' runner (timing/perf to stderr)")
  .option(...JOBS)
  .option(...MEMORY)
  .action(reindexCommand);

// ---------------------------------------------------------------------------
// verify — 3-tier streaming integrity verification of a record
// ---------------------------------------------------------------------------
program
  .command('verify')
  .description('Verify a record\'s structural, segment, and index equivalence integrity in bounded memory')
  .argument('<repo>', 'Repository path')
  .argument('<record>', 'Record name')
  .option('-w, --workspace <ws>', 'Workspace holding the record (required)')
  .option('--structural', 'Tier 1 (default): 0 segment downloads — verify state envelope, manifests, splice, fences, and bounded commit chain')
  .option('--segments', 'Tier 2: stream 1 segment at a time — verify SHA-256, headers, counts, fences, key order, source tags, and summary bounds')
  .option('--equivalence', 'Tier 3: bounded streaming — verify index entries and summary merges against compiled buildIr over primary')
  .option('--history-limit <n>', 'Maximum commits to walk in the audit chain (default: 1000)')
  .option('--json', 'Print the verification report as JSON')
  .action(verifyCommand);

// ---------------------------------------------------------------------------
// watch — source first, workspace second
// ---------------------------------------------------------------------------
program
  .command('watch')
  .description('Watch a TypeScript file and auto-deploy on changes')
  .argument('<source>', 'TypeScript file to watch')
  .argument('<repo>', 'Repository path or URL')
  .argument('<workspace>', 'Workspace name')
  .option('--start', 'Execute dataflow after each deploy')
  .option('--rack', 'Delegate eligible tasks to this machine\'s enrolled rack (requires --start)')
  .option('--no-rack', 'Run locally even when the repository rack policy is enabled')
  .option('--rack-only', 'Wait for rack capacity instead of spilling locally (requires --start); work the policy keeps here, such as a split task\'s merges under --merges local, still runs here')
  .option(...SCHEMA)
  .option(...INPUTS)
  .option(...JOBS)
  .option(...MEMORY)
  .option('--abort-on-change', 'Abort running execution when file changes')
  .option('--functions <path...>', 'Function manifests (east-py / east-node export-functions) for East.importFunction packages built elsewhere; a package of this uv or npm workspace is exported and linked by itself')
  .action(watchCommand);

// ---------------------------------------------------------------------------
// convert
// ---------------------------------------------------------------------------
program
  .command('convert')
  .description('Convert between .east, .json, and .beast2 formats')
  .argument('[input]', 'Input file path (default: read from stdin)')
  .option('--from <format>', 'Input format: east, json, beast2 (default: auto-detect)')
  .option('--to <format>', 'Output format: east, json, beast2', 'east')
  .option('-o, --output <path>', 'Output file path (default: stdout)')
  .option('--type <typespec>', 'Type specification in .east format')
  .action(convertCommand);

// ---------------------------------------------------------------------------
// completion (shell scripts) + __complete (hidden handler for the scripts)
// ---------------------------------------------------------------------------
program
  .command('completion')
  .description('Shell tab-completion: install, uninstall, or print scripts')
  .addCommand(
    new Command('install')
      .description('Auto-detect shell and wire up completion in your rc file')
      .option('--shell <shell>', 'Override shell detection: bash | zsh | fish')
      .option('--quiet', 'Suppress output on success')
      .action(completionInstall),
  )
  .addCommand(
    new Command('uninstall')
      .description('Remove completion from your shell rc file')
      .option('--shell <shell>', 'Override shell detection: bash | zsh | fish')
      .action(completionUninstall),
  )
  .addCommand(
    new Command('bash')
      .description('Print bash completion script (use `install` to wire it up automatically)')
      .action(() => completionCommand('bash')),
  )
  .addCommand(
    new Command('zsh')
      .description('Print zsh completion script')
      .action(() => completionCommand('zsh')),
  )
  .addCommand(
    new Command('fish')
      .description('Print fish completion script')
      .action(() => completionCommand('fish')),
  );

program
  .command('__complete', { hidden: true })
  .argument('<cword>', 'Index of the word being completed (0-based)')
  .argument('[words...]', 'Words on the command line, excluding the leading e3')
  .action(completeCommand);

program.parse();

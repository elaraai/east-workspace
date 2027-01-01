/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { Command } from 'commander';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'module';
import { EastError } from '@elaraai/east/internal';
import { loadPlatforms, loadPlatformWithMetadata } from './loader.js';
import { printResult, runProgram, UsageError } from './runner.js';
import { execUnit, readUnit } from './exec.js';
import { encodeRebuilt, isDirectory, transpile, transpileDir } from './transpile.js';
import { exportFunctionsFromModule } from './export-functions.js';
import { serve as serveLsp } from './lsp.js';
import { checkModule, formatFinding } from './check.js';
import { East, FunctionExportBatchType, UNIT_LOST_EXIT_CODE, UnitResultType, decodeBeast2For, encodeBeast2For, unitExitCode, unitOutcomeReport, variant, type FunctionExportBatchEntry, type UnitDecode, type UnitResult } from '@elaraai/east';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version: string; name: string };

interface RunOptions {
    package?: string[];
    input?: string[];
    output?: string;
    decode?: string;
    verbose?: boolean;
    exitWithParent?: boolean;
}

/** The `--decode` flag's help: how `run` reads its collection inputs, the
 *  choice `exec` reads from its unit. */
const DECODE_HELP =
    'How collection inputs are read: lazy (the default) opens each over its file and decodes a segment as the program ' +
    'reads it; whole decodes every input before the program runs';

/**
 * The `--decode` flag's value as the unit's `decode` says it, or `null` when
 * it names neither lazy nor whole.
 *
 * @param mode - the flag's value; absent means lazy
 * @returns how the inputs are read
 */
function decodeOf(mode: string | undefined): UnitDecode | null {
    if (mode === undefined || mode === 'lazy') return variant('lazy', null);
    return mode === 'whole' ? variant('whole', null) : null;
}

/**
 * Collects a repeated option's values.
 *
 * Every repeatable flag takes ONE value and is given again for the next —
 * `-i a -i b`, `-p x -p y` — which is the grammar east-c and east-py accept
 * and all three READMEs document. Commander's variadic form (`<file...>`)
 * would also swallow the following positional, so `run -i a.beast2
 * program.beast2` would lose its IR file and report it missing.
 */
function collect(value: string, previous: string[]): string[] {
    return [...previous, value];
}

/** The `--exit-with-parent` flag's help, shared by `run` and `exec`. */
const EXIT_WITH_PARENT_HELP =
    'Exit as soon as stdin reaches end of file — for a parent that holds a stdin pipe it never writes to, and takes the runner down with it';

interface VersionOptions {
    package?: string[];
}

interface TranspileOptions {
    output?: string;
    name?: string;
    importFrom?: string;
    rebuild?: string;
}

interface ExportFunctionsOptions {
    output?: string;
    batch?: string;
    package?: string[];
    name?: string;
    packageVersion?: string;
    only?: string[];
}

/**
 * Print `message` to stderr and exit with `code` once the write has FLUSHED.
 *
 * A write to `process.stderr` is asynchronous on a POSIX pipe (and on a
 * Windows terminal), so `console.error(...)` followed by `process.exit(1)` can
 * end the process before the message is written — and e3 spawns this CLI with
 * stdio pipes and surfaces the stderr tail on failure. Exiting from the write
 * callback lets the whole message through. The returned promise never
 * resolves (the process exits from the write callback), so `return fail(...)`
 * ends the caller exactly like the exit it replaces.
 */
function fail(message: string, code = 1): Promise<never> {
    process.exitCode = code;
    return new Promise(() => {
        process.stderr.write(`${message}\n`, () => process.exit(code));
    });
}

/**
 * The exit-with-parent watcher (issue #770), run on a worker thread: it reads
 * stdin through a socket on the worker's own event loop, and once stdin ends,
 * closes or cannot be read it kills the whole process — `process.exit` inside
 * a worker ends only the worker.
 *
 * It never blocks in a read. Process exit joins worker threads, so a worker
 * blocked in `fs.readSync(0)` keeps the runner from ever exiting: a read that
 * starts before stdin is non-blocking stays blocked, and on Windows libuv
 * keeps pipes in blocking mode. An evented read stops with the worker's loop
 * (on a synchronous Windows pipe libuv cancels its blocking read).
 */
const EXIT_WITH_PARENT_WATCHER = `
const { Socket } = require('node:net');
const stop = () => process.kill(process.pid, 'SIGKILL');
try {
    const stdin = new Socket({ fd: 0, readable: true, writable: false });
    stdin.on('end', stop);
    stdin.on('close', stop);
    stdin.on('error', stop);
    stdin.resume();
} catch {
    stop();
}
`;

/**
 * Exit with the parent (issue #770): with `--exit-with-parent` on the
 * command line, start the watcher on an unref'd worker thread. A parent
 * passes the flag only when it gives the runner a stdin pipe it never writes
 * to, so stdin ends only when that parent is gone. The main thread never
 * reads `process.stdin`, but it opens it first: on Windows a read pending on
 * a synchronous pipe holds the pipe's file-object lock, so once the watcher
 * reads, opening stdin — which the first ESM import of `node:process` does,
 * the builtin's facade reading every export — would wait for the parent to
 * go. Opened now, stdin is one stream every later use shares. (e3 hands its
 * runners an overlapped pipe, whose reads take no such lock; this keeps the
 * runner whole under any parent.)
 */
function startLifeline(options: { exitWithParent?: boolean }): void {
    if (!options.exitWithParent) return;
    void process.stdin;
    new Worker(EXIT_WITH_PARENT_WATCHER, { eval: true }).unref();
}

async function cmdRun(irFile: string | undefined, options: RunOptions): Promise<void> {
    startLifeline(options);
    try {
        if (!irFile) {
            return fail('Error: Missing <ir_file> argument');
        }

        const packages = options.package ?? [];
        if (packages.length === 0) {
            return fail('Error: At least one platform package is required.\n' +
                'Example: east-node run program.beast2 -p @elaraai/east-node-std');
        }
        const decode = decodeOf(options.decode);
        if (decode === null) {
            return fail(`Error: --decode takes lazy or whole, not ${options.decode}`);
        }

        const platformFns = await loadPlatforms(packages);

        await runProgram(
            irFile,
            platformFns,
            packages,
            options.input ?? [],
            options.output,
            options.verbose ?? false,
            decode,
        );
    } catch (err) {
        // A plain (non-East) error — e.g. one thrown by a custom platform
        // function — prints its STACK, not just the message: East runtime and
        // platform errors carry source-mapped frames (the platform code that
        // threw + the East call site), and the message alone drops them. The
        // stack already begins with `Error: <message>`, so don't re-prefix.
        const e = err as Error;
        // A refusal of the command line is the user's error: one sentence, as
        // east-c and east-py give it. A stack belongs only to an error thrown
        // from East or a platform function, where the frames ARE the answer.
        if (err instanceof UsageError) return fail(`Error: ${e.message}`);
        return fail(err instanceof EastError
            ? `Error: ${err.toString()}`
            : (e.stack ?? `Error: ${e.message ?? String(err)}`));
    }
}

/**
 * `east-node exec <unit>`: the runner protocol. The unit's work is done, its
 * output written and its result recorded where it says; the exit status is 0
 * for an `ok` outcome, 1 for a failure and 4 for a patch that was refused
 * (`unitExitCode`), whose message and locations also go to stderr — a
 * failure's after `Error: `, a conflict's after `Conflict: job <n>: `, the job
 * whose ops its base refused, and a refusal's after `Refused: <case>: `, the
 * case of the delta that refuses the write. A unit that cannot be read, or a
 * result that cannot be written, leaves no result: exit 2
 * (`UNIT_LOST_EXIT_CODE`).
 */
async function cmdExec(unitPath: string, options: { verbose?: boolean; exitWithParent?: boolean }): Promise<void> {
    startLifeline(options);
    let result: UnitResult;
    try {
        const unit = readUnit(unitPath);
        result = await execUnit(unit, options.verbose ?? false);
        writeFileSync(unit.result, encodeBeast2For(UnitResultType)(result));
    } catch (err) {
        return fail(`Error: exec ${unitPath}: ${(err as Error).message ?? String(err)}`, UNIT_LOST_EXIT_CODE);
    }
    if (options.verbose) printResult(result.steps.map((step) => step.timings), result.peakBytes);
    const report = unitOutcomeReport(result.outcome);
    if (report !== null) return fail(report, unitExitCode(result.outcome));
}

/**
 * `east-node transpile` (#628): print an IR file — or every IR file in a
 * directory — as the TypeScript `East.function` builder surface. With
 * `--rebuild`, the printed module is imported and the IR it builds is
 * written too: the round-trip check, and the TypeScript leg of the
 * cross-language conformance sweep.
 */
async function cmdTranspile(input: string, options: TranspileOptions): Promise<void> {
    try {
        const common: { name?: string; importFrom?: string } = {};
        if (options.name !== undefined) common.name = options.name;
        if (options.importFrom !== undefined) common.importFrom = options.importFrom;
        if (isDirectory(input)) {
            if (!options.output) {
                return fail('Error: transpiling a directory needs -o <directory> for the modules');
            }
            const stems = await transpileDir(input, options.output,
                options.rebuild !== undefined ? { ...common, rebuildDir: options.rebuild } : common);
            console.error(`Transpiled ${stems.length} IR file(s) to ${options.output}` +
                (options.rebuild ? `, rebuilt to ${options.rebuild}` : ''));
            return;
        }
        const { source, rebuilt } = await transpile(input, { ...common, rebuild: options.rebuild !== undefined });
        if (options.output) {
            writeFileSync(options.output, source, 'utf-8');
        } else {
            process.stdout.write(source);
        }
        if (options.rebuild) {
            writeFileSync(options.rebuild, encodeRebuilt(rebuilt!, options.rebuild));
        }
    } catch (err) {
        return fail(`Error: ${(err as Error).message}`);
    }
}

/**
 * `east-node export-functions` (#628): write a module's `eastFunctions` as a
 * function manifest other packages — in TypeScript or python — import.
 *
 * `--batch` takes the `-o` / `-p` / `--only` of several exports as a batch
 * (`FunctionExportBatchType`) and writes each entry's manifest from one import
 * of the module — what `e3.export` runs per package (#1459), the twin of
 * `east-py export-functions --batch`. The entries run in order and the first
 * that fails ends the export.
 */
async function cmdExportFunctions(modulePath: string, options: ExportFunctionsOptions): Promise<void> {
    try {
        if ((options.output === undefined) === (options.batch === undefined)) {
            throw new Error('export-functions writes one manifest with -o <file>, or several with --batch <file>');
        }
        if (options.batch !== undefined && (options.package !== undefined || options.only !== undefined)) {
            throw new Error('with --batch, each entry names its own -p packages and --only functions');
        }
        const batch = options.batch;
        const entries: FunctionExportBatchEntry[] = batch === undefined
            ? [{ only: options.only ?? [], output: options.output!, packages: options.package ?? [] }]
            : decodeBeast2For(FunctionExportBatchType)(readFileSync(batch))
                .map((entry) => ({ ...entry, output: resolve(dirname(batch), entry.output) }));
        for (const entry of entries) {
            const opts: { name?: string; version?: string; packages: string[]; only?: string[] } = { packages: entry.packages };
            if (options.name !== undefined) opts.name = options.name;
            if (options.packageVersion !== undefined) opts.version = options.packageVersion;
            if (entry.only.length > 0) opts.only = entry.only;
            const manifest = await exportFunctionsFromModule(modulePath, opts);
            writeFileSync(entry.output, East.encodeFunctionManifest(manifest));
            console.error(`Exported ${manifest.functions.length} function(s) of ${manifest.package}@${manifest.version} to ${entry.output}`);
        }
    } catch (err) {
        return fail(`Error: ${(err as Error).message}`);
    }
}

async function cmdVersion(options: VersionOptions): Promise<void> {
    console.log(`${pkg.name} ${pkg.version}`);

    // Try to get east version
    try {
        const eastPkg = require('@elaraai/east/package.json') as { version: string };
        console.log(`@elaraai/east ${eastPkg.version}`);
    } catch {
        // east package not found or no package.json export
    }

    const packages = options.package ?? [];
    if (packages.length > 0) {
        console.log('');
        console.log('Platforms:');

        for (const pkgName of packages) {
            try {
                const meta = await loadPlatformWithMetadata(pkgName);
                console.log(`  ${meta.name} ${meta.version} (${meta.fns.length} platform functions)`);
            } catch (err) {
                console.log(`  ${pkgName}: ${(err as Error).message}`);
            }
        }
    }
}

export function main(): void {
    const program = new Command();

    program
        .name('east-node')
        .description('Run East IR programs with Node.js platform functions')
        .version(pkg.version);

    program
        .command('run')
        .description('Run an East IR program')
        .argument('[ir_file]', 'Path to IR file (.beast2, .beast, .east, or .json)')
        .option('-p, --package <package>', 'Platform package to load (can be repeated)', collect, [])
        .option('-i, --input <file>', 'Input data file (can be repeated, order matches function parameters)', collect, [])
        .option('-o, --output <file>', 'Output file path for result')
        .option('--decode <mode>', DECODE_HELP)
        .option('-v, --verbose', 'Enable verbose output')
        .option('--exit-with-parent', EXIT_WITH_PARENT_HELP)
        .action(cmdRun);

    program
        .command('exec')
        .description('Execute a unit, the runner protocol: run a program, merge the parts of an output, take a delivered ' +
            'collection in, or patch collections, as the unit file says, write the output by its kind and record the result; ' +
            "exit 0 when it is ok, 1 when it failed and 4 when a patch's ops do not apply to its base, or its delta refuses " +
            "the write. A run unit's inputs are read as its `decode` says")
        .argument('<unit>', 'The unit file (.beast2); relative paths in it are relative to its directory')
        .option('-v, --verbose', 'Print each input — what it weighs, whether it opened lazily or was decoded whole and what ' +
            'reading it came to — where the time went, and the peak memory')
        .option('--exit-with-parent', EXIT_WITH_PARENT_HELP)
        .action(cmdExec);

    program
        .command('transpile')
        .description('Print an East IR program as TypeScript East.function builder source')
        .argument('<input>', 'Path to an IR file (.beast2, .beast, .east, or .json), or a directory of them')
        .option('-o, --output <path>', 'Write the module here (a directory when <input> is one; default: stdout)')
        .option('--name <name>', 'The module-level export bound to the rebuilt function (default: main)')
        .option('--import-from <specifier>', 'The module the printed source imports East from (default: @elaraai/east)')
        .option('--rebuild <path>',
            'Import the printed module and write the IR it builds here (.beast2 or .json; a directory in directory mode)')
        .action(cmdTranspile);

    program
        .command('export-functions')
        .description("Write a module's `eastFunctions` export as a function manifest other packages (TypeScript or python) import")
        .argument('<module>', 'Path to the built module exporting `eastFunctions` (name -> East.function)')
        .option('-o, --output <file>', 'The manifest to write (.beast2); or several, with --batch')
        .option('--batch <file>', 'Write several manifests from one import of the module: <file> is a beast2 batch ' +
            '(FunctionExportBatchType), each entry naming its output and its -p packages and --only functions. The entries ' +
            'run in order, and the first that fails ends the export')
        .option('-p, --package <package...>', "Platform packages implementing the functions' platform calls (each dependency must be provided by one)")
        .option('--name <name>', "The package name importers use (default: the module file's stem)")
        .option('--package-version <version>', 'The version recorded in the manifest (default: 0.0.0)')
        .option('--only <name...>', 'Export only these functions of `eastFunctions` (default: all)')
        .action(cmdExportFunctions);

    program
        .command('check')
        .description("Build a module's East functions and report the build's own errors at their lines — the errors tsc cannot see")
        .argument('<module...>', 'Path(s) to the built module(s) to check')
        .option('--format <kind>', 'text (default) or json — the record shape `east-py check --format json` emits', 'text')
        .action(async (modulePaths: string[], options: { format?: string }) => {
            if (options.format !== 'text' && options.format !== 'json') {
                return fail(`Error: --format must be text or json, got '${options.format}'`);
            }
            const findings = [];
            for (const modulePath of modulePaths) findings.push(...await checkModule(modulePath));
            if (options.format === 'json') {
                console.log(JSON.stringify(findings, null, 2));
            } else {
                for (const finding of findings) console.log(formatFinding(finding));
                console.log(findings.length === 0
                    ? 'All clear.'
                    : `Found ${findings.length} build error${findings.length === 1 ? '' : 's'}.`);
            }
            if (findings.length > 0) process.exit(1);
        });

    program
        .command('lsp')
        .description('Serve the East diagnostics as a Language Server over stdio (needs @elaraai/east-diagnostics)')
        .action(async () => {
            const code = await serveLsp();
            if (code !== 0) process.exit(code);
        });

    program
        .command('version')
        .description('Show version information')
        .option('-p, --package <package>', 'Platform package to check (can be repeated)', collect, [])
        .action(cmdVersion);

    // A run whose answer waits for something that never comes leaves Node with
    // nothing to do, and Node then ends as if all were well.
    let answered = false;
    process.once('beforeExit', () => {
        if (!answered) void fail('Error: the run ended without an answer: what it waits for never came');
    });
    void program.parseAsync().finally(() => { answered = true; });
}

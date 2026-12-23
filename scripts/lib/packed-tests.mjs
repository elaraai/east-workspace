// The spec and test files a package's tarball holds, which no published
// package may: a package ships its code, not its tests. Used by
// publish-npm.mjs and publish-plugins.mjs, which refuse a package whose
// tarball holds one, so the release and its verdaccio dry-run
// (scripts/test-release-verdaccio.sh), which drives both, fail on it.
//
// A package's `files` leaves its tests out with `!dist/**/*.spec.*` and
// `!dist/**/*.test.*` beneath `dist` itself, never beneath a directory inside
// it. The packer `pnpm publish` runs (pnpm 10, npm-packlist 5) walks an entry
// such as `dist/src` from inside it and applies no negation beneath it, so a
// `files` of `dist/src` and `!dist/src/**/*.spec.*` ships every compiled spec.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/** A file named `<name>.spec.<ext>` or `<name>.test.<ext>`. */
const TEST_FILE = /\.(?:spec|test)\./;

/**
 * The paths among a tarball's files that are a spec or a test. A
 * scaffolder's `templates/` are the files of the project it writes, tests
 * included, and are not the package's own.
 *
 * @param {string[]} paths The tarball's files, relative to the package.
 * @returns {string[]} The spec and test files, in the order given.
 */
export function testFiles(paths) {
  return paths.filter((file) => !file.startsWith('templates/') && TEST_FILE.test(path.posix.basename(file)));
}

/**
 * The line a publish script refuses a package with, naming the first few of
 * its tarball's spec and test files.
 *
 * @param {{ name: string; version: string }} pkg The package's manifest.
 * @param {string[]} tests Its tarball's spec and test files, from {@link testFiles}.
 * @returns {string}
 */
export function shipsTests(pkg, tests) {
  const shown = tests.slice(0, 5).join(', ') + (tests.length > 5 ? ', …' : '');
  return `  SHIPS TESTS: ${pkg.name}@${pkg.version}'s tarball holds ${tests.length} spec or test file(s): ${shown}`;
}

// `pnpm` and `npm` are `.cmd` shims on Windows, which spawn runs only through
// a shell (the verdaccio dry-run's Windows leg drives these), and a shell
// splits a path with a space in it.
const onWindows = process.platform === 'win32';
const arg = (value) => (onWindows ? `"${value}"` : value);

/**
 * The files `pnpm pack` puts in a workspace package's tarball — the pack
 * `pnpm publish` makes — packed into a directory of its own, then removed.
 *
 * @param {string} pkgDir The package's directory.
 * @returns {string[]} The tarball's files, relative to the package.
 */
export function pnpmPackedFiles(pkgDir) {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'east-pack-'));
  try {
    const r = spawnSync('pnpm', ['pack', '--json', '--pack-destination', arg(dest)], { cwd: pkgDir, encoding: 'utf8', shell: onWindows });
    if (r.status !== 0) throw new Error(`pnpm pack failed in ${pkgDir}: ${r.error?.message ?? r.stderr}`);
    return JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))).files.map((file) => file.path);
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
  }
}

/**
 * The files `npm pack` puts in a directory's tarball — the pack `npm publish`
 * makes — listed without writing it.
 *
 * @param {string} dir The package's directory.
 * @returns {string[]} The tarball's files, relative to the package.
 */
export function npmPackedFiles(dir) {
  const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', arg(dir)], { encoding: 'utf8', shell: onWindows });
  if (r.status !== 0) throw new Error(`npm pack failed for ${dir}: ${r.error?.message ?? r.stderr}`);
  return JSON.parse(r.stdout)[0].files.map((file) => file.path);
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PINNED_TARBALLS, lockfileTarballs, pinnedTarballErrors } from '../lib/pinned-tarballs.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const url = 'https://example.org/pkg-1.0.0.tgz';
const hash = 'sha512-AAAA+BBBB/CCCC==';
const pins = { [url]: hash };

/** A pnpm lockfile resolving a registry package and the tarball with this resolution. */
const lockfile = (resolution) => [
  "lockfileVersion: '9.0'",
  '',
  'importers:',
  '',
  '  .:',
  '    dependencies:',
  '      pkg:',
  `        specifier: ${url}`,
  `        version: ${url}`,
  '',
  'packages:',
  '',
  "  '@scope/registry@2.0.0':",
  '    resolution: {integrity: sha512-REGISTRY==}',
  '',
  `  pkg@${url}:`,
  `    resolution: ${resolution}`,
  '    version: 1.0.0',
  '',
  'snapshots:',
  '',
  `  pkg@${url}: {}`,
  '',
].join('\n');

describe('the tarballs the lockfile resolves by URL, against their pins', () => {
  it('reads each tarball resolution with its line and integrity, and nothing else', () => {
    assert.deepEqual(lockfileTarballs(lockfile(`{integrity: ${hash}, tarball: ${url}}`)), [
      { key: `pkg@${url}`, line: 17, tarball: url, integrity: hash },
    ]);
    assert.deepEqual(lockfileTarballs(lockfile(`{tarball: ${url}}`)), [
      { key: `pkg@${url}`, line: 17, tarball: url, integrity: null },
    ]);
    assert.deepEqual(lockfileTarballs(lockfile(`{tarball: '${url}', integrity: '${hash}'}`)), [
      { key: `pkg@${url}`, line: 17, tarball: url, integrity: hash },
    ], 'the fields in either order, quoted');
  });

  it('passes a tarball held to its pinned hash', () => {
    assert.deepEqual(pinnedTarballErrors(lockfile(`{integrity: ${hash}, tarball: ${url}}`), pins), []);
  });

  it('refuses a tarball resolution with no integrity, saying which to put back', () => {
    assert.deepEqual(pinnedTarballErrors(lockfile(`{tarball: ${url}}`), pins), [
      `pnpm-lock.yaml:17 (pkg@${url}): the resolution has no integrity, so an install takes whatever ${url} serves. pnpm writes none for a tarball: `
        + `put back the one scripts/lib/pinned-tarballs.mjs pins, as {integrity: ${hash}, tarball: ${url}}`,
    ]);
  });

  it('refuses an integrity that is not the pinned one, by both', () => {
    const other = 'sha512-AAAA+BBBB/CCCD==';
    assert.deepEqual(pinnedTarballErrors(lockfile(`{integrity: ${other}, tarball: ${url}}`), pins), [
      `pnpm-lock.yaml:17 (pkg@${url}): the resolution's integrity is ${other}, and scripts/lib/pinned-tarballs.mjs pins ${hash}. `
        + 'A tarball\'s hash changes only with its URL: restore the pinned one, or, for a new release, its own URL and SHA-512 in both',
    ]);
  });

  it('refuses a tarball that is not pinned, and a pin the lockfile no longer resolves', () => {
    const moved = 'https://example.org/pkg-1.0.1.tgz';
    assert.deepEqual(pinnedTarballErrors(lockfile(`{integrity: ${hash}, tarball: ${moved}}`), pins), [
      `pnpm-lock.yaml:17 (pkg@${url}): the tarball ${moved} is not pinned. Take its SHA-512 (curl -fsSL ${moved} | openssl dgst -sha512 -binary | base64 -w0), `
        + 'check it against a record that is not that host\'s, and add it to PINNED_TARBALLS in scripts/lib/pinned-tarballs.mjs and, as integrity: sha512-…, to this resolution',
      `scripts/lib/pinned-tarballs.mjs: ${url} is pinned and pnpm-lock.yaml resolves no such tarball: drop its pin, or pin the release that replaced it`,
    ]);
  });

  it('holds for this repository\'s own lockfile', () => {
    const own = fs.readFileSync(path.join(repoRoot, 'pnpm-lock.yaml'), 'utf8');
    assert.deepEqual(pinnedTarballErrors(own, PINNED_TARBALLS), []);
    assert.deepEqual(lockfileTarballs(own).map(({ tarball }) => tarball), Object.keys(PINNED_TARBALLS));
  });
});

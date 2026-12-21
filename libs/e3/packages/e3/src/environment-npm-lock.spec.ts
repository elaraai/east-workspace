/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What an export checks of an npm lock against the manifests on disk (N4): a
 * member's dependency sections are the lock's when they name the same packages
 * at the same ranges. Written against a lock and manifests made here, so no
 * `npm install` runs; `environment-capture.spec.ts` covers a workspace npm
 * locked itself.
 */

import { describe, it, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { npmClosure, type NpmLock } from './environment-npm-lock.js';

describe('npmClosure checks a member\'s manifest against the lock (N4)', () => {
  let root: string;

  /** Writes the one member's manifest with `dependencies` as given. */
  const manifest = (dependencies: Record<string, string>): void => {
    fs.writeFileSync(path.join(root, 'packages', 'pricing', 'package.json'), JSON.stringify({ name: '@acme/pricing', version: '1.0.0', dependencies }));
  };

  /** A lock holding the one member, its two registry dependencies sorted as npm writes them. */
  const lock: NpmLock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', workspaces: ['packages/*'] },
      'packages/pricing': { name: '@acme/pricing', dependencies: { 'left-pad': '1.3.0', 'right-pad': '1.0.1' } },
      'node_modules/@acme/pricing': { link: true, resolved: 'packages/pricing' },
      'node_modules/left-pad': {},
      'node_modules/right-pad': {},
    },
  };

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-npm-lock-'));
    fs.mkdirSync(path.join(root, 'packages', 'pricing'), { recursive: true });
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('takes a manifest that lists the lock\'s dependencies in the same order', () => {
    manifest({ 'left-pad': '1.3.0', 'right-pad': '1.0.1' });
    assert.deepStrictEqual(npmClosure(lock, root, 'packages/pricing', 'test'), [{ path: 'packages/pricing', name: '@acme/pricing' }]);
  });

  it('takes a manifest that lists the same dependencies in another order', () => {
    // npm sorts a lock's sections; a manifest written by hand keeps its
    // author's order, and is locked all the same
    manifest({ 'right-pad': '1.0.1', 'left-pad': '1.3.0' });
    assert.deepStrictEqual(npmClosure(lock, root, 'packages/pricing', 'test'), [{ path: 'packages/pricing', name: '@acme/pricing' }]);
  });

  it('refuses a manifest with a dependency the lock lacks, one it has no more, and one at another range', () => {
    manifest({ 'left-pad': '1.3.0', 'right-pad': '1.0.1', 'mid-pad': '2.0.0' });
    assert.throws(() => npmClosure(lock, root, 'packages/pricing', 'test'), /'packages\/pricing\/package\.json' dependencies differ from the lockfile/);
    manifest({ 'left-pad': '1.3.0' });
    assert.throws(() => npmClosure(lock, root, 'packages/pricing', 'test'), /dependencies differ from the lockfile/);
    manifest({ 'left-pad': '1.3.0', 'right-pad': '^1.0.1' });
    assert.throws(() => npmClosure(lock, root, 'packages/pricing', 'test'), /dependencies differ from the lockfile/);
  });

  it('refuses a dependency moved to another section', () => {
    fs.writeFileSync(path.join(root, 'packages', 'pricing', 'package.json'),
      JSON.stringify({ name: '@acme/pricing', version: '1.0.0', dependencies: { 'left-pad': '1.3.0' }, devDependencies: { 'right-pad': '1.0.1' } }));
    assert.throws(() => npmClosure(lock, root, 'packages/pricing', 'test'), /dependencies differ from the lockfile/);
  });
});

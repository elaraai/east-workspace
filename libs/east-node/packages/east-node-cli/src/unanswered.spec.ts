/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/* A run that ends without an answer says so, and fails (#2177). What a program
 * waits for may never come: then nothing is left that could wake it, and Node
 * ends the process as if the run had gone well, with no output and no error. */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { East, IntegerType, encodeEastIR } from '@elaraai/east';

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'east-node.mjs');
const answer = East.asyncPlatform('unanswered.answer', [IntegerType], IntegerType);

describe('a run that ends without an answer (#2177)', () => {
    let dir: string;

    before(() => {
        // A project with one platform function, which answers 1 and nothing else.
        dir = mkdtempSync(join(tmpdir(), 'enc-unanswered-'));
        mkdirSync(join(dir, 'dist'));
        writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'unanswered', version: '1.0.0', type: 'module', exports: { './platform': './dist/platform.js' } }));
        writeFileSync(join(dir, 'dist', 'platform.js'),
            'const Integer = { type: "Integer", value: null };\n' +
            'export default [{ name: "unanswered.answer", inputs: [Integer], output: Integer, type: "async", ' +
            'fn: (x) => x === 1n ? Promise.resolve(x) : new Promise(() => {}) }];\n');
    });
    after(() => rmSync(dir, { recursive: true, force: true }));

    /** Runs a program that asks the platform function for `x`. */
    const run = (x: bigint) => {
        const program = join(dir, `ask-${x}.beast2`);
        writeFileSync(program, encodeEastIR(East.asyncFunction([], IntegerType, () => answer(x)).toIR()));
        return spawnSync(process.execPath, [bin, 'run', program, '-p', 'unanswered'], { cwd: dir, encoding: 'utf8' });
    };

    it('says that what it waits for never came, and ends with 1', () => {
        const { status, stderr } = run(2n);
        assert.equal(stderr, 'Error: the run ended without an answer: what it waits for never came\n');
        assert.equal(status, 1);
    });

    it('ends with 0 where the answer comes', () => {
        const { status, stderr } = run(1n);
        assert.equal(stderr, '');
        assert.equal(status, 0);
    });
});

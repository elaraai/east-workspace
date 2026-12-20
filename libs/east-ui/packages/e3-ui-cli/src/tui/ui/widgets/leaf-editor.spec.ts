/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The leaf editor's text: each kind opens as East writes it and is read back
 * by East, so the text shown reads as the leaf it came from, and what East
 * refuses — an integer past 64 bits, a datetime in another zone — is refused
 * in the editor.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { equalFor, printFor, variant, type ValueTypeOf } from '@elaraai/east';
import { ValueTree } from '@elaraai/east-ui';
import type { LeafEditUi } from '../../state/actions.js';
import { initialText, leafKindOf, parseLeaf } from './leaf-editor.js';

const LeafType = ValueTree.Types.Leaf;
type Leaf = ValueTypeOf<typeof LeafType>;
type Kind = LeafEditUi['leaf'];
const sameLeaf = equalFor(LeafType);
const printLeaf = printFor(LeafType);

/** Asserts the editor reads `text` as `expected`. */
function reads(kind: Kind, text: string, expected: Leaf): void {
    const parsed = parseLeaf(kind, text);
    if (!parsed.ok) assert.fail(`${kind} "${text}" is refused: ${parsed.error}`);
    assert.ok(sameLeaf(parsed.leaf, expected), `${kind} "${text}" read as ${printLeaf(parsed.leaf)}, not ${printLeaf(expected)}`);
}

/** Asserts the editor refuses `text`, with the message it shows. */
function refuses(kind: Kind, text: string, error: RegExp): void {
    const parsed = parseLeaf(kind, text);
    if (parsed.ok) assert.fail(`${kind} "${text}" read as ${printLeaf(parsed.leaf)}`);
    assert.match(parsed.error, error);
}

describe('the leaf editor\'s text', () => {
    test('a leaf opens as East writes it, and that text reads back as the leaf', () => {
        assert.equal(initialText(variant('integer', -14n)), '-14');
        assert.equal(initialText(variant('float', 5)), '5.0');
        assert.equal(initialText(variant('float', 0.35)), '0.35');
        assert.equal(initialText(variant('datetime', new Date('2025-09-01T00:00:00Z'))), '2025-09-01T00:00:00.000');
        assert.equal(initialText(variant('boolean', false)), 'false');
        assert.equal(initialText(variant('string', ' kept as typed ')), ' kept as typed ');
        const leaves: Leaf[] = [
            variant('string', 'a "quoted" word'),
            variant('integer', 9223372036854775807n),
            variant('integer', -14n),
            variant('float', 5),
            variant('float', -0.35),
            variant('float', 1e21),
            variant('datetime', new Date('2025-09-01T10:15:30.250Z')),
            variant('boolean', true),
            variant('boolean', false),
        ];
        for (const leaf of leaves) {
            const kind = leafKindOf(leaf);
            if (kind === null) assert.fail(`${printLeaf(leaf)} has no editor`);
            reads(kind, initialText(leaf), leaf);
        }
    });

    test('a null leaf has no editor', () => {
        assert.equal(leafKindOf(variant('null', null)), null);
        assert.equal(initialText(variant('null', null)), '');
    });

    test('an integer: the typist\'s separators and sign, and nothing East refuses', () => {
        reads('integer', ' 1,234_567 ', variant('integer', 1234567n));
        reads('integer', '+7', variant('integer', 7n));
        reads('integer', '-9223372036854775808', variant('integer', -9223372036854775808n));
        for (const text of ['', '  ', '0x10', '1.5', '12abc', '1e3', '9223372036854775808', '-9223372036854775809']) {
            refuses('integer', text, /^an integer, like 14$/);
        }
    });

    test('a float: East\'s text, and never NaN or an infinity', () => {
        reads('float', '0.35', variant('float', 0.35));
        reads('float', ' 3 ', variant('float', 3));
        reads('float', '1e3', variant('float', 1000));
        reads('float', '-2.5', variant('float', -2.5));
        reads('float', '1,234.5', variant('float', 1234.5));
        for (const text of ['', '  ', 'NaN', 'Infinity', '-Infinity', '0x10', 'abc', '0.5x']) {
            refuses('float', text, /^a number, like 0\.35$/);
        }
    });

    test('a datetime: UTC wherever the terminal runs, with or without a Z, and no other zone', () => {
        const midnight = variant('datetime', new Date('2025-09-01T00:00:00Z'));
        reads('datetime', '2025-09-01T00:00:00', midnight);
        reads('datetime', ' 2025-09-01T00:00:00Z ', midnight);
        reads('datetime', '2025-09-01T00:00:00.000', midnight);
        reads('datetime', '2025-09-01T10:15:30.250z', variant('datetime', new Date('2025-09-01T10:15:30.250Z')));
        for (const text of ['', '2025-09-01', '2025-09-01T00:00:00+10:00', '2025-09-01 00:00:00', 'September 1 2025', '2025-13-01T00:00:00']) {
            refuses('datetime', text, /^a UTC datetime, like 2025-09-01T00:00:00$/);
        }
    });

    test('a boolean in either case, and a string as typed', () => {
        reads('boolean', ' TRUE ', variant('boolean', true));
        reads('boolean', 'false', variant('boolean', false));
        refuses('boolean', 'yes', /^true or false/);
        reads('string', '  two  spaces ', variant('string', '  two  spaces '));
        reads('string', '', variant('string', ''));
    });
});

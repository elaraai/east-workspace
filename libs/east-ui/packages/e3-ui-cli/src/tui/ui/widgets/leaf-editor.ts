/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The leaf editor — an inline line editor in the selected row's value
 * cell: strings verbatim, integers, floats and datetimes as East writes
 * them, booleans toggled with space. `⏎` commits the leaf to the edit
 * buffer, `Esc` cancels.
 *
 * @packageDocumentation
 */

import { DateTimeType, FloatType, IntegerType, parseFor, printFor, variant } from '@elaraai/east';
import type { RowModel } from '@elaraai/east-ui/internal';
import type { LeafEditUi } from '../../state/actions.js';

/** A leaf value as the row model carries it. */
export type LeafValue = NonNullable<RowModel['leaf']>;

// East's own text for each kind the editor writes: what it shows is what it
// reads back, and a value East would refuse (an integer past 64 bits, a
// datetime in another form) is refused here.
const printInteger = printFor(IntegerType);
const printFloat = printFor(FloatType);
const printDateTime = printFor(DateTimeType);
const readInteger = parseFor(IntegerType);
const readFloat = parseFor(FloatType);
const readDateTime = parseFor(DateTimeType);

/**
 * The editor kind of a leaf, or null for a leaf that cannot be edited (null).
 *
 * @param leaf - The leaf
 * @returns The kind
 */
export function leafKindOf(leaf: LeafValue): LeafEditUi['leaf'] | null {
    switch (leaf.type) {
        case 'string': case 'integer': case 'float': case 'datetime': case 'boolean': return leaf.type;
        default: return null;
    }
}

/**
 * The text an editor starts with.
 *
 * @param leaf - The leaf
 * @returns The text
 */
export function initialText(leaf: LeafValue): string {
    switch (leaf.type) {
        case 'string': return leaf.value;
        case 'integer': return printInteger(leaf.value);
        case 'float': return printFloat(leaf.value);
        case 'boolean': return leaf.value ? 'true' : 'false';
        case 'datetime': return printDateTime(leaf.value);
        default: return '';
    }
}

/**
 * Parses the editor's text into a leaf.
 *
 * @param kind - The editor kind
 * @param text - The text
 * @returns The leaf, or the error to show
 */
export function parseLeaf(kind: LeafEditUi['leaf'], text: string): { ok: true; leaf: LeafValue } | { ok: false; error: string } {
    switch (kind) {
        case 'string':
            return { ok: true, leaf: variant('string', text) as LeafValue };
        case 'integer': {
            // Thousands separators are the typist's; the digits are East's to read.
            const read = readInteger(text.trim().replace(/[,_]/g, ''));
            if (!read.success) return { ok: false, error: 'an integer, like 14' };
            return { ok: true, leaf: variant('integer', read.value) as LeafValue };
        }
        case 'float': {
            const read = readFloat(text.trim().replace(/[,_]/g, ''));
            // East reads NaN and the infinities; this editor takes a number.
            if (!read.success || !Number.isFinite(read.value)) return { ok: false, error: 'a number, like 0.35' };
            return { ok: true, leaf: variant('float', read.value) as LeafValue };
        }
        case 'datetime': {
            // East's datetimes are UTC and written without a zone: a trailing Z says
            // the same thing, so it is taken; any other zone is refused.
            const read = readDateTime(text.trim().replace(/Z$/i, ''));
            if (!read.success) return { ok: false, error: 'a UTC datetime, like 2025-09-01T00:00:00' };
            return { ok: true, leaf: variant('datetime', read.value) as LeafValue };
        }
        case 'boolean': {
            const t = text.trim().toLowerCase();
            if (t !== 'true' && t !== 'false') return { ok: false, error: 'true or false (space toggles)' };
            return { ok: true, leaf: variant('boolean', t === 'true') as LeafValue };
        }
    }
}

/**
 * The editor's text with the caret.
 *
 * @param editing - The editor state
 * @param cursor - The caret glyph
 * @returns The text
 */
export function editorText(editing: LeafEditUi, cursor: string): string {
    return `${editing.text.slice(0, editing.cursor)}${cursor}${editing.text.slice(editing.cursor)}`;
}

/**
 * The editor after a key.
 *
 * @param editing - The editor state
 * @param key - The key (`char` carries text)
 * @returns The next state
 */
export function editKey(editing: LeafEditUi, key: { kind: 'char'; text: string } | { kind: 'backspace' | 'delete' | 'left' | 'right' | 'home' | 'end' | 'toggle' }): LeafEditUi {
    const { text, cursor } = editing;
    switch (key.kind) {
        case 'char': return { ...editing, text: text.slice(0, cursor) + key.text + text.slice(cursor), cursor: cursor + key.text.length, error: null };
        case 'backspace': return cursor === 0 ? editing : { ...editing, text: text.slice(0, cursor - 1) + text.slice(cursor), cursor: cursor - 1, error: null };
        case 'delete': return { ...editing, text: text.slice(0, cursor) + text.slice(cursor + 1), error: null };
        case 'left': return { ...editing, cursor: Math.max(0, cursor - 1) };
        case 'right': return { ...editing, cursor: Math.min(text.length, cursor + 1) };
        case 'home': return { ...editing, cursor: 0 };
        case 'end': return { ...editing, cursor: text.length };
        case 'toggle': {
            if (editing.leaf === 'boolean') {
                const next = text.trim().toLowerCase() === 'true' ? 'false' : 'true';
                return { ...editing, text: next, cursor: next.length, error: null };
            }
            return { ...editing, text: text.slice(0, cursor) + ' ' + text.slice(cursor), cursor: cursor + 1, error: null };
        }
    }
}

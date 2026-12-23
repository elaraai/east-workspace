// The rules' matching and blanking out, over made-up words: no word of the real
// list is here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hits, isDesignDocument, loadRules, meets, redact } from '../lib/text-rules.mjs';

/** A word as the list's own scanner bounds one: not inside a longer run of letters, digits or underscores. */
const word = (source) => `(?<![A-Za-z0-9_])(?:${source})(?![A-Za-z0-9_])`;

const RULES = loadRules(JSON.stringify({
  patterns: [
    { group: 'names', source: word('zorblatt') },
    { group: 'trade', source: word('brick\\w*') },
    { group: 'trade', source: word('brickmak\\w*') },
    { group: 'path', source: 'tenants/[a-z]+' },
    { group: 'code', source: 'job-[0-9]+' },
  ],
  generic: ['bricks'],
  genericGroup: 'trade',
  allowed: ['tenants/demo'],
  icons: 'fa-[a-z-]+|faBrick',
  base64: '[A-Za-z0-9+/]{40,}={0,2}',
}));

test('a word of the list is a hit on its line, whatever its case, and a longer word holding it is not', () => {
  assert.deepEqual(hits(RULES, 'first line\nabout Zorblatt here\nand ZORBLATT again'), [
    { line: 2, group: 'names' },
    { line: 3, group: 'names' },
  ]);
  assert.deepEqual(hits(RULES, 'zorblatts and prezorblatt and zorblatt_x'), []);
});

test('a span two patterns cover is one hit, the first pattern taking it', () => {
  assert.deepEqual(hits(RULES, 'a brickmaking note'), [{ line: 1, group: 'trade' }]);
});

test('a generic word of its group is let through, and the same word of another group is not', () => {
  assert.deepEqual(hits(RULES, 'two bricks on the bench'), []);
  assert.deepEqual(hits(RULES, 'a brick on the bench'), [{ line: 1, group: 'trade' }]);
});

test('a match inside inlined data is let through', () => {
  const data = `${'A'.repeat(30)}brick${'B'.repeat(30)}`;
  assert.deepEqual(hits(RULES, `src="data:image/png;base64,${data}"`), []);
});

test('a match among icon names is let through, and beside prose it is not', () => {
  assert.deepEqual(hits(RULES, 'icons: fa-brick, fa-leaf'), []);
  assert.deepEqual(hits(RULES, 'the brick press, which is unrelated to any icon set at all, even one named far away: fa-leaf'), [
    { line: 1, group: 'trade' },
  ]);
});

test('a path pattern is matched as it is written, inside a longer path too', () => {
  assert.deepEqual(hits(RULES, 'see data/tenants/acme/readme.md'), [{ line: 1, group: 'path' }]);
});

test('a match that is exactly an allowed text is let through, and a longer or another one is not', () => {
  assert.deepEqual(hits(RULES, 'see data/tenants/demo/readme.md and data/Tenants/Demo'), []);
  assert.deepEqual(hits(RULES, 'see data/tenants/demos/readme.md'), [{ line: 1, group: 'path' }]);
});

test('lines end where the list\'s own scanner ends them', () => {
  assert.deepEqual(hits(RULES, `one\r\ntwo zorblatt${String.fromCharCode(0x2028)}three zorblatt`).map((hit) => hit.line), [2, 3]);
});

test('no text is no hit', () => {
  assert.equal(meets(RULES, null), false);
  assert.equal(meets(RULES, undefined), false);
  assert.equal(meets(RULES, ''), false);
  assert.equal(meets(RULES, 'zorblatt'), true);
});

test('a secret that is not the rules is refused without its content', () => {
  assert.throws(() => loadRules('not json zorblatt'), { message: 'TEXT_RULES is not JSON' });
  assert.throws(() => loadRules('{"patterns": []}'), { message: 'TEXT_RULES has no "generic"' });
  assert.throws(() => loadRules(JSON.stringify({ patterns: [{ group: 'g', source: '(' }], generic: [], genericGroup: 'g', icons: 'x', base64: 'y' })),
    { message: 'TEXT_RULES: pattern 1 is not a regular expression' });
});

test('a design document is known by its folder or its name', () => {
  for (const path of [
    'libs/thing/design/storage.md', 'libs/thing/docs/proposals/Queue.html', 'libs/thing/docs/proposals/shots/one.png',
    'libs/thing/docs/Queue Spec.md', 'libs/thing/devdocs/DESIGN-cache.md', 'libs/thing/docs/cache-design.md',
    'libs/thing/docs/mock.html', 'libs/thing/docs/page.css', 'mocks/first.txt',
  ]) assert.equal(isDesignDocument(path), true, path);
  for (const path of [
    'docs/conventions/MAKEFILE_TARGETS.md', 'docs/conventions/EAST_UI_DESIGN_GATE.md', 'libs/thing/README.md', 'libs/thing/docs/usage.md', 'docs/picture.svg',
    'libs/thing/src/design.ts', 'libs/thing/src/spec.ts', 'libs/thing/test/thing.spec.ts', 'libs/thing/src/inspect.ts',
  ]) assert.equal(isDesignDocument(path), false, path);
});

test('a text is blanked out where it meets the rules, and is otherwise as it was, line ends and all', () => {
  assert.deepEqual(redact(RULES, 'first\r\nabout Zorblatt and zorblatt\nlast line'), { text: 'first\r\nabout [redacted] and [redacted]\nlast line', count: 2 });
  assert.deepEqual(redact(RULES, 'a brickmaking note at tenants/acme/readme.md'), { text: 'a [redacted] note at [redacted]/readme.md', count: 2 });
  // What is let through stays: a generic word, an allowed text, an icon's name
  const kept = 'two bricks, tenants/demo, icons: fa-brick, fa-leaf';
  assert.deepEqual(redact(RULES, kept), { text: kept, count: 0 });
  assert.deepEqual(redact(RULES, null), { text: '', count: 0 });
  // What was blanked out meets no rule
  assert.equal(meets(RULES, redact(RULES, 'Zorblatt, a brick and tenants/acme').text), false);
});

test('a line that still meets a rule once its spans are blanked out is blanked out whole', () => {
  // "zorblatt" is no word of its own while a digit stands before it, and is one once the digit is blanked out
  assert.deepEqual(hits(RULES, 'ok\nfor job-42zorblatt today'), [{ line: 2, group: 'code' }]);
  assert.deepEqual(redact(RULES, 'ok\nfor job-42zorblatt today'), { text: 'ok\n[redacted]', count: 1 });
});

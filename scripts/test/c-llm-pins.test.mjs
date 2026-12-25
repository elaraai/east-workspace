import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { llamaPinErrors, llamaPinErrorsFromDisk } from '../lib/c-llm-pins.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const good = { tag: 'b1', url: 'https://example.invalid/{tag}.tar.gz', sha256: 'a'.repeat(64) };

describe('the llama.cpp pin east-c-llm is built against', () => {
  it('takes a tag, a URL the tag goes in, and a SHA-256', () => {
    assert.deepEqual(llamaPinErrors(JSON.stringify(good)), []);
  });

  it('names each entry that is missing or malformed', () => {
    const errors = llamaPinErrors(JSON.stringify({ tag: '', url: 'https://example.invalid/no-placeholder', sha256: 'short' }));
    assert.equal(errors.length, 3);
    assert.match(errors[0], /missing or empty 'tag'/);
    assert.match(errors[1], /'\{tag\}'/);
    assert.match(errors[2], /missing or malformed SHA-256/);
    assert.match(llamaPinErrors('{')[0], /invalid JSON/);
    assert.match(llamaPinErrors('null')[0], /is not an object/);
  });

  it("holds for this repository's own pin", () => {
    assert.deepEqual(llamaPinErrorsFromDisk(repoRoot).errors, []);
  });
});

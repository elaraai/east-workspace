/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Text placed in the built-in OIDC provider's pages is escaped, so a page
 * shows it as text and never reads it as markup.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml } from './html.js';

describe('escapeHtml', () => {
  it('writes each of & < > " and \' as its character reference', () => {
    assert.equal(escapeHtml('&'), '&amp;');
    assert.equal(escapeHtml('<'), '&lt;');
    assert.equal(escapeHtml('>'), '&gt;');
    assert.equal(escapeHtml('"'), '&quot;');
    assert.equal(escapeHtml("'"), '&#39;');
  });

  it('escapes markup wherever it falls in the text', () => {
    assert.equal(
      escapeHtml('"><script>alert(\'x\')</script><a href="?a=1&b=2">'),
      '&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&lt;a href=&quot;?a=1&amp;b=2&quot;&gt;',
    );
  });

  it('escapes an ampersand already written as a reference again, so it shows as written', () => {
    assert.equal(escapeHtml('&amp;'), '&amp;amp;');
  });

  it('leaves text with no such character as it is', () => {
    assert.equal(escapeHtml(''), '');
    assert.equal(escapeHtml('ABCD-2345'), 'ABCD-2345');
    assert.equal(escapeHtml('e3 Device Login ✓'), 'e3 Device Login ✓');
  });
});

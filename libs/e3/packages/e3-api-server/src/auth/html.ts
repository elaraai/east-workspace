/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Text placed in the HTML pages the built-in OIDC provider answers.
 *
 * @internal
 */

/** The character reference each character with a meaning in HTML is written as. */
const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escapes text for an HTML page, so it reads as the text it is in an
 * element's content or in a quoted attribute's value.
 *
 * @param text - The text to place in the page
 * @returns The text with `&`, `<`, `>`, `"` and `'` written as character
 *   references
 *
 * @example
 * ```ts
 * escapeHtml('<b title="x">Tom & Jerry\'s</b>');
 * // '&lt;b title=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/b&gt;'
 * ```
 *
 * @internal
 */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]!);
}

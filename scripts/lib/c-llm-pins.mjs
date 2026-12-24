/**
 * The pin of the native library `east-c-llm` links: llama.cpp
 * (libs/east-c/scripts/llama-pins.json, which scripts/fetch-llama.sh fetches,
 * verifies and builds). No Python lock holds llama.cpp, so there is no other
 * version to hold it to: this holds the file to the form the fetch reads.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Repo-relative path of the llama.cpp pin. */
export const LLAMA_PINS = 'libs/east-c/scripts/llama-pins.json';

const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * What is wrong with a llama.cpp pin.
 *
 * @param {string} text - The pin file's text
 * @param {string} [label] - The file's name, for the messages
 * @returns {string[]} One message for each thing wrong, none when it holds
 */
export function llamaPinErrors(text, label = LLAMA_PINS) {
  let pin;
  try {
    pin = JSON.parse(text);
  } catch (error) {
    return [`${label}: invalid JSON (${error instanceof Error ? error.message : String(error)})`];
  }
  if (pin === null || typeof pin !== 'object') return [`${label}: is not an object`];
  const errors = [];
  if (typeof pin.tag !== 'string' || !pin.tag.trim()) errors.push(`${label}: missing or empty 'tag'`);
  if (typeof pin.url !== 'string' || !pin.url.includes('{tag}')) errors.push(`${label}: 'url' must be a URL template containing '{tag}'`);
  if (typeof pin.sha256 !== 'string' || !SHA256_RE.test(pin.sha256)) errors.push(`${label}: missing or malformed SHA-256`);
  return errors;
}

/**
 * What is wrong with this checkout's llama.cpp pin.
 *
 * @param {string} repoRoot - The checkout
 * @returns {{ errors: string[], tag: string | null }} The messages, and the release pinned
 */
export function llamaPinErrorsFromDisk(repoRoot) {
  const text = fs.readFileSync(path.join(repoRoot, LLAMA_PINS), 'utf8');
  const errors = llamaPinErrors(text);
  return { errors, tag: errors.length === 0 ? JSON.parse(text).tag : null };
}

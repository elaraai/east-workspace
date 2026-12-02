/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The JSON this client reads and writes: none, but what the list below names.
 *
 * Every request body and every answer that carries data is beast2 of a type
 * e3-types declares (`docs/conventions/WIRE_MIGRATION.md`: every value e3
 * ships is a beast2 value of a declared East type). JSON crept onto the wire
 * once unnoticed — a key search's answer, then the batch reads copied it — so
 * this spec reads the package's sources and fails on every `JSON.stringify(`,
 * `JSON.parse(` (`JSON['parse'](` too), `.json(` (a Hono `c.json(` or a
 * `response.json()`, `['json'](` too), any other use of the `JSON` global and
 * `'application/json'` in code, comments aside, that the list does not name
 * with its reason. A new one fails until someone adds it, saying why it is not
 * beast2.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** e3-api-client's sources: the spec runs from `dist/src`. */
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/** What a JSON site is: `JSON` alone is any other use of the global — aliased,
 *  destructured, or passed as a value. */
type JsonKind = 'JSON.stringify(' | 'JSON.parse(' | '.json(' | 'application/json' | 'JSON';

/** A file's JSON sites of one kind, how many, and why each is JSON. */
interface JsonSite {
  readonly file: string;
  readonly kind: JsonKind;
  readonly count: number;
  readonly reason: string;
}

/** Every JSON site the client keeps, by its file and kind. */
const ALLOWED: readonly JsonSite[] = [
  {
    file: 'http.ts', kind: 'JSON.parse(', count: 2,
    reason: 'an error body of a route answering raw data, `{ error: { type, message } }`: parseErrorBody raises it with its HTTP status, and answerCode reads its code from a copy of an answer whose code the caller may answer itself (#1838)',
  },
  {
    file: 'datasets.ts', kind: '.json(', count: 2,
    reason: 'the pointer answers of a dataset GET (`{ manifest }`, `{ url }`) and of an object GET (`{ url }`), whose JSON content type tells the client the answer is not the value',
  },
  { file: 'datasets.ts', kind: 'application/json', count: 2, reason: 'the content type that tells those pointer answers from a value' },
];

/**
 * The JSON sites of a module's code — comments are no code — each by its kind
 * and line.
 *
 * @param file - The module's name, for its parse
 * @param text - Its source
 * @returns Each site's kind and line
 */
function jsonSitesOf(file: string, text: string): { kind: JsonKind; line: number }[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const sites: { kind: JsonKind; line: number }[] = [];
  // The `JSON` of a `JSON.stringify(` or `JSON.parse(` site, which is that site, not a use of its own.
  const called = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    let kind: JsonKind | undefined;
    if (ts.isCallExpression(node) && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression))) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text
        : ts.isStringLiteralLike(callee.argumentExpression) ? callee.argumentExpression.text : undefined;
      if (ts.isIdentifier(callee.expression) && callee.expression.text === 'JSON' && (name === 'stringify' || name === 'parse')) {
        kind = name === 'stringify' ? 'JSON.stringify(' : 'JSON.parse(';
        called.add(callee.expression);
      } else if (name === 'json') {
        kind = '.json(';
      }
    } else if (ts.isIdentifier(node) && node.text === 'JSON' && !called.has(node) && isJsonGlobal(node)) {
      kind = 'JSON';
    } else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateLiteralToken(node))
      && node.text.toLowerCase().includes('application/json')) {
      kind = 'application/json';
    }
    if (kind !== undefined) sites.push({ kind, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

/** Whether an identifier `JSON` names the global, as a value: not a property's
 *  or a binding's key, nor a type. */
function isJsonGlobal(node: ts.Identifier): boolean {
  const parent = node.parent;
  const key = (ts.isPropertyAccessExpression(parent) && parent.name === node)
    || ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent))
      && parent.name === node)
    || (ts.isBindingElement(parent) && parent.propertyName === node);
  return !key && !ts.isTypeReferenceNode(parent);
}

/** The package's modules under `src`, but its specs and test helpers. */
function modules(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return modules(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts') && !name.endsWith('.test-utils.ts') ? [path] : [];
  });
}

describe('the JSON the client reads and writes', () => {
  it('is only what the list names, each with its reason: every other body and answer is beast2', () => {
    const found = new Map<string, number[]>();
    for (const path of modules()) {
      const file = relative(SRC, path).split('\\').join('/');
      for (const site of jsonSitesOf(file, readFileSync(path, 'utf8'))) {
        const at = `${file} ${site.kind}`;
        found.set(at, [...(found.get(at) ?? []), site.line]);
      }
    }
    const listed = new Map(ALLOWED.map((site) => [`${site.file} ${site.kind}`, site.count]));
    const faults: string[] = [];
    for (const [at, lines] of found) {
      const count = listed.get(at);
      if (count === undefined) faults.push(`${at} at line ${lines.join(', ')} is no site the list names: make it beast2 of a type e3-types declares, or list it with its reason`);
      else if (count !== lines.length) faults.push(`${at} has ${lines.length} sites (lines ${lines.join(', ')}), and the list names ${count}`);
    }
    for (const [at] of listed) {
      if (!found.has(at)) faults.push(`${at} is listed, and the source has none: take it off the list`);
    }
    assert.deepEqual(faults, []);
    for (const site of ALLOWED) assert.ok(site.reason.length > 0, `${site.file} ${site.kind} says why`);
  });

  it('finds each kind in code, inside a template too, and none in a comment', () => {
    const planted = [
      'const a = JSON.stringify({ x: 1 });',
      'const b = JSON.parse(text);',
      'const c = await response.json();',
      'return c.json({ error: "x" }, 400);',
      'const d = { "Content-Type": "application/json" };',
      'const e = `${JSON.stringify(f)} application/json`;',
      '// JSON.stringify(x), application/json, response.json()',
      '/** JSON.parse(y) */',
      'const g = JSON[\'parse\'](t);',
      'const { stringify } = JSON;',
      'items.map(JSON.stringify);',
      'const h = await response[\'json\']();',
      'const i = holder.JSON;',
      'type T = { JSON: number };',
    ].join('\n');
    assert.deepEqual(jsonSitesOf('planted.ts', planted), [
      { kind: 'JSON.stringify(', line: 1 },
      { kind: 'JSON.parse(', line: 2 },
      { kind: '.json(', line: 3 },
      { kind: '.json(', line: 4 },
      { kind: 'application/json', line: 5 },
      { kind: 'JSON.stringify(', line: 6 },
      { kind: 'application/json', line: 6 },
      { kind: 'JSON.parse(', line: 9 },
      { kind: 'JSON', line: 10 },
      { kind: 'JSON', line: 11 },
      { kind: '.json(', line: 12 },
    ]);
  });
});

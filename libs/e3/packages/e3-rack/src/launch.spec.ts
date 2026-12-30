/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The launch entry (`@elaraai/e3-rack/launch`): what it reaches, by the walk
 * e3-core holds its portable entry to. What its event and its closures do is
 * `runner-event.spec.ts`'s and `lease/closure.spec.ts`'s.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { portableWalker } from '@elaraai/e3-core/test';

/** e3-rack's sources: the spec runs from `dist/src`. */
const SRC = new URL('../../src/', import.meta.url);

/** The packages a module of the entry may import. */
const PACKAGES: ReadonlySet<string> = new Set(['@elaraai/east', '@elaraai/e3-types', '@elaraai/e3-core']);

/** A source module's text, by its path under `src`, or `null` for none. */
function source(file: string): string | null {
  const path = new URL(file, SRC);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

it('reaches the event, the closures and the lease\'s own types, East, e3\'s types and e3-core, and nothing else of the rack', () => {
  const { modules, faults } = portableWalker(ts, PACKAGES)('launch.ts', source);
  assert.deepEqual(modules, ['launch.ts', 'lease/closure.ts', 'protocol/rack-json.ts', 'protocol/task-envelope.ts', 'runner-event.ts']);
  // A launcher and a container are both Node, whose `Buffer` they may use
  assert.deepEqual(faults.filter((fault) => !fault.endsWith(' uses Buffer')), []);
});

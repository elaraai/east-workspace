#!/usr/bin/env node
// Copyright (c) 2025 Elara AI Pty Ltd
// Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
/**
 * Checks that an image holds East's packages under one licence: every
 * `@elaraai/*` package below a node_modules, however deep another nests it,
 * by the licence its own package.json says.
 *
 *     check-licence.mjs <licence> <node_modules>
 *
 * A link is passed over: what it leads to is read where it is, as
 * install-packages.sh links each nested copy to the one at the top. Exits 1,
 * naming each package that says another licence or none, and where there is no
 * package of East's at all.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [licence, root] = process.argv.slice(2);
/** Every directory under one, itself included. Node's own recursive read follows links. */
const under = (dir) => [dir, ...readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap((entry) => under(join(dir, entry.name)))];
const packages = under(root).filter((dir) => /[\\/]node_modules[\\/]@elaraai[\\/][^\\/]+$/.test(dir));
if (packages.length === 0) {
  process.stderr.write(`${root} holds no package of East's\n`);
  process.exit(1);
}
const others = packages
  .map((dir) => ({ dir, said: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).license ?? 'no licence' }))
  .filter(({ said }) => said !== licence);
if (others.length > 0) {
  process.stderr.write(`these are not ${licence}:\n${others.map(({ dir, said }) => `  ${dir}: ${said}`).join('\n')}\n`);
  process.exit(1);
}

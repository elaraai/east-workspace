/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A record's parts, built from its declaration: its indexes, its mutations
 * and its migrations.
 *
 * Every record builds its parts here, whatever declares it. `e3.record` and
 * `e3.recordComposite` differ in the state they declare — one collection, or
 * one made of sources — and in nothing of its parts, so a rule a part follows
 * is written once, in this module, and a refusal reads the same from either.
 *
 * @packageDocumentation
 */

import { printType, type EastType } from '@elaraai/east';
import {
  INDEX_BUILDER, MIGRATION_BUILDER, MUTATION_BUILDER, RECORD_PART,
  type IndexBuilder, type MigrationBuilder, type MutationBuilder,
} from './record-builders.js';
import { sameEastType } from './record-guards.js';
import type { MigrationDef, MutationDef, RecordDef, RecordIndexDef } from './types.js';

/** A record whose parts are still being built: each is added under its name, or in its place, then all are frozen. */
export interface RecordBeingBuilt extends RecordDef {
  /** Its indexes, by name. */
  readonly indexes: Record<string, RecordIndexDef>;
  /** Its mutations, by name. */
  readonly mutations: Record<string, MutationDef>;
  /** Its migrations, in order. */
  readonly migrations: MigrationDef[];
}

/** The parts a declaration gives, each through its builder's function, whatever types the record's own declaration held them to. */
export interface DeclaredParts {
  /** Its indexes by name, from the `index` builder. */
  readonly indexes?: ((index: IndexBuilder<EastType>) => unknown) | undefined;
  /** Its mutations by name, from the `mutation` builder and what the record gives beside it. */
  readonly mutations?: ((mutation: MutationBuilder<EastType>, context: unknown) => unknown) | undefined;
  /** Its migrations in order, from the `migration` builder. */
  readonly migrations?: ((migration: MigrationBuilder) => unknown) | undefined;
}

/** What a kind of record adds to the building of its parts. */
export interface PartsOptions {
  /** Refuses an index the record may not hold, once built, by throwing. */
  readonly checkIndex?: (index: RecordIndexDef) => void;
  /** What the record's `mutations` is given beside its builder. */
  readonly mutationContext?: unknown;
}

/** The parts a record declares, each a function of its builder. */
const PARTS = ['indexes', 'mutations', 'migrations'] as const;

/**
 * Refuses a record's declaration that is not a plain object of the options it
 * takes, each part of it a function of its builder.
 *
 * @param where - The record, as a refusal names it
 * @param declared - What was given
 * @param options - The options the record takes, in the order a refusal names them
 * @param required - Those of them it cannot be declared without
 * @param hint - What a refusal ends with, where what was given is something the record takes elsewhere
 * @throws {Error} For anything else, naming the record and what it takes
 */
export function checkDeclaration(
  where: string, declared: unknown, options: readonly string[], required: readonly string[] = [], hint = '',
): asserts declared is DeclaredParts & Readonly<Record<string, unknown>> {
  if (typeof declared !== 'object' || declared === null || Object.getPrototypeOf(declared) !== Object.prototype) {
    throw new Error(`${where} takes its declaration as { ${options.map((option) => (required.includes(option) ? option : `${option}?`)).join(', ')} }${hint}`);
  }
  const extra = Object.keys(declared).filter((key) => !options.includes(key));
  if (extra.length > 0) {
    throw new Error(`${where} takes ${options.slice(0, -1).join(', ')} and ${options.at(-1)}, not ${extra.map((key) => `'${key}'`).join(', ')}${hint}`);
  }
  for (const part of PARTS) {
    const builds = (declared as Readonly<Record<string, unknown>>)[part];
    if (builds !== undefined && typeof builds !== 'function') {
      throw new Error(`${where}: ${part} is a function of its builder — ${part}: (${part === 'indexes' ? 'index' : part.slice(0, -1)}) => …`);
    }
  }
}

/**
 * Builds a record's parts onto it, in the order declared — an index or a
 * mutation under its key, a migration after the step before it — then freezes
 * them.
 *
 * @param where - The record, as a refusal names it
 * @param rec - The record, holding no parts yet
 * @param declared - Its parts, as declared
 * @param options - What its kind adds
 * @throws {Error} Naming the record and the part, for a part its builder did not make or refuses; for entries indexes
 *   that do not fit together; for an index named as the span or the lean rows another keeps beside it; for two
 *   migrations of one name; or for a last migration that leaves the record as other than its type
 */
export function buildParts(where: string, rec: RecordBeingBuilt, declared: DeclaredParts, options: PartsOptions = {}): void {
  // The builders are typed by the record's own state where it is declared; here the state is any East type.
  for (const [key, draft] of partsOf(where, 'indexes', declared.indexes?.(INDEX_BUILDER as unknown as IndexBuilder<EastType>))) {
    const index = builderOf(where, 'index', key, draft).build(rec, key);
    options.checkIndex?.(index);
    rec.indexes[key] = index;
  }
  checkEntries(where, Object.values(rec.indexes));
  addCompanions(where, rec);
  for (const [key, draft] of partsOf(where, 'mutations', declared.mutations?.(MUTATION_BUILDER as unknown as MutationBuilder<EastType>, options.mutationContext))) {
    rec.mutations[key] = builderOf(where, 'mutation', key, draft).build(rec, key);
  }
  addMigrations(where, rec, declared.migrations?.(MIGRATION_BUILDER as unknown as MigrationBuilder));
  Object.freeze(rec.indexes);
  Object.freeze(rec.mutations);
  Object.freeze(rec.migrations);
}

/** A nested series index's span, and an entries index's lean rows, are built beside it, each under a name of its own (#1438, #1521). */
function addCompanions(where: string, rec: RecordBeingBuilt): void {
  for (const index of Object.values(rec.indexes)) {
    const companion = index.nested?.span ?? index.entries?.rows;
    if (companion === undefined) continue;
    if (rec.indexes[companion.name] !== undefined) {
      const kept = index.nested !== undefined ? `the span the nested series index '${index.name}'` : `the lean rows the entries index '${index.name}'`;
      throw new Error(`${where}: an index named '${companion.name}' — the name is ${kept} keeps beside it; name the index otherwise`);
    }
    rec.indexes[companion.name] = companion;
  }
}

/** A record's migrations, each built after the step before it, the last leaving the record as its type. */
function addMigrations(where: string, rec: RecordBeingBuilt, steps: unknown): void {
  if (steps === undefined) return;
  if (!Array.isArray(steps)) {
    throw new Error(`${where}: migrations returns the steps in order, as a list — [migration.rows('add_site', fn), …]`);
  }
  for (const step of steps as readonly unknown[]) {
    const def = builderOf(where, 'migration', `#${rec.migrations.length + 1}`, step).build(rec, rec.migrations.at(-1));
    if (rec.migrations.some((taken) => taken.name === def.name)) {
      throw new Error(`${where} has two migrations named '${def.name}' — a workspace records the steps it has applied by their names`);
    }
    rec.migrations.push(def);
  }
  const last = rec.migrations.at(-1);
  if (last !== undefined && !sameEastType(last.to, rec.type)) {
    throw new Error(`${where} is declared as ${printType(rec.type)}, but its last migration, '${last.name}', leaves it as ${printType(last.to)}`);
  }
}

/**
 * Refuses a record's entries indexes where they do not fit together (#1521),
 * whatever order they are declared in: one beside a nested series index — one
 * kind of index files a record's nested fields — or two over one field.
 *
 * @param where - The record, as a refusal names it
 * @param indexes - Its indexes, as built
 * @throws {Error} Naming the indexes
 */
function checkEntries(where: string, indexes: readonly RecordIndexDef[]): void {
  const entries = indexes.filter((index) => index.entries !== undefined);
  const nested = indexes.find((index) => index.nested !== undefined);
  if (nested !== undefined && entries.length > 0) {
    throw new Error(`${where}: the entries index '${entries[0]!.name}' beside the nested series index '${nested.name}' — ` +
      'one kind of index files a record\'s nested fields: declare the one or the other');
  }
  for (const [at, index] of entries.entries()) {
    const field = index.entries!.field;
    const twin = entries.slice(0, at).find((other) => other.entries!.field === field);
    if (twin !== undefined) {
      throw new Error(`${where}: the entries indexes '${twin.name}' and '${index.name}' both file '${field}' — one entries index files a field`);
    }
  }
}

/** The parts a builder's function returned, by name: an object of them, or none. */
function partsOf(where: string, what: string, returned: unknown): [string, unknown][] {
  if (returned === undefined) return [];
  if (typeof returned !== 'object' || returned === null || Array.isArray(returned)) {
    throw new Error(`${where}: ${what} returns its parts by name, as an object — { orders_by_status: index.on(['status']) }`);
  }
  return Object.entries(returned);
}

/** How each kind of part is built: an index or a mutation under its name, a migration after the step before it. */
interface PartBuilds {
  readonly index: (record: RecordDef, name: string) => RecordIndexDef;
  readonly mutation: (record: RecordDef, name: string) => MutationDef;
  readonly migration: (record: RecordDef, previous: MigrationDef | undefined) => MigrationDef;
}

/** A part's builder, as its draft carries it; refused, naming the part, for anything its builder did not make. */
function builderOf<P extends keyof PartBuilds>(where: string, part: P, name: string, draft: unknown): { readonly build: PartBuilds[P] } {
  const made = typeof draft === 'object' && draft !== null
    ? (draft as { readonly [RECORD_PART]?: { readonly part: string; readonly build: PartBuilds[P] } })[RECORD_PART]
    : undefined;
  if (made === undefined || made.part !== part) {
    throw new Error(`${where}: ${part} '${name}' is not one the ${part} builder made — declare it as ${part}.${part === 'index' ? 'on([…])' : part === 'mutation' ? 'reduce(fn)' : "rows('name', fn)"} and the like`);
  }
  return made;
}

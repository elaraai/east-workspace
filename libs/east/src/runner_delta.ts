/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A delta, as the jobs of a patch read it: {@link UnitDelta}, and the changes
 * of one of its arms, {@link UnitDeltaArm}.
 *
 * A delta is what a program emits to change many collections at once: a Dict
 * whose keys are a variant with a case, an arm, for each collection, and whose
 * values are a variant of the same cases, each the change under its key. Its
 * keys are in order and a variant's order by case first, so an arm is one run
 * of the delta, found by the manifest's fences: a job reads the segments that
 * may hold its arm, and no other need be there.
 *
 * An arm's keys may say whose each change is, its source — a record's rows come
 * from several, each with collections of its own — and a job may take one
 * source's changes, or add up those of them all (`UnitPatchOpsType`). A case
 * whose name begins with `$` is no arm: it holds why the write is refused.
 *
 * Memory is the segments the delta's pager keeps, whatever the delta holds.
 * What is wrong with a delta, or with what a job asks of it, is said in words
 * every runner uses ({@link UnitDeltaError}).
 */

import { type EastTypeValue, canonicalTypeValue } from "./type_of_type.js";
import { variant } from "./containers/variant.js";
import { compareFor, equalFor } from "./comparison.js";
import { compareStrings } from "./string_order.js";
import { printTypeValue } from "./compile/runtime.js";
import { printFor } from "./serialization/east.js";
import { openBeast2PagesFor, readBeast2Manifest, type Beast2Pages, type CollectionManifest } from "./serialization/beast2/index.js";
import type { UnitPatchOps } from "./runner_protocol.js";
import { type UnitIO, manifestSource } from "./runner_io.js";

/** Where a job's changes are in a delta. */
export type UnitPatchDelta = Extract<UnitPatchOps, { type: "delta" }>["value"];

/** A delta that is not one, or an arm of it that does not hold what a job asks
 *  for: words a job's refusal gives after its place. */
export class UnitDeltaError extends Error {
  /** @param message - what is wrong */
  constructor(message: string) {
    super(message);
    this.name = "UnitDeltaError";
  }
}

/** Changes that add up to what no Integer holds: the conflict of the job that
 *  adds them. */
export class UnitDeltaSumError extends Error {
  /** @param message - which field of which changes, and what it comes to */
  constructor(message: string) {
    super(message);
    this.name = "UnitDeltaSumError";
  }
}

/** Begins the name of a case that holds why a write is refused. */
const REFUSING = "$";

/** What a job that adds up changes must name. */
const SUM_MALFORMED = "a sum adds a fold's changes, each a struct of Integers, under keys that end in the String their source is, and names no source";

const INTEGER_MIN = -(2n ** 63n);
const INTEGER_MAX = 2n ** 63n - 1n;

/** A variant's case or a struct's field, as a type value holds it. */
type Part = { readonly name: string; readonly type: EastTypeValue };

/** A delta's segment: its changes, in key order. */
type Segment = Iterable<readonly [key: variant, change: variant]>;

/** A struct, by its fields. */
type Fields = Readonly<Record<string, unknown>>;

/**
 * How an arm's keys say whose their changes are: by the key's own case, by the
 * case of its last field `k`, or by that field's text; `null` where they do not.
 */
type Naming = "case" | "field-case" | "field-text" | null;

/**
 * A type as a refusal prints it: its recursive types named by where they stand,
 * so the words depend on the type alone.
 *
 * @param type - the type
 * @returns its text
 * @internal
 */
export function printStoredType(type: EastTypeValue): string {
  return printTypeValue(canonicalTypeValue(type));
}

/** How the keys of an arm name their source, and the sources they can name:
 *  `null` where any text is one. */
function namingOf(key: EastTypeValue): { naming: Naming; sources: readonly string[] | null } {
  const casesOf = (type: EastTypeValue): string[] => (type.value as Part[]).map((part) => part.name);
  if (key.type === "Variant") return { naming: "case", sources: casesOf(key) };
  const last = key.type === "Struct" ? (key.value as Part[]).at(-1) : undefined;
  if (last?.name !== "k") return { naming: null, sources: null };
  if (last.type.type === "Variant") return { naming: "field-case", sources: casesOf(last.type) };
  if (last.type.type === "String") return { naming: "field-text", sources: null };
  return { naming: null, sources: null };
}

/**
 * The changes of one arm of a delta that a job applies: a source's, every one,
 * or what those of every source come to.
 */
export class UnitDeltaArm {
  /** The type of the changes' keys: the arm's, or, where a source is their
   *  last field's text, that key with the field null. */
  readonly keyType: EastTypeValue;
  /** The type of the changes: the arm's operations, or what the one case of
   *  each holds, where a fold takes them. */
  readonly changeType: EastTypeValue;
  /** How many of the delta's changes the last {@link changes} read to its end
   *  took. */
  taken = 0;
  private readonly naming: Naming;
  /** Whether a change's key is given with its last field null. */
  private readonly rekeyed: boolean;
  /** Whether a change is what its operation's one case holds. */
  private readonly unwrapped: boolean;

  /**
   * @param pages - the delta
   * @param from - what the job asks for
   * @param key - the arm's key type
   * @param change - the arm's operation type
   * @param folds - whether the job folds the changes
   * @throws {UnitDeltaError} When the arm does not hold what the job asks for.
   */
  constructor(private readonly pages: Beast2Pages, private readonly from: UnitPatchDelta, key: EastTypeValue, change: EastTypeValue, folds: boolean) {
    const { arm, source, sum } = from;
    const { naming, sources } = namingOf(key);
    if (source.type === "some") {
      if (naming === null) throw new UnitDeltaError(`the keys of arm '${arm}' do not say whose their changes are`);
      if (sources !== null && !sources.includes(source.value)) throw new UnitDeltaError(`arm '${arm}' has no source '${source.value}'`);
    }
    const cases = folds && change.type === "Variant" ? change.value as Part[] : [];
    this.naming = naming;
    this.unwrapped = cases.length === 1;
    this.changeType = this.unwrapped ? cases[0]!.type : change;
    if (sum) {
      const integers = this.unwrapped && this.changeType.type === "Struct" && (this.changeType.value as Part[]).every((field) => field.type.type === "Integer");
      if (!integers || naming !== "field-text" || source.type === "some") throw new UnitDeltaError(SUM_MALFORMED);
    }
    this.rekeyed = naming === "field-text" && (sum || source.type === "some");
    this.keyType = this.rekeyed
      ? variant("Struct", (key.value as Part[]).map((field) => field.name === "k" ? { name: "k", type: variant("Null", null) } : field)) as EastTypeValue
      : key;
  }

  /**
   * Whether the changes of this arm and another's of the same delta, neither a
   * sum, have any in common.
   *
   * @param other - the other
   * @returns whether a change may be both's
   */
  overlaps(other: UnitDeltaArm): boolean {
    const [a, b] = [this.from, other.from];
    return a.arm === b.arm && (a.source.type === "none" || b.source.type === "none" || a.source.value === b.source.value);
  }

  /** Whether a change is one of the arm's and source's, by its key. */
  takes(key: variant): boolean {
    if (key.type !== this.from.arm) return false;
    if (this.from.source.type === "none") return true;
    const source = this.from.source.value;
    switch (this.naming) {
      case "case": return (key.value as variant).type === source;
      case "field-case": return ((key.value as Fields).k as variant).type === source;
      default: return (key.value as Fields).k === source;
    }
  }

  /** Where a key falls beside the run of the delta that holds the arm — and
   *  its source, where the arm's keys are in order of theirs: below 0 before
   *  it, 0 in it, above 0 after it. */
  private place(key: variant): number {
    const { arm, source } = this.from;
    const place = compareStrings(key.type, arm);
    if (place !== 0 || source.type === "none" || this.naming !== "case") return place;
    return compareStrings((key.value as variant).type, source.value);
  }

  /** The arm's and source's changes as the delta holds them, in key order. */
  private *entries(): Generator<readonly [key: unknown, change: unknown], void> {
    const [from, to] = segmentsOf(this.pages, (fence) => this.place(fence));
    let taken = 0;
    for (let i = from; i < to; i++) {
      for (const [key, change] of this.pages.segmentKept(i) as Segment) {
        if (this.place(key) > 0) break;
        if (!this.takes(key)) continue;
        taken++;
        yield [key.value, this.unwrapped ? (change.value as variant).value : change.value];
      }
    }
    this.taken = taken;
  }

  /**
   * The changes the job applies, by the base's keys in key order.
   *
   * @returns the changes, read a segment at a time
   * @throws {UnitDeltaSumError} When the changes of a key add up to what no
   *   Integer holds.
   * @throws {Error} When a segment of the delta cannot be read, as the changes
   *   reach it.
   */
  *changes(): Generator<readonly [key: unknown, change: unknown], void> {
    if (this.from.sum) {
      yield* this.sums();
      return;
    }
    for (const [key, change] of this.entries()) yield [this.rekeyed ? { ...(key as Fields), k: null } : key, change];
  }

  /** What the changes that differ only in their source come to, those that come
   *  to nothing left out. Every field is added exactly, whatever the sum passes
   *  on its way. */
  private *sums(): Generator<readonly [key: unknown, change: unknown], void> {
    const names = (this.changeType.value as Part[]).map((field) => field.name);
    const equal = equalFor(this.keyType) as (a: unknown, b: unknown) => boolean;
    let held: { key: unknown; totals: bigint[] } | null = null;
    for (const [entry, change] of this.entries()) {
      const key = { ...(entry as Fields), k: null };
      if (held === null || !equal(held.key, key)) {
        if (held !== null) yield* this.sum(names, held.key, held.totals);
        held = { key, totals: names.map(() => 0n) };
      }
      const { totals } = held;
      names.forEach((name, i) => { totals[i]! += (change as Record<string, bigint>)[name]!; });
    }
    if (held !== null) yield* this.sum(names, held.key, held.totals);
  }

  /** One key's sum, or nothing where it comes to nothing. */
  private *sum(names: readonly string[], key: unknown, totals: readonly bigint[]): Generator<readonly [key: unknown, change: unknown], void> {
    if (totals.every((total) => total === 0n)) return;
    totals.forEach((total, i) => {
      if (total >= INTEGER_MIN && total <= INTEGER_MAX) return;
      throw new UnitDeltaSumError(`the ${names[i]!} of the changes under ${printFor(this.keyType)(key)} come to ${total}, which no Integer holds`);
    });
    yield [key, Object.fromEntries(names.map((name, i) => [name, totals[i]!]))];
  }
}

/** The segments of a delta that may hold a run of its keys, `[from, to)`, given
 *  where a key falls beside the run. The last to begin before it may end in
 *  it. */
function segmentsOf(pages: Beast2Pages, place: (key: variant) => number): [from: number, to: number] {
  /** How many segments begin before `limit` says. */
  const count = (before: (key: variant) => boolean): number => {
    let [lo, hi] = [0, pages.segmentCount];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (before(pages.fence(mid) as variant)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return [Math.max(0, count((key) => place(key) < 0) - 1), count((key) => place(key) <= 0)];
}

/** A delta that the jobs of a patch read, each its own arm. */
export class UnitDelta {
  private readonly keyType: EastTypeValue;
  private readonly keys: readonly Part[];
  private readonly changes: readonly Part[];
  private readonly pages: Beast2Pages;

  /**
   * Opens a delta: a Dict's manifest directory, keyed by a variant, whose values
   * are a variant of the same cases. No segment of it is read.
   *
   * @param io - the unit's files
   * @param path - the delta's manifest
   * @param options - whether the unit's host places segments as they are read,
   *   and the decoded weight the delta's pager keeps
   * @throws {UnitDeltaError} When the file holds no such collection.
   * @throws {Error} When there is no file at `path`.
   */
  constructor(io: UnitIO, path: string, options: { fetch: boolean; cacheBytes?: number }) {
    const bytes = io.read(path);
    let manifest: CollectionManifest | null;
    try {
      manifest = readBeast2Manifest(bytes);
    } catch {
      manifest = null;
    }
    if (manifest === null || manifest.level !== 0n || manifest.type.type !== "Dict") throw new UnitDeltaError("the delta is not a Dict's manifest");
    const { key, value } = manifest.type.value as { key: EastTypeValue; value: EastTypeValue };
    const casesOf = (type: EastTypeValue): Part[] => type.type === "Variant" ? type.value as Part[] : [];
    const [keys, changes] = [casesOf(key), casesOf(value)];
    if (keys.length === 0 || keys.length !== changes.length || keys.some((part, i) => part.name !== changes[i]!.name)) {
      throw new UnitDeltaError(`the delta holds ${printStoredType(manifest.type)}, and a delta is a Dict of variants of the same cases`);
    }
    for (const { name, type } of keys) {
      if (name.startsWith(REFUSING) && type.type !== "String") throw new UnitDeltaError(`the delta's case '${name}' says why a write is refused, and holds no String`);
    }
    this.keyType = key;
    this.keys = keys;
    this.changes = changes;
    this.pages = openBeast2PagesFor(manifest.type, { frozen: true, ...(options.cacheBytes !== undefined && { cacheBytes: options.cacheBytes }) })(manifestSource(io, path, manifest, options.fetch));
  }

  /**
   * Holds the delta's fences to key order, which every read of it goes by: a
   * run found by fences that are in none could be passed over unread.
   *
   * @throws {Error} When a fence cannot be read, or does not follow the one
   *   before it.
   */
  checkFences(): void {
    const compare = compareFor(this.keyType) as (a: unknown, b: unknown) => number;
    for (let i = 0; i < this.pages.segmentCount; i++) {
      const fence = this.pages.fence(i);
      if (i > 0 && compare(this.pages.fence(i - 1), fence) >= 0) throw new Error("the delta's fences do not ascend");
    }
  }

  /**
   * The changes a job asks for.
   *
   * @param from - the arm, the source, and whether they are summed
   * @param folds - whether the job folds them
   * @returns the changes, none of them read yet
   * @throws {UnitDeltaError} When the delta has no such arm, or the arm does not
   *   hold what is asked for.
   */
  arm(from: UnitPatchDelta, folds: boolean): UnitDeltaArm {
    const at = from.arm.startsWith(REFUSING) ? -1 : this.keys.findIndex((part) => part.name === from.arm);
    if (at < 0) throw new UnitDeltaError(`the delta has no arm '${from.arm}'`);
    return new UnitDeltaArm(this.pages, from, this.keys[at]!.type, this.changes[at]!.type, folds);
  }

  /**
   * Why the delta refuses its write, where it holds a case that says so: the
   * last such case, and the first of what it says. A delta that holds none is
   * found to by its fences, unread, unless its first changes may be beside one.
   *
   * @returns the case and what it says, or `null`
   * @throws {Error} When a segment that may hold one cannot be read.
   */
  refusal(): { readonly case: string; readonly message: string } | null {
    for (const { name } of this.keys.filter((part) => part.name.startsWith(REFUSING)).reverse()) {
      const [from, to] = segmentsOf(this.pages, (key) => compareStrings(key.type, name));
      for (let i = from; i < to; i++) {
        for (const [key] of this.pages.segmentKept(i) as Segment) {
          if (key.type === name) return { case: name, message: key.value as string };
        }
      }
    }
    return null;
  }

  /**
   * The first change of the delta that none of its jobs took, once each has read
   * its changes to their end.
   *
   * @param arms - the changes of the jobs that do not sum
   * @returns the change's key, as East prints it, or `null` when every change
   *   was taken — read off how many there are, with no segment read
   * @throws {Error} When one was not taken, and a segment of the delta cannot be
   *   read.
   */
  untaken(arms: readonly UnitDeltaArm[]): string | null {
    if (arms.reduce((sum, arm) => sum + arm.taken, 0) === this.pages.elementCount) return null;
    for (let i = 0; i < this.pages.segmentCount; i++) {
      for (const [key] of this.pages.segmentKept(i) as Segment) {
        if (!arms.some((arm) => arm.takes(key))) return printFor(this.keyType)(key);
      }
    }
    return null;
  }
}

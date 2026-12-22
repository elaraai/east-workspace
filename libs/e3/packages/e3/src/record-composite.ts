/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Composite record definitions (`e3.recordComposite`) for e3 packages.
 *
 * A composite record combines one or more external systems of record (fed by
 * dataflow tasks/inputs/records or pushed via `e3 load`) with one or more
 * internal mutable solution sources under ONE logical `Dict<Variant<...>, Row>`
 * record and shared secondary indexes, while storing each source's primary and
 * entry-index manifests independently so external syncs never interfere with
 * interactive solution mutations.
 */

import {
  DictType,
  East,
  Expr,
  FunctionExpr,
  FunctionType,
  NullType,
  OptionType,
  SortedMap,
  StringType,
  StructType,
  VariantType,
  compareFor,
  isValueOf,
  none,
  printType,
  some,
  variant,
  type BlockBuilder,
  type BooleanType,
  type CallableFunctionExpr,
  type EastType,
  type ExprType,
  type FunctionExpr as EastFunctionExpr,
  type SetType,
  type SubtypeExprOrValue,
  type ValueTypeOf,
} from '@elaraai/east';
import {
  COMPOSITE_SOURCE_NAME,
  MAX_COMPOSITE_SOURCES,
  checkPureDataType,
  containsNever,
  editTypeOf,
  isValidCollectionKeyType,
  type TreePath,
} from '@elaraai/e3-types';
import type {
  DataTreeDef,
  DatasetDef,
  MigrationDef,
  MutationDef,
  RecordDef,
  RecordIndexDef,
  RecordSourceDef,
  RecordSourceLoadDef,
  RecordSourceMutationsDef,
  TaskDef,
} from './types.js';
import { isRecord, recordsTree } from './record.js';
import {
  INDEX_BUILDER,
  MIGRATION_BUILDER,
  MUTATION_BUILDER,
  RECORD_PART,
  type IndexBuilder,
  type IndexDraft,
  type IndexesOf,
  type MigrationBuilder,
  type MigrationDraft,
  type MutationBuilder,
  type MutationDraft,
  type MutationsOf,
  type PartRunner,
} from './record-builders.js';
import { LOAD_PURITY, checkPure, sameEastType, signatureOf } from './record-guards.js';
import { heldKeys, pieceFns, type HeldKey, type PieceFns } from './record-load-piece.js';
import { cutTypes } from './partition-cut.js';
import { DEFAULT_RECORD_RUNNER, runnerToVariant, type FunctionRunner } from './runner.js';

const compareString = compareFor(StringType);

/** Internal brand for source drafts created by the `source` builder. */
const COMPOSITE_SOURCE = Symbol('e3.compositeSource');

/**
 * Lazy read-only view of a single external source's current rows inside a
 * composite load function.
 *
 * Lowers directly to `oldSource.tryGet(variant(source, id))`,
 * `oldSource.has(variant(source, id))`, and `$.for(oldSource, ...)` with zero
 * unwrap copy and 100% native `east-c` lazy paging.
 */
export interface SourceReadHandle<K extends EastType = EastType, Row extends EastType = EastType> {
  /** Look up one key in this source's current state (`Option<Row>`). */
  get(id: SubtypeExprOrValue<K>): ExprType<OptionType<Row>>;
  /** Check whether a key currently exists in this source (`Boolean`). */
  has(id: SubtypeExprOrValue<K>): ExprType<BooleanType>;
  /** Stream over every `(row, id)` currently held by this source, lazily. */
  each<Ret>($: BlockBuilder<Ret>, body: ($: BlockBuilder<Ret>, row: ExprType<Row>, id: ExprType<K>) => void): void;
}

/**
 * Emit handle for an incremental composite load (`source.load`).
 *
 * Writes only to the owning external source; repeated writes to one key fold
 * (last write wins).
 */
export interface SourceLoadEmit<K extends EastType = EastType, Row extends EastType = EastType> {
  /** Insert or update `id` with `row` in this source. */
  set(id: SubtypeExprOrValue<K>, row: SubtypeExprOrValue<Row>): ExprType<NullType>;
  /** Delete `id` from this source (no-op if absent). */
  delete(id: SubtypeExprOrValue<K>): ExprType<NullType>;
}

/** Callback signature for `source.load`. */
export type SourceLoadFn<K extends EastType, Delivery extends EastType, Row extends EastType> = (
  $: BlockBuilder<NullType>,
  delivery: ExprType<Delivery>,
  current: SourceReadHandle<K, Row>,
  emit: SourceLoadEmit<K, Row>,
) => void;

/** Callback or pure East function signature for `source.loadDiff` (snapshot replacement). */
export type SourceLoadDiffFn<K extends EastType, Delivery extends EastType, Row extends EastType> =
  | (($: BlockBuilder<NullType>, delivery: ExprType<Delivery>, emit: (id: SubtypeExprOrValue<K>, row: SubtypeExprOrValue<Row>) => ExprType<NullType>) => void)
  | EastFunctionExpr<[Delivery], DictType<K, Row>>
  | CallableFunctionExpr<[Delivery], DictType<K, Row>>;

/** Options for `source.load` and `source.loadDiff`. */
export interface SourceLoadOptions extends PartRunner {
  /**
   * Runs a load a piece at a time once it is large. `by` names leading key
   * fields, as `e3.partition`'s does, whose rows are kept in one piece; with
   * none, each key is on its own.
   *
   * A `source.load` is cut together with the rows its source holds, so the
   * delivery is a Set or a Dict cut by the types the source's key is. Its body
   * reaches the keys of the rows it is given, and of their groups: a `get`, a
   * `has`, a `set` or a `delete` of a key before the first of them or after the
   * last fails the load, whole or in pieces.
   */
  readonly partition?: { readonly by?: readonly string[] };
}

/** A source draft created by the `source` builder inside `e3.recordComposite`. */
export interface SourceDraft<
  Kind extends 'mutations' | 'load' = 'mutations' | 'load',
  K extends EastType = EastType,
> {
  readonly [COMPOSITE_SOURCE]: {
    readonly kind: Kind;
    readonly keyType: K;
    readonly build: (
      where: string,
      name: string,
      compositeKeyType: VariantType<Record<string, EastType>>,
      rowType: EastType,
    ) => RecordSourceDef;
  };
  /** Phantom type carrier for TypeScript inference; never set at runtime. */
  readonly types?: { readonly kind: Kind; readonly key: K };
}

/** Feed argument accepted by `source.load` / `source.loadDiff`: a dataset, a task (using its `.output`), or a delivery EastType (manual `e3 load`). */
export type SourceDeliverySpec = DatasetDef<EastType, TreePath> | TaskDef<EastType, TreePath> | EastType;

/** Extract the East delivery type from a {@link SourceDeliverySpec}. */
type DeliveryTypeOf<F> =
  F extends DatasetDef<infer D, TreePath> ? D
    : F extends TaskDef<infer D, TreePath> ? D
      : F extends EastType ? F
        : never;

/** Builder passed to `e3.recordComposite`'s `sources` callback. */
export interface SourceBuilder<Row extends EastType> {
  /** Declares an internal solution source writable by the record's mutations. */
  mutations<K extends EastType>(keyType: K): SourceDraft<'mutations', K>;
  /**
   * Declares an external source written only by `loadFn`.
   *
   * Pass a `TaskDef` or `DatasetDef` for a dataflow-fed source, or an `EastType`
   * for a manual `e3 load` source.
   */
  load<K extends EastType, F extends SourceDeliverySpec>(
    keyType: K,
    feedOrDelivery: F,
    loadFn: SourceLoadFn<K, DeliveryTypeOf<NoInfer<F>>, Row>,
    options?: SourceLoadOptions,
  ): SourceDraft<'load', K>;
  /**
   * Convenience external source for snapshot deliveries: `nextRowsFn` produces
   * the full desired rows of this source (streaming via `emit(id, row)` in O(1)
   * RAM, or returning `Dict<K, Row>`), and e3 diffs/replaces only this source.
   */
  loadDiff<K extends EastType, F extends SourceDeliverySpec>(
    keyType: K,
    feedOrDelivery: F,
    nextRowsFn: SourceLoadDiffFn<K, DeliveryTypeOf<NoInfer<F>>, Row>,
    options?: SourceLoadOptions,
  ): SourceDraft<'load', K>;
}

/** Map source drafts to their key-type record. */
type AllSourceKeyCases<S> = {
  [K in keyof S & string]: S[K] extends SourceDraft<'mutations' | 'load', infer KT> ? KT : never;
};

/** Map only solution (`mutations`) source drafts to their key-type record. */
type SolutionSourceKeyCases<S> = {
  [K in keyof S & string as S[K] extends SourceDraft<'mutations', EastType> ? K : never]:
    S[K] extends SourceDraft<'mutations', infer KT> ? KT : never;
};

/** Composite primary key type (`VariantType` of all sources). */
export type CompositeKeyOf<S> = VariantType<AllSourceKeyCases<S>>;

/** Solution-only key type (`VariantType` of `source.mutations` sources). */
export type SolutionKeyOf<S> = VariantType<SolutionSourceKeyCases<S>>;

/** Concrete source definitions map carried on a composite {@link RecordDef}. */
export type SourcesOf<S> = {
  readonly [K in keyof S & string]: S[K] extends SourceDraft<'mutations', EastType>
    ? RecordSourceMutationsDef
    : RecordSourceLoadDef;
};

/** Initial rows config for solution sources of a composite record. */
export type CompositeInitialOf<S, Row extends EastType> = {
  readonly [K in keyof SolutionSourceKeyCases<S>]?:
    | ReadonlyMap<ValueTypeOf<SolutionSourceKeyCases<S>[K]>, ValueTypeOf<Row>>
    | (() => ReadonlyMap<ValueTypeOf<SolutionSourceKeyCases<S>[K]>, ValueTypeOf<Row>>);
};

/** Context types handed to `e3.recordComposite`'s `mutations` callback. */
export interface CompositeMutationContext<S, Row extends EastType> {
  /** Composite record state type: `DictType(CompositeKeyType, Row)`. */
  readonly state: DictType<CompositeKeyOf<S>, Row>;
  /** Composite primary key type: `VariantType` over all sources. */
  readonly key: CompositeKeyOf<S>;
  /**
   * Edit capability type scoped strictly to solution (`source.mutations`)
   * sources: passing an external source variant is a TypeScript compile error.
   */
  readonly edit: ReturnType<typeof editTypeOf<SolutionKeyOf<S>, Row>>;
}

/** Configuration accepted by {@link recordComposite}. */
export interface CompositeRecordConfig<
  Row extends EastType,
  S extends Readonly<Record<string, SourceDraft>>,
  I extends object,
  M extends object,
> {
  /** Declared sources (1..16): external `source.load` / `source.loadDiff` and solution `source.mutations`. */
  readonly sources: (source: SourceBuilder<Row>) => S;
  /** Optional initial rows keyed ONLY by solution (`source.mutations`) source names. */
  readonly initial?: CompositeInitialOf<S, Row>;
  /** Shared secondary indexes across all sources (all 12 index kinds supported). */
  readonly indexes?: (index: IndexBuilder<DictType<CompositeKeyOf<S>, Row>>) => I;
  /** Mutations writing only solution sources. */
  readonly mutations?: (
    mutation: MutationBuilder<DictType<CompositeKeyOf<S>, Row>>,
    ctx: CompositeMutationContext<S, Row>,
  ) => M;
  /** Migration chain, in order. */
  readonly migrations?: (migration: MigrationBuilder) => readonly MigrationDraft[];
}

/** Brands composite non-summary indexes so `InputExprs` exposes only their typed index readers (not raw `DictExpr`). */
export type CompositeIndexesOf<I, T extends EastType> = {
  readonly [K in keyof IndexesOf<I, T>]: IndexesOf<I, T>[K] extends { readonly summary: object }
    ? IndexesOf<I, T>[K]
    : IndexesOf<I, T>[K] & { readonly compositeEntry: true };
};

/** Typed composite record definition (extends {@link RecordDef}). */
export type CompositeRecordDef<
  Name extends string,
  Row extends EastType,
  S extends Readonly<Record<string, SourceDraft>>,
  I extends object,
  M extends object,
> = RecordDef<
  DictType<CompositeKeyOf<S>, Row>,
  [variant<'field', 'records'>, variant<'field', Name>],
  CompositeIndexesOf<I, DictType<CompositeKeyOf<S>, Row>>,
  MutationsOf<M, DictType<CompositeKeyOf<S>, Row>>,
  SourcesOf<S>
> & { readonly sources: SourcesOf<S> };

/**
 * Returns whether `value` is a composite record definition (`e3.recordComposite`).
 */
export function isCompositeRecord(value: unknown): value is RecordDef & { readonly sources: Readonly<Record<string, RecordSourceDef>> } {
  return isRecord(value) && value.sources !== undefined && Object.keys(value.sources).length > 0;
}

/** Returns a composite record's source names in canonical ascending `compareFor(StringType)` order. */
export function compositeSourceNames(rec: RecordDef): string[] {
  if (rec.sources === undefined) return [];
  return Object.keys(rec.sources).sort(compareString);
}

/** Returns a composite record's solution (`mutations`) source names in canonical order. */
export function compositeSolutionSources(rec: RecordDef): string[] {
  if (rec.sources === undefined) return [];
  return Object.entries(rec.sources)
    .filter(([, def]) => def.kind === 'mutations')
    .map(([name]) => name)
    .sort(compareString);
}

/** Returns a composite record's external (`load`) source names in canonical order. */
export function compositeExternalSources(rec: RecordDef): string[] {
  if (rec.sources === undefined) return [];
  return Object.entries(rec.sources)
    .filter(([, def]) => def.kind === 'load')
    .map(([name]) => name)
    .sort(compareString);
}

/** The `edit` capability struct passed into `source.load`'s compiled body IR. */
export function sourceLoadEmitType(keyType: EastType, rowType: EastType) {
  return StructType({
    set: FunctionType([keyType, rowType], NullType),
    delete: FunctionType([keyType], NullType),
  });
}

/** Resolves `feedOrDelivery` into `{ deliveryType, feed? }`. */
function resolveDeliverySpec(where: string, spec: unknown): { deliveryType: EastType; feed?: DatasetDef } {
  if (typeof spec !== 'object' || spec === null) {
    throw new Error(`${where}: expected a DatasetDef, TaskDef, or EastType for delivery`);
  }
  const item = spec as { readonly kind?: unknown; readonly type?: unknown; readonly output?: unknown };
  if (item.kind === 'dataset') {
    const dataset = spec as DatasetDef;
    return { deliveryType: dataset.type, feed: dataset };
  }
  if (item.kind === 'task') {
    const task = spec as TaskDef;
    return { deliveryType: task.output.type, feed: task.output };
  }
  if (typeof item.type === 'string') {
    return { deliveryType: spec as EastType };
  }
  throw new Error(`${where}: expected a DatasetDef, TaskDef, or EastType for delivery`);
}

function validateSourceKeyType(where: string, keyType: EastType): void {
  const pureErr = checkPureDataType(keyType);
  if (pureErr !== null) {
    throw new Error(`${where}: invalid source key type ${printType(keyType)} (${pureErr})`);
  }
  if (containsNever(keyType) || !isValidCollectionKeyType(keyType)) {
    throw new Error(`${where}: source key type ${printType(keyType)} must be an immutable pure East type without Never`);
  }
}

function keyFieldAt(where: string, subject: string, keyType: EastType, path: string): EastType {
  let cur: EastType = keyType;
  for (const seg of path.split('.')) {
    if (cur.type !== 'Struct') {
      throw new Error(`${where}: partition.by '${path}' cannot traverse non-Struct ${subject} (${printType(cur)})`);
    }
    const fields = (cur as unknown as { readonly fields: Readonly<Record<string, EastType>> }).fields;
    if (!Object.hasOwn(fields, seg)) {
      throw new Error(`${where}: partition.by '${path}' names unknown field '${seg}' on ${subject} (${printType(cur)})`);
    }
    cur = fields[seg]!;
  }
  return cur;
}

function validateLoadOptions(
  where: string,
  options: unknown,
  deliveryType: EastType,
  keyType: EastType,
  mode: 'patch' | 'replace',
): { runner: FunctionRunner; partition?: { readonly by: readonly string[] } } {
  if (options === undefined) return { runner: DEFAULT_RECORD_RUNNER };
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new Error(`${where}: options must be an object ({ runner?, partition? })`);
  }
  const extra = Object.keys(options).filter((k) => k !== 'runner' && k !== 'partition');
  if (extra.length > 0) {
    throw new Error(`${where}: unknown load options ${extra.map((k) => `'${k}'`).join(', ')}`);
  }
  const opts = options as SourceLoadOptions;
  const runner = opts.runner ?? DEFAULT_RECORD_RUNNER;
  runnerToVariant(runner);
  let partition: { readonly by: readonly string[] } | undefined;
  if (opts.partition !== undefined) {
    if (typeof opts.partition !== 'object' || opts.partition === null || Array.isArray(opts.partition)) {
      throw new Error(`${where}: partition must be { by?: string[] }`);
    }
    const extraPart = Object.keys(opts.partition).filter((k) => k !== 'by');
    if (extraPart.length > 0) {
      throw new Error(`${where}: unknown partition options ${extraPart.map((k) => `'${k}'`).join(', ')}`);
    }
    const by = opts.partition.by ?? [];
    if (!Array.isArray(by) || !by.every((f) => typeof f === 'string' && f.length > 0)) {
      throw new Error(`${where}: partition.by must be an array of non-empty field paths`);
    }
    if (deliveryType.type !== 'Array' && deliveryType.type !== 'Set' && deliveryType.type !== 'Dict') {
      throw new Error(`${where}: partition requires a collection delivery type (Array, Set, or Dict), got ${printType(deliveryType)}`);
    }
    if (deliveryType.type === 'Array') {
      if (mode === 'patch') {
        throw new Error(`${where}: source.load partition requires a keyed Set or Dict delivery (co-partitioned with existing rows), got ${printType(deliveryType)}`);
      }
      if (by.length > 0) {
        throw new Error(`${where}: partition.by is not supported on an Array delivery`);
      }
    } else {
      const delKey = (deliveryType as EastType & { readonly key: EastType }).key;
      if (mode === 'patch') {
        // The delivery and the source are cut at the same keys, so what each is cut by is of one type.
        const delivered = cutTypes(`${where}: the delivery`, delKey, by);
        const held = cutTypes(`${where}: the source`, keyType, by);
        if (delivered.some((type, i) => !sameEastType(type, held[i]!))) {
          const print = (types: readonly EastType[]): string => types.map((type) => printType(type)).join(', ');
          throw new Error(
            `${where}: \`partition\` cuts the delivery and the source at the same keys, and they have no common key — ` +
            `the delivery is cut by (${print(delivered)}) and the source by (${print(held)}): key the delivery as the source is, ` +
            'name leading fields of the same types in both keys in `partition.by`, or leave `partition` out',
          );
        }
      } else {
        for (const field of by) keyFieldAt(where, 'delivery key', delKey, field);
      }
    }
    partition = { by: [...by] };
  }
  return { runner, ...(partition !== undefined && { partition }) };
}

/** Builds a pure East function `(ck: CompositeKey) => Option<K>` extracting source `name`'s key. */
function sourceExtractKeyFn(
  compositeKeyType: VariantType<Record<string, EastType>>,
  name: string,
  keyType: EastType,
) {
  const branches = Object.fromEntries(
    Object.keys(compositeKeyType.cases).map((c) => [
      c,
      c === name
        ? (b: BlockBuilder<OptionType<EastType>>, id: Expr) => { b.return(some(id)); }
        : (b: BlockBuilder<OptionType<EastType>>) => { b.return(none); },
    ]),
  );
  return East.function([compositeKeyType], OptionType(keyType), ($, ck) => {
    $.match(ck as never, branches as never);
    return none;
  });
}

/**
 * Builds the lazy {@link SourceReadHandle} and the {@link SourceLoadEmit} passed
 * into a `source.load` callback, each key they take held by `held`: to a
 * partitioned load's piece, and as it is with no partition.
 */
function makeSourceHandles<K extends EastType>(
  oldSource: ExprType<DictType<EastType, EastType>>,
  rawEmit: ExprType<ReturnType<typeof sourceLoadEmitType>>,
  compositeKeyType: VariantType<Record<string, EastType>>,
  name: string,
  keyType: K,
  held: HeldKey<K>,
): { readonly current: SourceReadHandle<K, EastType>; readonly emit: SourceLoadEmit<K, EastType> } {
  const extractKey = sourceExtractKeyFn(compositeKeyType, name, keyType);
  const current: SourceReadHandle<K, EastType> = {
    get: (id) => oldSource.tryGet(East.value(variant(name, held('current.get', id)) as never, compositeKeyType)),
    has: (id) => oldSource.has(East.value(variant(name, held('current.has', id)) as never, compositeKeyType)),
    each: <Ret>(block: BlockBuilder<Ret>, body: ($: BlockBuilder<Ret>, row: ExprType<EastType>, id: ExprType<K>) => void) => {
      const extract = block.const(extractKey);
      block.for(oldSource, (b, row, compositeKey) => {
        b.match(extract(compositeKey as never), {
          // eslint-disable-next-line east/east-rules -- invokes author's loop callback with unpacked source key
          some: (b2, id) => { body(b2 as unknown as BlockBuilder<Ret>, row, id as ExprType<K>); },
          none: () => {},
        });
      });
    },
  };
  return {
    current,
    emit: {
      set: (id, row) => rawEmit.set(held('emit.set', id) as never, row as never),
      delete: (id) => rawEmit.delete(held('emit.delete', id) as never),
    },
  };
}

/** Wraps a `source.load` authoring callback into a typed East function without host calls in East blocks. */
function compileSourceLoadFn<K extends EastType, D extends EastType>(
  deliveryType: D,
  compositeKeyType: VariantType<Record<string, EastType>>,
  rowType: EastType,
  name: string,
  keyType: K,
  loadFn: SourceLoadFn<K, D, EastType>,
  piece: PieceFns | undefined,
): FunctionExpr<EastType[], NullType> {
  const oldSourceType = DictType(compositeKeyType, rowType);
  const emitType = sourceLoadEmitType(keyType, rowType);
  const body = (
    $: BlockBuilder<NullType>,
    delivery: ExprType<D>,
    oldSource: ExprType<DictType<EastType, EastType>>,
    rawEmit: ExprType<ReturnType<typeof sourceLoadEmitType>>,
  ): void => {
    // eslint-disable-next-line east/east-rules -- constructs lazy source reader capability for author's callback
    const { current, emit } = makeSourceHandles(oldSource, rawEmit, compositeKeyType, name, keyType, heldKeys<K>($, piece, delivery, oldSource));
    // eslint-disable-next-line east/east-rules -- invokes author's source.load callback to emit East IR
    loadFn($, delivery, current, emit);
  };
  return East.function([deliveryType, oldSourceType, emitType] as EastType[], NullType, body as never);
}

/** Wraps a `source.loadDiff` streaming callback into a typed East function. */
function compileSourceLoadDiffCallback<K extends EastType, D extends EastType>(
  deliveryType: D,
  keyType: K,
  rowType: EastType,
  nextRowsFn: ($: BlockBuilder<NullType>, delivery: ExprType<D>, emit: (id: SubtypeExprOrValue<K>, row: SubtypeExprOrValue<EastType>) => Expr<NullType>) => void,
): FunctionExpr<EastType[], NullType> {
  const emitType = FunctionType([keyType, rowType], NullType);
  const body = (
    $: BlockBuilder<NullType>,
    delivery: ExprType<D>,
    emit: ExprType<FunctionType<[K, EastType], NullType>>,
  ): void => {
    // eslint-disable-next-line east/east-rules -- invokes author's source.loadDiff callback to emit East IR
    nextRowsFn($, delivery, (id, row) => emit(id as never, row as never));
  };
  return East.function([deliveryType, emitType] as EastType[], NullType, body as never);
}

const SOURCE_BUILDER: SourceBuilder<EastType> = {
  mutations<K extends EastType>(keyType: K): SourceDraft<'mutations', K> {
    return {
      [COMPOSITE_SOURCE]: {
        kind: 'mutations',
        keyType,
        build: (where, name) => {
          validateSourceKeyType(`${where}: source '${name}'`, keyType);
          return { kind: 'mutations', name, keyType };
        },
      },
    };
  },

  load<K extends EastType, F extends SourceDeliverySpec>(
    keyType: K,
    feedOrDelivery: F,
    loadFn: SourceLoadFn<K, DeliveryTypeOf<F>, EastType>,
    options?: SourceLoadOptions,
  ): SourceDraft<'load', K> {
    return {
      [COMPOSITE_SOURCE]: {
        kind: 'load',
        keyType,
        build: (where, name, compositeKeyType, rowType): RecordSourceLoadDef => {
          const subject = `${where}: source.load '${name}'`;
          validateSourceKeyType(subject, keyType);
          const { deliveryType, feed } = resolveDeliverySpec(subject, feedOrDelivery);
          const deliveryErr = checkPureDataType(deliveryType);
          if (deliveryErr !== null) {
            throw new Error(`${subject}: invalid delivery type ${printType(deliveryType)} (${deliveryErr})`);
          }
          const { runner, partition } = validateLoadOptions(subject, options, deliveryType, keyType, 'patch');
          if (loadFn instanceof Expr || typeof loadFn !== 'function') {
            throw new Error(`${subject}: load function must be a callback ($, delivery, current, emit) => void`);
          }
          const compiled = compileSourceLoadFn(
            deliveryType,
            compositeKeyType,
            rowType,
            name,
            keyType,
            loadFn as SourceLoadFn<K, EastType, EastType>,
            partition === undefined ? undefined : pieceFns({
              where: subject, by: partition.by, source: name,
              deliveryType: deliveryType as SetType<EastType> | DictType<EastType, EastType>,
              rowsType: DictType(compositeKeyType, rowType),
            }),
          );
          checkPure(`${subject} body`, compiled, LOAD_PURITY);
          return {
            kind: 'load',
            name,
            keyType,
            deliveryType,
            ...(feed !== undefined && { feed }),
            mode: 'patch',
            body: compiled.toIR(),
            fn: compiled,
            ...(partition !== undefined && { partition }),
            runner,
          };
        },
      },
    };
  },

  loadDiff<K extends EastType, F extends SourceDeliverySpec>(
    keyType: K,
    feedOrDelivery: F,
    nextRowsFn: SourceLoadDiffFn<K, DeliveryTypeOf<F>, EastType>,
    options?: SourceLoadOptions,
  ): SourceDraft<'load', K> {
    return {
      [COMPOSITE_SOURCE]: {
        kind: 'load',
        keyType,
        build: (where, name, _compositeKeyType, rowType): RecordSourceLoadDef => {
          const subject = `${where}: source.loadDiff '${name}'`;
          validateSourceKeyType(subject, keyType);
          const { deliveryType, feed } = resolveDeliverySpec(subject, feedOrDelivery);
          const deliveryErr = checkPureDataType(deliveryType);
          if (deliveryErr !== null) {
            throw new Error(`${subject}: invalid delivery type ${printType(deliveryType)} (${deliveryErr})`);
          }
          const { runner, partition } = validateLoadOptions(subject, options, deliveryType, keyType, 'replace');
          const emitType = FunctionType([keyType, rowType], NullType);
          let compiled: FunctionExpr<EastType[], NullType>;
          if (nextRowsFn instanceof Expr) {
            checkPure(`${subject} body`, nextRowsFn, LOAD_PURITY);
            const sig = signatureOf(nextRowsFn);
            const expectedReturn = DictType(keyType, rowType);
            if (sig.inputs.length !== 1 || !sameEastType(sig.inputs[0]!, deliveryType) || !sameEastType(sig.output, expectedReturn)) {
              throw new Error(
                `${subject}: East function must have signature (${printType(deliveryType)}) => ${printType(expectedReturn)}, ` +
                `got (${sig.inputs.map((t) => printType(t)).join(', ')}) => ${printType(sig.output)}`,
              );
            }
            const fnExpr = nextRowsFn as unknown as FunctionExpr<[EastType], DictType<EastType, EastType>>;
            compiled = East.function([deliveryType, emitType], NullType, ($, delivery, emit) => {
              const buildRows = $.const(fnExpr);
              $.for(buildRows(delivery), ($, row, id) => {
                $(emit(id as never, row as never));
              });
            });
          } else if (typeof nextRowsFn === 'function') {
            compiled = compileSourceLoadDiffCallback(
              deliveryType,
              keyType,
              rowType,
              nextRowsFn as ($: BlockBuilder<NullType>, delivery: ExprType<EastType>, emit: (id: SubtypeExprOrValue<K>, row: SubtypeExprOrValue<EastType>) => Expr<NullType>) => void,
            );
          } else {
            throw new Error(`${subject}: expected a streaming callback ($, delivery, emit) => void or an East.function returning Dict<K, Row>`);
          }
          checkPure(`${subject} body`, compiled, LOAD_PURITY);
          return {
            kind: 'load',
            name,
            keyType,
            deliveryType,
            ...(feed !== undefined && { feed }),
            mode: 'replace',
            body: compiled.toIR(),
            fn: compiled,
            ...(partition !== undefined && { partition }),
            runner,
          };
        },
      },
    };
  },
};

const COMPOSITE_CONFIG_KEYS: readonly string[] = ['sources', 'initial', 'indexes', 'mutations', 'migrations'];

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

function partsOf(where: string, what: string, returned: unknown): [string, unknown][] {
  if (returned === undefined) return [];
  if (typeof returned !== 'object' || returned === null || Array.isArray(returned)) {
    throw new Error(`${where}: ${what} returns its parts by name, as an object`);
  }
  return Object.entries(returned);
}

interface PartBuilds {
  readonly index: (record: RecordDef, name: string) => RecordIndexDef;
  readonly mutation: (record: RecordDef, name: string) => MutationDef;
  readonly migration: (record: RecordDef, previous: MigrationDef | undefined) => MigrationDef;
}

function builderOf<P extends keyof PartBuilds>(where: string, part: P, name: string, draft: unknown): { readonly build: PartBuilds[P] } {
  const made = typeof draft === 'object' && draft !== null
    ? (draft as { readonly [RECORD_PART]?: { readonly part: string; readonly build: PartBuilds[P] } })[RECORD_PART]
    : undefined;
  if (made === undefined || made.part !== part) {
    throw new Error(`${where}: ${part} '${name}' is not one the ${part} builder made`);
  }
  return made;
}

/**
 * Declares a composite record combining independent external load sources and
 * internal mutable solution sources under one logical `Dict<Variant<...>, Row>`
 * dataset and shared secondary indexes.
 */
export function recordComposite<
  Name extends string,
  Row extends EastType,
  S extends Readonly<Record<string, SourceDraft>>,
  I extends Readonly<Record<string, IndexDraft>> = Record<never, never>,
  M extends Readonly<Record<string, MutationDraft>> = Record<never, never>,
>(
  name: Name,
  rowType: Row,
  config: CompositeRecordConfig<Row, S, I, M>,
): CompositeRecordDef<Name, Row, S, I, M>;
export function recordComposite(name: string, rowType: EastType, declared: unknown): RecordDef {
  const where = `e3.recordComposite '${name}'`;
  if (!COMPOSITE_SOURCE_NAME.test(name)) {
    throw new Error(`${where}: record name must be an identifier matching ${COMPOSITE_SOURCE_NAME}`);
  }
  const rowPureErr = checkPureDataType(rowType);
  if (rowPureErr !== null) {
    throw new Error(`${where}: row type ${printType(rowType)} is not pure stored data (${rowPureErr})`);
  }
  if (typeof declared !== 'object' || declared === null || Object.getPrototypeOf(declared) !== Object.prototype) {
    throw new Error(`${where} takes its declaration as { sources, initial?, indexes?, mutations?, migrations? }`);
  }
  const extra = Object.keys(declared).filter((key) => !COMPOSITE_CONFIG_KEYS.includes(key));
  if (extra.length > 0) {
    throw new Error(`${where} takes sources, initial, indexes, mutations and migrations, not ${extra.map((k) => `'${k}'`).join(', ')}`);
  }
  const config = declared as CompositeRecordConfig<EastType, Record<string, SourceDraft>, object, object>;
  if (typeof config.sources !== 'function') {
    throw new Error(`${where}: sources must be a function (source) => ({ ... })`);
  }
  const rawSources: unknown = config.sources(SOURCE_BUILDER);
  if (typeof rawSources !== 'object' || rawSources === null || Array.isArray(rawSources)) {
    throw new Error(`${where}: sources must return a plain object mapping source names to source.* drafts`);
  }
  const sourceEntries = Object.entries(rawSources as Record<string, unknown>);
  if (sourceEntries.length === 0) {
    throw new Error(`${where}: must declare at least 1 source`);
  }
  if (sourceEntries.length > MAX_COMPOSITE_SOURCES) {
    throw new Error(`${where}: declares ${sourceEntries.length} sources, exceeding MAX_COMPOSITE_SOURCES (${MAX_COMPOSITE_SOURCES})`);
  }

  // Sort source names in canonical compareFor(StringType) order and validate names + key types
  sourceEntries.sort(([a], [b]) => compareString(a, b));
  const keyCases: Record<string, EastType> = {};
  const draftMap = new Map<string, SourceDraft[typeof COMPOSITE_SOURCE]>();
  for (const [sourceName, rawDraft] of sourceEntries) {
    if (!COMPOSITE_SOURCE_NAME.test(sourceName)) {
      throw new Error(`${where}: source name '${sourceName}' must match ${COMPOSITE_SOURCE_NAME} (no dots or punctuation)`);
    }
    const spec = typeof rawDraft === 'object' && rawDraft !== null
      ? (rawDraft as { readonly [COMPOSITE_SOURCE]?: SourceDraft[typeof COMPOSITE_SOURCE] })[COMPOSITE_SOURCE]
      : undefined;
    if (spec === undefined) {
      throw new Error(`${where}: source '${sourceName}' was not created by the source builder (use source.load, source.loadDiff, or source.mutations)`);
    }
    validateSourceKeyType(`${where}: source '${sourceName}'`, spec.keyType);
    keyCases[sourceName] = spec.keyType;
    draftMap.set(sourceName, spec);
  }

  const compositeKeyType = VariantType(keyCases);
  const recordType = DictType(compositeKeyType, rowType);

  // Build concrete RecordSourceDef objects
  const builtSources: Record<string, RecordSourceDef> = {};
  const solutionCases: Record<string, EastType> = {};
  const deps = new Set<DataTreeDef | DatasetDef | TaskDef>([...recordsTree.deps, recordsTree]);
  for (const [sourceName, spec] of draftMap) {
    const def = spec.build(where, sourceName, compositeKeyType, rowType);
    builtSources[sourceName] = def;
    if (def.kind === 'mutations') {
      solutionCases[sourceName] = def.keyType;
    } else if (def.feed !== undefined) {
      for (const dep of def.feed.deps) deps.add(dep);
      deps.add(def.feed);
    }
  }
  Object.freeze(builtSources);

  // Validate initial (optional; solution sources only)
  const rawInitial = config.initial;
  let initialSpec: Record<string, unknown> | undefined;
  if (rawInitial !== undefined) {
    if (typeof rawInitial !== 'object' || rawInitial === null || Array.isArray(rawInitial)) {
      throw new Error(`${where}: initial must be an object mapping solution source names to Maps (or thunks returning Maps)`);
    }
    for (const key of Object.keys(rawInitial)) {
      if (!Object.hasOwn(builtSources, key)) {
        throw new Error(`${where}: initial names unknown source '${key}'`);
      }
      const src = builtSources[key]!;
      if (src.kind !== 'mutations') {
        throw new Error(`${where}: initial cannot seed external load source '${key}' — only solution (source.mutations) sources may have initial rows`);
      }
    }
    initialSpec = rawInitial as Record<string, unknown>;
  }

  // Lazy resolution of initialSources and combined default Map (only evaluated when exported/read)
  let resolvedInitialSources: Readonly<Record<string, ReadonlyMap<unknown, unknown>>> | undefined;
  let resolvedDefault: SortedMap<unknown, unknown> | undefined;
  const materializeInitial = (): {
    sources: Readonly<Record<string, ReadonlyMap<unknown, unknown>>>;
    combined: SortedMap<unknown, unknown>;
  } => {
    if (resolvedInitialSources !== undefined && resolvedDefault !== undefined) {
      return { sources: resolvedInitialSources, combined: resolvedDefault };
    }
    const perSource: Record<string, ReadonlyMap<unknown, unknown>> = {};
    const combined = new SortedMap<unknown, unknown>(undefined, compareFor(compositeKeyType) as (a: unknown, b: unknown) => number);
    for (const [sourceName, sourceDef] of Object.entries(builtSources)) {
      const rawEntry = initialSpec?.[sourceName];
      const mapVal = typeof rawEntry === 'function' ? (rawEntry as () => unknown)() : rawEntry;
      if (mapVal === undefined) {
        perSource[sourceName] = new SortedMap(undefined, compareFor(sourceDef.keyType));
        continue;
      }
      const sourceDictType = DictType(sourceDef.keyType, rowType);
      if (!(mapVal instanceof Map) || !isValueOf(mapVal, sourceDictType)) {
        throw new Error(`${where}: initial['${sourceName}'] is not a valid ${printType(sourceDictType)}`);
      }
      const sortedSource = new SortedMap<unknown, unknown>(undefined, compareFor(sourceDef.keyType));
      for (const [k, v] of mapVal.entries()) {
        sortedSource.set(k, v);
        combined.set(variant(sourceName, k), v);
      }
      perSource[sourceName] = sortedSource;
    }
    Object.freeze(perSource);
    resolvedInitialSources = perSource;
    resolvedDefault = combined;
    return { sources: perSource, combined };
  };

  // Validate eager non-thunk initial entries immediately so invalid initial values fail at definition time
  if (initialSpec !== undefined) {
    for (const [sourceName, rawEntry] of Object.entries(initialSpec)) {
      if (rawEntry === undefined || typeof rawEntry === 'function') continue;
      const sourceDictType = DictType(builtSources[sourceName]!.keyType, rowType);
      if (!(rawEntry instanceof Map) || !isValueOf(rawEntry, sourceDictType)) {
        throw new Error(`${where}: initial['${sourceName}'] is not a valid ${printType(sourceDictType)}`);
      }
    }
  }

  const rec: {
    readonly kind: 'dataset';
    readonly recordKind: 'record';
    readonly name: string;
    readonly path: [variant<'field', 'records'>, variant<'field', string>];
    readonly type: DictType<EastType, EastType>;
    readonly writable: false;
    readonly mutations: Record<string, MutationDef>;
    readonly indexes: Record<string, RecordIndexDef>;
    readonly migrations: MigrationDef[];
    readonly sources: Readonly<Record<string, RecordSourceDef>>;
    readonly deps: typeof deps;
    default?: ValueTypeOf<DictType<EastType, EastType>>;
    initialSources?: Readonly<Record<string, ReadonlyMap<unknown, unknown>>>;
  } = {
    kind: 'dataset',
    recordKind: 'record',
    name,
    path: [variant('field', 'records'), variant('field', name)],
    type: recordType,
    writable: false,
    mutations: {},
    indexes: {},
    migrations: [],
    sources: builtSources,
    deps,
  };

  // Composite records always initialize every declared source (empty unless seeded in `initial`)
  // so `workspaceDeploy` mints a live `$composite_record` immediately.
  Object.defineProperty(rec, 'default', {
    enumerable: true,
    get: () => materializeInitial().combined,
  });
  Object.defineProperty(rec, 'initialSources', {
    enumerable: true,
    get: () => materializeInitial().sources,
  });

  // Build indexes (all 12 index kinds) + enforce pure-data projection types
  if (config.indexes !== undefined && typeof config.indexes !== 'function') {
    throw new Error(`${where}: indexes must be a function (index) => ({ ... })`);
  }
  for (const [key, draft] of partsOf(where, 'indexes', config.indexes?.(INDEX_BUILDER as never))) {
    const built = builderOf(where, 'index', key, draft).build(rec as RecordDef, key);
    const keyPureErr = checkPureDataType(built.keyType);
    if (keyPureErr !== null) {
      throw new Error(`${where}: index '${key}' key type ${printType(built.keyType)} is not pure stored data (${keyPureErr})`);
    }
    const valPureErr = checkPureDataType(built.valueType);
    if (valPureErr !== null) {
      throw new Error(`${where}: index '${key}' value projection type ${printType(built.valueType)} is not pure stored data (${valPureErr})`);
    }
    rec.indexes[key] = built;
  }
  checkEntries(where, Object.values(rec.indexes));
  for (const index of Object.values(rec.indexes)) {
    const companion = index.nested?.span ?? index.entries?.rows;
    if (companion === undefined) continue;
    if (rec.indexes[companion.name] !== undefined) {
      const kept = index.nested !== undefined
        ? `the span the nested series index '${index.name}'`
        : `the lean rows the entries index '${index.name}'`;
      throw new Error(`${where}: an index named '${companion.name}' — the name is ${kept} keeps beside it; name the index otherwise`);
    }
    rec.indexes[companion.name] = companion;
  }

  // Build mutations with solution-scoped edit capability context
  if (config.mutations !== undefined) {
    if (typeof config.mutations !== 'function') {
      throw new Error(`${where}: mutations must be a function (mutation, ctx) => ({ ... })`);
    }
    const solutionEdit = Object.keys(solutionCases).length > 0
      ? editTypeOf(DictType(VariantType(solutionCases), rowType))
      : undefined;
    const ctx = {
      state: recordType,
      key: compositeKeyType,
      get edit() {
        if (solutionEdit === undefined) {
          throw new Error(`${where}: cannot access 'edit' — composite record declares no solution (source.mutations) sources`);
        }
        return solutionEdit;
      },
    };
    for (const [key, draft] of partsOf(where, 'mutations', config.mutations(MUTATION_BUILDER as never, ctx as never))) {
      rec.mutations[key] = builderOf(where, 'mutation', key, draft).build(rec as RecordDef, key);
    }
  }

  // Build migrations
  if (config.migrations !== undefined) {
    if (typeof config.migrations !== 'function') {
      throw new Error(`${where}: migrations must be a function (migration) => [...]`);
    }
    const steps: unknown = config.migrations(MIGRATION_BUILDER as unknown as MigrationBuilder);
    if (steps !== undefined) {
      if (!Array.isArray(steps)) {
        throw new Error(`${where}: migrations returns the steps in order, as a list`);
      }
      for (const step of steps as readonly unknown[]) {
        const def = builderOf(where, 'migration', `#${rec.migrations.length + 1}`, step).build(rec as RecordDef, rec.migrations.at(-1));
        if (rec.migrations.some((taken) => taken.name === def.name)) {
          throw new Error(`${where} has two migrations named '${def.name}'`);
        }
        rec.migrations.push(def);
      }
      const last = rec.migrations.at(-1);
      if (last !== undefined && !sameEastType(last.to, recordType)) {
        throw new Error(`${where} is declared as ${printType(recordType)}, but its last migration, '${last.name}', leaves it as ${printType(last.to)}`);
      }
    }
  }

  Object.freeze(rec.indexes);
  Object.freeze(rec.mutations);
  Object.freeze(rec.migrations);
  return rec as RecordDef;
}

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The record wire types' decoders: each reads the current shape. A mutation,
 * migration, index or record object an older SDK exported reads too, what it
 * lacks empty; one too old to is refused, naming the re-export, and so is a
 * commit an older e3 wrote, whose repository is re-created.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BooleanType, DateTimeType, DictType, FunctionType, IntegerType, NeverType, NullType, OptionType, RecursiveType, RefType, StringType, StructType, ArrayType, EastTypeType, VariantType, dictPatchOpsType, encodeBeast2For, equalFor, isTypeEqual, isTypeValueEqual, none, some, toEastTypeValue, variant, type EastType } from '@elaraai/east';
import { RunnerType } from './runner.js';
import {
  COMPOSITE_RECORD_STATE_KIND,
  CompositeRecordStateType,
  DELTA_EXTERNAL,
  MigrationObjectType,
  MutationObjectType,
  NestedEntryKeyType,
  NestedIdType,
  RecordCommitType,
  RecordIndexObjectType,
  RecordObjectType,
  RecordSourceLoadType,
  RecordSummaryOpType,
  RecordSummaryTotalsType,
  decodeMigrationObject,
  decodeMutationObject,
  decodeRecordCommit,
  decodeRecordIndexObject,
  decodeRecordObject,
  indexCollectionType,
  isCompositeRecordStateType,
  isRecordStateType,
  mutationDeltaType,
  type CompositeRecordState,
  type MigrationObject,
  type MutationObject,
  type RecordCommit,
  type RecordIndexObject,
  type RecordObject,
  type RecordSourceLoad,
  type RecordSourceObject,
} from './record.js';
import { checkPureDataType, containsNever, isValidCollectionKeyType } from './pure-type.js';

describe('decodeRecordCommit', () => {
  const commit: RecordCommit = {
    parent: some('a'.repeat(64)),
    state: 'b'.repeat(64),
    mutation: 'increment',
    args: some('c'.repeat(64)),
    actor: 'cli:test',
    at: new Date(0),
    delta: some('d'.repeat(64)),
  };

  it('round-trips a current commit', () => {
    assert.deepEqual(decodeRecordCommit(encodeBeast2For(RecordCommitType)(commit)), commit);
  });

  it('refuses a commit an older e3 wrote before deltas existed, naming the fix', () => {
    const PreDeltaCommitType = StructType({
      parent: OptionType(StringType), state: StringType, mutation: StringType,
      args: OptionType(StringType), actor: StringType, at: DateTimeType,
    });
    const { delta: _delta, ...older } = commit;
    assert.throws(
      () => decodeRecordCommit(encodeBeast2For(PreDeltaCommitType)(older)),
      /^Error: the record commit does not decode: an older e3 wrote this repository — re-create it: deploy again and import its data again \(/,
    );
  });

  it('refuses bytes of no commit shape', () => {
    assert.throws(() => decodeRecordCommit(encodeBeast2For(IntegerType)(7n)), /the record commit does not decode/);
  });
});

describe('decodeMutationObject', () => {
  const mutation: MutationObject = {
    bodyIr: 'a'.repeat(64),
    argTypes: [toEastTypeValue(IntegerType)],
    runner: variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) }),
    form: variant('edit', null),
    programIr: 'b'.repeat(64),
    before: [{ program: 'c'.repeat(64), merge: some('d'.repeat(64)) }, { program: 'e'.repeat(64), merge: none }],
  };

  /** A decoded mutation with its arg types checked off separately: a decoded
   *  type value carries no memoized identity, so only the East comparison
   *  says whether two of them are the same type. */
  function read(bytes: Uint8Array): Omit<MutationObject, 'argTypes'> {
    const decoded = decodeMutationObject(bytes);
    assert.equal(decoded.argTypes.length, 1);
    assert.ok(isTypeValueEqual(decoded.argTypes[0]!, toEastTypeValue(IntegerType)));
    const { argTypes: _argTypes, ...rest } = decoded;
    return rest;
  }

  it('round-trips a current mutation', () => {
    const { argTypes: _argTypes, ...expected } = mutation;
    assert.deepEqual(read(encodeBeast2For(MutationObjectType)(mutation)), expected);
  });

  it('reads a mutation an older SDK exported before functions ran before its program: none do', () => {
    const { before: _before, ...fields } = MutationObjectType.fields;
    const { argTypes: _argTypes, ...expected } = mutation;
    assert.deepEqual(read(encodeBeast2For(StructType(fields))(mutation)), { ...expected, before: [] });
  });

  it('refuses a mutation an older SDK exported before the delta, naming the fix', () => {
    const PreDeltaMutationType = StructType({
      bodyIr: StringType, argTypes: ArrayType(EastTypeType), runner: RunnerType,
    });
    const { form: _form, programIr: _programIr, argTypes: _argTypes, ...older } = mutation;
    assert.throws(
      () => decodeMutationObject(encodeBeast2For(PreDeltaMutationType)({ ...older, argTypes: mutation.argTypes })),
      /^Error: the mutation object does not decode: the package was exported by an older e3 SDK — re-export it with the current one \(/,
    );
  });

  it('refuses a mutation whose form is a String, as an older SDK wrote it, whatever the string', () => {
    // A String form decoded as any string, and a form e3 does not know ran as
    // whichever form its checks fell through to.
    const StringFormMutationType = StructType({
      bodyIr: StringType, argTypes: ArrayType(EastTypeType), runner: RunnerType, form: StringType, programIr: StringType,
    });
    for (const form of ['edit', 'bogus']) {
      assert.throws(
        () => decodeMutationObject(encodeBeast2For(StringFormMutationType)({ ...mutation, form })),
        /^Error: the mutation object does not decode: the package was exported by an older e3 SDK — re-export it with the current one \(/,
        form,
      );
    }
  });
});

describe('decodeRecordIndexObject', () => {
  const index: RecordIndexObject = {
    keyIr: 'a'.repeat(64),
    multi: false,
    valueIr: some('b'.repeat(64)),
    keyType: toEastTypeValue(StringType),
    valueType: toEastTypeValue(IntegerType),
    buildIr: 'c'.repeat(64),
    runner: variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('whole', null) }),
    form: variant('entries', null),
  };

  /** A decoded index object with its types checked off separately: a decoded
   *  type value carries no memoized identity, so only the East comparison
   *  says whether two of them are the same type. */
  function read(bytes: Uint8Array, as: RecordIndexObject): Omit<RecordIndexObject, 'keyType' | 'valueType'> {
    const decoded = decodeRecordIndexObject(bytes);
    assert.ok(isTypeValueEqual(decoded.keyType, as.keyType));
    assert.ok(isTypeValueEqual(decoded.valueType, as.valueType));
    const { keyType: _keyType, valueType: _valueType, ...rest } = decoded;
    return rest;
  }

  it('round-trips a current index object, its types among it', () => {
    const { keyType: _k, valueType: _v, ...expected } = index;
    assert.deepEqual(read(encodeBeast2For(RecordIndexObjectType)(index), index), expected);
  });

  it('round-trips a summary index object, the merge its build sums by among it (#1039)', () => {
    const summary: RecordIndexObject = {
      ...index,
      multi: true,
      valueIr: none,
      valueType: toEastTypeValue(RecordSummaryTotalsType),
      form: variant('summary', { mergeIr: 'd'.repeat(64) }),
    };
    const { keyType: _k, valueType: _v, ...expected } = summary;
    assert.deepEqual(read(encodeBeast2For(RecordIndexObjectType)(summary), summary), expected);
  });

  it('refuses an index object an older SDK exported before it named its collection, naming the fix (#1039)', () => {
    const PreFormIndexType = StructType({
      keyIr: StringType, multi: BooleanType, valueIr: OptionType(StringType), keyType: EastTypeType,
      valueType: EastTypeType, buildIr: StringType, runner: RunnerType,
    });
    const { form: _form, ...older } = index;
    assert.throws(
      () => decodeRecordIndexObject(encodeBeast2For(PreFormIndexType)(older)),
      /^Error: the index object does not decode: the package was exported by an older e3 SDK — re-export it with the current one \(/,
    );
  });

  it('refuses an index object whose runner predates its decode, naming the fix', () => {
    // A stock runner as a package exported before runners said how they read
    // a program's inputs: its platforms alone.
    const PreDecodeRunnerType = VariantType({
      east_node: StructType({ platforms: ArrayType(StringType) }),
      east_py: StructType({ platforms: ArrayType(StringType) }),
      east_c: StructType({ platforms: ArrayType(StringType) }),
      custom: StructType({ command: ArrayType(StringType) }),
    });
    const PreDecodeIndexType = StructType({
      keyIr: StringType, multi: BooleanType, valueIr: OptionType(StringType), keyType: EastTypeType,
      valueType: EastTypeType, buildIr: StringType, runner: PreDecodeRunnerType,
    });
    const older = encodeBeast2For(PreDecodeIndexType)({ ...index, runner: variant('east_node', { platforms: ['@elaraai/east-node-std'] }) });
    assert.throws(
      () => decodeRecordIndexObject(older),
      /^Error: the index object does not decode: the package was exported by an older e3 SDK — re-export it with the current one \(/,
    );
  });
});

describe('mutationDeltaType', () => {
  // A summary index's key: its leading fields under `on`, then a tile and a key (#1432).
  const ik = StructType({ on: StructType({}), tile: DateTimeType, key: StringType });
  const caseOf = (delta: EastType, part: 'key' | 'value', name: string): EastType =>
    ((delta as unknown as Record<'key' | 'value', { cases: Record<string, EastType> }>)[part]).cases[name]!;

  it("carries a summary's changes as add ops, under its `{ik, k: Null}` keys, beside an index's patch ops (#1039)", () => {
    const delta = mutationDeltaType([
      { name: 'primary', keyType: StringType, collectionType: DictType(StringType, IntegerType) },
      { name: 'jobs_by_press_month', keyType: StructType({ ik, k: NullType }), collectionType: indexCollectionType(NullType, ik, RecordSummaryTotalsType), summary: true },
      { name: 'jobs_by_press_week', keyType: StructType({ ik, k: StringType }), collectionType: indexCollectionType(StringType, ik, IntegerType) },
    ]);
    assert.ok(isTypeEqual(caseOf(delta, 'value', 'jobs_by_press_month'), RecordSummaryOpType));
    assert.ok(isTypeEqual(caseOf(delta, 'key', 'jobs_by_press_month'), StructType({ ik, k: NullType })));
    assert.ok(isTypeEqual(caseOf(delta, 'value', 'jobs_by_press_week'), dictPatchOpsType(IntegerType)));
  });

  it('carries $external when externalRefusal is enabled for composite records', () => {
    const delta = mutationDeltaType(
      [{ name: 'primary', keyType: StringType, collectionType: DictType(StringType, IntegerType) }],
      { externalRefusal: true },
    );
    assert.ok(isTypeEqual(caseOf(delta, 'key', DELTA_EXTERNAL), StringType));
    assert.ok(isTypeEqual(caseOf(delta, 'value', DELTA_EXTERNAL), NullType));
  });
});

describe('decodeMigrationObject', () => {
  const RowV1Type = StructType({ name: StringType });
  const RowV2Type = StructType({ name: StringType, shift: IntegerType });
  const migration: MigrationObject = {
    form: variant('rows', null),
    from: toEastTypeValue(DictType(StringType, RowV1Type)),
    to: toEastTypeValue(DictType(StringType, RowV2Type)),
    bodyIr: 'a'.repeat(64),
    programIr: 'b'.repeat(64),
    runner: variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) }),
  };

  it('round-trips a current migration, its types among it', () => {
    const decoded = decodeMigrationObject(encodeBeast2For(MigrationObjectType)(migration));
    // A decoded type value carries no memoized identity, so only the East
    // comparison says whether two of them are the same type.
    assert.ok(isTypeValueEqual(decoded.from, migration.from));
    assert.ok(isTypeValueEqual(decoded.to, migration.to));
    assert.ok(!isTypeValueEqual(decoded.from, decoded.to));
    const { from: _from, to: _to, ...rest } = decoded;
    const { from: _f, to: _t, ...expected } = migration;
    assert.deepEqual(rest, expected);
  });

  it('refuses the bytes of another object, naming the re-export', () => {
    const mutation: MutationObject = {
      bodyIr: 'a'.repeat(64), argTypes: [], runner: migration.runner, form: variant('reduce', null), programIr: '', before: [],
    };
    assert.throws(
      () => decodeMigrationObject(encodeBeast2For(MutationObjectType)(mutation)),
      /^Error: the migration object does not decode: the package was exported by an older e3 SDK — re-export it with the current one \(/,
    );
  });

  it('refuses a migration whose form is a String, as an older SDK wrote it, whatever the string', () => {
    // A deploy ran a String form it did not know as a split step.
    const StringFormMigrationType = StructType({
      form: StringType, from: EastTypeType, to: EastTypeType, bodyIr: StringType, programIr: StringType, runner: RunnerType,
    });
    for (const form of ['rows', 'bogus']) {
      assert.throws(
        () => decodeMigrationObject(encodeBeast2For(StringFormMigrationType)({ ...migration, form })),
        /^Error: the migration object does not decode: the package was exported by an older e3 SDK — re-export it with the current one \(/,
        form,
      );
    }
  });
});

describe('decodeRecordObject', () => {
  const record: RecordObject = {
    path: 'records/orders',
    mutations: new Map([['place', 'a'.repeat(64)]]),
    indexes: new Map([['by_status', 'b'.repeat(64)]]),
    migrations: [{ name: 'add_shift', migration: 'c'.repeat(64) }, { name: 'widen_row', migration: 'd'.repeat(64) }],
    sources: new Map(),
  };

  /** A decoded record object with its dicts as entry lists: a decoded Dict is
   *  a SortedMap, which is the same mapping and not the same container. */
  const read = (bytes: Uint8Array) => {
    const decoded = decodeRecordObject(bytes);
    return {
      path: decoded.path,
      mutations: [...decoded.mutations],
      indexes: [...decoded.indexes],
      migrations: decoded.migrations,
      sources: [...decoded.sources],
    };
  };

  it('round-trips a current record object, its migrations in their order', () => {
    assert.deepEqual(read(encodeBeast2For(RecordObjectType)(record)),
      { path: record.path, mutations: [...record.mutations], indexes: [...record.indexes], migrations: record.migrations, sources: [] });
  });

  /** A composite record of an external source, its load's programs as given, and one its mutations write. */
  const compositeOf = (programs: Pick<RecordSourceLoad, 'primaryBefore' | 'deltaBefore'>): RecordObject => ({
    ...record,
    sources: new Map<string, RecordSourceObject>([
      ['erp', {
        keyType: toEastTypeValue(StringType),
        kind: variant('load', {
          deliveryType: toEastTypeValue(DictType(StringType, IntegerType)),
          feed: some([variant('field', 'tasks'), variant('field', 'erp'), variant('field', 'output')]),
          bodyIr: 'e'.repeat(64),
          primaryIr: 'f'.repeat(64),
          deltaIr: '1'.repeat(64),
          ...programs,
          partition: some({ by: [] }),
          runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
        }),
      }],
      ['own', { keyType: toEastTypeValue(StringType), kind: variant('mutations', null) }],
    ]),
  });

  it('round-trips a composite record object with mutation and load sources', () => {
    const composite = compositeOf({
      primaryBefore: [{ program: '2'.repeat(64), merge: some('3'.repeat(64)) }], deltaBefore: [{ program: '4'.repeat(64), merge: none }],
    });
    assert.ok(equalFor(RecordObjectType)(decodeRecordObject(encodeBeast2For(RecordObjectType)(composite)), composite));
  });

  it('reads a composite record object an older SDK exported before functions ran before its loads\' programs: none do', () => {
    const { primaryBefore: _primary, deltaBefore: _delta, ...fields } = RecordSourceLoadType.fields;
    const Older = StructType({
      ...RecordObjectType.fields,
      sources: DictType(StringType, StructType({ keyType: EastTypeType, kind: VariantType({ mutations: NullType, load: StructType(fields) }) })),
    });
    const composite = compositeOf({ primaryBefore: [], deltaBefore: [] });
    assert.ok(equalFor(RecordObjectType)(decodeRecordObject(encodeBeast2For(Older)(composite)), composite));
  });

  it('reads a record object an older SDK exported before sources, and before migrations: it has none', () => {
    const same = equalFor(RecordObjectType);
    const { migrations, sources: _sources, ...indexed } = record;
    const IndexedType = StructType({ path: StringType, mutations: DictType(StringType, StringType), indexes: DictType(StringType, StringType) });
    const MigratedType = StructType({ ...IndexedType.fields, migrations: ArrayType(StructType({ name: StringType, migration: StringType })) });
    // The record object the current SDK writes for the same plain record
    assert.ok(same(decodeRecordObject(encodeBeast2For(MigratedType)({ ...indexed, migrations })), record));
    assert.ok(same(decodeRecordObject(encodeBeast2For(IndexedType)(indexed)), { ...record, migrations: [] }));
  });

  it('refuses bytes of no record object, naming the re-export', () => {
    assert.throws(
      () => decodeRecordObject(encodeBeast2For(IntegerType)(7n)),
      /^Error: the record object does not decode: the package was exported by an older e3 SDK — re-export it with the current one \(/,
    );
  });
});

describe('CompositeRecordStateType', () => {
  it('recognizes $composite_record distinctly from $record', () => {
    const state: CompositeRecordState = {
      kind: COMPOSITE_RECORD_STATE_KIND,
      primary: 'a'.repeat(64),
      sources: new Map([['erp', 'b'.repeat(64)], ['own', 'c'.repeat(64)]]),
      indexes: new Map([['by_customer', { index: 'd'.repeat(64), sources: new Map([['erp', 'e'.repeat(64)], ['own', 'f'.repeat(64)]]), merged: none }]]),
    };
    const tv = toEastTypeValue(CompositeRecordStateType);
    assert.equal(isCompositeRecordStateType(tv, state), true);
    assert.equal(isRecordStateType(tv, state), false);
    assert.equal(isCompositeRecordStateType(tv, { ...state, kind: '$record' }), false);
  });
  it('rejects spoofed structs that share field names with $record or $composite_record but hold wrong field types', () => {
    const FakeCompositeType = StructType({
      kind: StringType,
      primary: StringType,
      sources: IntegerType,
      indexes: IntegerType,
    });
    const FakePlainType = StructType({
      kind: StringType,
      primary: StringType,
      indexes: IntegerType,
    });
    assert.equal(isCompositeRecordStateType(toEastTypeValue(FakeCompositeType)), false);
    assert.equal(isRecordStateType(toEastTypeValue(FakePlainType)), false);
  });
});

describe('pure-type validators', () => {
  it('accepts pure data, a Variant with no cases among it, and rejects Function/Ref/Never/mutable keys', () => {
    assert.equal(checkPureDataType(StructType({ id: StringType, n: IntegerType })), null);
    assert.equal(isValidCollectionKeyType(StringType), true);
    assert.equal(isValidCollectionKeyType(ArrayType(StringType)), false);
    assert.equal(containsNever(VariantType({ a: StringType })), false);
    for (const impure of [FunctionType([], NullType), RefType(IntegerType), NeverType]) {
      assert.match(checkPureDataType(StructType({ held: OptionType(impure) }))!, /^root\.held\|some: '(Function|Ref|Never)' is not allowed/);
    }
    // No value is of it, so none is written: a nested series index keyed by no id holds one in its key.
    assert.equal(checkPureDataType(VariantType({})), null);
    assert.equal(checkPureDataType(NestedEntryKeyType(StringType, NestedIdType({}))), null);
    assert.equal(isValidCollectionKeyType(NestedEntryKeyType(StringType, NestedIdType({}))), true);
  });

  it('re-checks recursive types containing mutable Arrays when referenced inside Dict/Set keys', () => {
    // Valid as a plain value, invalid as a Dict or Set key: construct the wire EastTypeValue
    // directly (bypassing TS DictType/SetType runtime guards) so checkPureDataType must re-walk under requireImmutable=true.
    const MutableTree = RecursiveType((self) => StructType({
      name: StringType,
      children: ArrayType(self),
    }));
    const mutableTreeTv = toEastTypeValue(MutableTree);
    const badDictTv = variant('Dict', { key: mutableTreeTv, value: toEastTypeValue(IntegerType) });
    const badSetTv = variant('Set', mutableTreeTv);
    const bothValueAndKeyTv = variant('Struct', [
      { name: 'val', type: mutableTreeTv },
      { name: 'badDict', type: badDictTv },
    ]);
    assert.equal(checkPureDataType(mutableTreeTv), null);
    assert.equal(isValidCollectionKeyType(mutableTreeTv), false);
    assert.notEqual(checkPureDataType(bothValueAndKeyTv), null);
    assert.notEqual(checkPureDataType(badSetTv), null);
  });
});

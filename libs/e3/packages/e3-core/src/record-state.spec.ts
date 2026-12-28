/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A record's state in its one shape (`record-state.ts`), and which of its
 * indexes are owed (`record-indexes.ts`), for a plain record and a composite
 * one alike (#2064).
 *
 * What is stored of each kind is held to a release's bytes by
 * `record-writes-over-release.spec.ts`.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  DateTimeType, DictType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For, none, some,
  toEastTypeValue, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { COMPOSITE_SOURCE_NAME, RecordIndexObjectType, type RecordSourceObject } from '@elaraai/e3-types';
import { packageImport } from './package-files.js';
import { packageRead } from './packages.js';
import { owedIndexes } from './record-indexes.js';
import {
  PLAIN_SOURCE, assertMigrationsDeclared, assertStateDeclared, heldUnder, plainState, readRecordState, sourceNames, writeRecordState, type RecordIndexRefs,
  type RecordStateRefs,
} from './record-state.js';
import { buildDeployIndexes, recordReindex, recordSystemCommit, writableSources } from './records.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';
import { InProcessUnitRunner } from './verify/sim-cluster.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

const REPO = 'state';
/** A stand-in for a stored object's hash. */
const hash = (digit: string): string => digit.repeat(64);

const people: RecordSourceObject = { kind: variant('mutations', null), keyType: toEastTypeValue(StringType) };

describe('a record\'s state', () => {
  /** A composite record's state of two sources, with an index of its entries and a summary. */
  const composite: RecordStateRefs = {
    kind: 'composite',
    primary: hash('a'),
    sources: new Map([['erp', hash('b')], ['own', hash('c')]]),
    indexes: new Map([
      ['by_status', { index: hash('1'), sources: new Map([['erp', hash('d')], ['own', hash('e')]]), merged: none }],
      ['totals', { index: hash('2'), sources: new Map([['erp', hash('f')], ['own', hash('0')]]), merged: some(hash('9')) }],
    ]),
  };
  const indexed = plainState(hash('a'), [['by_status', { manifest: hash('d'), index: hash('1') }]]);

  it('of a plain record is one of a single source, which holds all of its rows', () => {
    assert.deepEqual(indexed, {
      kind: 'plain',
      primary: hash('a'),
      sources: new Map([[PLAIN_SOURCE, hash('a')]]),
      indexes: new Map([['by_status', { index: hash('1'), sources: new Map([[PLAIN_SOURCE, hash('d')]]), merged: none }]]),
    });
    assert.ok(!COMPOSITE_SOURCE_NAME.test(PLAIN_SOURCE), 'no declared source has its name');
  });

  it('is read back as it was written, whichever kind it is', async () => {
    const storage = new InMemoryStorage();
    for (const state of [indexed, composite, { ...composite, indexes: new Map() }]) {
      const written = await writeRecordState(storage, REPO, state);
      assert.notEqual(written, state.primary);
      const read = await readRecordState(storage, REPO, written);
      assert.deepEqual(read, state);
      assert.equal(await writeRecordState(storage, REPO, read), written);
      read.sources.clear();
      for (const { sources } of read.indexes.values()) sources.clear();
      read.indexes.clear();
      assert.deepEqual(await readRecordState(storage, REPO, written), state, 'what a reader does to its maps is its own');
    }
  });

  it('of a plain record with no index is its rows\' own object', async () => {
    const storage = new InMemoryStorage();
    const rows = await storage.objects.write(REPO, encodeBeast2For(IntegerType)(7n));
    assert.equal(await writeRecordState(storage, REPO, plainState(rows)), rows);
    assert.deepEqual(await readRecordState(storage, REPO, rows), plainState(rows));
  });

  it('is held under the sources its record declares, or refused by name', () => {
    assert.deepEqual(sourceNames({}), [PLAIN_SOURCE]);
    assert.deepEqual(sourceNames({ sources: new Map() }), [PLAIN_SOURCE]);
    assert.deepEqual(sourceNames({ sources: composite.sources }), ['erp', 'own']);
    assert.ok(heldUnder(composite.sources, ['own', 'erp']));
    assert.ok(!heldUnder(composite.sources, ['own']));
    assert.ok(!heldUnder(composite.sources, ['own', 'plan']));

    const declared = (sources: string[], indexes: [string, string][]) =>
      ({ sources: new Map(sources.map((name) => [name, people])), indexes: new Map(indexes), migrations: [] });
    const both: [string, string][] = [['by_status', hash('1')], ['totals', hash('2')]];
    assertStateDeclared('jobs', declared(['erp', 'own'], both), composite, []);
    assertStateDeclared('jobs', declared([], [['by_status', hash('1')]]), indexed, []);
    assert.throws(() => assertStateDeclared('jobs', declared(['own', 'plan'], both), composite, []), /declares 'own', 'plan', and its stored state holds 'erp', 'own'/);
    assert.throws(() => assertStateDeclared('jobs', declared(['erp', 'own'], [['by_status', hash('1')]]), indexed, []), /declares 'erp', 'own', and its stored state holds no sources/);
    assert.throws(() => assertStateDeclared('jobs', declared([], both), composite, []), /declares no sources, and its stored state holds 'erp', 'own'/);
    assert.throws(() => assertStateDeclared('jobs', declared([], both), indexed, []), /missing deployed index 'totals'/);
  });

  it('has had the migrations its record declares, in their order and no others, or is refused by name', () => {
    const declared = (...migrations: string[]) =>
      ({ sources: new Map(), indexes: new Map([['by_status', hash('1')]]), migrations: migrations.map((name) => ({ name })) });
    for (const chain of [[], ['to_minutes'], ['to_minutes', 'by_shift']]) {
      assertMigrationsDeclared('jobs', declared(...chain), chain);
      assertStateDeclared('jobs', declared(...chain), indexed, chain);
    }
    const said = (applied: string, declares: string): Error => new Error(
      `record 'jobs' has had migrations ${applied} applied, and the package this write was made for declares ${declares}. ` +
      'The workspace was deployed since: send it again. If it is refused again, a deploy stopped part way: deploy again.');
    for (const [applied, declares, expected] of [
      [['to_minutes'], [], said('\'to_minutes\'', 'none')],
      [[], ['to_minutes'], said('none', '\'to_minutes\'')],
      [['to_minutes', 'by_shift'], ['to_minutes'], said('\'to_minutes\', \'by_shift\'', '\'to_minutes\'')],
      [['by_shift', 'to_minutes'], ['to_minutes', 'by_shift'], said('\'by_shift\', \'to_minutes\'', '\'to_minutes\', \'by_shift\'')],
    ] as const) {
      assert.throws(() => assertMigrationsDeclared('jobs', declared(...declares), applied), expected);
      assert.throws(() => assertStateDeclared('jobs', declared(...declares), indexed, applied), expected, 'and before the state is looked at');
    }
  });

  it('names the sources mutations may write: a plain record\'s one, and those a composite declares', () => {
    const load: RecordSourceObject = {
      keyType: people.keyType,
      kind: variant('load', {
        deliveryType: toEastTypeValue(StringType), feed: none, bodyIr: hash('0'), primaryIr: hash('0'), primaryBefore: [], deltaIr: hash('0'), deltaBefore: [],
        partition: none, runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      }),
    };
    assert.deepEqual([...writableSources(new Map())], [PLAIN_SOURCE]);
    assert.deepEqual([...writableSources(new Map([['erp', load], ['own', people]]))], ['own']);
    assert.deepEqual([...writableSources(new Map([['erp', load]]))], []);
  });

  it('owes an index not held as declared, by one rule for both kinds', async () => {
    const storage = new InMemoryStorage();
    const object = (summary: boolean, value: string): Promise<string> => storage.objects.write(REPO, encodeBeast2For(RecordIndexObjectType)({
      keyIr: hash('0'), multi: false, valueIr: some(value),
      keyType: toEastTypeValue(StringType), valueType: toEastTypeValue(summary ? IntegerType : NullType),
      buildIr: hash('0'), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      form: summary ? variant('summary', { mergeIr: hash('0') }) : variant('entries', null),
    }));
    const [entries, summary, other] = [await object(false, hash('1')), await object(true, hash('1')), await object(false, hash('2'))];
    const declared = new Map([['by_status', entries], ['totals', summary]]);
    const both = ['erp', 'own'];
    const owed = async (state: RecordStateRefs | null, names: string[]): Promise<string[]> => [...(await owedIndexes(storage, REPO, declared, names, state)).keys()];
    const holding = (state: RecordStateRefs, name: string, change: Partial<RecordIndexRefs>): RecordStateRefs =>
      ({ ...state, indexes: new Map([...state.indexes, [name, { ...state.indexes.get(name)!, ...change }]]) });

    const plain = plainState(hash('a'), [['by_status', { manifest: hash('d'), index: entries }], ['totals', { manifest: hash('e'), index: summary }]]);
    const whole = holding(holding(composite, 'by_status', { index: entries }), 'totals', { index: summary });
    for (const [state, names] of [[plain, [PLAIN_SOURCE]], [whole, both]] as const) {
      assert.deepEqual(await owed(state, [...names]), [], `${state.kind}: held as declared`);
      assert.deepEqual(await owed(null, [...names]), ['by_status', 'totals'], `${state.kind}: a state not stored yet holds none`);
      assert.deepEqual(await owed(holding(state, 'by_status', { index: other }), [...names]), ['by_status'], `${state.kind}: declared again`);
      assert.deepEqual(await owed({ ...state, indexes: new Map() }, [...names]), ['by_status', 'totals'], `${state.kind}: none held`);
      assert.deepEqual(await owed(holding(state, 'totals', { sources: new Map() }), [...names]), ['totals'], `${state.kind}: a source of it not held`);
    }
    assert.deepEqual(await owed(whole, ['erp', 'own', 'plan']), ['by_status', 'totals'], 'a source declared since');
    assert.deepEqual(await owed(whole, [PLAIN_SOURCE]), ['by_status', 'totals'], 'sources declared no more');
    assert.deepEqual(await owed(plain, both), ['by_status', 'totals'], 'sources declared since');
    assert.deepEqual(await owed(holding(whole, 'totals', { merged: none }), both), ['totals'], 'a summary with no total');
    assert.deepEqual(await owed(holding(whole, 'by_status', { merged: some(hash('9')) }), both), ['by_status'], 'a total no summary has');
  });
});

describe('the indexes a record is written with, plain and composite', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let runner: InProcessUnitRunner;

  const Key = VariantType({ own: StringType, plan: StringType });
  const Row = StructType({ status: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
  const row = (status: string) => ({ status, start: some(new Date('2026-06-01T00:00:00.000Z')), end: some(new Date('2026-06-01T08:00:00.000Z')) });
  /** One record of the same rows as each kind, with its indexes and with none. */
  const records = {
    plain: (indexed: boolean) => e3.record('jobs', DictType(Key, Row), {
      initial: new SortedMap<ValueTypeOf<typeof Key>, ValueTypeOf<typeof Row>>([[variant('own', 'a'), row('open')], [variant('plan', 'b'), row('done')]], compareFor(Key)),
      ...(indexed && {
        indexes: (index) => ({ by_status: index.on(['status']), totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }) }),
      }),
    }),
    composite: (indexed: boolean) => e3.recordComposite('jobs', Row, {
      sources: (source) => ({ own: source.mutations(StringType), plan: source.mutations(StringType) }),
      initial: { own: new Map([['a', row('open')]]), plan: new Map([['b', row('done')]]) },
      ...(indexed && {
        indexes: (index) => ({ by_status: index.on(['status']), totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }) }),
      }),
    }),
  };
  const kinds = ['plain', 'composite'] as const;
  const nameOf = (kind: typeof kinds[number], indexed: boolean): string => `${kind}_${indexed ? 'indexed' : 'bare'}`;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new InProcessUnitRunner({ repo });
    for (const kind of kinds) {
      for (const indexed of [true, false]) {
        const name = nameOf(kind, indexed);
        const zip = join(tempDir, `${name}.zip`);
        await e3.export(e3.package(name, '1.0.0', records[kind](indexed)), zip);
        await packageImport(storage, repo, zip);
      }
    }
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  const deploy = (ws: string, name: string) => workspaceDeploy(storage, repo, ws, name, '1.0.0', { runner });
  /** The record's ref in a workspace. */
  async function refIn(ws: string): Promise<{ hash: string; versions: Map<string, string> }> {
    const ref = await storage.datasets.read(repo, ws, 'records/jobs');
    assert.ok(ref?.type === 'value');
    return ref.value;
  }
  /** Deploys a record to a new workspace, and answers the state it holds. */
  async function deployed(ws: string, name: string): Promise<string> {
    await workspaceCreate(storage, repo, ws);
    await deploy(ws, name);
    return (await refIn(ws)).hash;
  }

  it('are rebuilt by a deploy, as by a restore, where a summary lost its total', async () => {
    /** Deploys the record, and has its state lose the total. */
    const torn = async (ws: string): Promise<{ whole: string; lost: string }> => {
      const whole = await deployed(ws, nameOf('composite', true));
      const state = await readRecordState(storage, repo, whole);
      const lost = await writeRecordState(storage, repo, {
        ...state, indexes: new Map([...state.indexes, ['totals', { ...state.indexes.get('totals')!, merged: none }]]),
      });
      assert.notEqual(lost, whole);
      await storage.datasets.write(repo, ws, 'records/jobs', variant('value', { hash: lost, versions: (await refIn(ws)).versions }));
      return { whole, lost };
    };

    const built = await torn('torn-deployed');
    await deploy('torn-deployed', nameOf('composite', true));
    assert.equal((await refIn('torn-deployed')).hash, built.whole, 'a deploy builds it');

    const restored = await torn('torn-restored');
    const outcome = await recordSystemCommit(storage, runner, repo, 'torn-restored', 'jobs', {
      name: '$restore', target: { state: restored.lost, applied: [] }, actor: 'cli:test',
    });
    assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
    assert.equal((await refIn('torn-restored')).hash, restored.whole, 'a restore builds it');
  });

  for (const kind of kinds) {
    it(`are all kept where one of a ${kind} record's is built again`, async () => {
      const ws = `reindex-${kind}`;
      const state = await deployed(ws, nameOf(kind, true));
      for (const index of ['by_status', 'totals']) {
        const outcome = await recordReindex(storage, runner, repo, ws, 'jobs', { actor: 'cli:test', index });
        assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
        assert.equal((await refIn(ws)).hash, state, `${index} built again leaves the state it was`);
      }
    });
  }

  it('are built over the sources the package declares, whichever kind of state a deploy finds', async () => {
    for (const indexed of [true, false]) {
      const states = new Map<string, string>();
      for (const kind of kinds) states.set(kind, await deployed(`found-${nameOf(kind, indexed)}`, nameOf(kind, indexed)));
      for (const [kind, found] of [['composite', 'plain'], ['plain', 'composite']] as const) {
        const pkg = await packageRead(storage, repo, nameOf(kind, indexed), '1.0.0');
        const builds = await buildDeployIndexes(storage, repo, pkg, () => states.get(found)!, runner);
        assert.deepEqual(builds.map(({ path, state }) => ({ path, state })), [{ path: 'records/jobs', state: states.get(found) }]);
        // Rows found whole are split and spliced as the package's own are. A
        // composite's are taken as they are spliced, so cut where its sources meet
        const own = await readRecordState(storage, repo, states.get(kind)!);
        const { primary } = kind === 'plain' ? await readRecordState(storage, repo, states.get(found)!) : own;
        const expected = kind === 'plain' ? { ...own, primary, sources: new Map([[PLAIN_SOURCE, primary]]) } : own;
        assert.deepEqual(builds[0]!.refs, expected, `${nameOf(kind, indexed)} over a ${found} state`);
        assert.deepEqual(await buildDeployIndexes(storage, repo, pkg, () => states.get(kind)!, runner), [], 'and none over its own');
      }
    }
  });
});

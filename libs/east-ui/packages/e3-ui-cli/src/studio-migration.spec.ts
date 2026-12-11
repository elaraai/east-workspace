/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Studio's pages record through a deploy (#1669, #1759, #1894, #1960, #1962) —
 * run with `E3_UI_INTEGRATION=1`, as the specs here that run on a stock runner
 * are.
 *
 * A workspace's pages were stored with a placement holding a component's key,
 * then with a placement holding content — a component, a visual or a text
 * block — then with each entry holding what it is, its project, its title
 * and its tags as fields of its own, then with each saying whether it is
 * published, then with its charts storing their axes. A release whose pages
 * are laid out in rows and columns that nest carries each with the pages
 * record's rows steps, `Studio.migrations.cellContent`,
 * `Studio.migrations.entryFields`, `Studio.migrations.entryPublished`,
 * `Studio.migrations.chartAxes` then `Studio.migrations.entryLayout`, which a
 * deploy runs on a runner; `chartAxes` gives every chart its axes with nothing
 * set, and leaves a record whose placements hold no chart as it was;
 * `entryLayout` lays each layout's rows of 12 columns out as groups — a row of
 * two placements or more an `across` group in the page's `down` group, a
 * placement alone on its line in the page's group itself, a page of one line
 * in none:
 *
 * - **M1**: from the first form, the deploy plans the five steps and applies
 *   each in a commit of its own; every placement's key is `component(key)`
 *   after them, in a page's draft, its live version and a template, each
 *   layout with no starting filters (#1673) and laid out in groups (#1962);
 *   each entry holds its fields — a page its draft and its live version, a
 *   template its layout as its draft; and each says whether it is published.
 * - **M2**: the record at the new type, without its steps, is refused, and the
 *   workspace keeps what it held.
 * - **M3**: from the second form — a workspace the first step was deployed to
 *   — the deploy plans the last four steps alone, and builds the indexes the
 *   release declares over the carried entries, the readers' among them.
 * - **M4**: from the second form in a record that never listed a step — one
 *   first declared once a placement held content, as the Studio's examples
 *   declared theirs — the release lists the last four steps alone, which the
 *   deploy plans and applies.
 * - **M5**: that record under a release that lists the five steps is
 *   refused: it has applied none, so the deploy would start at the first,
 *   which takes a form the record never held; the workspace keeps what it
 *   held.
 * - **M6**: from the third form — a workspace the first two steps were
 *   deployed to — the deploy plans the last three steps alone: a page with a
 *   published version is published, a page with none and a template are not.
 * - **M7**: from the third form in a record that listed the second step alone
 *   — as the Studio's examples declared theirs — the release lists the last
 *   four, and the deploy plans the last three alone.
 * - **M8**: from the fourth form — a workspace whose record listed the second
 *   and third steps — the deploy plans the last two steps alone.
 *
 * What a later release that changes an entry's form owes — a step of its own —
 * is refused where the record is declared, with no deploy, as a record that
 * lists the first step alone is: e3-ui's `test/studio/migrations.spec.ts`
 * holds both.
 *
 * Each test deploys to a local repository of its own, on a runner held to this
 * checkout's build (`testing/record-deploy.ts`).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import e3 from '@elaraai/e3';
import {
    DictType, Expr, SortedMap, SortedSet, StringType, compareFor, equalFor, isValueOf, none, some, variant,
    type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { Studio } from '@elaraai/e3-ui';
import { StudioEntryV2Type, StudioEntryV3Type } from '@elaraai/e3-ui/internal';
import { assertRefused, assertRefusedWithoutStep, recordDeploy } from './testing/record-deploy.js';

const enabled = process.env['E3_UI_INTEGRATION'] === '1';

type Key = ValueTypeOf<typeof Studio.Types.Key>;
type Pages = ValueTypeOf<typeof Studio.Types.Pages>;
type EntryV2 = ValueTypeOf<typeof StudioEntryV2Type>;
type EntryV3 = ValueTypeOf<typeof StudioEntryV3Type>;

function secondInput(fn: Expr<EastType>): EastType {
    const type = Expr.type(fn);
    if (type.type !== 'Function' || type.inputs.length < 2) throw new Error('expected a 2-argument migration function');
    return type.inputs[1]!;
}

/** One entry of the pages record as it was stored before a placement held content: the type the first step takes. */
const EntryBefore = secondInput(Studio.migrations.cellContent);
/** One entry as it was stored once a placement held content, before an entry held its fields: the type the second step takes. */
const EntryContent = secondInput(Studio.migrations.entryFields);
/** One entry as it was stored once it held its fields, before it said whether it is published: the type the third step takes. */
const EntryFields = secondInput(Studio.migrations.entryPublished);
/** One entry as it was stored once it said whether it is published, before its charts stored their axes: the type the fourth step takes. */
const EntryPublished = secondInput(Studio.migrations.chartAxes);
/** The pages record's type under each. */
const PagesBefore = DictType(Studio.Types.Key, EntryBefore);
const PagesContent = DictType(Studio.Types.Key, EntryContent);
const PagesFields = DictType(Studio.Types.Key, EntryFields);
const PagesPublished = DictType(Studio.Types.Key, EntryPublished);

const keys = compareFor(Studio.Types.Key);
const samePages = equalFor(Studio.Types.Pages);
const pagesPath = [variant('field', 'records'), variant('field', 'pages')];

/** Reads the migrated pages record and verifies its runtime shape against `Studio.Types.Pages`. */
async function readPages(suite: ReturnType<typeof recordDeploy>): Promise<Pages> {
    const raw = await suite.read(pagesPath);
    assert.ok(isValueOf(raw, Studio.Types.Pages), 'expected a Studio.Types.Pages Dict');
    return raw as Pages;
}

const OVERVIEW: Key = { project: 'ops', page: 'overview' };
const DETAIL: Key = { project: 'ops', page: 'detail' };
const STARTER: Key = { project: 'ops', page: 'tpl-starter' };

/** A placement's layout and title, which the steps leave as they were. */
const placed = (key: string, row: string, span: bigint, title: string | null) =>
    ({ key, row, span, height: span === 12n ? none : some(240n), align: variant(span === 12n ? 'top' : 'stretch', null), title: title === null ? none : some(title) });

/** The placements a workspace held: `[key, row, span, title, component]`. */
const HELD = {
    overview: [['c-kpi', 'r1', 12n, null, 'kpi_rail'], ['c-trend', 'r2', 8n, 'Revenue', 'revenue_trend'], ['c-bars', 'r2', 4n, null, 'breakdown_bars']],
    live: [['c-kpi', 'r1', 12n, null, 'kpi_rail'], ['c-trend', 'r2', 12n, null, 'revenue_trend']],
    detail: [['d-kpi', 'r1', 12n, null, 'kpi_rail']],
    starter: [['t-kpi', 't1', 12n, null, 'kpi_rail'], ['t-trend', 't2', 12n, 'Trend', 'revenue_trend']],
} as const;

type Held = readonly (readonly [string, string, bigint, string | null, string])[];
/** A layout's placements as they were first stored: each a component's key. */
const cellsBefore = (cells: Held) => cells.map(([key, row, span, title, component]) => ({ ...placed(key, row, span, title), component }));
/** The same placements, each its content. */
const cellsAfter = (cells: Held) => cells.map(([key, row, span, title, component]) => ({ ...placed(key, row, span, title), content: variant('component', component) }));

/** The record a workspace first held: a page published as v3 and edited since, a page never published, and a template. */
const SEED = new SortedMap<Key, unknown>([
    [OVERVIEW, variant('page', {
        draft: { title: 'Overview', cells: cellsBefore(HELD.overview) },
        live: some({ version: 3n, page: { title: 'Overview', cells: cellsBefore(HELD.live) } }),
    })],
    [DETAIL, variant('page', { draft: { title: 'Detail', cells: cellsBefore(HELD.detail) }, live: none })],
    [STARTER, variant('template', { title: 'Starter', cells: cellsBefore(HELD.starter) })],
], keys);

/** The same record once a placement held content: each layout with no starting filters. */
const SEED_CONTENT = new SortedMap<Key, unknown>([
    [OVERVIEW, variant('page', {
        draft: { title: 'Overview', cells: cellsAfter(HELD.overview), filters: [] },
        live: some({ version: 3n, page: { title: 'Overview', cells: cellsAfter(HELD.live), filters: [] } }),
    })],
    [DETAIL, variant('page', { draft: { title: 'Detail', cells: cellsAfter(HELD.detail), filters: [] }, live: none })],
    [STARTER, variant('template', { title: 'Starter', cells: cellsAfter(HELD.starter), filters: [] })],
], keys);

/** No tags, as an entry holds them. */
const noTags = () => new SortedSet<string>([], compareFor(StringType));

/** The same record once an entry held its fields: each what it is, under its key's project and its layout's title, with no tags. */
const SEED_FIELDS = new SortedMap<Key, EntryV2>([
    [OVERVIEW, {
        kind: variant('page', null), project: 'ops', title: 'Overview', tags: noTags(),
        draft: { title: 'Overview', cells: cellsAfter(HELD.overview), filters: [] },
        live: some({ version: 3n, page: { title: 'Overview', cells: cellsAfter(HELD.live), filters: [] } }),
    }],
    [DETAIL, {
        kind: variant('page', null), project: 'ops', title: 'Detail', tags: noTags(),
        draft: { title: 'Detail', cells: cellsAfter(HELD.detail), filters: [] }, live: none,
    }],
    [STARTER, {
        kind: variant('template', null), project: 'ops', title: 'Starter', tags: noTags(),
        draft: { title: 'Starter', cells: cellsAfter(HELD.starter), filters: [] }, live: none,
    }],
], keys);

/** A layout once a placement could reach down through a later row: each placement reaching none. */
const reachingNone = (page: EntryV2['draft']): EntryV3['draft'] => ({ ...page, cells: page.cells.map((cell) => ({ ...cell, through: none })) });

/**
 * The same record once an entry said whether it is published: each placement reaching through no later row, the
 * Overview, with a live version, published; the Detail and the template not.
 */
const SEED_PUBLISHED = new SortedMap<Key, EntryV3>([...SEED_FIELDS].map(([key, entry]): [Key, EntryV3] => [key, {
    ...entry,
    draft: reachingNone(entry.draft),
    live: entry.live.type === 'some' ? some({ version: entry.live.value.version, page: reachingNone(entry.live.value.page) }) : none,
    published: entry.live.type === 'some',
}]), keys);

/** A size `entry_layout` writes: a share of the room its group gives a placement, a px size, or its content's own. */
const share = (p: number) => variant('share', p);
const fixed = (px: bigint) => variant('fixed', px);
const content = variant('content', null);
type Size = ReturnType<typeof share> | ReturnType<typeof fixed> | typeof content;

/** A placement as `entry_layout` leaves it: in a group, or on the page where `parent` is null; its title as it was. */
const laid = (key: string, parent: string | null, width: Size, height: Size, title: string | null, component: string) =>
    ({ key, parent: parent === null ? none : some(parent), width, height, title: title === null ? none : some(title), content: variant('component', component) });
/** A group as `entry_layout` makes it. */
const group = (key: string, parent: string | null, direction: 'across' | 'down', height: Size) =>
    ({ key, parent: parent === null ? none : some(parent), width: share(100), height, title: none, content: variant('group', variant(direction, null)) });

/**
 * The layouts `entry_layout` lays out from {@link HELD}: the Overview's second row, of two placements stretched to 240 px,
 * an `across` group in the page's `down` group, each 240 px high; its live version and the template two lines of one
 * placement each, in the page's group; the Detail one line, in no group.
 */
const LAID = {
    overview: [
        group('page', null, 'down', share(100)),
        laid('c-kpi', 'page', share(100), content, null, 'kpi_rail'),
        group('row-r2', 'page', 'across', content),
        laid('c-trend', 'row-r2', share(800 / 12), fixed(240n), 'Revenue', 'revenue_trend'),
        laid('c-bars', 'row-r2', share(400 / 12), fixed(240n), null, 'breakdown_bars'),
    ],
    live: [
        group('page', null, 'down', share(100)),
        laid('c-kpi', 'page', share(100), content, null, 'kpi_rail'),
        laid('c-trend', 'page', share(100), content, null, 'revenue_trend'),
    ],
    detail: [laid('d-kpi', null, share(100), content, null, 'kpi_rail')],
    starter: [
        group('page', null, 'down', share(100)),
        laid('t-kpi', 'page', share(100), content, null, 'kpi_rail'),
        laid('t-trend', 'page', share(100), content, 'Trend', 'revenue_trend'),
    ],
};

/**
 * The same record, carried: each entry what it was, under its key's project and its layout's title, with no tags — the
 * Overview published, the Detail and the template not — its layouts laid out in groups.
 */
const CARRIED: Pages = Studio.value([
    {
        key: OVERVIEW,
        draft: { title: 'Overview', cells: LAID.overview, filters: [] },
        live: { version: 3n, page: { title: 'Overview', cells: LAID.live, filters: [] } },
    },
    { key: DETAIL, draft: { title: 'Detail', cells: LAID.detail, filters: [] } },
    { key: STARTER, template: { title: 'Starter', cells: LAID.starter, filters: [] } },
]);

/** The release a workspace was first on: its pages stored with a component's key in each placement. */
const before1 = () => e3.package('studio', '1.0.0', e3.record('pages', PagesBefore, {
    initial: SEED as ValueTypeOf<typeof PagesBefore>,
    mutations: (mutation) => ({ patch: mutation.patch() }),
}));

/** The release after it: its placements hold content, carried there by the first step. */
const before2 = () => e3.package('studio', '1.5.0', e3.record('pages', PagesContent, {
    initial: SEED_CONTENT as ValueTypeOf<typeof PagesContent>,
    mutations: (mutation) => ({ patch: mutation.patch() }),
    migrations: (migration) => [migration.rows('cell_content', Studio.migrations.cellContent)],
}));

/** The same release as a solution first declared its record once a placement held content: at that type, with no step. */
const before2Unlisted = () => e3.package('studio', '1.5.0', e3.record('pages', PagesContent, {
    initial: SEED_CONTENT as ValueTypeOf<typeof PagesContent>,
    mutations: (mutation) => ({ patch: mutation.patch() }),
}));

/** The release after that: its entries hold their fields, carried there by the first two steps. */
const before3 = () => e3.package('studio', '1.8.0', e3.record('pages', PagesFields, {
    initial: SEED_FIELDS as ValueTypeOf<typeof PagesFields>,
    mutations: (mutation) => ({ patch: mutation.patch() }),
    migrations: (migration) => [
        migration.rows('cell_content', Studio.migrations.cellContent),
        migration.rows('entry_fields', Studio.migrations.entryFields),
    ],
}));

/** The same release as a solution first declared its record once a placement held content: the second step alone. */
const before3EntryStep = () => e3.package('studio', '1.8.0', e3.record('pages', PagesFields, {
    initial: SEED_FIELDS as ValueTypeOf<typeof PagesFields>,
    mutations: (mutation) => ({ patch: mutation.patch() }),
    migrations: (migration) => [migration.rows('entry_fields', Studio.migrations.entryFields)],
}));

/** The release after that: its entries say whether they are published, for a record that listed the second step alone. */
const before4 = () => e3.package('studio', '1.9.0', e3.record('pages', PagesPublished, {
    initial: SEED_PUBLISHED as ValueTypeOf<typeof PagesPublished>,
    mutations: (mutation) => ({ patch: mutation.patch() }),
    migrations: (migration) => [
        migration.rows('entry_fields', Studio.migrations.entryFields),
        migration.rows('entry_published', Studio.migrations.entryPublished),
    ],
}));

/** The release whose pages are laid out in groups, for a record that never listed the first step: the last four. */
const withEntrySteps = (version: string) => e3.package('studio', version, e3.record('pages', Studio.Types.Pages, {
    initial: Studio.value([]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
    migrations: (migration) => [
        migration.rows('entry_fields', Studio.migrations.entryFields),
        migration.rows('entry_published', Studio.migrations.entryPublished),
        migration.rows('chart_axes', Studio.migrations.chartAxes),
        migration.rows('entry_layout', Studio.migrations.entryLayout),
    ],
}));

/** The release whose pages are laid out in groups, with the five steps and the indexes a page lists the entries by. */
const withSteps = (version: string) => e3.package('studio', version, e3.record('pages', Studio.Types.Pages, {
    initial: Studio.value([]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
    indexes: (index) => ({
        pages_by_kind: index.on(['kind']),
        pages_by_kind_project: index.on(['kind', 'project']),
        pages_by_kind_published: index.on(['kind', 'published']),
        pages_by_kind_tag: index.on(['kind', 'tags']),
        pages_by_kind_title: index.on(['kind', 'title']),
    }),
    migrations: (migration) => [
        migration.rows('cell_content', Studio.migrations.cellContent),
        migration.rows('entry_fields', Studio.migrations.entryFields),
        migration.rows('entry_published', Studio.migrations.entryPublished),
        migration.rows('chart_axes', Studio.migrations.chartAxes),
        migration.rows('entry_layout', Studio.migrations.entryLayout),
    ],
}));

/** The same release, its steps left out. */
const withoutSteps = () => e3.package('studio', '2.0.1', e3.record('pages', Studio.Types.Pages, {
    initial: Studio.value([]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
}));

describe('the Studio\'s pages record through a deploy, from the form whose placements held a component\'s key (E3_UI_INTEGRATION=1)', { skip: !enabled }, () => {
    // A repository a test, its workspace on the release a workspace was first on.
    const suite = recordDeploy('studio-migration', before1);

    it('M1: a deploy carries the pages a workspace held — the five steps, a commit each, every placement its component\'s content, every entry its fields and whether it is published, every layout in groups', async () => {
        const plans = await suite.deploy(withSteps('2.0.0'));
        assert.deepEqual(plans, [{ record: 'records/pages', action: variant('migrate', { steps: ['cell_content', 'entry_fields', 'entry_published', 'chart_axes', 'entry_layout'] }) }]);
        // Each step in a commit of its own, in order, then the indexes the release declares, built in one of theirs.
        assert.deepEqual((await suite.history('pages')).slice(0, 6),
            ['$reindex', '$migrate:entry_layout', '$migrate:chart_axes', '$migrate:entry_published', '$migrate:entry_fields', '$migrate:cell_content']);

        const carried = await readPages(suite);
        assert.ok(samePages(carried, CARRIED), 'every placement holds its component as content, and every entry what it is, its project, its title and no tags: a page its draft and its live version, the template its layout as its draft — the page with a live version published, the others not — each layout in groups');

        // The steps are applied once: the next deploy of the release keeps the record.
        assert.deepEqual((await suite.deploy(withSteps('2.0.2'))).map((plan) => plan.action.type), ['keep']);
        assert.ok(samePages(await readPages(suite), CARRIED));
    });

    it('M2: the record at the new type without its steps is refused, naming what changed, and the workspace keeps what it held', async () => {
        await assertRefusedWithoutStep(suite, withoutSteps(), 'pages');
    });
});

describe('the Studio\'s pages record through a deploy, from the form whose placements hold content (E3_UI_INTEGRATION=1)', { skip: !enabled }, () => {
    // A repository a test, its workspace on the release the first step was deployed with.
    const suite = recordDeploy('studio-migration-content', before2);

    it('M3: a deploy plans the last four steps alone — the first is the workspace\'s already — carries each entry to its fields and whether it is published, and builds the indexes over them', async () => {
        const plans = await suite.deploy(withSteps('2.0.0'));
        assert.deepEqual(plans, [{ record: 'records/pages', action: variant('migrate', { steps: ['entry_fields', 'entry_published', 'chart_axes', 'entry_layout'] }) }]);
        assert.deepEqual((await suite.history('pages')).slice(0, 5), ['$reindex', '$migrate:entry_layout', '$migrate:chart_axes', '$migrate:entry_published', '$migrate:entry_fields']);
        assert.ok(samePages(await readPages(suite), CARRIED), 'each entry holds what it is, its project, its title, no tags and whether it is published, its layouts in groups');

        // The indexes, each led by what an entry is, are built over the carried entries: each by its name, whether an
        // entry may stand under several of its keys, and whether the record holds it built.
        assert.deepEqual(
            await suite.indexes('pages'),
            [
                ['pages_by_kind', false, true], ['pages_by_kind_project', false, true], ['pages_by_kind_published', false, true],
                ['pages_by_kind_tag', true, true], ['pages_by_kind_title', false, true],
            ],
            'the index on a Set files an entry once under each tag it holds',
        );
    });
});

describe('the Studio\'s pages record through a deploy, from a record that never listed a step (E3_UI_INTEGRATION=1)', { skip: !enabled }, () => {
    // A repository a test, its workspace on a release that declared the record once a placement held content, with no step.
    const suite = recordDeploy('studio-migration-unlisted', before2Unlisted);

    it('M4: the release lists the last four steps alone — the record has applied none, and the first is not its own — and the deploy carries each entry to its fields and whether it is published', async () => {
        const plans = await suite.deploy(withEntrySteps('2.0.0'));
        assert.deepEqual(plans, [{ record: 'records/pages', action: variant('migrate', { steps: ['entry_fields', 'entry_published', 'chart_axes', 'entry_layout'] }) }]);
        assert.deepEqual((await suite.history('pages')).slice(0, 4), ['$migrate:entry_layout', '$migrate:chart_axes', '$migrate:entry_published', '$migrate:entry_fields']);
        assert.ok(samePages(await readPages(suite), CARRIED), 'each entry holds what it is, its project, its title, no tags and whether it is published, its layouts in groups');

        // The steps are applied once: the next deploy of the release keeps the record.
        assert.deepEqual((await suite.deploy(withEntrySteps('2.0.2'))).map((plan) => plan.action.type), ['keep']);
    });

    it('M5: a release that lists the five steps is refused — the deploy would start at the first, which takes the form from before a placement held content — and the workspace keeps what it held', async () => {
        await assertRefused(suite, withSteps('2.0.0'), 'pages', (message) => {
            assert.match(message, /its next migration, 'cell_content', takes it as /);
        });
    });
});

describe('the Studio\'s pages record through a deploy, from the form whose entries hold their fields (E3_UI_INTEGRATION=1)', { skip: !enabled }, () => {
    // A repository a test, its workspace on the release the first two steps were deployed with.
    const suite = recordDeploy('studio-migration-fields', before3);

    it('M6: a deploy plans the last three steps alone — the first two are the workspace\'s already — and each entry says whether it is published: the page with a live version is, the page with none and the template are not', async () => {
        const plans = await suite.deploy(withSteps('2.0.0'));
        assert.deepEqual(plans, [{ record: 'records/pages', action: variant('migrate', { steps: ['entry_published', 'chart_axes', 'entry_layout'] }) }]);
        assert.deepEqual((await suite.history('pages')).slice(0, 4), ['$reindex', '$migrate:entry_layout', '$migrate:chart_axes', '$migrate:entry_published']);
        const carried = await readPages(suite);
        assert.ok(samePages(carried, CARRIED), 'each entry as it was, saying whether it is published, its layouts in groups');
        assert.deepEqual([OVERVIEW, DETAIL, STARTER].map((key) => carried.get(key)?.published), [true, false, false]);

        // The steps are applied once: the next deploy of the release keeps the record.
        assert.deepEqual((await suite.deploy(withSteps('2.0.2'))).map((plan) => plan.action.type), ['keep']);
    });
});

describe('the Studio\'s pages record through a deploy, from a record that listed the second step alone (E3_UI_INTEGRATION=1)', { skip: !enabled }, () => {
    // A repository a test, its workspace on a release that declared the record once a placement held content, the second step its one step.
    const suite = recordDeploy('studio-migration-entry-step', before3EntryStep);

    it('M7: the release lists the last three steps after the one the record listed, and the deploy plans the last three alone', async () => {
        const plans = await suite.deploy(withEntrySteps('2.0.0'));
        assert.deepEqual(plans, [{ record: 'records/pages', action: variant('migrate', { steps: ['entry_published', 'chart_axes', 'entry_layout'] }) }]);
        assert.deepEqual((await suite.history('pages')).slice(0, 3), ['$migrate:entry_layout', '$migrate:chart_axes', '$migrate:entry_published']);
        assert.ok(samePages(await readPages(suite), CARRIED), 'each entry as it was, saying whether it is published, its layouts in groups');
    });
});

describe('the Studio\'s pages record through a deploy, from the form whose entries say whether they are published (E3_UI_INTEGRATION=1)', { skip: !enabled }, () => {
    // A repository a test, its workspace on a release whose record listed the second and third steps.
    const suite = recordDeploy('studio-migration-published', before4);

    it('M8: the release lists the last two steps after the two the record listed, and the deploy plans them alone, each layout laid out in groups', async () => {
        const plans = await suite.deploy(withEntrySteps('2.0.0'));
        assert.deepEqual(plans, [{ record: 'records/pages', action: variant('migrate', { steps: ['chart_axes', 'entry_layout'] }) }]);
        assert.deepEqual((await suite.history('pages')).slice(0, 2), ['$migrate:entry_layout', '$migrate:chart_axes']);
        assert.ok(samePages(await readPages(suite), CARRIED), 'each entry as it was — its placements hold no chart, so no axes to give — its layouts in groups');

        // The steps are applied once: the next deploy of the release keeps the record.
        assert.deepEqual((await suite.deploy(withEntrySteps('2.0.2'))).map((plan) => plan.action.type), ['keep']);
    });
});

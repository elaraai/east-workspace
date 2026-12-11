// The text check's two runs, over a stand-in for the API and a made-up word:
// what a sweep reads and blanks out, where a pull request fails, and that
// neither ever prints a text it read.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pull, sweep } from '../lib/text-check.mjs';

const RULES = JSON.stringify({
  patterns: [{ group: 'names', source: '(?<![A-Za-z0-9_])zorblatt(?![A-Za-z0-9_])' }],
  generic: [], genericGroup: 'none', icons: 'fa-[a-z]+', base64: '[A-Za-z0-9+/]{40,}',
});

const THEN = '2026-01-02T05:30:00Z';
const LATER = '2026-01-02T05:40:00Z';
const ISSUE = (number) => `https://api/repos/pub/repo/issues/${number}`;
const PULL = (number) => `https://api/repos/pub/repo/pulls/${number}`;
const LABELLED = [{ name: 'text-check' }];

/** What the repository holds, and what a run asked of it and did to it. */
function world(given = {}) {
  return {
    issues: [
      { number: 7, node_id: 'I_7', title: 'a title', body: 'first\nabout zorblatt\nlast', labels: [] },
      { number: 8, node_id: 'I_8', title: 'clean', body: 'nothing here', labels: [] },
      { number: 9, node_id: 'PR_9', title: 'Zorblatt again', body: 'clean', labels: [], pull_request: {} },
      { number: 10, node_id: 'PR_10', title: 'clean', body: null, labels: [], pull_request: {} },
    ],
    comments: [
      { id: 31, node_id: 'IC_31', issue_url: ISSUE(8), user: { login: 'ann' }, created_at: THEN, updated_at: THEN, body: 'see `zorblatt` here' },
      { id: 32, node_id: 'IC_32', issue_url: ISSUE(8), user: { login: 'bob' }, created_at: THEN, updated_at: THEN, body: 'fine' },
    ],
    reviewComments: [
      { id: 41, node_id: 'RC_41', pull_request_url: PULL(10), path: 'libs/thing/a.ts', user: { login: 'ann' }, created_at: THEN, updated_at: THEN, body: 'zorblatt here' },
    ],
    reviews: { 10: [{ id: 51, node_id: 'R_51', user: { login: 'cy' }, body: 'one\ntwo\nzorblatt' }, { id: 52, node_id: 'R_52', user: { login: 'cy' }, body: '' }] },
    // What each said before an edit, by node id: `edits` (each `{ deletedAt, diff }`) and earlier `titles`
    earlier: {},
    labelMade: false,
    failing: new Set(),
    // GitHub gives up (504) on a history request of more than `batch` nodes, or of more than `page` versions a node
    heavy: { batch: Infinity, page: Infinity },
    queries: [], asked: [], pages: 0, gaveUp: [], calls: [], posted: [],
    ...given,
  };
}

/** A node's history as GraphQL gives it: at most two versions a page, so that a short history has several, and fewer where fewer are asked for. */
function nodeOf(state, id, from, first) {
  const { edits = [], titles = [] } = state.earlier[id] ?? {};
  const size = Math.min(2, first);
  return {
    id,
    userContentEdits: { pageInfo: { hasNextPage: from + size < edits.length, endCursor: String(from + size) }, nodes: edits.slice(from, from + size) },
    ...(/^(I|PR)_/.test(id) ? { timelineItems: { nodes: titles.map((previousTitle) => ({ previousTitle })) } } : {}),
  };
}

/** `fetch`, answered from a {@link world}. */
function fetcherOf(state) {
  const answer = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const numbered = (comments, url) => comments.filter((comment) => (comment.issue_url ?? comment.pull_request_url) === url);
  return async (url, init) => {
    const { pathname: path, search, searchParams } = new URL(url);
    const method = init.method;
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    assert.equal(init.headers.authorization, 'Bearer token-of-the-run');
    if (state.failing.has(`${method} ${path}`)) return answer({ message: 'no' }, 500);
    if (method === 'GET') {
      state.queries.push(`${path}${search}`);
      const part = /^\/repos\/pub\/repo\/(issues|pulls)(?:\/(\d+))?(?:\/(comments|reviews))?$/.exec(path);
      if (!part) return answer({ message: 'not found' }, 404);
      const [, of, number, what] = part;
      if (of === 'issues' && number === undefined && what === undefined) {
        // `old` is an issue outside every window: the list by label gives it, and the list of everything
        if (searchParams.has('labels')) return answer(state.issues.filter((issue) => issue.labels.length > 0));
        return answer(state.issues.filter((issue) => !issue.old || !searchParams.has('since')));
      }
      if (of === 'issues' && what === undefined) return answer(state.issues.find((issue) => issue.number === Number(number)));
      if (of === 'issues') return answer(number === undefined ? state.comments : numbered([...state.comments, ...state.posted], ISSUE(number)));
      if (what === 'comments') return answer(number === undefined ? state.reviewComments : numbered(state.reviewComments, PULL(number)));
      return answer(state.reviews[number] ?? []);
    }
    if (method === 'POST' && path === '/graphql') {
      const { ids, id, after, first } = body.variables;
      if (first > state.heavy.page || (ids !== undefined && ids.length > state.heavy.batch)) {
        state.gaveUp.push(ids === undefined ? `page of ${first}` : `${ids.length} at ${first}`);
        return answer({ message: 'timed out' }, 504);
      }
      if (ids !== undefined) {
        state.asked.push(...ids);
        return answer({ data: { nodes: ids.map((one) => nodeOf(state, one, 0, first)) } });
      }
      state.pages++;
      return answer({ data: { node: nodeOf(state, id, Number(after), first) } });
    }
    state.calls.push(body === undefined ? [`${method} ${path}`] : [`${method} ${path}`, body]);
    if (method === 'POST' && path === '/repos/pub/repo/labels') {
      if (state.labelMade) return answer({ message: 'already there' }, 422);
      state.labelMade = true;
    }
    const posted = /^\/repos\/pub\/repo\/issues\/(\d+)\/comments$/.exec(path);
    if (method === 'POST' && posted) state.posted.push({ issue_url: ISSUE(posted[1]), body: body.body });
    if (method === 'DELETE' && /\/comments\/\d+$/.test(path)) return answer(null, 204);
    return answer({}, method === 'POST' ? 201 : 200);
  };
}

const ENV = { TEXT_RULES: RULES, GITHUB_TOKEN: 'token-of-the-run', TEXT_CHECK_REPO: 'pub/repo' };

/** Runs a sweep over a world; its exit code and what it logged. */
async function check(state, env = {}) {
  const lines = [];
  const code = await sweep({ ...ENV, ...env }, { fetcher: fetcherOf(state), log: (line) => lines.push(line), now: () => Date.parse('2026-01-02T06:00:00Z') });
  return { code, lines };
}

const did = (state) => state.calls.map(([call]) => call);
const LABEL_MADE = ['POST /repos/pub/repo/labels', { name: 'text-check', color: 'ededed', description: 'Blanked out by the text check: its edit history or an earlier title still holds the text' }];

test('without APPLY a sweep says what it would do, and changes nothing', async () => {
  const state = world();
  const { code, lines } = await check(state);
  assert.equal(code, 0);
  assert.deepEqual(state.calls, []);
  assert.deepEqual(lines, [
    'reading what changed since 2026-01-02T05:00:00.000Z (saying only, changing nothing)',
    'would blank out the body of issue #7',
    'would blank out the title of pull request #9',
    'would blank out review 51 of #10',
    'would blank out comment 31 on #8',
    'would blank out review comment 41 on #10',
    'would label issue #7: its history still holds the text',
    'would label pull request #9: its history still holds the text',
    'would label pull request #10: its history still holds the text',
    '5 texts to blank out; 3 histories still holding one',
  ]);
});

test('a sweep reads what changed in its window, everything with SCAN_ALL, or one issue or pull request', async () => {
  const windowed = world();
  await check(windowed, { WINDOW_MINUTES: '120' });
  const since = `since=${encodeURIComponent('2026-01-02T04:00:00.000Z')}`;
  assert.deepEqual(windowed.queries.slice(0, 4), [
    `/repos/pub/repo/issues?state=all&per_page=100&${since}`,
    '/repos/pub/repo/issues?state=all&labels=text-check&per_page=100',
    `/repos/pub/repo/issues/comments?per_page=100&${since}`,
    `/repos/pub/repo/pulls/comments?per_page=100&${since}`,
  ]);
  const whole = world();
  const all = await check(whole, { SCAN_ALL: '1' });
  assert.ok(whole.queries.every((query) => !query.includes('since=')), whole.queries.join(' '));
  assert.equal(all.lines[0], 'reading every issue and comment (saying only, changing nothing)');
  const one = world();
  const single = await check(one, { TEXT_CHECK_ISSUE: '10' });
  assert.deepEqual(one.queries, [
    '/repos/pub/repo/issues/10',
    '/repos/pub/repo/issues/10/comments?per_page=100',
    '/repos/pub/repo/pulls/10/comments?per_page=100',
    '/repos/pub/repo/pulls/10/reviews?per_page=100',
  ]);
  assert.deepEqual(one.asked, ['PR_10', 'R_51']);
  assert.deepEqual(single.lines, [
    'reading #10 (saying only, changing nothing)',
    'would blank out review 51 of #10',
    'would blank out review comment 41 on #10',
    'would label pull request #10: its history still holds the text',
    '2 texts to blank out; 1 history still holding one',
  ]);
});

test('with APPLY a title, a body and a review are edited where they stand, a comment is posted again blanked out and deleted, and what was edited is labelled', async () => {
  const state = world();
  const { code, lines } = await check(state, { APPLY: '1' });
  assert.equal(code, 0);
  assert.deepEqual(state.calls, [
    ['PATCH /repos/pub/repo/issues/7', { body: 'first\nabout [redacted]\nlast' }],
    ['PATCH /repos/pub/repo/issues/9', { title: '[redacted] again' }],
    ['PUT /repos/pub/repo/pulls/10/reviews/51', { body: 'one\ntwo\n[redacted]' }],
    ['POST /repos/pub/repo/issues/8/comments', { body: '<!-- text-check:comment:31 -->\n**@ann** wrote (posted again by the text check, with part of it blanked out):\n\nsee `[redacted]` here' }],
    ['DELETE /repos/pub/repo/issues/comments/31'],
    ['POST /repos/pub/repo/issues/10/comments', { body: '<!-- text-check:review-comment:41 -->\n**@ann** wrote on `libs/thing/a.ts` (posted again by the text check, with part of it blanked out):\n\n[redacted] here' }],
    ['DELETE /repos/pub/repo/pulls/comments/41'],
    LABEL_MADE,
    ['POST /repos/pub/repo/issues/7/labels', { labels: ['text-check'] }],
    ['POST /repos/pub/repo/issues/9/labels', { labels: ['text-check'] }],
    ['POST /repos/pub/repo/issues/10/labels', { labels: ['text-check'] }],
  ]);
  // A line of the log is a place and what was done: never a text read
  assert.ok(lines.every((line) => !/zorblatt/i.test(line)), lines.join('\n'));
  assert.deepEqual(lines, [
    'reading what changed since 2026-01-02T05:00:00.000Z',
    'blanked out the body of issue #7',
    'blanked out the title of pull request #9',
    'blanked out review 51 of #10',
    'blanked out comment 31 on #8',
    'blanked out review comment 41 on #10',
    'did label issue #7: its history still holds the text',
    'did label pull request #9: its history still holds the text',
    'did label pull request #10: its history still holds the text',
    '5 texts to blank out; 3 histories still holding one',
  ]);
});

test('what a text said before an edit is read too: a comment is posted again without it, and a label follows its history', async () => {
  const live = (diff) => ({ deletedAt: null, diff });
  const state = world({
    issues: [
      // Clean now; the version that held the term is the last of three pages of its history
      { number: 7, node_id: 'I_7', title: 'a title', body: 'clean now', labels: [] },
      // Labelled by an earlier sweep; the version that held the term has been deleted from its history since
      { number: 8, node_id: 'I_8', title: 'clean', body: 'nothing here', labels: LABELLED },
      { number: 9, node_id: 'PR_9', title: 'clean', body: 'clean', labels: [], pull_request: {} },
      { number: 10, node_id: 'PR_10', title: 'clean', body: null, labels: [], pull_request: {} },
      // Outside the window, and labelled: an earlier title, which nothing removes
      { number: 11, node_id: 'I_11', title: 'A plan', body: 'clean', labels: LABELLED, old: true },
    ],
    comments: [
      { id: 31, node_id: 'IC_31', issue_url: ISSUE(8), user: { login: 'ann' }, created_at: THEN, updated_at: LATER, body: 'see it' },
      { id: 32, node_id: 'IC_32', issue_url: ISSUE(8), user: { login: 'bob' }, created_at: THEN, updated_at: LATER, body: 'fine' },
      { id: 33, node_id: 'IC_33', issue_url: ISSUE(8), user: { login: 'bob' }, created_at: THEN, updated_at: THEN, body: 'never edited' },
    ],
    reviewComments: [],
    reviews: { 10: [{ id: 51, node_id: 'R_51', user: { login: 'cy' }, body: 'fine now' }] },
    earlier: {
      I_7: { edits: [live('clean now'), live('clean'), live('clean'), live('clean'), live('about Zorblatt')] },
      I_8: { edits: [live('nothing here'), { deletedAt: '2026-01-02T05:50:00Z', diff: null }] },
      I_11: { titles: ['The Zorblatt plan'] },
      IC_31: { edits: [live('see it'), live('see zorblatt')] },
      IC_32: { edits: [live('fine'), live('fin')] },
      R_51: { edits: [live('fine now'), live('zorblatt was here')] },
    },
  });
  const { code, lines } = await check(state, { APPLY: '1' });
  assert.equal(code, 0);
  // An issue, a pull request and a review always have their history read; a comment when it was edited
  assert.deepEqual(state.asked, ['I_7', 'I_8', 'PR_9', 'PR_10', 'I_11', 'R_51', 'IC_31', 'IC_32']);
  assert.equal(state.pages, 2);
  assert.deepEqual(state.calls, [
    ['POST /repos/pub/repo/issues/8/comments', { body: '<!-- text-check:comment:31 -->\n**@ann** wrote (posted again by the text check, without its earlier versions):\n\nsee it' }],
    ['DELETE /repos/pub/repo/issues/comments/31'],
    LABEL_MADE,
    ['POST /repos/pub/repo/issues/7/labels', { labels: ['text-check'] }],
    ['DELETE /repos/pub/repo/issues/8/labels/text-check'],
    ['POST /repos/pub/repo/issues/10/labels', { labels: ['text-check'] }],
  ]);
  assert.deepEqual(lines, [
    'reading what changed since 2026-01-02T05:00:00.000Z',
    'blanked out comment 31 on #8, for what it said before an edit',
    'did label issue #7: its history still holds the text',
    'did take the label off issue #8: its history is clear',
    'did label pull request #10: its history still holds the text',
    '1 text to blank out; 3 histories still holding one',
  ]);
});

test('a comment an earlier run posted again and could not delete is not posted twice, and a label that is there is not an error', async () => {
  const state = world({ labelMade: true, posted: [{ issue_url: ISSUE(8), body: '<!-- text-check:comment:31 -->\n**@ann** wrote (...):\n\nsee `[redacted]` here' }] });
  const { code } = await check(state, { APPLY: '1' });
  assert.equal(code, 0);
  assert.deepEqual(did(state).filter((call) => /issues\/(8\/)?comments/.test(call)), ['DELETE /repos/pub/repo/issues/comments/31']);
  assert.deepEqual(did(state).slice(-4), ['POST /repos/pub/repo/labels', 'POST /repos/pub/repo/issues/7/labels', 'POST /repos/pub/repo/issues/9/labels', 'POST /repos/pub/repo/issues/10/labels']);
});

test('a history request GitHub gives up on is asked again in halves, and one node\'s in smaller pages: every history is still read', async () => {
  const live = (diff) => ({ deletedAt: null, diff });
  const earlier = { I_8: { edits: [live('nothing here'), live('clean'), live('about zorblatt')] }, R_51: { edits: [live('fine'), live('zorblatt')] } };
  const state = world({
    issues: world().issues.map((issue) => ({ ...issue, title: 'clean', body: 'clean' })),
    comments: [], reviewComments: [], reviews: { 10: [{ id: 51, node_id: 'R_51', user: { login: 'cy' }, body: 'fine' }] },
    earlier, heavy: { batch: 2, page: 25 },
  });
  const { code, lines } = await check(state, { APPLY: '1' });
  assert.equal(code, 0);
  // Five nodes at a hundred versions each: given up on whole, in halves, and alone, until two nodes at 25 a page go through
  assert.deepEqual(state.gaveUp.slice(0, 3), ['5 at 100', '3 at 100', '2 at 100']);
  assert.deepEqual([...state.asked].sort(), ['I_7', 'I_8', 'PR_10', 'PR_9', 'R_51']);
  assert.deepEqual(did(state), ['POST /repos/pub/repo/labels', 'POST /repos/pub/repo/issues/8/labels', 'POST /repos/pub/repo/issues/10/labels']);
  assert.equal(lines.at(-1), '0 texts to blank out; 2 histories still holding one');

  // A history that cannot be read even a few versions at a time fails the run, and says so once
  const stuck = world({ comments: [], reviewComments: [], reviews: {}, heavy: { batch: Infinity, page: 0 } });
  const refused = await check(stuck, { APPLY: '1' });
  assert.equal(refused.code, 1);
  assert.ok(refused.lines.includes('could not read the edit histories: POST /graphql answered 504'));
});

test('the line that names a comment\'s author is blanked out as its text is', async () => {
  const state = world({
    issues: [{ number: 8, node_id: 'I_8', title: 'clean', body: 'nothing here', labels: [] }],
    comments: [{ id: 31, node_id: 'IC_31', issue_url: ISSUE(8), user: { login: 'zorblatt' }, created_at: THEN, updated_at: THEN, body: 'about zorblatt' }],
    reviewComments: [], reviews: {},
  });
  await check(state, { APPLY: '1' });
  assert.deepEqual(state.calls[0], ['POST /repos/pub/repo/issues/8/comments',
    { body: '<!-- text-check:comment:31 -->\n**@[redacted]** wrote (posted again by the text check, with part of it blanked out):\n\nabout [redacted]' }]);
});

test('what cannot be done fails the run, and the rest is done', async () => {
  const state = world({ failing: new Set(['DELETE /repos/pub/repo/issues/comments/31']) });
  const { code, lines } = await check(state, { APPLY: '1' });
  assert.equal(code, 1);
  assert.ok(did(state).includes('DELETE /repos/pub/repo/pulls/comments/41'));
  assert.ok(did(state).includes('POST /repos/pub/repo/issues/10/labels'));
  assert.ok(lines.includes('could not blank out comment 31 on #8: DELETE /repos/pub/repo/issues/comments/31 answered 500'));
  assert.equal(lines.at(-1), '1 thing could not be done');

  const unread = world({ failing: new Set(['POST /graphql']) });
  const without = await check(unread, { APPLY: '1' });
  assert.equal(without.code, 1);
  assert.deepEqual(without.lines.slice(-3), ['could not read the edit histories: POST /graphql answered 500', '5 texts to blank out; 0 histories still holding one', '1 thing could not be done']);
});

test('a setting that is missing or wrong stops the run before anything is read', async () => {
  const state = world();
  assert.deepEqual(await check(state, { GITHUB_TOKEN: '' }), { code: 1, lines: ['GITHUB_TOKEN is not set: nothing was read'] });
  assert.deepEqual(await check(state, { TEXT_CHECK_ISSUE: 'seven' }), { code: 1, lines: ['TEXT_CHECK_ISSUE is not a number above zero: nothing was read'] });
  assert.deepEqual(await check(state, { WINDOW_MINUTES: '0' }), { code: 1, lines: ['WINDOW_MINUTES is not a number above zero: nothing was read'] });
  assert.equal(state.queries.length, 0);
});

test('with QUIET a run says how many, never which', async () => {
  const state = world({ failing: new Set(['DELETE /repos/pub/repo/issues/comments/31']) });
  const { code, lines } = await check(state, { APPLY: '1', QUIET: '1' });
  assert.equal(code, 1);
  assert.deepEqual(lines, ['reading what changed since 2026-01-02T05:00:00.000Z', '5 texts to blank out; 3 histories still holding one', '1 thing could not be done']);
});

/** A pull request, as the API gives it, with one commit and its files. */
function pullWorld(given = {}) {
  return {
    pull: { title: 'a clean title', body: 'a clean body' },
    commits: [{ sha: 'a'.repeat(40), commit: { message: 'fix: clean' } }],
    commitFiles: { ['a'.repeat(40)]: [{ filename: 'libs/thing/src/a.ts', status: 'modified' }] },
    files: [{ filename: 'libs/thing/src/a.ts', status: 'modified', patch: '@@ -1 +1 @@\n-old\n+new' }],
    ...given,
  };
}

/** Checks a pull request over a {@link pullWorld}; the exit code and what was said. */
async function checkPull(state, env = {}) {
  const lines = [];
  const answer = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetcher = async (url, init) => {
    const { pathname: path } = new URL(url);
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.authorization, 'Bearer token-of-the-job');
    if (path === '/repos/pub/repo/pulls/12') return answer(state.pull);
    if (path === '/repos/pub/repo/pulls/12/commits') return answer(state.commits);
    if (path === '/repos/pub/repo/pulls/12/files') return answer(state.files);
    const commit = /^\/repos\/pub\/repo\/commits\/([0-9a-f]{40})$/.exec(path);
    if (commit) return answer({ files: state.commitFiles[commit[1]] ?? [] });
    return new Response('{}', { status: 404 });
  };
  const code = await pull({ TEXT_RULES: RULES, GITHUB_TOKEN: 'token-of-the-job', TEXT_CHECK_REPO: 'pub/repo', ...env }, 12, { fetcher, log: (line) => lines.push(line) });
  return { code, lines };
}

test('a pull request that meets no rule passes, and nothing is said', async () => {
  assert.deepEqual(await checkPull(pullWorld()), { code: 0, lines: [] });
});

test('a pull request fails on each place it meets the list, named without the term', async () => {
  const sha = 'b'.repeat(40);
  const { code, lines } = await checkPull(pullWorld({
    pull: { title: 'About Zorblatt', body: 'x\nzorblatt' },
    commits: [{ sha, commit: { message: 'feat: for zorblatt' } }],
    commitFiles: {},
    files: [
      { filename: 'libs/zorblatt/a.ts', status: 'added', patch: '@@ -0,0 +1 @@\n+const zorblatt = 1;' },
      { filename: 'libs/thing/b.ts', status: 'modified', patch: '@@ -1 +1 @@\n-zorblatt\n+now zorblatt too' },
      { filename: 'libs/thing/c.ts', status: 'modified', patch: '@@ -1 +1 @@\n-zorblatt\n+gone' },
      { filename: 'libs/thing/d.bin', status: 'added' },
    ],
  }));
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    '::warning::libs/thing/d.bin: GitHub gives no diff for it (binary or too large), so its lines were not read',
    "::error::the text check found: the pull request's title; the pull request's body; the message of commit bbbbbbbbb; "
      + 'the path of changed file 1; the lines changed file 1 adds; the lines libs/thing/b.ts adds',
  ]);
});

test('a design document fails a pull request: one among its files, and one a commit added that a later commit took out', async () => {
  const first = 'c'.repeat(40);
  const { code, lines } = await checkPull(pullWorld({
    commits: [{ sha: first, commit: { message: 'docs: notes' } }, { sha: 'd'.repeat(40), commit: { message: 'docs: fewer notes' } }],
    commitFiles: {
      [first]: [{ filename: 'libs/thing/design/cache.md', status: 'added' }],
      ['d'.repeat(40)]: [{ filename: 'libs/thing/design/cache.md', status: 'removed' }],
    },
    files: [{ filename: 'libs/thing/docs/proposals/Queue.html', status: 'added', patch: '@@ -0,0 +1 @@\n+<p>queue</p>' }],
  }));
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    '::error::the text check found: a design document, which is kept outside this repository: libs/thing/design/cache.md (commit ccccccccc); '
      + 'a design document, which is kept outside this repository: libs/thing/docs/proposals/Queue.html',
  ]);
});

test('without the list the design documents\' rule is checked alone, and it is said', async () => {
  const { code, lines } = await checkPull(pullWorld({ pull: { title: 'zorblatt', body: '' } }), { TEXT_RULES: '' });
  assert.equal(code, 0);
  assert.deepEqual(lines, ["::notice::TEXT_RULES is not set: only the design documents' rule was checked"]);
});

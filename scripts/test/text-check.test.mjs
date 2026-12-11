// The check's run, over a stand-in for the API and a made-up word: what it
// reads, what it does about each find, and that it never prints a text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pull, sweep } from '../lib/text-check.mjs';

const RULES = JSON.stringify({
  patterns: [{ group: 'names', source: '(?<![A-Za-z0-9_])zorblatt(?![A-Za-z0-9_])' }],
  generic: [], genericGroup: 'none', icons: 'fa-[a-z]+', base64: '[A-Za-z0-9+/]{40,}',
});

/** What the two repositories hold, and what a run did to them. */
function world(given = {}) {
  return {
    issues: [
      { number: 7, node_id: 'I_7', html_url: 'https://h/pub/repo/issues/7', title: 'a title', body: 'first\nabout zorblatt\nlast' },
      { number: 8, node_id: 'I_8', html_url: 'https://h/pub/repo/issues/8', title: 'clean', body: 'nothing here' },
      { number: 9, node_id: 'PR_9', html_url: 'https://h/pub/repo/pull/9', title: 'Zorblatt again', body: 'clean', pull_request: {} },
      { number: 10, node_id: 'PR_10', html_url: 'https://h/pub/repo/pull/10', title: 'clean', body: null, pull_request: {} },
    ],
    comments: [
      { id: 31, issue_url: 'https://api/repos/pub/repo/issues/8', html_url: 'https://h/c31', user: { login: 'ann' }, created_at: '2026-01-02T03:04:05Z', body: 'see ``zorblatt``' },
      { id: 32, issue_url: 'https://api/repos/pub/repo/issues/8', html_url: 'https://h/c32', user: { login: 'bob' }, created_at: '2026-01-02T03:04:06Z', body: 'fine' },
    ],
    reviewComments: [
      { id: 41, pull_request_url: 'https://api/repos/pub/repo/pulls/10', html_url: 'https://h/r41', user: { login: 'ann' }, created_at: '2026-01-02T03:04:07Z', body: 'zorblatt here' },
    ],
    reviews: { 10: [{ id: 51, html_url: 'https://h/v51', user: { login: 'cy' }, body: 'one\ntwo\nzorblatt' }, { id: 52, html_url: 'https://h/v52', user: { login: 'cy' }, body: '' }] },
    privateIssues: [],
    failing: new Set(),
    moved: [], opened: [], notes: [], reopened: [], deleted: [], queries: [],
    ...given,
  };
}

/** `fetch`, answered from a {@link world}. */
function fetcherOf(state) {
  const answer = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  return async (url, init) => {
    const { pathname: path, search } = new URL(url);
    const method = init.method;
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    assert.equal(init.headers.authorization, 'Bearer token-of-the-run');
    if (state.failing.has(`${method} ${path}`)) return answer({ message: 'no' }, 500);
    if (method === 'GET') state.queries.push(`${path}${search}`);
    if (method === 'GET' && path === '/repos/pub/repo/issues') return answer(state.issues);
    if (method === 'GET' && path === '/repos/pub/repo/issues/comments') return answer(state.comments);
    if (method === 'GET' && path === '/repos/pub/repo/pulls/comments') return answer(state.reviewComments);
    const reviews = /^\/repos\/pub\/repo\/pulls\/(\d+)\/reviews$/.exec(path);
    if (method === 'GET' && reviews) return answer(state.reviews[reviews[1]] ?? []);
    if (method === 'GET' && path === '/repos/priv/repo') return answer({ node_id: 'R_priv' });
    if (method === 'GET' && path === '/repos/priv/repo/issues') return answer(state.privateIssues);
    if (method === 'POST' && path === '/graphql') {
      state.moved.push(body.variables);
      return answer({ data: { transferIssue: { issue: { number: 900 + state.moved.length } } } });
    }
    if (method === 'POST' && path === '/repos/priv/repo/issues') {
      const issue = { number: 500 + state.opened.length, state: 'open', ...body };
      state.opened.push(issue);
      return answer(issue, 201);
    }
    if (method === 'POST' && /^\/repos\/priv\/repo\/issues\/\d+\/(comments|labels)$/.test(path)) {
      state.notes.push({ path, body });
      return answer({}, 201);
    }
    if (method === 'PATCH' && /^\/repos\/priv\/repo\/issues\/\d+$/.test(path)) {
      state.reopened.push({ path, body });
      return answer({});
    }
    if (method === 'DELETE') {
      state.deleted.push(path);
      return answer(null, 204);
    }
    return answer({ message: 'not found' }, 404);
  };
}

const ENV = { TEXT_RULES: RULES, TEXT_CHECK_TOKEN: 'token-of-the-run', TEXT_CHECK_REPO: 'pub/repo', TEXT_CHECK_HOME: 'priv/repo' };

/** Runs the check over a world; its exit code and what it logged. */
async function check(state, env = {}) {
  const lines = [];
  const code = await sweep({ ...ENV, ...env }, { fetcher: fetcherOf(state), log: (line) => lines.push(line), now: () => Date.parse('2026-01-02T06:00:00Z') });
  return { code, lines };
}

const changed = (state) => state.moved.length + state.opened.length + state.notes.length + state.reopened.length + state.deleted.length;

test('without APPLY it says what it would do, and changes nothing', async () => {
  const state = world();
  const { code, lines } = await check(state);
  assert.equal(code, 0);
  assert.equal(changed(state), 0);
  assert.deepEqual(lines, [
    'reading what changed since 2026-01-02T05:00:00.000Z (saying only, changing nothing)',
    '5 texts met the rules',
    'would move issue #7 (line 2 of its body)',
    'would report the pull request of #9 (its title)',
    'would copy the comment 31 on #8 and delete it (line 1)',
    'would copy the review comment 41 on #10 and delete it (line 1)',
    'would report the review by @cy of #10 (line 3)',
  ]);
});

test('it reads what changed in its window, or everything with SCAN_ALL', async () => {
  const windowed = world();
  await check(windowed, { WINDOW_MINUTES: '120' });
  assert.ok(windowed.queries.slice(0, 3).every((query) => query.includes(`since=${encodeURIComponent('2026-01-02T04:00:00.000Z')}`)), windowed.queries.join(' '));
  const whole = world();
  const { lines } = await check(whole, { SCAN_ALL: '1' });
  assert.ok(whole.queries.every((query) => !query.includes('since=')), whole.queries.join(' '));
  assert.match(lines[0], /reading every issue and comment/);
});

test('with APPLY an issue is moved here, a comment copied here and deleted there, and what cannot be moved is reported', async () => {
  const state = world();
  const { code, lines } = await check(state, { APPLY: '1' });
  assert.equal(code, 0);
  assert.deepEqual(state.moved, [{ issue: 'I_7', to: 'R_priv' }]);
  assert.deepEqual(state.notes, [
    { path: '/repos/priv/repo/issues/901/comments', body: { body: 'Moved here from pub/repo#7 by the text check: line 2 of its body holds a listed term.' } },
    { path: '/repos/priv/repo/issues/901/labels', body: { labels: ['text-check'] } },
  ]);
  assert.deepEqual(state.deleted, ['/repos/pub/repo/issues/comments/31', '/repos/pub/repo/pulls/comments/41']);
  assert.deepEqual(state.opened.map((issue) => issue.title), [
    'Text to edit in pub/repo#9',
    'A comment removed from pub/repo#8',
    'A review comment removed from pub/repo#10',
    'Text to edit in pub/repo#10',
  ]);
  assert.ok(state.opened.every((issue) => issue.labels.includes('text-check')));
  // The copy holds the comment whole, in a fence its own backticks cannot close
  assert.match(state.opened[1].body, /^<!-- text-check:comment:31 -->\n/);
  assert.match(state.opened[1].body, /by @ann on pub\/repo#8 \(https:\/\/h\/c31, written 2026-01-02T03:04:05Z\): line 1 of it holds a listed term/);
  assert.ok(state.opened[1].body.includes('```text\nsee ``zorblatt``\n```'), state.opened[1].body);
  // A line of the log is a place and what was done: never a text read
  assert.ok(lines.every((line) => !/zorblatt/i.test(line)), lines.join('\n'));
  assert.deepEqual(lines.slice(2), [
    'issue #7 moved, now #901 there (line 2 of its body)',
    'pull request of #9 reported in #500 there (its title)',
    'comment 31 on #8 deleted, its copy in #501 there (line 1)',
    'review comment 41 on #10 deleted, its copy in #502 there (line 1)',
    'review by @cy of #10 reported in #503 there (line 3)',
  ]);
});

test('a comment copied by an earlier run is not copied again, and a report is opened once', async () => {
  const state = world({
    privateIssues: [
      { number: 60, state: 'open', body: '<!-- text-check:comment:31 -->\nthe copy' },
      { number: 61, state: 'open', body: '<!-- text-check:pull:9 -->\nthe report' },
      { number: 62, state: 'closed', body: '<!-- text-check:review:51 -->\nthe report' },
    ],
  });
  const { code, lines } = await check(state, { APPLY: '1' });
  assert.equal(code, 0);
  assert.deepEqual(state.opened.map((issue) => issue.title), ['A review comment removed from pub/repo#10']);
  assert.deepEqual(state.deleted, ['/repos/pub/repo/issues/comments/31', '/repos/pub/repo/pulls/comments/41']);
  assert.deepEqual(state.reopened, [{ path: '/repos/priv/repo/issues/62', body: { state: 'open' } }]);
  assert.ok(lines.includes('comment 31 on #8 deleted, its copy in #60 there (line 1)'));
  assert.ok(lines.includes('pull request of #9 still holds a term: #61 there is open'));
  assert.ok(lines.includes('review by @cy of #10 still holds a term: #62 there opened again'));
});

test('a find that cannot be dealt with fails the run, and the others are dealt with', async () => {
  const state = world({ failing: new Set(['DELETE /repos/pub/repo/issues/comments/31']) });
  const { code, lines } = await check(state, { APPLY: '1' });
  assert.equal(code, 1);
  assert.deepEqual(state.deleted, ['/repos/pub/repo/pulls/comments/41']);
  assert.equal(state.moved.length, 1);
  assert.ok(lines.includes('could not deal with the comment of #8: DELETE /repos/pub/repo/issues/comments/31 answered 500'));
  assert.equal(lines.at(-1), '1 could not be dealt with');
});

test('a setting that is missing stops the run before anything is read', async () => {
  const state = world();
  const { code, lines } = await check(state, { TEXT_CHECK_TOKEN: '' });
  assert.equal(code, 1);
  assert.deepEqual(lines, ['TEXT_CHECK_TOKEN is not set: nothing was read']);
  assert.equal(state.queries.length, 0);
});

test('with QUIET a run says how many, never which', async () => {
  const state = world({ failing: new Set(['DELETE /repos/pub/repo/issues/comments/31']) });
  const { code, lines } = await check(state, { APPLY: '1', QUIET: '1' });
  assert.equal(code, 1);
  assert.equal(state.moved.length, 1);
  assert.deepEqual(lines, ['reading what changed since 2026-01-02T05:00:00.000Z', '5 texts met the rules', '1 could not be dealt with']);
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

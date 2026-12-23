// The text check: what this repository's pull requests, issues and comments
// say, held to the rules of ./text-rules.mjs. scripts/text-check.mjs runs it.
//
// A pull request is checked where everyone sees the answer: `checkPull` gives
// the places a pull request meets the rules — its title, its body, a commit's
// message, a changed file's path or the lines it adds, a design document a
// commit adds — and the check fails on any. It names the place, never the
// term.
//
// An issue or a comment cannot be refused before it is written, so `sweep`
// blanks out what it finds instead:
//
// - a comment, on an issue, a pull request or a pull request's diff, is posted
//   again with the term blanked out, under its author's name, and the one that
//   held it is deleted: nothing of it is left, its earlier versions included;
// - the title and body of an issue or a pull request, and a review's summary,
//   are edited where they stand. GitHub keeps what they said before an edit,
//   and gives no way to delete that from outside its pages, so the sweep reads
//   those histories too and puts a label on the issue or pull request while
//   one still holds a term. A maintainer clears it from the description's
//   "edited" menu (Delete revision from history), and the label goes with the
//   next sweep. An earlier title stays in the page's timeline, which nothing
//   but deleting the issue removes: its label stays.
//
// A sweep reads the histories of everything it reads, so a term its author
// took out by an edit is found as well.

import { hits, isDesignDocument, loadRules, redact } from './text-rules.mjs';

/** What a comment the check posted again starts with: the comment it stands for. */
const MARK = (key) => `<!-- text-check:${key} -->`;

/** The label an issue or a pull request carries while its history still holds what was blanked out. */
const LABEL = { name: 'text-check', color: 'ededed', description: 'Blanked out by the text check: its edit history or an earlier title still holds the text' };

/** The number at the end of an API URL of an issue or pull request. */
const numberOf = (url) => Number(/\/(\d+)$/.exec(url ?? '')?.[1]);

/**
 * A GitHub API client over `fetch`.
 *
 * @param {string} token - The token every request carries
 * @param {typeof fetch} [fetcher] - `fetch`, or a stand-in for it
 * @returns The client: `rest` for one request, `all` for every page of a list, `graphql` for one GraphQL request
 */
export function client(token, fetcher = fetch) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'text-check' };
  async function send(method, url, body) {
    const response = await fetcher(url, { method, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) throw Object.assign(new Error(`${method} ${new URL(url).pathname} answered ${response.status}`), { status: response.status });
    return response;
  }
  return {
    async rest(method, path, body) {
      const response = await send(method, `https://api.github.com${path}`, body);
      return response.status === 204 ? null : response.json();
    },
    async all(path) {
      const items = [];
      let url = `https://api.github.com${path}`;
      while (url) {
        const response = await send('GET', url);
        items.push(...await response.json());
        url = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
      }
      return items;
    },
    async graphql(query, variables) {
      const response = await send('POST', 'https://api.github.com/graphql', { query, variables });
      const answer = await response.json();
      if (answer.errors?.length) throw new Error(`GraphQL refused: ${answer.errors.map((error) => error.type ?? 'error').join(', ')}`);
      return answer.data;
    },
  };
}

/**
 * Where a pull request meets the rules.
 *
 * @param api - A {@link client}
 * @param rules - The list's rules, or null when there is no list: the design documents' rule is checked alone
 * @param {{ repo: string, number: number }} pull - The pull request
 * @returns {Promise<{ places: string[], warnings: string[] }>} Each place, and what could not be read
 */
export async function checkPull(api, rules, { repo, number }) {
  const places = new Set();
  const warnings = [];
  const meets = (text) => rules !== null && hits(rules, text).length > 0;
  const pull = await api.rest('GET', `/repos/${repo}/pulls/${number}`);
  if (meets(pull.title)) places.add("the pull request's title");
  if (meets(pull.body)) places.add("the pull request's body");
  const commits = await api.all(`/repos/${repo}/pulls/${number}/commits?per_page=100`);
  for (const commit of commits) {
    const short = commit.sha.slice(0, 9);
    if (meets(commit.commit.message)) places.add(`the message of commit ${short}`);
    // What a commit adds is read commit by commit: a document added by one and
    // taken out by a later one is still in the history a merge brings.
    const whole = await api.rest('GET', `/repos/${repo}/commits/${commit.sha}`);
    for (const file of whole.files ?? []) {
      if (file.status !== 'removed' && isDesignDocument(file.filename)) places.add(`a design document, which is kept outside this repository: ${file.filename} (commit ${short})`);
    }
  }
  const files = await api.all(`/repos/${repo}/pulls/${number}/files?per_page=100`);
  for (const [index, file] of files.entries()) {
    const named = meets(file.filename);
    if (named) places.add(`the path of changed file ${index + 1}`);
    if (file.status !== 'removed' && isDesignDocument(file.filename)) places.add(`a design document, which is kept outside this repository: ${file.filename}`);
    const added = (file.patch ?? '').split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).join('\n');
    if (meets(added)) places.add(named ? `the lines changed file ${index + 1} adds` : `the lines ${file.filename} adds`);
    if (!file.patch && file.status !== 'removed') {
      warnings.push(`${named ? `changed file ${index + 1}` : file.filename}: GitHub gives no diff for it (binary or too large), so its lines were not read`);
    }
  }
  return { places: [...places], warnings };
}

const HISTORY = `query($ids: [ID!]!, $first: Int!) { nodes(ids: $ids) { id
  ... on Comment { userContentEdits(first: $first) { pageInfo { hasNextPage endCursor } nodes { deletedAt diff } } }
  ... on Issue { timelineItems(itemTypes: [RENAMED_TITLE_EVENT], first: 100) { nodes { ... on RenamedTitleEvent { previousTitle } } } }
  ... on PullRequest { timelineItems(itemTypes: [RENAMED_TITLE_EVENT], first: 100) { nodes { ... on RenamedTitleEvent { previousTitle } } } }
} }`;
const MORE = `query($id: ID!, $after: String!, $first: Int!) { node(id: $id) {
  ... on Comment { userContentEdits(first: $first, after: $after) { pageInfo { hasNextPage endCursor } nodes { deletedAt diff } } }
} }`;

/** How many are asked of at once, and how many versions a page of one's history holds. */
const HISTORY_BATCH = 50;
const HISTORY_PAGE = 100;
/** The fewest versions a page is cut to before a history that still cannot be read is a failure. */
const HISTORY_PAGE_FLOOR = 5;

/** Whether GitHub gave up on a request it found too heavy to answer in time: asked again in smaller parts. */
const tooHeavy = (error) => error?.status === 502 || error?.status === 504;

/**
 * What each of some issues, pull requests, comments and reviews said before
 * it was edited: every version of its text that has not been deleted from its
 * history, and for an issue or a pull request its earlier titles.
 *
 * A description edited many times is long many times over, and GitHub gives
 * up on a request that asks too much of it (502, 504). A batch it gives up on
 * is asked again as two halves, down to one; one it gives up on alone is read
 * in smaller pages. Only a history that cannot be read a few versions at a
 * time fails.
 *
 * @param api - A {@link client}
 * @param {string[]} ids - Their node ids
 * @returns {Promise<Map<string, string[]>>} The earlier texts, by node id
 */
async function histories(api, ids) {
  const earlier = new Map();
  /** The page of one's history after a cursor, in pages cut smaller while GitHub gives up on them. */
  const next = async (id, after, first) => {
    try {
      return { page: (await api.graphql(MORE, { id, after, first })).node?.userContentEdits, first };
    } catch (error) {
      if (!tooHeavy(error) || first <= HISTORY_PAGE_FLOOR) throw error;
      return next(id, after, Math.max(HISTORY_PAGE_FLOOR, Math.floor(first / 4)));
    }
  };
  const read = async (batch, first) => {
    let data;
    try {
      data = await api.graphql(HISTORY, { ids: batch, first });
    } catch (error) {
      if (!tooHeavy(error)) throw error;
      if (batch.length > 1) {
        const half = Math.ceil(batch.length / 2);
        await read(batch.slice(0, half), first);
        await read(batch.slice(half), first);
        return;
      }
      if (first <= HISTORY_PAGE_FLOOR) throw error;
      await read(batch, Math.max(HISTORY_PAGE_FLOOR, Math.floor(first / 4)));
      return;
    }
    for (const node of data.nodes ?? []) {
      if (!node) continue;
      const texts = [];
      let page = node.userContentEdits;
      let size = first;
      while (page) {
        for (const edit of page.nodes ?? []) if (edit.deletedAt === null && edit.diff) texts.push(edit.diff);
        if (!page.pageInfo?.hasNextPage) break;
        ({ page, first: size } = await next(node.id, page.pageInfo.endCursor, size));
      }
      for (const renamed of node.timelineItems?.nodes ?? []) if (renamed?.previousTitle) texts.push(renamed.previousTitle);
      earlier.set(node.id, texts);
    }
  };
  for (let at = 0; at < ids.length; at += HISTORY_BATCH) await read(ids.slice(at, at + HISTORY_BATCH), HISTORY_PAGE);
  return earlier;
}

/**
 * One sweep of the repository's issues and comments: what meets the rules is
 * blanked out, and an issue or a pull request whose history still holds it is
 * labelled.
 *
 * @param api - A {@link client}
 * @param rules - The list's rules
 * @param {{ repo: string, since?: string, only?: number, apply: boolean, log: (line: string) => void }} options - The
 *   repository; how far back to read (everything when undefined), or the one issue or pull request to read; whether
 *   to change anything; and where a line of what was done goes
 * @returns {Promise<{ found: number, left: number, failed: number }>} How many texts were blanked out, how many
 *   issues and pull requests have a history that still holds one, and how many things could not be done
 */
export async function blankOut(api, rules, { repo, since, only, apply, log }) {
  const base = `/repos/${repo}`;
  const query = since === undefined ? '' : `&since=${encodeURIComponent(since)}`;
  const meets = (text) => hits(rules, text).length > 0;
  const kind = (item) => (item.pull_request === undefined ? 'issue' : 'pull request');
  const counts = { found: 0, left: 0, failed: 0 };
  /** Blanks one thing out, or says it would; a failure is counted and the sweep goes on. */
  async function act(what, change) {
    counts.found++;
    if (!apply) return log(`would blank out ${what}`);
    try {
      await change();
      log(`blanked out ${what}`);
    } catch (error) {
      counts.failed++;
      log(`could not blank out ${what}: ${error.message}`);
    }
  }

  // What is read: one issue or pull request, or what changed since a time and what is still labelled
  let items;
  let comments;
  let reviewComments;
  if (only !== undefined) {
    items = [await api.rest('GET', `${base}/issues/${only}`)];
    comments = await api.all(`${base}/issues/${only}/comments?per_page=100`);
    reviewComments = items[0].pull_request === undefined ? [] : await api.all(`${base}/pulls/${only}/comments?per_page=100`);
  } else {
    items = await api.all(`${base}/issues?state=all&per_page=100${query}`);
    const read = new Set(items.map((item) => item.number));
    for (const item of await api.all(`${base}/issues?state=all&labels=${LABEL.name}&per_page=100`)) if (!read.has(item.number)) items.push(item);
    comments = await api.all(`${base}/issues/comments?per_page=100${query}`);
    reviewComments = await api.all(`${base}/pulls/comments?per_page=100${query}`);
  }
  const reviews = [];
  for (const item of items) {
    if (item.pull_request === undefined) continue;
    for (const review of await api.all(`${base}/pulls/${item.number}/reviews?per_page=100`)) if (review.body) reviews.push({ ...review, number: item.number });
  }
  const written = [
    ...comments.map((comment) => ({ comment, number: numberOf(comment.issue_url), what: 'comment', path: `${base}/issues/comments/${comment.id}` })),
    ...reviewComments.map((comment) => ({ comment, number: numberOf(comment.pull_request_url), what: 'review comment', path: `${base}/pulls/comments/${comment.id}` })),
  ];

  /** Posts a comment again, blanked out, under its author's name, and deletes the one it stands for. */
  async function again({ comment, number, what, path }) {
    const mark = MARK(`${what.replace(' ', '-')}:${comment.id}`);
    // A run that posted it again and could not delete it has left its mark: it is not posted twice
    const posted = (await api.all(`${base}/issues/${number}/comments?per_page=100`)).some((other) => (other.body ?? '').includes(mark));
    if (!posted) {
      const text = redact(rules, comment.body);
      const where = what === 'review comment' ? ` on \`${comment.path}\`` : '';
      const how = text.count > 0 ? 'with part of it blanked out' : 'without its earlier versions';
      // The line that names the author and the file is blanked out as the text is: what is posted meets no rule
      const head = redact(rules, `**@${comment.user?.login ?? 'unknown'}** wrote${where} (posted again by the text check, ${how}):`).text;
      await api.rest('POST', `${base}/issues/${number}/comments`, { body: `${mark}\n${head}\n\n${text.text}` });
    }
    await api.rest('DELETE', path);
  }

  // Titles and bodies, and reviews' summaries: edited where they stand
  const edited = new Set();
  for (const item of items) {
    const change = {};
    if (meets(item.title)) change.title = redact(rules, item.title).text;
    if (meets(item.body)) change.body = redact(rules, item.body).text;
    const parts = Object.keys(change);
    if (parts.length === 0) continue;
    edited.add(item.number);
    await act(`the ${parts.join(' and ')} of ${kind(item)} #${item.number}`, () => api.rest('PATCH', `${base}/issues/${item.number}`, change));
  }
  for (const review of reviews) {
    if (!meets(review.body)) continue;
    edited.add(review.number);
    await act(`review ${review.id} of #${review.number}`, () => api.rest('PUT', `${base}/pulls/${review.number}/reviews/${review.id}`, { body: redact(rules, review.body).text }));
  }

  // Comments: posted again blanked out, and deleted
  const handled = new Set();
  for (const one of written) {
    if (!meets(one.comment.body)) continue;
    handled.add(one.comment.node_id);
    await act(`${one.what} ${one.comment.id} on #${one.number}`, () => again(one));
  }

  // What each said before an edit. A comment that was edited is read; an issue, a pull request and a review always
  const changed = written.filter((one) => !handled.has(one.comment.node_id) && one.comment.updated_at !== one.comment.created_at);
  let earlier;
  try {
    earlier = await histories(api, [...items, ...reviews, ...changed.map((one) => one.comment)].map((node) => node.node_id));
  } catch (error) {
    counts.failed++;
    log(`could not read the edit histories: ${error.message}`);
    return counts;
  }
  const held = (node) => (earlier.get(node.node_id) ?? []).some(meets);
  for (const one of changed) {
    if (held(one.comment)) await act(`${one.what} ${one.comment.id} on #${one.number}, for what it said before an edit`, () => again(one));
  }

  // The label: on while a history still holds a term, off once none does
  for (const review of reviews) if (held(review)) edited.add(review.number);
  let made = false;
  for (const item of items) {
    const left = edited.has(item.number) || held(item);
    const labelled = (item.labels ?? []).some((label) => label.name === LABEL.name);
    if (left) counts.left++;
    if (left === labelled) continue;
    const what = left ? `label ${kind(item)} #${item.number}: its history still holds the text` : `take the label off ${kind(item)} #${item.number}: its history is clear`;
    if (!apply) {
      log(`would ${what}`);
      continue;
    }
    try {
      if (left && !made) {
        // The label is made with its description the first time; 422 says it is there already
        await api.rest('POST', `${base}/labels`, LABEL).catch((error) => (error.status === 422 ? null : Promise.reject(error)));
        made = true;
      }
      if (left) await api.rest('POST', `${base}/issues/${item.number}/labels`, { labels: [LABEL.name] });
      else await api.rest('DELETE', `${base}/issues/${item.number}/labels/${LABEL.name}`);
      log(`did ${what}`);
    } catch (error) {
      counts.failed++;
      log(`could not ${what} (${error.message})`);
    }
  }
  return counts;
}

/**
 * One sweep, as a run.
 *
 * Settings, from the environment: `TEXT_RULES` (the list), `GITHUB_TOKEN` (a
 * token that may write this repository's issues and pull requests),
 * `TEXT_CHECK_REPO` (owner/name of this repository), `TEXT_CHECK_ISSUE` (the
 * one issue or pull request to read; without it, what changed in the last
 * `WINDOW_MINUTES`, 60 unless given, or everything with `SCAN_ALL=1`),
 * `APPLY=1` (blank out; otherwise only say), `QUIET=1` (say how many, never
 * which).
 *
 * @param {NodeJS.ProcessEnv} env - The settings
 * @param {{ fetcher?: typeof fetch, log?: (line: string) => void, now?: () => number }} [options] - Stand-ins, for tests
 * @returns {Promise<number>} The exit code: 1 when a setting is missing or wrong, or something could not be done
 */
export async function sweep(env, { fetcher = fetch, log = console.log, now = Date.now } = {}) {
  for (const name of ['TEXT_RULES', 'GITHUB_TOKEN', 'TEXT_CHECK_REPO']) {
    if (!env[name]) {
      log(`${name} is not set: nothing was read`);
      return 1;
    }
  }
  const only = env.TEXT_CHECK_ISSUE ? Number(env.TEXT_CHECK_ISSUE) : undefined;
  const minutes = Number(env.WINDOW_MINUTES || 60);
  if ((only !== undefined && !(Number.isInteger(only) && only > 0)) || !(minutes > 0)) {
    log(`${only !== undefined && !(Number.isInteger(only) && only > 0) ? 'TEXT_CHECK_ISSUE' : 'WINDOW_MINUTES'} is not a number above zero: nothing was read`);
    return 1;
  }
  const rules = loadRules(env.TEXT_RULES);
  const since = only !== undefined || env.SCAN_ALL === '1' ? undefined : new Date(now() - minutes * 60_000).toISOString();
  const apply = env.APPLY === '1';
  const reading = only !== undefined ? `#${only}` : since === undefined ? 'every issue and comment' : `what changed since ${since}`;
  log(`reading ${reading}${apply ? '' : ' (saying only, changing nothing)'}`);
  const { found, left, failed } = await blankOut(client(env.GITHUB_TOKEN, fetcher), rules,
    { repo: env.TEXT_CHECK_REPO, since, only, apply, log: env.QUIET === '1' ? () => {} : log });
  log(`${found} text${found === 1 ? '' : 's'} to blank out; ${left} histor${left === 1 ? 'y' : 'ies'} still holding one`);
  if (failed > 0) log(`${failed} thing${failed === 1 ? '' : 's'} could not be done`);
  return failed === 0 ? 0 : 1;
}

/**
 * The check of one pull request, as a run that passes or fails.
 *
 * Settings, from the environment: `TEXT_RULES` (the list; without it the
 * design documents' rule is checked alone), `GITHUB_TOKEN` (a token that may
 * read the pull request), `TEXT_CHECK_REPO` (owner/name of this repository).
 *
 * @param {NodeJS.ProcessEnv} env - The settings
 * @param {number} number - The pull request
 * @param {{ fetcher?: typeof fetch, log?: (line: string) => void }} [options] - Stand-ins, for tests
 * @returns {Promise<number>} The exit code: 1 when the pull request meets a rule
 */
export async function pull(env, number, { fetcher = fetch, log = console.log } = {}) {
  for (const name of ['GITHUB_TOKEN', 'TEXT_CHECK_REPO']) {
    if (!env[name]) {
      log(`::error::${name} is not set: the pull request was not read`);
      return 1;
    }
  }
  if (!Number.isInteger(number) || number < 1) {
    log('::error::no pull request number was given');
    return 1;
  }
  const rules = env.TEXT_RULES ? loadRules(env.TEXT_RULES) : null;
  if (rules === null) log('::notice::TEXT_RULES is not set: only the design documents\' rule was checked');
  const { places, warnings } = await checkPull(client(env.GITHUB_TOKEN, fetcher), rules, { repo: env.TEXT_CHECK_REPO, number });
  for (const warning of warnings) log(`::warning::${warning}`);
  if (places.length === 0) return 0;
  log(`::error::the text check found: ${places.join('; ')}`);
  return 1;
}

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
// deals with what it finds instead, and says nothing of it here: an issue that
// meets the rules is moved to the home repository (a private one, named by a
// setting), a comment is copied into an issue there and deleted here, and a
// pull request's own text or a review's summary, which cannot be moved or
// deleted from outside, is reported in an issue there.

import { hits, isDesignDocument, loadRules } from './text-rules.mjs';

const LABEL = 'text-check';
const MARK = (key) => `<!-- text-check:${key} -->`;
const MARKED = /<!-- text-check:(\S+) -->/g;

/** The lines of a text's hits, each once, as a phrase: "line 3", "lines 3, 7 and 12". */
function linesOf(found) {
  const lines = [...new Set(found.map((hit) => hit.line))].sort((a, b) => a - b);
  if (lines.length === 1) return `line ${lines[0]}`;
  return `lines ${lines.slice(0, -1).join(', ')} and ${lines.at(-1)}`;
}

/** A fenced block holding `text` whole: its fence is longer than any run of backticks in it. */
function fenced(text) {
  const longest = Math.max(2, ...[...(text ?? '').matchAll(/`+/g)].map((run) => run[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${text ?? ''}\n${fence}`;
}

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
    if (!response.ok) throw new Error(`${method} ${new URL(url).pathname} answered ${response.status}`);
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

/**
 * What a sweep finds: each issue, comment, review comment, pull request text
 * and review summary of the repository that meets the rules.
 *
 * @param api - A {@link client}
 * @param rules - The list's rules
 * @param {{ repo: string, since: string | undefined }} options - The repository, and how far back to read
 * @returns The finds: issues to move, comments to copy and delete, texts to report
 */
export async function find(api, rules, { repo, since }) {
  const query = since === undefined ? '' : `&since=${encodeURIComponent(since)}`;
  const finds = [];
  const pulls = [];
  for (const issue of await api.all(`/repos/${repo}/issues?state=all&per_page=100${query}`)) {
    const title = hits(rules, issue.title);
    const body = hits(rules, issue.body);
    if (issue.pull_request !== undefined) pulls.push(issue.number);
    if (title.length + body.length === 0) continue;
    const where = [title.length ? 'its title' : null, body.length ? `${linesOf(body)} of its body` : null].filter(Boolean).join(' and ');
    if (issue.pull_request !== undefined) {
      finds.push({ kind: 'report', key: `pull:${issue.number}`, number: issue.number, url: issue.html_url, what: 'pull request', where });
    } else {
      finds.push({ kind: 'move', number: issue.number, nodeId: issue.node_id, url: issue.html_url, what: 'issue', where });
    }
  }
  for (const comment of await api.all(`/repos/${repo}/issues/comments?per_page=100${query}`)) {
    const found = hits(rules, comment.body);
    if (found.length === 0) continue;
    finds.push({ kind: 'remove', key: `comment:${comment.id}`, path: `/repos/${repo}/issues/comments/${comment.id}`, number: numberOf(comment.issue_url),
      url: comment.html_url, author: comment.user?.login ?? 'unknown', at: comment.created_at, body: comment.body, what: 'comment', where: linesOf(found) });
  }
  for (const comment of await api.all(`/repos/${repo}/pulls/comments?per_page=100${query}`)) {
    const found = hits(rules, comment.body);
    if (found.length === 0) continue;
    finds.push({ kind: 'remove', key: `review-comment:${comment.id}`, path: `/repos/${repo}/pulls/comments/${comment.id}`, number: numberOf(comment.pull_request_url),
      url: comment.html_url, author: comment.user?.login ?? 'unknown', at: comment.created_at, body: comment.body, what: 'review comment', where: linesOf(found) });
  }
  for (const number of pulls) {
    for (const review of await api.all(`/repos/${repo}/pulls/${number}/reviews?per_page=100`)) {
      const found = hits(rules, review.body);
      if (found.length === 0) continue;
      finds.push({ kind: 'report', key: `review:${review.id}`, number, url: review.html_url, what: `review by @${review.user?.login ?? 'unknown'}`, where: linesOf(found) });
    }
  }
  return finds;
}

/**
 * Deals with what a sweep found, or says what it would do.
 *
 * @param api - A {@link client}
 * @param finds - What {@link find} gave
 * @param {{ repo: string, home: string, apply: boolean, log: (line: string) => void }} options - The repository,
 *   the home repository, whether to change anything, and where a line of what was done goes
 * @returns {Promise<number>} How many finds could not be dealt with
 */
export async function deal(api, finds, { repo, home, apply, log }) {
  if (finds.length === 0) return 0;
  if (!apply) {
    for (const found of finds) {
      if (found.kind === 'move') log(`would move issue #${found.number} (${found.where})`);
      else if (found.kind === 'remove') log(`would copy the ${found.what} ${found.key.split(':')[1]} on #${found.number} and delete it (${found.where})`);
      else log(`would report the ${found.what} of #${found.number} (${found.where})`);
    }
    return 0;
  }
  const there = await api.rest('GET', `/repos/${home}`);
  const marked = new Map();
  for (const issue of await api.all(`/repos/${home}/issues?state=all&labels=${LABEL}&per_page=100`)) {
    for (const mark of (issue.body ?? '').matchAll(MARKED)) marked.set(mark[1], issue);
  }
  const open = (title, body) => api.rest('POST', `/repos/${home}/issues`, { title, body, labels: [LABEL] });
  let failed = 0;
  for (const found of finds) {
    try {
      if (found.kind === 'move') {
        const moved = await api.graphql(
          'mutation($issue: ID!, $to: ID!) { transferIssue(input: { issueId: $issue, repositoryId: $to, createLabelsIfMissing: true }) { issue { number } } }',
          { issue: found.nodeId, to: there.node_id });
        const number = moved.transferIssue.issue.number;
        await api.rest('POST', `/repos/${home}/issues/${number}/comments`, { body: `Moved here from ${repo}#${found.number} by the text check: ${found.where} holds a listed term.` });
        await api.rest('POST', `/repos/${home}/issues/${number}/labels`, { labels: [LABEL] });
        log(`issue #${found.number} moved, now #${number} there (${found.where})`);
      } else if (found.kind === 'remove') {
        let copy = marked.get(found.key);
        if (copy === undefined) {
          copy = await open(`A ${found.what} removed from ${repo}#${found.number}`,
            `${MARK(found.key)}\nThe text check removed a ${found.what} by @${found.author} on ${repo}#${found.number} (${found.url}, written ${found.at}): ${found.where} of it holds a listed term. Its text, to post again without the term:\n\n${fenced(found.body)}\n`);
          marked.set(found.key, copy);
        }
        await api.rest('DELETE', found.path);
        log(`${found.what} ${found.key.split(':')[1]} on #${found.number} deleted, its copy in #${copy.number} there (${found.where})`);
      } else {
        const report = marked.get(found.key);
        if (report === undefined) {
          const made = await open(`Text to edit in ${repo}#${found.number}`,
            `${MARK(found.key)}\nThe ${found.what} of ${repo}#${found.number} (${found.url}) holds a listed term: ${found.where}. It cannot be moved or deleted from outside: edit it there, then close this.\n`);
          marked.set(found.key, made);
          log(`${found.what} of #${found.number} reported in #${made.number} there (${found.where})`);
        } else if (report.state === 'closed') {
          await api.rest('PATCH', `/repos/${home}/issues/${report.number}`, { state: 'open' });
          await api.rest('POST', `/repos/${home}/issues/${report.number}/comments`, { body: `The text is still there: ${found.where}.` });
          log(`${found.what} of #${found.number} still holds a term: #${report.number} there opened again`);
        } else {
          log(`${found.what} of #${found.number} still holds a term: #${report.number} there is open`);
        }
      }
    } catch (error) {
      failed++;
      log(`could not deal with the ${found.what} of #${found.number}: ${error.message}`);
    }
  }
  return failed;
}

/**
 * One sweep of the repository's issues and comments.
 *
 * Settings, from the environment: `TEXT_RULES` (the list), `TEXT_CHECK_TOKEN`
 * (a token that may write issues and pull requests here and in the home
 * repository), `TEXT_CHECK_REPO` (owner/name of this repository),
 * `TEXT_CHECK_HOME` (owner/name of the home repository), `WINDOW_MINUTES` (how
 * far back it reads, 60 unless given), `SCAN_ALL=1` (read everything instead),
 * `APPLY=1` (move, copy and delete; otherwise only say), `QUIET=1` (say how
 * many, never which: for a log anyone can read).
 *
 * @param {NodeJS.ProcessEnv} env - The settings
 * @param {{ fetcher?: typeof fetch, log?: (line: string) => void, now?: () => number }} [options] - Stand-ins, for tests
 * @returns {Promise<number>} The exit code: 1 when a setting is missing or a find could not be dealt with
 */
export async function sweep(env, { fetcher = fetch, log = console.log, now = Date.now } = {}) {
  for (const name of ['TEXT_RULES', 'TEXT_CHECK_TOKEN', 'TEXT_CHECK_REPO', 'TEXT_CHECK_HOME']) {
    if (!env[name]) {
      log(`${name} is not set: nothing was read`);
      return 1;
    }
  }
  const rules = loadRules(env.TEXT_RULES);
  const api = client(env.TEXT_CHECK_TOKEN, fetcher);
  const all = env.SCAN_ALL === '1';
  const since = all ? undefined : new Date(now() - Number(env.WINDOW_MINUTES || 60) * 60_000).toISOString();
  const apply = env.APPLY === '1';
  const quiet = env.QUIET === '1';
  log(`reading ${all ? 'every issue and comment' : `what changed since ${since}`}${apply ? '' : ' (saying only, changing nothing)'}`);
  const finds = await find(api, rules, { repo: env.TEXT_CHECK_REPO, since });
  log(`${finds.length} text${finds.length === 1 ? '' : 's'} met the rules`);
  const failed = await deal(api, finds, { repo: env.TEXT_CHECK_REPO, home: env.TEXT_CHECK_HOME, apply, log: quiet ? () => {} : log });
  if (failed > 0) log(`${failed} could not be dealt with`);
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

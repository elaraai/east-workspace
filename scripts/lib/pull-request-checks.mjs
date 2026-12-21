/**
 * What every pull request is held to: each workflow its changed files start
 * has run on its head commit, and none of them failed.
 *
 * A workflow says for itself which changes it is about, in its
 * `pull_request` trigger's `paths`, and GitHub starts it for those. But a
 * check that starts for some pull requests cannot be made a required one:
 * GitHub would wait for ever on the pull requests it never starts for. So
 * main requires one status instead, `all checks`, which
 * `.github/workflows/pull-request-checks.yml` sets from what is here:
 *
 * - `workflowsStartedBy` reads every workflow's trigger, as the base branch
 *   has it, and says which of them the pull request's files start;
 * - `verdict` holds the runs on the head commit to that: a run that failed or
 *   was cancelled fails it, a run under way or a workflow that should have
 *   started and has not leaves it pending, and it passes when every one has.
 *
 * So no check is optional, and none runs for a change it is not about. A new
 * workflow joins by having a `pull_request` trigger; a lint or a test joins
 * by being a job of one.
 *
 * The triggers are read here by a reader of its own, for the two reasons the
 * workflow has no parser to use: it runs the base branch's copy of this file
 * with nothing installed, and it runs none of the pull request's code. The
 * reader takes the forms this repository's workflows use and refuses any
 * other, so a workflow written another way fails the tests rather than being
 * read wrong.
 */

/** The workflow that sets the status: it is never one of the runs it judges. */
export const GATE_WORKFLOW = '.github/workflows/pull-request-checks.yml';

/** The status main requires. */
export const STATUS_CONTEXT = 'all checks';

/** The most a commit status's description holds. */
const DESCRIPTION_MAX = 140;

/** A run's conclusions that fail a pull request; any other (success, skipped, neutral) passes. */
const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);

/** A scalar as YAML writes it here: quoted either way, or bare with a comment after it. */
function scalar(text) {
  const value = text.trim();
  const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(value);
  if (quoted !== null) return quoted[2];
  return value.replace(/\s+#.*$/, '').trim();
}

/** The items of an inline list, `[a, b]`. */
function inlineList(text, what) {
  const inner = /^\[(.*)\]\s*(?:#.*)?$/.exec(text.trim());
  if (inner === null) throw new Error(`cannot read ${what}: ${text.trim()}`);
  return inner[1].split(',').map(scalar).filter((item) => item !== '');
}

/** How far a line is indented. */
const indentOf = (line) => line.length - line.trimStart().length;

/**
 * One event of a workflow's `on:`, as the lists under it: `paths`, `branches`,
 * `types`, `workflows`.
 *
 * @param source - The text of a workflow file
 * @param event - The event's name, `pull_request` say
 * @returns Each key under the event with its list, an empty object for an
 *   event with nothing under it, or null when the workflow has no such event
 * @throws When `on:` or the event is written in a form this does not read
 */
export function triggerOf(source, event) {
  const lines = source.split('\n').map((line) => line.replace(/\r$/, ''));
  const start = lines.findIndex((line) => /^(?:on|"on"|'on'):/.test(line));
  if (start < 0) throw new Error('the workflow has no `on:`');
  const inline = lines[start].replace(/^[^:]*:/, '').replace(/\s+#.*$/, '').trim();
  if (inline !== '') {
    const events = inline.startsWith('[') ? inlineList(inline, '`on:`') : [scalar(inline)];
    return events.includes(event) ? {} : null;
  }

  // The lines of `on:`, to the next key at the margin; blank lines and comments dropped
  const block = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (indentOf(line) === 0) break;
    block.push(line);
  }
  if (block.length === 0) throw new Error('`on:` is empty');
  const eventIndent = indentOf(block[0]);
  const at = block.findIndex((line) => indentOf(line) === eventIndent && new RegExp(`^${event}:`).test(line.trim()));
  if (at < 0) return null;
  const after = block[at].trim().slice(event.length + 1).replace(/\s+#.*$/, '').trim();
  if (after !== '') throw new Error(`cannot read \`${event}:\` written on one line: ${after}`);

  const under = [];
  for (let i = at + 1; i < block.length && indentOf(block[i]) > eventIndent; i += 1) under.push(block[i]);
  const keys = {};
  if (under.length === 0) return keys;
  const keyIndent = indentOf(under[0]);
  let key = null;
  for (const line of under) {
    const text = line.trim();
    if (indentOf(line) === keyIndent) {
      const pair = /^([A-Za-z_-]+):(.*)$/.exec(text);
      if (pair === null) throw new Error(`cannot read under \`${event}:\`: ${text}`);
      key = pair[1];
      const value = pair[2].replace(/\s+#.*$/, '').trim();
      keys[key] = value === '' ? [] : inlineList(value, `\`${key}:\``);
    } else if (key !== null && text.startsWith('- ')) {
      keys[key].push(scalar(text.slice(2)));
    } else {
      throw new Error(`cannot read under \`${event}:\`: ${text}`);
    }
  }
  return keys;
}

/**
 * When a pull request starts a workflow.
 *
 * @param source - The text of a workflow file
 * @returns Null for a workflow no pull request starts; else the event
 *   (`pull_request` or `pull_request_target`), and the `paths` and `branches`
 *   it is narrowed to, each null where it is not
 * @throws When the trigger is narrowed in a way this does not read
 */
export function pullRequestTrigger(source) {
  const direct = triggerOf(source, 'pull_request');
  const target = triggerOf(source, 'pull_request_target');
  if (direct !== null && target !== null) throw new Error('both pull_request and pull_request_target');
  const keys = direct ?? target;
  if (keys === null) return null;
  for (const key of Object.keys(keys)) {
    if (!['paths', 'branches', 'types'].includes(key)) throw new Error(`cannot read \`${key}:\` under a pull request trigger`);
  }
  for (const pattern of [...(keys.paths ?? []), ...(keys.branches ?? [])]) {
    if (/^!|[[\]{}+]/.test(pattern)) throw new Error(`cannot read the pattern ${pattern}`);
  }
  return {
    event: direct !== null ? 'pull_request' : 'pull_request_target',
    paths: keys.paths ?? null,
    branches: keys.branches ?? null,
  };
}

/** A workflow's `name:`, or null when it has none. */
export function workflowName(source) {
  const line = source.split('\n').find((text) => /^name:/.test(text));
  return line === undefined ? null : scalar(line.slice('name:'.length));
}

/**
 * Whether a path matches a filter pattern, as GitHub reads one: `*` is any
 * run of characters but `/`, `**` any run with it, `?` one character, and a
 * `**` with a `/` after it, at a pattern's start or after a `/`, matches no
 * directory too (so a pattern for any `.py` file takes one at the root).
 *
 * @param pattern - A pattern of a `paths` or `branches` filter
 * @param path - A file's path from the repository's root, or a branch
 * @returns Whether the pattern matches the whole path
 */
export function matchesPattern(pattern, path) {
  let regex = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      const leads = i === 0 || pattern[i - 1] === '/';
      if (leads && pattern[i + 2] === '/') {
        regex += '(?:.*/)?';
        i += 2;
      } else {
        regex += '.*';
        i += 1;
      }
    } else if (c === '*') {
      regex += '[^/]*';
    } else if (c === '?') {
      regex += '[^/]';
    } else {
      regex += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${regex}$`).test(path);
}

/**
 * Whether a pull request starts a workflow.
 *
 * @param trigger - The workflow's trigger, from `pullRequestTrigger`
 * @param change - The pull request's base branch and the paths it changes
 * @returns Whether its base is one of the trigger's branches, and one of its
 *   paths one of the trigger's
 */
export function startedBy(trigger, { base, paths }) {
  if (trigger.branches !== null && !trigger.branches.some((pattern) => matchesPattern(pattern, base))) return false;
  if (trigger.paths === null) return true;
  return paths.some((path) => trigger.paths.some((pattern) => matchesPattern(pattern, path)));
}

/**
 * The workflows a pull request's files start.
 *
 * @param workflows - Each workflow of the base branch: its path from the
 *   repository's root and its text
 * @param change - The pull request's base branch and its changed files, as
 *   the API lists them (`filename`, and `previous_filename` for a rename)
 * @returns `expected`: the path and name of each workflow that should run.
 *   `rewritten`: the workflows the pull request itself changes — GitHub reads
 *   those as the pull request has them, so none is expected by the base's
 *   copy; its runs are judged like any other
 */
export function workflowsStartedBy(workflows, { base, files }) {
  const paths = [...new Set(files.flatMap((file) => [file.filename, file.previous_filename]).filter((path) => typeof path === 'string'))];
  const expected = [];
  const rewritten = [];
  for (const { path, source } of workflows) {
    if (path === GATE_WORKFLOW) continue;
    const trigger = pullRequestTrigger(source);
    if (trigger === null) continue;
    const workflow = { path, name: workflowName(source) ?? path };
    if (paths.includes(path)) rewritten.push(workflow);
    else if (startedBy(trigger, { base, paths })) expected.push(workflow);
  }
  return { expected, rewritten };
}

/** Names in a row, cut to fit with how many more there are. */
function listed(names, room) {
  let text = '';
  for (let i = 0; i < names.length; i += 1) {
    const next = text === '' ? names[i] : `${text}, ${names[i]}`;
    const rest = names.length - i - 1;
    const tail = rest > 0 ? ` and ${rest} more` : '';
    if (next.length + tail.length > room) {
      const left = names.length - i;
      return text === '' ? `${left} of them` : `${text} and ${left} more`;
    }
    text = next;
  }
  return text;
}

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * Whether a pull request's head commit passes.
 *
 * @param expected - The workflows its files start, from `workflowsStartedBy`
 * @param runs - Every workflow run on the head commit, as the API lists them:
 *   `path`, `name`, `status`, `conclusion`, `run_number`, `id`
 * @returns The commit status to set: `state` (`failure`, `pending` or
 *   `success`), a `description` of at most 140 characters, and `lines`, the
 *   same in full, a line a workflow
 */
export function verdict({ expected, runs }) {
  // The newest run of each workflow: an earlier one on the same commit was superseded
  const latest = new Map();
  for (const run of runs) {
    if (run.path === GATE_WORKFLOW) continue;
    const seen = latest.get(run.path);
    if (seen === undefined || run.run_number > seen.run_number || (run.run_number === seen.run_number && run.id > seen.id)) {
      latest.set(run.path, run);
    }
  }
  const judged = [...latest.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const failed = judged.filter((run) => run.status === 'completed' && FAILED.has(run.conclusion));
  const running = judged.filter((run) => run.status !== 'completed');
  const missing = expected.filter((workflow) => !latest.has(workflow.path));
  const passed = judged.filter((run) => run.status === 'completed' && !FAILED.has(run.conclusion));

  const lines = [
    ...failed.map((run) => `failed: ${run.name} (${run.conclusion})`),
    ...running.map((run) => `running: ${run.name}`),
    ...missing.map((workflow) => `not started: ${workflow.name}`),
    ...passed.map((run) => `passed: ${run.name}`),
  ];
  const say = (state, lead, names, tail = '') => {
    const room = DESCRIPTION_MAX - lead.length - tail.length;
    return { state, description: `${lead}${listed(names, room)}${tail}`, lines };
  };
  const total = judged.length + missing.length;
  if (failed.length > 0) {
    return say('failure', `${failed.length} of ${count(total, 'workflow')} failed: `, failed.map((run) => run.name));
  }
  if (running.length > 0) {
    return say('pending', `Waiting for ${running.length} of ${count(total, 'workflow')}: `, running.map((run) => run.name));
  }
  if (missing.length > 0) {
    // None starts for a pull request that conflicts with its base, and one
    // narrowed to a base branch does not start when the base is changed to it
    return say('pending', 'Not started: ', missing.map((workflow) => workflow.name), '. A push starts them, once this merges cleanly into its base');
  }
  return { state: 'success', description: `${count(passed.length, 'workflow')} passed`, lines };
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GATE_WORKFLOW,
  matchesPattern,
  pullRequestTrigger,
  startedBy,
  triggerOf,
  verdict,
  workflowName,
  workflowsStartedBy,
} from '../lib/pull-request-checks.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowsDir = path.join(repoRoot, '.github/workflows');

/** This repository's workflows: each one's path from the root and its text. */
const repoWorkflows = fs.readdirSync(workflowsDir)
  .filter((file) => /\.ya?ml$/.test(file))
  .sort()
  .map((file) => ({ path: `.github/workflows/${file}`, source: fs.readFileSync(path.join(workflowsDir, file), 'utf8') }));

const workflow = (lines) => `${lines.join('\n')}\n`;

const tests = workflow([
  'name: Test thing',
  '',
  'on:',
  '  push:',
  '    branches: [main]',
  '    paths:',
  '      - "libs/thing/**"',
  '  # Every pull request, whatever its base',
  '  pull_request:',
  '    paths:',
  '      - "libs/thing/**"   # the lib',
  "      - 'libs/**/SKILL.md'",
  '      - package.json',
  '',
  '      - ".github/workflows/test-thing.yml"',
  '',
  'concurrency:',
  '  group: x',
  'jobs:',
  '  build:',
  '    runs-on: ubuntu-latest',
]);

describe("a workflow's pull request trigger", () => {
  it('reads the paths it is narrowed to, quoted either way or bare, past comments and blank lines', () => {
    assert.deepEqual(pullRequestTrigger(tests), {
      event: 'pull_request',
      paths: ['libs/thing/**', 'libs/**/SKILL.md', 'package.json', '.github/workflows/test-thing.yml'],
      branches: null,
    });
  });

  it('reads a trigger with nothing under it as every pull request', () => {
    assert.deepEqual(pullRequestTrigger(workflow(['on:', '  pull_request:', '', 'jobs: {}'])), { event: 'pull_request', paths: null, branches: null });
    assert.deepEqual(pullRequestTrigger(workflow(['on: pull_request', 'jobs: {}'])), { event: 'pull_request', paths: null, branches: null });
    assert.deepEqual(pullRequestTrigger(workflow(['on: [push, pull_request]', 'jobs: {}'])), { event: 'pull_request', paths: null, branches: null });
  });

  it('reads the branches a trigger is narrowed to, and passes over its types', () => {
    assert.deepEqual(
      pullRequestTrigger(workflow(['on:', '  pull_request:', '    types: [opened, labeled]', '    branches: [main, "release/**"]', '    paths:', '      - "libs/**"'])),
      { event: 'pull_request', paths: ['libs/**'], branches: ['main', 'release/**'] },
    );
    assert.deepEqual(
      pullRequestTrigger(workflow(['on:', '  pull_request:', '    branches:', '      - main'])),
      { event: 'pull_request', paths: null, branches: ['main'] },
    );
  });

  it('reads pull_request_target as a pull request trigger', () => {
    assert.deepEqual(
      pullRequestTrigger(workflow(['on:', '  pull_request_target:', '    types: [opened, edited]', '  issues:', '    types: [opened]'])),
      { event: 'pull_request_target', paths: null, branches: null },
    );
  });

  it('is null for a workflow no pull request starts', () => {
    assert.equal(pullRequestTrigger(workflow(['on:', '  push:', '    branches: [main]', '  schedule:', '    - cron: "0 3 * * *"'])), null);
    assert.equal(pullRequestTrigger(workflow(['on: workflow_dispatch', 'jobs: {}'])), null);
    assert.equal(
      pullRequestTrigger(workflow(['on:', '  workflow_dispatch:', '    inputs:', '      pull_request:', '        type: boolean', '  push:'])),
      null,
      'an input of that name is not the event',
    );
  });

  it('refuses a trigger narrowed in a way it does not read', () => {
    assert.throws(() => pullRequestTrigger(workflow(['on:', '  pull_request:', '    paths-ignore:', '      - "docs/**"'])), /cannot read `paths-ignore:`/);
    assert.throws(() => pullRequestTrigger(workflow(['on:', '  pull_request:', '    paths:', '      - "libs/**"', '      - "!libs/x/**"'])), /cannot read the pattern !libs\/x\/\*\*/);
    assert.throws(() => pullRequestTrigger(workflow(['on:', '  pull_request:', '    paths:', '      - "libs/{a,b}/**"'])), /cannot read the pattern/);
    assert.throws(() => pullRequestTrigger(workflow(['on:', '  pull_request: { paths: ["libs/**"] }'])), /written on one line/);
    assert.throws(() => pullRequestTrigger(workflow(['on:', '  pull_request:', '  pull_request_target:'])), /both pull_request and pull_request_target/);
    assert.throws(() => pullRequestTrigger(workflow(['name: none', 'jobs: {}'])), /no `on:`/);
  });

  it('reads any other event the same way', () => {
    assert.deepEqual(
      triggerOf(workflow(['on:', '  workflow_run:', '    workflows:', '      - "Test east"', "      - 'Lint Python'", '    types: [completed]']), 'workflow_run'),
      { workflows: ['Test east', 'Lint Python'], types: ['completed'] },
    );
  });

  it("reads a workflow's name", () => {
    assert.equal(workflowName(tests), 'Test thing');
    assert.equal(workflowName(workflow(['name: "Proof (editing)"   # the proof', 'on: push'])), 'Proof (editing)');
    assert.equal(workflowName(workflow(['on: push'])), null);
  });
});

describe('a filter pattern, as GitHub reads one', () => {
  const cases = [
    ['libs/east/**', 'libs/east/src/index.ts', true],
    ['libs/east/**', 'libs/east/Makefile', true],
    ['libs/east/**', 'libs/east-node/src/index.ts', false],
    ['libs/east/**', 'libs/east', false],
    ['**/*.py', 'setup.py', true],
    ['**/*.py', 'libs/east-py/packages/east-py/east/api.py', true],
    ['**/*.py', 'libs/east-py/pyproject.toml', false],
    ['**/*.py', 'notes.pyc', false],
    ['libs/**/SKILL.md', 'libs/east/SKILL.md', true],
    ['libs/**/SKILL.md', 'libs/east-ui/packages/e3-ui/SKILL.md', true],
    ['libs/**/SKILL.md', 'docs/SKILL.md', false],
    ['libs/**/reference/**', 'libs/e3/reference/cli.md', true],
    ['libs/east-py/packages/*/pyproject.toml', 'libs/east-py/packages/east-py-io/pyproject.toml', true],
    ['libs/east-py/packages/*/pyproject.toml', 'libs/east-py/packages/a/b/pyproject.toml', false],
    ['package.json', 'package.json', true],
    ['package.json', 'libs/east/package.json', false],
    ['eslint.config.mjs', 'eslint_config_mjs', false],
    ['libs/**/*.examples.ts', 'libs/east/src/expr/array.examples.ts', true],
    ['libs/**/*.examples.ts', 'libs/east/src/expr/array.examples.tsx', false],
    ['**', 'anything/at/all.txt', true],
    ['release/**', 'release/1.0', true],
    ['main', 'main', true],
    ['main', 'maintenance', false],
    ['v?', 'v1', true],
    ['v?', 'v10', false],
  ];
  for (const [pattern, file, matches] of cases) {
    it(`${pattern} ${matches ? 'takes' : 'leaves'} ${file}`, () => {
      assert.equal(matchesPattern(pattern, file), matches);
    });
  }
});

describe('the workflows a pull request starts', () => {
  const trigger = pullRequestTrigger(tests);

  it('is started by one changed path among many that one pattern takes', () => {
    assert.equal(startedBy(trigger, { base: 'main', paths: ['docs/a.md', 'libs/thing/src/x.ts'] }), true);
    assert.equal(startedBy(trigger, { base: 'main', paths: ['docs/a.md', 'libs/other/src/x.ts'] }), false);
    assert.equal(startedBy(trigger, { base: 'main', paths: [] }), false);
  });

  it('is started by any change where it has no paths, and only into its branches where it has them', () => {
    assert.equal(startedBy({ event: 'pull_request', paths: null, branches: null }, { base: 'feature', paths: ['docs/a.md'] }), true);
    assert.equal(startedBy({ event: 'pull_request', paths: null, branches: ['main'] }, { base: 'feature', paths: ['docs/a.md'] }), false);
    assert.equal(startedBy({ event: 'pull_request', paths: ['docs/**'], branches: ['main'] }, { base: 'main', paths: ['docs/a.md'] }), true);
  });

  const every = { path: '.github/workflows/drift.yml', source: workflow(['name: Drift', 'on:', '  pull_request:']) };
  const thing = { path: '.github/workflows/test-thing.yml', source: tests };
  const nightly = { path: '.github/workflows/nightly.yml', source: workflow(['name: Nightly', 'on:', '  schedule:', '    - cron: "0 3 * * *"']) };
  const gate = { path: GATE_WORKFLOW, source: workflow(['name: Pull request checks', 'on:', '  pull_request_target:']) };
  const all = [every, thing, nightly, gate];

  it('names each workflow the changed files start, and never the gate or one no pull request starts', () => {
    assert.deepEqual(workflowsStartedBy(all, { base: 'main', files: [{ filename: 'libs/thing/a.ts', status: 'modified' }] }), {
      expected: [{ path: every.path, name: 'Drift' }, { path: thing.path, name: 'Test thing' }],
      rewritten: [],
    });
    assert.deepEqual(workflowsStartedBy(all, { base: 'main', files: [{ filename: 'docs/a.md', status: 'added' }] }), {
      expected: [{ path: every.path, name: 'Drift' }],
      rewritten: [],
    });
  });

  it('counts the name a file was moved from', () => {
    const files = [{ filename: 'docs/moved.ts', previous_filename: 'libs/thing/moved.ts', status: 'renamed' }];
    assert.deepEqual(workflowsStartedBy(all, { base: 'main', files }).expected.map((w) => w.name), ['Drift', 'Test thing']);
  });

  it("does not expect, by the base's copy, a workflow the pull request itself rewrites", () => {
    const files = [{ filename: thing.path, status: 'modified' }, { filename: 'libs/thing/a.ts', status: 'modified' }];
    assert.deepEqual(workflowsStartedBy(all, { base: 'main', files }), {
      expected: [{ path: every.path, name: 'Drift' }],
      rewritten: [{ path: thing.path, name: 'Test thing' }],
    });
  });

  it('names a workflow with no name by its path', () => {
    const bare = { path: '.github/workflows/bare.yml', source: workflow(['on: pull_request']) };
    assert.deepEqual(workflowsStartedBy([bare], { base: 'main', files: [{ filename: 'a', status: 'added' }] }).expected, [
      { path: bare.path, name: bare.path },
    ]);
  });
});

describe("the verdict on a pull request's head commit", () => {
  const run = (name, status, conclusion, run_number = 1) => (
    { path: `.github/workflows/${name}.yml`, name, status, conclusion, run_number, id: run_number * 10 }
  );
  const expected = (...names) => names.map((name) => ({ path: `.github/workflows/${name}.yml`, name }));

  it('passes when every workflow the change starts has run and none failed', () => {
    assert.deepEqual(verdict({
      expected: expected('Drift', 'Test thing'),
      runs: [run('Drift', 'completed', 'success'), run('Test thing', 'completed', 'success'), run('Proof', 'completed', 'skipped')],
    }), {
      state: 'success',
      description: '3 workflows passed',
      lines: ['passed: Drift', 'passed: Proof', 'passed: Test thing'],
    });
  });

  it('fails on a run that failed, even while others run', () => {
    assert.deepEqual(verdict({
      expected: expected('Drift', 'Test thing'),
      runs: [run('Drift', 'completed', 'success'), run('Test thing', 'completed', 'failure'), run('Lint', 'in_progress', null)],
    }), {
      state: 'failure',
      description: '1 of 3 workflows failed: Test thing',
      lines: ['failed: Test thing (failure)', 'running: Lint', 'passed: Drift'],
    });
  });

  it('fails on a run that was cancelled, timed out or never started up', () => {
    for (const conclusion of ['cancelled', 'timed_out', 'startup_failure', 'action_required', 'stale']) {
      assert.equal(verdict({ expected: [], runs: [run('Lint', 'completed', conclusion)] }).state, 'failure', conclusion);
    }
    for (const conclusion of ['success', 'skipped', 'neutral']) {
      assert.equal(verdict({ expected: [], runs: [run('Lint', 'completed', conclusion)] }).state, 'success', conclusion);
    }
  });

  it('waits while a run is queued or under way', () => {
    assert.deepEqual(verdict({
      expected: expected('Drift', 'Test thing'),
      runs: [run('Drift', 'completed', 'success'), run('Test thing', 'queued', null), run('Lint', 'in_progress', null)],
    }), {
      state: 'pending',
      description: 'Waiting for 2 of 3 workflows: Lint, Test thing',
      lines: ['running: Lint', 'running: Test thing', 'passed: Drift'],
    });
  });

  it('waits for a workflow the change should start and has not, and says what that may mean', () => {
    assert.deepEqual(verdict({ expected: expected('Drift', 'Test thing'), runs: [run('Drift', 'completed', 'success')] }), {
      state: 'pending',
      description: 'Not started: Test thing. A push starts them, once this merges cleanly into its base',
      lines: ['not started: Test thing', 'passed: Drift'],
    });
    assert.equal(
      verdict({ expected: expected('Drift', 'Test thing'), runs: [] }).description,
      'Not started: Drift, Test thing. A push starts them, once this merges cleanly into its base',
    );
  });

  it('judges the newest run of a workflow: one run again supersedes the run before it', () => {
    assert.equal(verdict({
      expected: expected('Design Gate'),
      runs: [run('Design Gate', 'completed', 'cancelled', 1), run('Design Gate', 'completed', 'success', 2)],
    }).state, 'success');
    assert.equal(verdict({
      expected: expected('Design Gate'),
      runs: [run('Design Gate', 'completed', 'success', 2), run('Design Gate', 'completed', 'failure', 3)],
    }).state, 'failure');
    assert.equal(verdict({
      expected: expected('Design Gate'),
      runs: [run('Design Gate', 'completed', 'failure', 2), run('Design Gate', 'in_progress', null, 3)],
    }).state, 'pending');
  });

  it("never judges the gate's own run", () => {
    const own = { path: GATE_WORKFLOW, name: 'Pull request checks', status: 'in_progress', conclusion: null, run_number: 7, id: 70 };
    assert.deepEqual(verdict({ expected: expected('Drift'), runs: [own, run('Drift', 'completed', 'success')] }), {
      state: 'success',
      description: '1 workflow passed',
      lines: ['passed: Drift'],
    });
  });

  it('says it in the 140 characters a status holds, however many workflows there are', () => {
    const names = Array.from({ length: 30 }, (_, i) => `Test a library with a long name ${String(i + 1).padStart(2, '0')}`);
    const failed = verdict({ expected: [], runs: names.map((name) => run(name, 'completed', 'failure')) });
    assert.ok(failed.description.length <= 140, failed.description);
    assert.equal(failed.description, '30 of 30 workflows failed: Test a library with a long name 01, Test a library with a long name 02 and 28 more');
    assert.equal(failed.lines.length, 30);
    const missing = verdict({ expected: expected(...names), runs: [] });
    assert.ok(missing.description.length <= 140, missing.description);
    assert.equal(missing.description, 'Not started: Test a library with a long name 01 and 29 more. A push starts them, once this merges cleanly into its base');
    const long = 'x'.repeat(200);
    assert.equal(verdict({ expected: [], runs: [run(long, 'queued', null)] }).description, 'Waiting for 1 of 1 workflow: 1 of them');
  });
});

describe("this repository's workflows", () => {
  it('each have a trigger the reader takes', () => {
    for (const { path: file, source } of repoWorkflows) {
      assert.doesNotThrow(() => pullRequestTrigger(source), `${file}`);
    }
  });

  it('each have a name of their own', () => {
    const names = repoWorkflows.map(({ source }) => workflowName(source));
    assert.ok(names.every((name) => name !== null && name !== ''));
    assert.deepEqual([...new Set(names)].length, names.length);
  });

  it('are each started by a change to their own file, where they are narrowed to paths', () => {
    for (const { path: file, source } of repoWorkflows) {
      const trigger = pullRequestTrigger(source);
      if (trigger === null || trigger.paths === null) continue;
      assert.equal(startedBy({ ...trigger, branches: null }, { base: 'main', paths: [file] }), true, `${file} lists itself in its paths`);
    }
  });

  it('are all watched by the gate: every workflow a pull request starts, by name, and no other', () => {
    const gate = repoWorkflows.find(({ path: file }) => file === GATE_WORKFLOW);
    assert.ok(gate !== undefined, `${GATE_WORKFLOW} is there`);
    const watched = triggerOf(gate.source, 'workflow_run');
    assert.deepEqual(watched.types, ['completed']);
    const started = repoWorkflows
      .filter(({ path: file, source }) => file !== GATE_WORKFLOW && pullRequestTrigger(source) !== null)
      .map(({ source }) => workflowName(source));
    assert.deepEqual([...watched.workflows].sort(), [...started].sort());
  });

  it('start for a change to a library what that library names', () => {
    const started = (files) => workflowsStartedBy(repoWorkflows, { base: 'main', files: files.map((filename) => ({ filename, status: 'modified' })) })
      .expected.map(({ name }) => name).sort();
    const every = started(['docs/conventions/MAKEFILE_TARGETS.md']);
    assert.ok(every.includes('Version Drift Check') && every.includes('Design Gate') && every.includes('Proof (editing)'), every.join(', '));
    assert.ok(!every.includes('Test east-c') && !every.includes('Test e3'));
    const c = started(['libs/east-c/packages/east-c/src/values.c']);
    for (const name of ['Test east-c', 'Test east-py', 'Test e3', 'Test east-ui']) assert.ok(c.includes(name), `${name}: ${c.join(', ')}`);
    assert.ok(!c.includes('Test east-node'));
    const script = started(['scripts/east-py-constraints.py']);
    assert.ok(script.includes('Test create') && script.includes('Release') && script.includes('Lint Python'), script.join(', '));
    assert.ok(!script.includes('Test east'), script.join(', '));
    assert.ok(!every.includes('Lint Python') && !c.includes('Lint Python'), 'a python file alone starts the python lint');
  });
});

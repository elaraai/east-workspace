import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');

/** Each published image's job in docker-publish.yml, and its Dockerfile. */
const IMAGES = ['east-node', 'e3', 'east-py', 'east-py-datascience', 'east-c', 'east-c-datascience'];

const RUN_VERSION = '${{ needs.test.outputs.version }}';

/** The jobs of a workflow, by name: each one's lines. */
function jobsOf(workflow) {
  const jobs = new Map();
  let lines = null;
  for (const line of workflow.slice(workflow.indexOf('\njobs:\n') + '\njobs:\n'.length).split('\n')) {
    const name = /^ {2}([\w-]+):$/.exec(line)?.[1];
    if (name !== undefined) jobs.set(name, lines = []);
    else lines?.push(line);
  }
  return jobs;
}

/** The lines of a `<key>: |` block of a job, without their indentation and its comments. */
function block(job, key) {
  const at = job.findIndex((line) => line.trim() === `${key}: |`);
  if (at < 0) return null;
  const indent = /^ */.exec(job[at])[0].length;
  const end = job.findIndex((line, i) => i > at && line.trim() !== '' && /^ */.exec(line)[0].length <= indent);
  return job.slice(at + 1, end < 0 ? undefined : end).map((line) => line.trim()).filter((line) => line !== '');
}

describe('the published images', () => {
  const jobs = jobsOf(read('.github/workflows/docker-publish.yml'));

  it('are built by the six jobs, each from its own Dockerfile', () => {
    const building = [...jobs].filter(([, lines]) => lines.some((line) => line.includes('docker/build-push-action@'))).map(([name]) => name);
    assert.deepEqual(building.sort(), IMAGES.map((image) => `build-${image}`).sort());
    for (const image of IMAGES) {
      const files = jobs.get(`build-${image}`).filter((line) => /^ +file:/.test(line)).map((line) => line.trim());
      assert.deepEqual(files, [`file: ./docker/images/Dockerfile.${image}`], image);
    }
  });

  for (const image of IMAGES) {
    const dockerfile = read(`docker/images/Dockerfile.${image}`);

    it(`${image} says its source, what it is and its licence as its Dockerfile does: its build adds the version and the commit, and no other label`, () => {
      for (const name of ['source', 'description', 'licenses']) {
        assert.match(dockerfile, new RegExp(`^LABEL org\\.opencontainers\\.image\\.${name}="[^"]+"$`, 'm'), `the Dockerfile says its ${name}`);
      }
      assert.deepEqual(block(jobs.get(`build-${image}`), 'labels'), [
        `org.opencontainers.image.version=${RUN_VERSION}`,
        'org.opencontainers.image.revision=${{ github.sha }}',
      ]);
    });

    it(`${image} is given each version of East's its Dockerfile takes, at the run's: one left out would be \`latest\``, () => {
      const taken = new Set([...dockerfile.matchAll(/^ARG ((?:EAST|E3)(?:_[A-Z]+)*_VERSION)\b/gm)].map((match) => match[1]));
      assert.ok(taken.size > 0, 'the Dockerfile takes a version');
      const given = block(jobs.get(`build-${image}`), 'build-args').filter((line) => /_VERSION=/.test(line));
      assert.deepEqual(given.sort(), [...taken].map((name) => `${name}=${RUN_VERSION}`).sort());
    });
  }
});

describe('the check that an image holds East\'s packages under one licence', () => {
  /** Runs the check over a node_modules of packages, each by its place and licence, and links. */
  function check(packages, links = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-licence-'));
    try {
      const modules = path.join(root, 'node_modules');
      fs.mkdirSync(modules);
      for (const [at, license] of Object.entries(packages)) {
        fs.mkdirSync(path.join(modules, at), { recursive: true });
        fs.writeFileSync(path.join(modules, at, 'package.json'), JSON.stringify({ name: at, license }));
      }
      for (const [at, to] of Object.entries(links)) {
        fs.mkdirSync(path.dirname(path.join(modules, at)), { recursive: true });
        fs.symlinkSync(path.join(modules, to), path.join(modules, at), 'junction');
      }
      const ran = spawnSync(process.execPath, [path.join(repoRoot, 'docker/tests/check-licence.mjs'), 'AGPL-3.0-or-later', modules], { encoding: 'utf8' });
      return { status: ran.status, stderr: ran.stderr.replaceAll(modules, 'node_modules').replaceAll('\\', '/') };
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  const agpl = { '@elaraai/east': 'AGPL-3.0-or-later', '@elaraai/east-node-cli': 'AGPL-3.0-or-later' };

  it('passes East\'s packages under that licence, beside others\' under any', () => {
    assert.deepEqual(check({ ...agpl, typescript: 'Apache-2.0', '@types/node': 'MIT' }), { status: 0, stderr: '' });
  });

  it('refuses one under another licence, nested under another package too, and one that says none', () => {
    const nested = check({ ...agpl, '@elaraai/east-node-cli/node_modules/@elaraai/east-c-cli': 'BUSL-1.1', '@elaraai/east-ui': undefined });
    assert.equal(nested.status, 1);
    assert.match(nested.stderr, /^ {2}node_modules\/@elaraai\/east-node-cli\/node_modules\/@elaraai\/east-c-cli: BUSL-1\.1$/m);
    assert.match(nested.stderr, /^ {2}node_modules\/@elaraai\/east-ui: no licence$/m);
  });

  it('reads what a link leads to where it is, and once', () => {
    const linked = check({ ...agpl, '@elaraai/east-ui': 'BUSL-1.1' }, { '@elaraai/east-node-cli/node_modules/@elaraai/east-ui': '@elaraai/east-ui' });
    assert.equal(linked.status, 1);
    assert.equal(linked.stderr.match(/BUSL-1\.1/g).length, 1);
  });

  it('refuses a node_modules with none of East\'s packages', () => {
    assert.match(check({ typescript: 'Apache-2.0' }).stderr, /holds no package of East's/);
  });
});

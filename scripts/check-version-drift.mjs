#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EAST_PY_PINS, EAST_PY_PINS_DIR, semverToPep440 } from './set-python-version.mjs';
import { PINNED_EXTRAS, extrasPinErrors } from './lib/extras-pins.mjs';
import { cDatasciencePinErrorsFromDisk } from './lib/c-datascience-pins.mjs';
import { llamaPinErrorsFromDisk } from './lib/c-llm-pins.mjs';
import { lockPackages } from './lib/uv-lock.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const NPM_PKGS = [
  'libs/east/package.json',
  'libs/east-node/packages/east-node-std/package.json',
  'libs/east-node/packages/east-node-io/package.json',
  'libs/east-node/packages/east-node-cli/package.json',
  'libs/east-web/packages/east-web-std/package.json',
  'libs/east-c/packages/east-c-cli/package.json',
  'libs/east-c/packages/east-c-datascience/package.json',
  'libs/east-c/packages/east-c-llm/package.json',
  'libs/east-py/packages/east-py-datascience/package.json',
  'libs/east-llm/packages/east-llm/package.json',
  'libs/e3/packages/e3-types/package.json',
  'libs/e3/packages/e3/package.json',
  'libs/e3/packages/e3-api-client/package.json',
  'libs/e3/packages/e3-core/package.json',
  'libs/e3/packages/e3-cli/package.json',
  'libs/e3/packages/e3-api-server/package.json',
  'libs/e3/packages/e3-rack/package.json',
  'libs/e3/packages/e3-api-tests/package.json',
  'libs/e3/packages/e3-web/package.json',
  'libs/east-ui/packages/east-ui/package.json',
  'libs/east-ui/packages/east-ui-components/package.json',
  'libs/east-ui/packages/e3-ui/package.json',
  'libs/east-ui/packages/e3-ui-components/package.json',
  'libs/east-ui/packages/e3-ui-cli/package.json',
  'libs/east-diagnostics/package.json',
  'libs/east-plugin/package.json',
  'libs/eslint-plugin-east/package.json',
  'libs/tsserver-plugin-east/package.json',
  'libs/create/packages/create-east/package.json',
  'libs/create/packages/create-e3/package.json',
];

// Plain-text VERSION files (CMake input, etc.). Same canonical version
// as everything else.
const TEXT_VERSION_FILES = [
  'libs/east-c/VERSION',  // baked into the east-c binary at CMake configure time
];

// TypeScript sources that name the release in one `export const <NAME> = '…';`
// line (e3 records the release in what it keeps and ships).
const SOURCE_VERSION_FILES = [
  { path: 'libs/e3/packages/e3-types/src/release.ts', constant: 'E3_RELEASE' },
];

// The launcher's per-platform optionalDependencies are NOT committed (they'd
// break pnpm install --frozen-lockfile until the per-platform packages exist
// on npm). They get injected at publish time via
// scripts/inject-east-c-platform-deps.mjs, pinned to the canonical version.
// So nothing to verify here — the lack of optionalDependencies in the source
// package.json is the correct state. The same holds for e3-core's
// optionalDependency on its Windows job launcher, @elaraai/e3-job-win32-x64,
// injected by scripts/inject-e3-job-dep.mjs.

const PYPROJECTS = [
  'libs/east-py/packages/east-py/pyproject.toml',
  'libs/east-py/packages/east-py-std/pyproject.toml',
  'libs/east-py/packages/east-py-io/pyproject.toml',
  'libs/east-py/packages/east-py-cli/pyproject.toml',
  'libs/east-py/packages/east-py-datascience/pyproject.toml',
  'libs/east-py/packages/east-py-llm/pyproject.toml',
];

const PLUGIN_JSON = 'libs/east-claude-plugin/.claude-plugin/plugin.json';
const MARKETPLACE_JSON = '.claude-plugin/marketplace.json';

function readJsonVersion(rel) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, rel), 'utf8')).version;
}

function readPyprojectVersion(rel) {
  const raw = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
  const m = raw.match(/\[project\][\s\S]*?\nversion\s*=\s*"([^"]+)"/m);
  if (!m) throw new Error(`No [project].version in ${rel}`);
  return m[1];
}

const canonical = readJsonVersion('package.json');
const expectedPep440 = semverToPep440(canonical);

const errors = [];

for (const rel of NPM_PKGS) {
  const v = readJsonVersion(rel);
  if (v !== canonical) errors.push(`${rel}: ${v} ≠ ${canonical}`);
}

for (const rel of TEXT_VERSION_FILES) {
  const v = fs.readFileSync(path.join(repoRoot, rel), 'utf8').trim();
  if (v !== canonical) errors.push(`${rel}: ${v} ≠ ${canonical}`);
}

for (const { path: rel, constant } of SOURCE_VERSION_FILES) {
  const raw = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
  const found = [...raw.matchAll(new RegExp(`^export const ${constant} = '([^']*)';$`, 'gm'))];
  if (found.length !== 1) errors.push(`${rel}: expected one \`export const ${constant} = '…';\` line, found ${found.length}`);
  else if (found[0][1] !== canonical) errors.push(`${rel} (${constant}): ${found[0][1]} ≠ ${canonical}`);
}

for (const rel of PYPROJECTS) {
  const v = readPyprojectVersion(rel);
  if (v !== expectedPep440) errors.push(`${rel}: ${v} ≠ ${expectedPep440} (PEP 440 of ${canonical})`);
}

// The uv workspace lock records the editable members' own versions; they must
// track the canonical version too, else every `uv sync` rewrites the lock and
// it ships stale. set-python-version.mjs re-locks on bump; this enforces it.
const UV_LOCK = 'libs/east-py/uv.lock';
let lockMembers = [];
try {
  lockMembers = lockPackages(fs.readFileSync(path.join(repoRoot, UV_LOCK), 'utf8'))
    .filter((locked) => locked.editable && typeof locked.name === 'string' && locked.name.startsWith('elaraai-east-py'));
} catch (error) {
  errors.push(`${UV_LOCK}: ${error instanceof Error ? error.message : String(error)}`);
}
for (const { name, version } of lockMembers) {
  if (version !== expectedPep440) {
    errors.push(`${UV_LOCK} (${name}): ${version} ≠ ${expectedPep440} (PEP 440 of ${canonical})`);
  }
}
if (lockMembers.length === 0) {
  errors.push(`${UV_LOCK}: found no editable east-py members to verify`);
}

// The pins the release's python packages are installed under name the
// release they are of, in their first line: the bump writes them again of
// the lock it makes (set-python-version.mjs), and an image refuses pins that
// are another release's.
for (const name of EAST_PY_PINS) {
  const rel = `${EAST_PY_PINS_DIR}/${name}`;
  const first = fs.existsSync(path.join(repoRoot, rel)) ? fs.readFileSync(path.join(repoRoot, rel), 'utf8').split('\n', 1)[0] : null;
  const named = first === null ? null : / of release (\S+) /.exec(first)?.[1] ?? null;
  if (first === null) errors.push(`${rel}: missing`);
  else if (named === null) errors.push(`${rel}: its first line names no release`);
  else if (named !== expectedPep440) errors.push(`${rel}: ${named} ≠ ${expectedPep440} (PEP 440 of ${canonical})`);
}

const pluginVersion = readJsonVersion(PLUGIN_JSON);
if (pluginVersion !== canonical) {
  errors.push(`${PLUGIN_JSON}: ${pluginVersion} ≠ ${canonical}`);
}

const codexPluginPath = 'libs/east-codex-plugin/.codex-plugin/plugin.json';
const codexPluginVersion = readJsonVersion(codexPluginPath);
if (codexPluginVersion !== canonical) {
  errors.push(`${codexPluginPath}: ${codexPluginVersion} ≠ ${canonical}`);
}

// The monorepo's two marketplace entries pin the npm packages the assembled
// plugins publish as (#1309); the pin is the version an install added as
// elaraai/east-workspace fetches, so it moves with the release too.
const marketplace = JSON.parse(fs.readFileSync(path.join(repoRoot, MARKETPLACE_JSON), 'utf8'));
const marketEntry = marketplace.plugins?.find((p) => p.name === 'east') ?? marketplace.plugins?.[0];
if (marketEntry && marketEntry.version !== canonical) {
  errors.push(`${MARKETPLACE_JSON} (east): ${marketEntry.version} ≠ ${canonical}`);
}
if (marketEntry?.source?.source === 'npm' && marketEntry.source.version !== canonical) {
  errors.push(`${MARKETPLACE_JSON} (east, npm pin): ${marketEntry.source.version} ≠ ${canonical}`);
}
const CODEX_MARKETPLACE_JSON = '.agents/plugins/marketplace.json';
const codexMarketplace = JSON.parse(fs.readFileSync(path.join(repoRoot, CODEX_MARKETPLACE_JSON), 'utf8'));
const codexEntry = codexMarketplace.plugins?.find((p) => p.name === 'east-codex-plugin') ?? codexMarketplace.plugins?.[0];
if (codexEntry?.source?.source === 'npm' && codexEntry.source.version !== canonical) {
  errors.push(`${CODEX_MARKETPLACE_JSON} (east-codex-plugin, npm pin): ${codexEntry.source.version} ≠ ${canonical}`);
}

if (errors.length > 0) {
  console.error(`Version drift detected against canonical /package.json = ${canonical}:`);
  for (const e of errors) console.error(`  - ${e}`);
  // Versions are the release workflow's (release.yml's prepare job runs
  // `make set-version`), so the remedy is never to set one by hand.
  console.error(`\nVersions are set by the release workflow alone, never by hand.`);
  console.error(`On a pull request, drift is a version line the pull request changed: a package it adds to the release`);
  console.error(`joins at ${canonical}, the version main is on, and no other version line changes.`);
  console.error(`In a release, it is a manifest the bump did not write.`);
  process.exit(1);
}

// A package's extras that pin a distribution exactly pin it at the version
// its workspace's lock holds, the same in every extra: the release's images
// are built under the lock's pins, so a project that asks for the extras
// then locks the build its tier image holds (#1662).
const pinErrors = PINNED_EXTRAS.flatMap((pinned) => {
  try {
    return extrasPinErrors(fs.readFileSync(path.join(repoRoot, pinned.file), 'utf8'), fs.readFileSync(path.join(repoRoot, pinned.lock), 'utf8'), pinned);
  } catch (error) {
    return [`${pinned.file}: ${error instanceof Error ? error.message : String(error)}`];
  }
});
if (pinErrors.length > 0) {
  console.error(`An extra's pin is not its lock's:`);
  for (const e of pinErrors) console.error(`  - ${e}`);
  console.error(`\nA pin is moved in the package's pyproject.toml, in every extra that holds it, and \`uv lock\` then writes`);
  console.error(`the lock of it (\`uv lock --upgrade-package <name>\` finds the newest first).`);
  process.exit(1);
}

// east-c-datascience's native dependency pins (libtorch, XGBoost, OR-Tools)
// stay in lockstep with libs/east-py/uv.lock so both runners serialize and
// replay models at the same library versions.
const { errors: cDsErrors, expected: cDsExpected } = cDatasciencePinErrorsFromDisk(repoRoot);
if (cDsErrors.length > 0) {
  console.error(`east-c-datascience native pins drifted from libs/east-py/uv.lock:`);
  for (const e of cDsErrors) console.error(`  - ${e}`);
  console.error(`\nRun \`make -C libs/east-c sync-datascience-deps\` (or \`node scripts/sync-c-datascience-deps.mjs\`) to update the C++ pins and vendored archive from uv.lock.`);
  process.exit(1);
}

// east-c-llm's llama.cpp has no version in the lock to be held to; its pin is
// held to the form scripts/fetch-llama.sh reads.
const { errors: cLlmErrors, tag: llamaTag } = llamaPinErrorsFromDisk(repoRoot);
if (cLlmErrors.length > 0) {
  console.error(`east-c-llm's llama.cpp pin cannot be fetched by:`);
  for (const e of cLlmErrors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`OK — all manifests aligned to ${canonical}`);
console.log(`     (PEP 440: ${expectedPep440}; plugin: ${pluginVersion})`);
console.log(`     (extras pinned at their lock's versions: ${PINNED_EXTRAS.flatMap((pinned) => Object.keys(pinned.pins)).join(', ')})`);
console.log(`     (east-c-datascience pinned to uv.lock: libtorch ${cDsExpected.torch}/${cDsExpected.cudaVariant ?? 'cpu'}, xgboost ${cDsExpected.xgboost}, lightgbm ${cDsExpected.lightgbm}, nomad ${cDsExpected.nomad}, ortools ${cDsExpected.ortoolsBuild})`);
console.log(`     (east-c-llm pinned to llama.cpp ${llamaTag})`);

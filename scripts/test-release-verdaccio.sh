#!/bin/bash
# Release dry-run against a local verdaccio registry.
#
# Publishes EVERY @elaraai/* npm package (the workspace JS packages via the same
# scripts/publish-npm.mjs the real release uses, the assembled agent plugins via
# scripts/publish-plugins.mjs, plus the east-c-cli launcher + the host-platform
# per-platform package, and on Windows e3-core's job launcher
# @elaraai/e3-job-win32-x64), installs them into a throwaway consumer exactly
# as a user would, and smoke-tests the result, then installs the e3 CLI alone,
# by npm and by pnpm, and runs a task with it — all without touching the real
# npm registry or needing trusted-publishing / OIDC.
#
# This is the engine behind the release workflow's `validate` job; running it
# under `act` exercises the same path locally. Linux-x64 only (the host leg):
# the other 4 platform binaries can't be cross-built here, so full-matrix
# per-platform coverage stays a CI concern (each OS leg self-validates).
#
# Env:
#   SKIP_BUILD=1   reuse existing dist/ + east-c build (fast iteration)
#   SKIP_DEPS_BUILD=1, SKIP_EAST_UI_BUILD=1, SKIP_EAST_C_BUILD=1
#                  reuse one group's build: east-ui's dependencies (east,
#                  east-node, east-web, e3, east-py-datascience's TypeScript,
#                  east-llm, east-diagnostics), east-ui's packages, or east-c — what the
#                  release workflow restored from its cache for that group
#
# Cleans up verdaccio + tmp dirs on exit (success or failure); safe to re-run.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d -t east-release-verdaccio-XXXXXX)"
PORT=4873
# Use 127.0.0.1 (not localhost) everywhere: in containers `localhost` resolves
# to IPv6 ::1, verdaccio binds only that, and npm/pnpm connect to IPv4
# 127.0.0.1 → ECONNREFUSED. Verdaccio listens on that address alone: the
# registry is this run's, and nothing off this machine has a use for it.
HOST="127.0.0.1"
URL="http://${HOST}:${PORT}"
VERDACCIO_PID=
# e3-core's manifest, which step 5 injects the job launcher dependency into as
# publish-npm does; restored from $WORK on exit.
E3_CORE_MANIFEST="libs/e3/packages/e3-core/package.json"

# Stops a process and everything it started, children first. `$VERDACCIO_PID`
# is npx, and the registry is a process npx started: stopping npx alone leaves
# the registry listening, and the next run's user registration refused. Where
# there is no pgrep (Git Bash), the process alone is stopped, as before.
stop_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null || true); do stop_tree "$child"; done
  kill "$1" 2>/dev/null || true
}

cleanup() {
  local rc=$?
  if [[ $rc -ne 0 && -d "$WORK" ]]; then
    echo "── verdaccio.stdout (tail) ──"; tail -40 "$WORK/verdaccio.stdout" 2>/dev/null || true
    echo "── verdaccio.log (tail) ──";    tail -40 "$WORK/verdaccio.log"    2>/dev/null || true
  fi
  [[ -n "$VERDACCIO_PID" ]] && stop_tree "$VERDACCIO_PID"
  [[ -f "$WORK/e3-core.package.json" ]] && cp "$WORK/e3-core.package.json" "$REPO_ROOT/$E3_CORE_MANIFEST"
  rm -rf "$WORK"
  exit $rc
}
trap cleanup EXIT INT TERM
log() { printf "\n\033[1;36m== %s ==\033[0m\n" "$*"; }

cd "$REPO_ROOT"
VERSION="$(node -p "require('./package.json').version")"
log "Release dry-run · version ${VERSION} · registry ${URL}"

# ── Host platform → east-c target ───────────────────────────────────────────
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)  TARGET=linux-x64;   BIN=east-c     ;;
  Linux-aarch64) TARGET=linux-arm64; BIN=east-c     ;;
  Darwin-arm64)  TARGET=darwin-arm64; BIN=east-c    ;;
  Darwin-x86_64) TARGET=darwin-x64;  BIN=east-c     ;;
  MINGW*-x86_64|MSYS*-x86_64) TARGET=win32-x64; BIN=east-c.exe ;;
  *) echo "::error::Unsupported host: $(uname -s)-$(uname -m)"; exit 1 ;;
esac
# e3-core's job launcher is a Windows program: only the win32-x64 leg builds
# and publishes it.
JOB_LAUNCHER=
[ "$TARGET" = "win32-x64" ] && JOB_LAUNCHER=libs/e3/native/e3-job/build/e3-job.exe

# ── 1. Build everything the publish needs ───────────────────────────────────
if [[ "${SKIP_BUILD:-}" != "1" ]]; then
  if [[ "${SKIP_DEPS_BUILD:-}" != "1" ]]; then
    log "Building TS packages: east-ui's dependencies"
    make -C libs/east build
    make -C libs/east-node build
    make -C libs/east-web build
    make -C libs/e3 build
    pnpm --filter @elaraai/east-py-datascience run build
    pnpm --filter @elaraai/east-llm run build
    make -C libs/east-diagnostics build
  else
    log "SKIP_DEPS_BUILD=1 — reusing east-ui's dependencies' dist/"
  fi
  if [[ "${SKIP_EAST_UI_BUILD:-}" != "1" ]]; then
    log "Building TS packages: east-ui"
    # Every package that publishes, type-checked, its declarations written. Not
    # the showcase: it is private and publishes nothing, its bundle took two of
    # this build's three and a half minutes, and Test east-ui builds, type-checks
    # and browser-tests it on every change that touches it.
    NODE_OPTIONS=--max-old-space-size=4096 make -C libs/east-ui build-checked
  else
    log "SKIP_EAST_UI_BUILD=1 — reusing east-ui's dist/"
  fi
  log "Building east-plugin and assembling the agent plugins"
  make -C libs/east-plugin package >/dev/null
  make -C libs/eslint-plugin-east build
  make -C libs/tsserver-plugin-east build
  pnpm --filter @elaraai/scaffold-core --filter @elaraai/create-e3 --filter @elaraai/create-east run build
  if [[ "${SKIP_EAST_C_BUILD:-}" != "1" ]]; then
    log "Building east-c (cmake, $TARGET)"
    # OS-aware to match publish-c-native: Ninja + MSVC on Windows; nproc has no
    # macOS equivalent so fall back to sysctl. (east-c's `make build` hardcodes
    # bare `nproc`, which fails on macOS — build cmake directly here.)
    ( mkdir -p libs/east-c/build && cd libs/east-c/build
      if [ "$TARGET" = "win32-x64" ]; then
        cmake .. -G Ninja -DCMAKE_BUILD_TYPE=Release >/dev/null && cmake --build . >/dev/null
      else
        cmake .. >/dev/null && cmake --build . -j"$(nproc 2>/dev/null || sysctl -n hw.logicalcpu 2>/dev/null || echo 4)" >/dev/null
      fi )
  else
    log "SKIP_EAST_C_BUILD=1 — reusing east-c's build"
  fi
  if [ -n "$JOB_LAUNCHER" ]; then
    log "Building e3-job (cmake, e3-core's Windows job launcher)"
    make -C libs/e3 job-launcher >/dev/null
  fi
else
  log "SKIP_BUILD=1 — reusing existing dist/ + east-c build"
fi
test -x "libs/east-c/build/packages/east-c-cli/$BIN" \
  || { echo "::error::east-c binary missing — run without SKIP_BUILD"; exit 1; }
if [ -n "$JOB_LAUNCHER" ]; then
  test -f "$JOB_LAUNCHER" || { echo "::error::e3-job.exe missing — run without SKIP_BUILD"; exit 1; }
fi

# ── 2. Start verdaccio ──────────────────────────────────────────────────────
# @elaraai/* is served LOCAL-only (no uplink proxy) so installs resolve the
# freshly-published versions, never the real npm ones. Publish requires an
# authenticated user — pnpm always sends its token, and verdaccio 401s a token
# it can't validate, so anonymous-publish + a dummy token does NOT work with
# pnpm; we register a real user below and use its real token instead.
log "Starting verdaccio on :${PORT}"
CONFIG="$WORK/verdaccio.yaml"
cat > "$CONFIG" <<EOF
storage: $WORK/storage
max_body_size: 100mb
auth:
  htpasswd:
    file: $WORK/htpasswd
uplinks:
  npmjs:
    url: https://registry.npmjs.org/
    maxage: 60m
packages:
  '@elaraai/*':
    access: \$all
    publish: \$authenticated
    unpublish: \$authenticated
  '@*/*':
    access: \$all
    proxy: npmjs
  '**':
    access: \$all
    proxy: npmjs
logs:
  - { type: file, format: pretty, path: $WORK/verdaccio.log, level: info }
EOF
# Warm the npx cache first: on slow runners (Windows especially) the cold
# install alone can exceed the readiness window, so install before starting.
npx --yes verdaccio --version >/dev/null 2>&1 || true
npx --yes verdaccio --config "$CONFIG" --listen "$HOST:$PORT" > "$WORK/verdaccio.stdout" 2>&1 &
VERDACCIO_PID=$!
for _ in $(seq 1 120); do curl -sf "$URL/-/ping" >/dev/null 2>&1 && break || sleep 1; done
curl -sf "$URL/-/ping" >/dev/null || { echo "::error::verdaccio failed to start"; cat "$WORK/verdaccio.stdout"; exit 1; }

# ── 3. Register a user and capture its real token ───────────────────────────
log "Registering verdaccio user"
# Password must satisfy verdaccio's minimum-strength validation (newer
# versions reject short passwords), hence the longer literal.
RESP="$(curl -s -H 'Content-Type: application/json' -X PUT \
  "$URL/-/user/org.couchdb.user:ci" \
  -d '{"name":"ci","password":"dry-run-ci-pass"}')"
TOKEN="$(node -e "try{process.stdout.write(JSON.parse(process.argv[1]).token||'')}catch{}" "$RESP")"
[[ -n "$TOKEN" ]] || { echo "::error::could not obtain verdaccio token; response: $RESP"; exit 1; }

NPMRC="$WORK/.npmrc"
cat > "$NPMRC" <<EOF
registry=$URL/
@elaraai:registry=$URL/
//${HOST}:${PORT}/:_authToken=$TOKEN
EOF
export NPM_CONFIG_USERCONFIG="$NPMRC"

# ── 4. Publish east-c-cli launcher + host-platform package ──────────────────
# Before the packages below, as the release does: e3-core depends on it.
log "Publishing east-c-cli (launcher + ${TARGET})"
PLAT="$WORK/plat" && mkdir -p "$PLAT"
cp "libs/east-c/build/packages/east-c-cli/$BIN" "$PLAT/"
cp "libs/east-c/packages/east-c-cli/LICENSE.md" "$PLAT/"
node scripts/emit-east-c-platform-manifest.mjs --target "$TARGET" --version "$VERSION" --out "$PLAT/package.json"
node scripts/emit-east-c-platform-readme.mjs   --target "$TARGET" --version "$VERSION" --out "$PLAT/README.md"
( cd "$PLAT" && npm pack --pack-destination "$WORK" >/dev/null && npm publish "$WORK"/elaraai-east-c-cli-*.tgz --access public >/dev/null )

LAUNCHER="$WORK/launcher"
cp -r "libs/east-c/packages/east-c-cli" "$LAUNCHER"
node scripts/inject-east-c-platform-deps.mjs --version "$VERSION" --file "$LAUNCHER/package.json"
( cd "$LAUNCHER" && npm publish --access public >/dev/null )

# ── 5. Publish the workspace JS packages (real publish path, local registry) ─
# As publish-npm does: e3-core's job launcher first (Windows), then e3-core with
# its optionalDependency on it injected. On the other legs verdaccio has no such
# package, and the consumer's install must still succeed — as it does for the
# east-c-cli launcher's other platforms.
if [ -n "$JOB_LAUNCHER" ]; then
  log "Publishing @elaraai/e3-job-win32-x64 (e3-core's job launcher)"
  node scripts/stage-e3-job-package.mjs --exe "$JOB_LAUNCHER" --version "$VERSION" --out "$WORK/e3-job" >/dev/null
  ( cd "$WORK/e3-job" && npm pack --pack-destination "$WORK" >/dev/null && npm publish "$WORK"/elaraai-e3-job-win32-x64-*.tgz --access public >/dev/null )
fi
cp "$E3_CORE_MANIFEST" "$WORK/e3-core.package.json"
node scripts/inject-e3-job-dep.mjs --version "$VERSION" >/dev/null
log "Publishing @elaraai/* JS packages to verdaccio"
node scripts/publish-npm.mjs beta --registry "$URL/"
log "Publishing the agent plugins to verdaccio"
node scripts/publish-plugins.mjs beta --registry "$URL/"

# ── 6. Install into a throwaway consumer and smoke-test ─────────────────────
log "Installing published packages into a throwaway consumer"
PROJ="$WORK/consumer" && mkdir -p "$PROJ"
cp "$NPMRC" "$PROJ/.npmrc"
# A real consumer project: deps + npm scripts that invoke each CLI by bare
# name. `npm run` puts node_modules/.bin on PATH, so this proves the published
# bins resolve and run the way a user actually invokes them — not via a hand-
# built path. east-c-cli is the high-risk one: its bin resolves a per-platform
# binary (@elaraai/east-c-cli-<target>) via optionalDependencies and spawns it.
cat > "$PROJ/package.json" <<EOF
{
  "name": "east-release-dryrun-consumer",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "@elaraai/east-c-cli": "$VERSION",
    "@elaraai/east-node-cli": "$VERSION",
    "@elaraai/e3": "$VERSION",
    "@elaraai/e3-cli": "$VERSION",
    "@elaraai/e3-core": "$VERSION",
    "@elaraai/e3-rack": "$VERSION",
    "@elaraai/e3-ui-cli": "$VERSION",
    "@elaraai/east": "$VERSION",
    "@elaraai/east-node-std": "$VERSION",
    "@elaraai/east-plugin": "$VERSION",
    "@elaraai/eslint-plugin-east": "$VERSION"
  },
  "scripts": {
    "smoke": "east-c version && east-node version && e3 --version && e3-ui --version && e3-ui --help"
  }
}
EOF
# e3-ui-cli depends on playwright-core (never downloads a browser), and its
# --version proves the whole module graph loads without launching one; the
# skip env is belt-and-braces against any future dep regression. `--help`
# proves the terminal UI's root command parses without a TTY (the UI itself
# is never started here: stdout is a pipe). No `>/dev/null` here: the smoke
# runs under cmd.exe on Windows, where that redirect is a missing path.
( cd "$PROJ" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-fund --no-audit >/dev/null )

log "Smoke tests (each CLI via npm run, resolved from node_modules/.bin)"
( cd "$PROJ" && npm run smoke )
echo -n "  require @elaraai/east: "; ( cd "$PROJ" && node -e "require('@elaraai/east'); console.log('ok')" )
# Pulls @elaraai/east-diagnostics transitively, so this also proves the
# workspace:* rewrite + both new packages actually shipped their dist.
echo -n "  require @elaraai/eslint-plugin-east: "; ( cd "$PROJ" && node -e "require('@elaraai/eslint-plugin-east'); console.log('ok')" )
# The agent plugin runtime as a plugin that builds on East's uses it: its dist
# and the East index it ships load, and the search answers from that index.
cat > "$PROJ/east-plugin-smoke.mjs" <<'SMOKE'
import { EAST_INDEX_PATH } from '@elaraai/east-plugin/lib/east-index';
import { loadIndexes, searchExamples } from '@elaraai/east-plugin/lib/search';

const index = await loadIndexes([EAST_INDEX_PATH]);
const { entries } = searchExamples(index, { query: 'array map', limit: 3 });
if (entries.length === 0) {
  console.error(`no hits in the East index the package ships (${EAST_INDEX_PATH})`);
  process.exit(1);
}
console.log('ok');
SMOKE
echo -n "  @elaraai/east-plugin searches the East index it ships: "; ( cd "$PROJ" && node east-plugin-smoke.mjs )
# The agent plugins as a marketplace fetches them (#1309): the tarball npm
# serves holds the host's manifest directory, the bundles, the skills as real
# files and the index — the dotfiles a plain `files` list is easy to lose.
for plugin in east-claude-plugin:.claude-plugin east-codex-plugin:.codex-plugin; do
  name="${plugin%%:*}"; manifest="${plugin##*:}"
  echo -n "  @elaraai/${name} ships as a plugin: "
  ( cd "$PROJ" && npm pack "@elaraai/${name}@${VERSION}" --pack-destination . >/dev/null 2>&1 )
  listing="$(tar tzf "$PROJ/elaraai-${name}-${VERSION}.tgz")"
  for entry in "package/${manifest}/plugin.json" package/.build/mcp/server.js package/hooks/hooks.json package/.mcp.json package/skills/east/SKILL.md package/index.json package/package.json; do
    echo "$listing" | grep -qx "$entry" || { echo "missing $entry"; echo "$listing" | head -40; exit 1; }
  done
  echo "$listing" | grep -q '^package/skills/east-contribute/SKILL.md$' || { echo "missing the plugin-native skills"; exit 1; }
  echo ok
done
# Exercise the installed rack package, including the entries consumed by cloud.
# Source-tree imports cannot catch a missing packaged file or workspace:* rewrite.
# hub-main starts a daemon, so it is deliberately not imported as a library.
cat > "$PROJ/rack-package-smoke.mjs" <<'SMOKE'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('node_modules/@elaraai/e3-rack/package.json', import.meta.url), 'utf8'));
assert.equal(manifest.version, process.argv[2]);
for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.peerDependencies })) {
  if (name.startsWith('@elaraai/')) assert.equal(version, manifest.version, name);
}
for (const suffix of ['', '/protocol', '/server', '/launch', '/testing']) {
  await import(`@elaraai/e3-rack${suffix}`);
  console.log(`  import @elaraai/e3-rack${suffix}: ok`);
}
SMOKE
( cd "$PROJ" && node rack-package-smoke.mjs "$VERSION" )
# e3-core as an image built elsewhere for a tier takes it: the scripts a tier
# image writes its manifest with, a python image's and a node image's, are
# files of the installed package, found by the package's own name, and what
# each writes is what the package reads. They are run where a runtime image
# could be built: not on Windows. Beside them are the pins the release's
# python packages are installed under, each of which names this release.
cat > "$PROJ/tier-files-smoke.mjs" <<'SMOKE'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTierManifest } from '@elaraai/e3-core';

const require = createRequire(import.meta.url);
const script = require.resolve('@elaraai/e3-core/tier/tier-manifest.py');
const nodeScript = require.resolve('@elaraai/e3-core/tier/tier-manifest.mjs');
for (const file of [script, nodeScript]) assert.ok(existsSync(file), file);
for (const pins of ['east-py-constraints.txt', 'east-py-overrides.txt']) {
  const first = readFileSync(require.resolve(`@elaraai/e3-core/tier/${pins}`), 'utf8').split('\n', 1)[0];
  assert.match(first, / of release \S+ /, `${pins}: ${first}`);
}
if (process.platform !== 'win32') {
  const out = join(mkdtempSync(join(tmpdir(), 'e3-tier-smoke-')), 'tier-manifest.json');
  execFileSync('python3', [script, out]);
  const python = readTierManifest(readFileSync(out)).python;
  assert.ok(python !== undefined && Array.isArray(python.namespaces) && python.site !== '');
  // A node image's, of East's packages in a node_modules directory: this consumer's own
  const nodeOut = join(mkdtempSync(join(tmpdir(), 'e3-tier-smoke-')), 'tier-manifest.json');
  execFileSync(process.execPath, [nodeScript, nodeOut, join(process.cwd(), 'node_modules')]);
  const node = readTierManifest(readFileSync(nodeOut)).node;
  assert.ok(node !== undefined && node.packages.some(({ name, version }) => name === '@elaraai/east' && version === process.argv[2]), JSON.stringify(node));
}
console.log('ok');
SMOKE
echo -n "  @elaraai/e3-core ships the tier manifest scripts and the release's python pins: "; ( cd "$PROJ" && node tier-files-smoke.mjs "$VERSION" )
if [ -n "$JOB_LAUNCHER" ]; then
  # e3-core as a user installs it: its optionalDependency brought the job
  # launcher, and a runner it spawns is the launcher's child — inside its job.
  cat > "$PROJ/job-launcher-smoke.mjs" <<'SMOKE'
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnAndCapture } from '@elaraai/e3-core';

let launcherPid = null;
const result = await spawnAndCapture(
  [process.execPath, '-e', 'process.stdout.write(String(process.ppid))'],
  mkdtempSync(join(tmpdir(), 'e3-job-smoke-')),
  { onSpawned: (pid) => { launcherPid = pid; } },
);
if (result.exitCode !== 0 || result.stdoutTail !== String(launcherPid)) {
  console.error(`the runner's parent is not e3's child, the job launcher: ${JSON.stringify({ launcherPid, ...result })}`);
  process.exit(1);
}
console.log('ok');
SMOKE
  echo -n "  e3-core runs a runner in its job launcher: "; ( cd "$PROJ" && node job-launcher-smoke.mjs )
fi

# ── 7. The e3 CLI alone runs a task ─────────────────────────────────────────
# As whoever is handed a package installs e3: its CLI and nothing else, by npm
# and by pnpm, which lay node_modules out differently. The package's task names
# no runner, so it runs on the east-c that came with e3; no other runner is
# installed. The consumer above exports the package.
cat > "$PROJ/export-greeting.mjs" <<'SMOKE'
import { East, StringType, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';

const who = e3.input('who', StringType, variant('value', 'release'));
const greeting = e3.task('greeting', [who], East.function([StringType], StringType, (_$, name) => East.str`hello ${name}`));
await e3.export(e3.package('greet', '1.0.0', greeting), 'greet.zip');
SMOKE
( cd "$PROJ" && node export-greeting.mjs )
for INSTALLER in npm pnpm; do
  log "The e3 CLI alone, installed by ${INSTALLER}, runs a task that names no runner"
  ALONE="$WORK/e3-alone-$INSTALLER" && mkdir -p "$ALONE"
  cp "$NPMRC" "$ALONE/.npmrc"
  cp "$PROJ/greet.zip" "$ALONE/"
  cat > "$ALONE/package.json" <<EOF
{
  "name": "east-release-dryrun-e3-alone",
  "version": "1.0.0",
  "private": true,
  "dependencies": { "@elaraai/e3-cli": "$VERSION" }
}
EOF
  (
    cd "$ALONE"
    "$INSTALLER" install >/dev/null
    for RUNNER in east-node east-py; do
      if [ -e "node_modules/.bin/$RUNNER" ]; then echo "::error::installing the e3 CLI brought $RUNNER"; exit 1; fi
    done
    E3=./node_modules/.bin/e3
    "$E3" repo create repo
    "$E3" package import repo greet.zip
    "$E3" workspace create repo ws
    "$E3" workspace deploy repo ws greet@1.0.0
    "$E3" dataflow run repo ws || { "$E3" task logs repo ws.greeting; exit 1; }
    GREETING="$("$E3" dataset get repo ws.greeting)"
    echo "  ws.greeting: $GREETING"
    [ "$GREETING" = '"hello release"' ] || { echo "::error::expected \"hello release\""; exit 1; }
  )
done

log "PASS — full @elaraai/* release installs + runs from verdaccio (${TARGET})"

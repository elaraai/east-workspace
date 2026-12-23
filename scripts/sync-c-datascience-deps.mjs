#!/usr/bin/env node
/**
 * Sync east-c-datascience's native dependency pins (libtorch, XGBoost,
 * LightGBM, NOMAD, OR-Tools) to the versions locked in `libs/east-py/uv.lock`.
 *
 * Usage:
 *   node scripts/sync-c-datascience-deps.mjs [--check] [--force] [--only libtorch,xgboost,lightgbm,nomad,ortools]
 *
 *   --check  Report any drift against `libs/east-py/uv.lock` and exit non-zero
 *            without downloading or modifying files.
 *   --force  Re-fetch hashes/archives even when the pinned version already matches.
 *   --only   Comma-separated subset of `libtorch`, `xgboost`, `lightgbm`, `nomad`, `ortools`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  C_DATASCIENCE_PINS,
  cDatasciencePinErrorsFromDisk,
  expectedNativePins,
  readCmakeLightgbmPin,
  readCmakeNomadPin,
  readCmakeXgboostPin,
  readOrtoolsPin,
} from './lib/c-datascience-pins.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const ALL_DEPS = ['libtorch', 'xgboost', 'lightgbm', 'nomad', 'ortools'];
const LIBTORCH_URL_TEMPLATE =
  'https://download.pytorch.org/libtorch/{variant}/libtorch-shared-with-deps-{version}%2B{variant}.zip';

function parseArgs(argv) {
  let check = false;
  let force = false;
  const only = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') check = true;
    else if (arg === '--force') force = true;
    else if (arg === '--only') {
      const next = argv[++i];
      if (!next) throw new Error(`--only requires a value (${ALL_DEPS.join(', ')})`);
      for (const item of next.split(',')) {
        const trimmed = item.trim();
        if (!ALL_DEPS.includes(trimmed)) {
          throw new Error(`unknown --only target '${trimmed}' (expected: ${ALL_DEPS.join(', ')})`);
        }
        only.add(trimmed);
      }
    } else if (arg === '-h' || arg === '--help') {
      console.log(`Usage: node scripts/sync-c-datascience-deps.mjs [--check] [--force] [--only ${ALL_DEPS.join(',')}]`);
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { check, force, targets: only.size > 0 ? [...only] : [...ALL_DEPS] };
}

/**
 * Stream a remote URL (following redirects), computing its SHA-256 and
 * optionally writing it atomically to `destPath`.
 */
function streamUrlSha256(url, destPath = null, redirects = 0) {
  if (redirects > 8) return Promise.reject(new Error(`too many redirects fetching ${url}`));
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'east-workspace-sync-c-datascience-deps' } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const nextUrl = new URL(res.headers.location, url).href;
        res.resume();
        resolve(streamUrlSha256(nextUrl, destPath, redirects + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
        return;
      }
      const total = Number(res.headers['content-length'] || 0);
      const hash = crypto.createHash('sha256');
      let bytes = 0;
      let nextLog = 100 * 1024 * 1024;
      const tmpPath = destPath ? `${destPath}.tmp-${process.pid}` : null;
      const out = tmpPath ? fs.createWriteStream(tmpPath) : null;

      const fail = (err) => {
        if (out) out.destroy();
        if (tmpPath) fs.rmSync(tmpPath, { force: true });
        reject(err);
      };

      res.on('error', fail);
      if (out) out.on('error', fail);

      res.on('data', (chunk) => {
        hash.update(chunk);
        bytes += chunk.length;
        if (bytes >= nextLog) {
          const mb = (bytes / 1048576).toFixed(0);
          const ofTotal = total > 0 ? ` / ${(total / 1048576).toFixed(0)} MB` : ' MB';
          console.error(`    ... ${mb}${ofTotal}`);
          nextLog += 100 * 1024 * 1024;
        }
        if (out && !out.write(chunk)) {
          res.pause();
          out.once('drain', () => res.resume());
        }
      });

      res.on('end', () => {
        const finish = () => {
          if (tmpPath && destPath) fs.renameSync(tmpPath, destPath);
          resolve({ sha256: hash.digest('hex'), bytes });
        };
        if (out) out.end(finish);
        else finish();
      });
    });
    req.on('error', reject);
  });
}

async function syncLibtorch(expected, force) {
  const pinsPath = path.join(repoRoot, C_DATASCIENCE_PINS.libtorchPins);
  const current = JSON.parse(fs.readFileSync(pinsPath, 'utf8'));
  const wantedVariants = ['cpu', ...(expected.cudaVariant ? [expected.cudaVariant] : [])];
  const expectedCudnn = expected.cudnn
    ? { version: expected.cudnn.version, url: expected.cudnn.url, sha256: expected.cudnn.sha256 }
    : null;

  const versionMatches = current.version === expected.torch;
  const variantsMatch = wantedVariants.every((v) => /^[0-9a-f]{64}$/.test(current.variants?.[v]?.sha256 ?? ''))
    && Object.keys(current.variants ?? {}).every((v) => wantedVariants.includes(v));
  const cudnnMatches = !expected.cudaVariant || !expectedCudnn || (
    current.variants?.[expected.cudaVariant]?.cudnn?.version === expectedCudnn.version
    && current.variants?.[expected.cudaVariant]?.cudnn?.url === expectedCudnn.url
    && current.variants?.[expected.cudaVariant]?.cudnn?.sha256 === expectedCudnn.sha256
  );

  if (!force && versionMatches && variantsMatch && cudnnMatches) {
    console.log(`libtorch: already aligned at ${expected.torch} (${wantedVariants.join(', ')})`);
    return false;
  }

  const nextVariants = {};
  for (const variant of wantedVariants) {
    let sha256;
    if (!force && versionMatches && /^[0-9a-f]{64}$/.test(current.variants?.[variant]?.sha256 ?? '')) {
      sha256 = current.variants[variant].sha256;
      console.log(`libtorch (${variant}): keeping existing SHA-256 for ${expected.torch}`);
    } else {
      const url = LIBTORCH_URL_TEMPLATE
        .replaceAll('{variant}', variant)
        .replaceAll('{version}', expected.torch);
      console.error(`libtorch (${variant}): hashing ${url}`);
      const res = await streamUrlSha256(url);
      sha256 = res.sha256;
      console.log(`libtorch (${variant}): ${expected.torch} — ${(res.bytes / 1048576).toFixed(1)} MB — ${sha256}`);
    }
    const entry = { sha256 };
    if (variant === expected.cudaVariant && expectedCudnn) {
      entry.cudnn = expectedCudnn;
      console.log(`libtorch (${variant}): pinned ${expected.cudnn.package} ${expectedCudnn.version} wheel`);
    }
    nextVariants[variant] = entry;
  }

  const updated = {
    version: expected.torch,
    url: LIBTORCH_URL_TEMPLATE,
    variants: nextVariants,
  };
  fs.writeFileSync(pinsPath, `${JSON.stringify(updated, null, 2)}\n`);
  return true;
}

async function syncXgboost(expected, force) {
  const cmakePath = path.join(repoRoot, C_DATASCIENCE_PINS.cmakeLists);
  const readmePath = path.join(repoRoot, C_DATASCIENCE_PINS.thirdPartyReadme);
  const thirdPartyDir = path.join(repoRoot, C_DATASCIENCE_PINS.thirdPartyDir);

  const cmakeText = fs.readFileSync(cmakePath, 'utf8');
  const current = readCmakeXgboostPin(cmakeText);
  const archiveName = `xgboost-src-${expected.xgboost}.tar.gz`;
  const archivePath = path.join(thirdPartyDir, archiveName);

  if (!force && current.version === expected.xgboost && fs.existsSync(archivePath)) {
    console.log(`xgboost: already aligned at ${expected.xgboost}`);
    return false;
  }

  const url = `https://github.com/dmlc/xgboost/releases/download/v${expected.xgboost}/${archiveName}`;
  console.error(`xgboost: downloading ${url}`);
  const { sha256, bytes } = await streamUrlSha256(url, archivePath);
  console.log(`xgboost: ${expected.xgboost} — ${(bytes / 1048576).toFixed(2)} MB — ${sha256}`);

  // Remove older vendored xgboost archives
  for (const entry of fs.readdirSync(thirdPartyDir)) {
    if (/^xgboost-src-.+\.tar\.gz$/.test(entry) && entry !== archiveName) {
      fs.rmSync(path.join(thirdPartyDir, entry));
      console.log(`xgboost: removed old archive ${entry}`);
    }
  }

  // Update CMakeLists.txt
  let nextCmake = cmakeText.replace(
    /set\s*\(\s*EAST_XGBOOST_VERSION\s+[^\s)]+\s*\)/,
    `set(EAST_XGBOOST_VERSION ${expected.xgboost})`,
  );
  nextCmake = nextCmake.replace(
    /(FetchContent_Declare\s*\(\s*xgboost\b[\s\S]*?URL_HASH\s+SHA256=)[0-9a-fA-F]+/,
    `$1${sha256}`,
  );
  if (nextCmake === cmakeText && current.version !== expected.xgboost) {
    throw new Error(`failed to update EAST_XGBOOST_VERSION / URL_HASH in ${C_DATASCIENCE_PINS.cmakeLists}`);
  }
  fs.writeFileSync(cmakePath, nextCmake);

  // Update third_party/README.md table row
  if (fs.existsSync(readmePath)) {
    const readmeText = fs.readFileSync(readmePath, 'utf8');
    const nextRow = `| \`${archiveName}\` | [dmlc/xgboost ${expected.xgboost}](${url}) (the release's source archive, with its \`dmlc-core\` and \`gputreeshap\` submodules) | \`${sha256}\` | Apache-2.0 (\`LICENSE\`) | As a static library, CPU only, with \`-DEAST_C_DATASCIENCE=ON\` |`;
    const nextReadme = readmeText.replace(/^\| `xgboost-src-[^`]+\.tar\.gz` \|.*$/m, nextRow);
    fs.writeFileSync(readmePath, nextReadme);
  }
  return true;
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'east-workspace-sync-c-datascience-deps' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
  });
}

async function syncLightgbm(expected, force) {
  const cmakePath = path.join(repoRoot, C_DATASCIENCE_PINS.cmakeLists);
  const readmePath = path.join(repoRoot, C_DATASCIENCE_PINS.thirdPartyReadme);
  const thirdPartyDir = path.join(repoRoot, C_DATASCIENCE_PINS.thirdPartyDir);

  const cmakeText = fs.readFileSync(cmakePath, 'utf8');
  const current = readCmakeLightgbmPin(cmakeText);
  const archiveName = `lightgbm-${expected.lightgbm}.tar.gz`;
  const archivePath = path.join(thirdPartyDir, archiveName);

  if (!force && current.version === expected.lightgbm && fs.existsSync(archivePath)) {
    console.log(`lightgbm: already aligned at ${expected.lightgbm}`);
    return false;
  }

  const meta = await fetchJson(`https://pypi.org/pypi/lightgbm/${expected.lightgbm}/json`);
  const sdist = (meta.urls ?? []).find((u) => u.packagetype === 'sdist');
  if (!sdist?.url) {
    throw new Error(`lightgbm: no sdist found on PyPI for ${expected.lightgbm}`);
  }
  console.error(`lightgbm: downloading ${sdist.url}`);
  const { sha256, bytes } = await streamUrlSha256(sdist.url, archivePath);
  console.log(`lightgbm: ${expected.lightgbm} — ${(bytes / 1048576).toFixed(2)} MB — ${sha256}`);

  for (const entry of fs.readdirSync(thirdPartyDir)) {
    if (/^lightgbm-.+\.tar\.gz$/.test(entry) && entry !== archiveName) {
      fs.rmSync(path.join(thirdPartyDir, entry));
      console.log(`lightgbm: removed old archive ${entry}`);
    }
  }

  let nextCmake = cmakeText.replace(
    /set\s*\(\s*EAST_LIGHTGBM_VERSION\s+[^\s)]+\s*\)/,
    `set(EAST_LIGHTGBM_VERSION ${expected.lightgbm})`,
  );
  nextCmake = nextCmake.replace(
    /(FetchContent_Declare\s*\(\s*lightgbm\b[\s\S]*?URL_HASH\s+SHA256=)[0-9a-fA-F]+/,
    `$1${sha256}`,
  );
  if (nextCmake === cmakeText && current.version !== expected.lightgbm) {
    throw new Error(`failed to update EAST_LIGHTGBM_VERSION / URL_HASH in ${C_DATASCIENCE_PINS.cmakeLists}`);
  }
  fs.writeFileSync(cmakePath, nextCmake);

  if (fs.existsSync(readmePath)) {
    const readmeText = fs.readFileSync(readmePath, 'utf8');
    const nextRow = `| \`${archiveName}\` | [microsoft/LightGBM ${expected.lightgbm}](${sdist.url}) (the PyPI release sdist, with its bundled \`fast_double_parser\`, \`fmt\` and \`eigen\` headers) | \`${sha256}\` | MIT (\`LICENSE\`) | As a static library, CPU only, with \`-DEAST_C_DATASCIENCE=ON\` |`;
    const nextReadme = readmeText.replace(/^\| `lightgbm-[^`]+\.tar\.gz` \|.*$/m, nextRow);
    fs.writeFileSync(readmePath, nextReadme);
  }
  return true;
}

async function syncNomad(expected, force) {
  const cmakePath = path.join(repoRoot, C_DATASCIENCE_PINS.cmakeLists);
  const readmePath = path.join(repoRoot, C_DATASCIENCE_PINS.thirdPartyReadme);
  const thirdPartyDir = path.join(repoRoot, C_DATASCIENCE_PINS.thirdPartyDir);

  const cmakeText = fs.readFileSync(cmakePath, 'utf8');
  const current = readCmakeNomadPin(cmakeText);
  const archiveName = `nomad-${expected.nomad}.tar.gz`;
  const archivePath = path.join(thirdPartyDir, archiveName);

  if (!force && current.version === expected.nomad && fs.existsSync(archivePath)) {
    console.log(`nomad: already aligned at ${expected.nomad}`);
    return false;
  }

  const url = `https://github.com/bbopt/nomad/archive/refs/tags/v.${expected.nomad}.tar.gz`;
  console.error(`nomad: downloading ${url}`);
  const { sha256, bytes } = await streamUrlSha256(url, archivePath);
  console.log(`nomad: ${expected.nomad} — ${(bytes / 1048576).toFixed(2)} MB — ${sha256}`);

  for (const entry of fs.readdirSync(thirdPartyDir)) {
    if (/^nomad-.+\.tar\.gz$/.test(entry) && entry !== archiveName) {
      fs.rmSync(path.join(thirdPartyDir, entry));
      console.log(`nomad: removed old archive ${entry}`);
    }
  }

  let nextCmake = cmakeText.replace(
    /set\s*\(\s*EAST_NOMAD_VERSION\s+[^\s)]+\s*\)/,
    `set(EAST_NOMAD_VERSION ${expected.nomad})`,
  );
  nextCmake = nextCmake.replace(
    /(FetchContent_Declare\s*\(\s*nomad\b[\s\S]*?URL_HASH\s+SHA256=)[0-9a-fA-F]+/,
    `$1${sha256}`,
  );
  if (nextCmake === cmakeText && current.version !== expected.nomad) {
    throw new Error(`failed to update EAST_NOMAD_VERSION / URL_HASH in ${C_DATASCIENCE_PINS.cmakeLists}`);
  }
  fs.writeFileSync(cmakePath, nextCmake);

  if (fs.existsSync(readmePath)) {
    const readmeText = fs.readFileSync(readmePath, 'utf8');
    const nextRow = `| \`${archiveName}\` | [bbopt/nomad v.${expected.nomad}](${url}) (the upstream release tarball, including \`ext/sgtelib\` and pre-generated \`Attribute/*.hpp\`) | \`${sha256}\` | LGPL-3.0 (\`LICENSE\`) | As a separate shared library (\`libnomad.so\`), dynamically linked for LGPL-3.0 compliance, with \`-DEAST_C_DATASCIENCE=ON\` |`;
    const nextReadme = readmeText.replace(/^\| `nomad-[^`]+\.tar\.gz` \|.*$/m, nextRow);
    fs.writeFileSync(readmePath, nextReadme);
  }
  return true;
}

async function syncOrtools(expected, force) {
  const scriptPath = path.join(repoRoot, C_DATASCIENCE_PINS.fetchOrtools);
  const scriptText = fs.readFileSync(scriptPath, 'utf8');
  const current = readOrtoolsPin(scriptText);

  if (!force && current.version === expected.ortoolsVersion && current.build === expected.ortoolsBuild) {
    console.log(`ortools: already aligned at ${expected.ortoolsBuild} (release ${expected.ortoolsVersion})`);
    return false;
  }

  const asset = `or-tools_amd64_almalinux-9_cpp_v${expected.ortoolsBuild}.tar.gz`;
  const url = `https://github.com/google/or-tools/releases/download/v${expected.ortoolsVersion}/${asset}`;
  console.error(`ortools: hashing ${url}`);
  const { sha256, bytes } = await streamUrlSha256(url);
  console.log(`ortools: ${expected.ortoolsBuild} — ${(bytes / 1048576).toFixed(1)} MB — ${sha256}`);

  const nextScript = scriptText
    .replace(/^VERSION=.*$/m, `VERSION=${expected.ortoolsVersion}`)
    .replace(/^BUILD=.*$/m, `BUILD=${expected.ortoolsBuild}`)
    .replace(/^(\s*SHA256=)"[^"]*"/m, `$1"${sha256}"`);
  fs.writeFileSync(scriptPath, nextScript);
  return true;
}

const { check, force, targets } = parseArgs(process.argv.slice(2));

if (check) {
  const { errors, expected } = cDatasciencePinErrorsFromDisk(repoRoot);
  if (errors.length > 0) {
    console.error('east-c-datascience native pins drifted from libs/east-py/uv.lock:');
    for (const e of errors) console.error(`  - ${e}`);
    console.error('\nRun `make -C libs/east-c sync-datascience-deps` (or `node scripts/sync-c-datascience-deps.mjs`) to sync.');
    process.exit(1);
  }
  console.log(`OK — east-c-datascience aligned to uv.lock (libtorch ${expected.torch}/${expected.cudaVariant ?? 'cpu'}, xgboost ${expected.xgboost}, lightgbm ${expected.lightgbm}, nomad ${expected.nomad}, ortools ${expected.ortoolsBuild})`);
  process.exit(0);
}

const lockText = fs.readFileSync(path.join(repoRoot, C_DATASCIENCE_PINS.lock), 'utf8');
const expected = expectedNativePins(lockText);
if (expected.errors.length > 0) {
  for (const e of expected.errors) console.error(`error: ${e}`);
  process.exit(1);
}

let changed = false;
if (targets.includes('libtorch')) changed = (await syncLibtorch(expected, force)) || changed;
if (targets.includes('xgboost')) changed = (await syncXgboost(expected, force)) || changed;
if (targets.includes('lightgbm')) changed = (await syncLightgbm(expected, force)) || changed;
if (targets.includes('nomad')) changed = (await syncNomad(expected, force)) || changed;
if (targets.includes('ortools')) changed = (await syncOrtools(expected, force)) || changed;

const verify = cDatasciencePinErrorsFromDisk(repoRoot);
if (verify.errors.length > 0) {
  console.error('\nPost-sync verification found remaining drift:');
  for (const e of verify.errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(changed ? '\nSynced and verified against libs/east-py/uv.lock.' : '\nAlready in sync with libs/east-py/uv.lock.');

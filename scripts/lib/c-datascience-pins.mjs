/**
 * Lockstep checks between `libs/east-py/uv.lock` and the third-party C++
 * libraries `east-c-datascience` links: libtorch, XGBoost, and OR-Tools.
 *
 * A model blob written by one runner is read by the other, and both run
 * the same compliance suites, so east-c-datascience's native pins must move
 * whenever `libs/east-py/uv.lock` moves. `scripts/check-version-drift.mjs`
 * runs this check on every PR; `scripts/sync-c-datascience-deps.mjs` updates
 * every pin and checked-in archive from `uv.lock`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { lockedVersions, lockedWheels } from './uv-lock.mjs';

/** Default repo-relative paths of the lock and the east-c-datascience pins. */
export const C_DATASCIENCE_PINS = {
  lock: 'libs/east-py/uv.lock',
  libtorchPins: 'libs/east-c/scripts/libtorch-pins.json',
  llamaPins: 'libs/east-c/scripts/llama-pins.json',
  cmakeLists: 'libs/east-c/packages/east-c-datascience/CMakeLists.txt',
  thirdPartyDir: 'libs/east-c/packages/east-c-datascience/third_party',
  thirdPartyReadme: 'libs/east-c/packages/east-c-datascience/third_party/README.md',
  fetchOrtools: 'libs/east-c/scripts/fetch-ortools.sh',
};

const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * Derive PyTorch's libtorch CUDA variant tag (`cu<major><minor>`) from a
 * `cuda-toolkit` version string in `uv.lock` (e.g. `13.2.2` → `cu132`).
 *
 * @param toolkitVersion - Locked `cuda-toolkit` version
 * @returns The `cuXYZ` tag, or `null` if the string lacks `<major>.<minor>`
 */
export function cudaVariantFromToolkit(toolkitVersion) {
  const m = /^(\d+)\.(\d+)/.exec(String(toolkitVersion).trim());
  return m ? `cu${m[1]}${m[2]}` : null;
}

/**
 * Derive OR-Tools' GitHub release tag version (`<major>.<minor>`) from its
 * PyPI build version (e.g. `9.15.6755` → `9.15`).
 *
 * @param buildVersion - Locked `ortools` version
 * @returns The `<major>.<minor>` release tag, or `null` if malformed
 */
export function ortoolsReleaseVersion(buildVersion) {
  const m = /^(\d+\.\d+)/.exec(String(buildVersion).trim());
  return m ? m[1] : null;
}

/**
 * Extract the pinned XGBoost version and SHA-256 from east-c-datascience's
 * `CMakeLists.txt`.
 *
 * @param cmakeText - Contents of `CMakeLists.txt`
 * @returns `{ version, sha256 }` (either field `null` if missing)
 */
export function readCmakeXgboostPin(cmakeText) {
  const verMatch = /set\s*\(\s*EAST_XGBOOST_VERSION\s+([^\s)]+)\s*\)/.exec(cmakeText);
  const blockMatch = /FetchContent_Declare\s*\(\s*xgboost\b([\s\S]*?)\)/.exec(cmakeText);
  const hashMatch = blockMatch ? /URL_HASH\s+SHA256=([0-9a-fA-F]+)/.exec(blockMatch[1]) : null;
  return {
    version: verMatch ? verMatch[1] : null,
    sha256: hashMatch ? hashMatch[1].toLowerCase() : null,
  };
}

/**
 * Extract the pinned LightGBM version and SHA-256 from east-c-datascience's
 * `CMakeLists.txt`.
 *
 * @param cmakeText - Contents of `CMakeLists.txt`
 * @returns `{ version, sha256 }` (either field `null` if missing)
 */
export function readCmakeLightgbmPin(cmakeText) {
  const verMatch = /set\s*\(\s*EAST_LIGHTGBM_VERSION\s+([^\s)]+)\s*\)/.exec(cmakeText);
  const blockMatch = /FetchContent_Declare\s*\(\s*lightgbm\b([\s\S]*?)\)/.exec(cmakeText);
  const hashMatch = blockMatch ? /URL_HASH\s+SHA256=([0-9a-fA-F]+)/.exec(blockMatch[1]) : null;
  return {
    version: verMatch ? verMatch[1] : null,
    sha256: hashMatch ? hashMatch[1].toLowerCase() : null,
  };
}

/**
 * Extract the pinned NOMAD version and SHA-256 from east-c-datascience's
 * `CMakeLists.txt`.
 *
 * @param cmakeText - Contents of `CMakeLists.txt`
 * @returns `{ version, sha256 }` (either field `null` if missing)
 */
export function readCmakeNomadPin(cmakeText) {
  const verMatch = /set\s*\(\s*EAST_NOMAD_VERSION\s+([^\s)]+)\s*\)/.exec(cmakeText);
  const blockMatch = /FetchContent_Declare\s*\(\s*nomad\b([\s\S]*?)\)/.exec(cmakeText);
  const hashMatch = blockMatch ? /URL_HASH\s+SHA256=([0-9a-fA-F]+)/.exec(blockMatch[1]) : null;
  return {
    version: verMatch ? verMatch[1] : null,
    sha256: hashMatch ? hashMatch[1].toLowerCase() : null,
  };
}

/**
 * Extract `VERSION`, `BUILD`, and `SHA256` from `libs/east-c/scripts/fetch-ortools.sh`.
 *
 * @param scriptText - Contents of `fetch-ortools.sh`
 * @returns `{ version, build, sha256 }` (any field `null` if missing)
 */
export function readOrtoolsPin(scriptText) {
  const verMatch = /^VERSION=([^\s#]+)/m.exec(scriptText);
  const buildMatch = /^BUILD=([^\s#]+)/m.exec(scriptText);
  const shaMatch = /^\s*SHA256="([^"]+)"/m.exec(scriptText);
  return {
    version: verMatch ? verMatch[1] : null,
    build: buildMatch ? buildMatch[1] : null,
    sha256: shaMatch ? shaMatch[1].toLowerCase() : null,
  };
}

/**
 * Read the single locked version of `name` from `lockText`, recording an error
 * if absent or split across multiple versions.
 */
function singleLocked(lockText, lockLabel, name, errors) {
  const versions = lockedVersions(lockText, name);
  if (versions.length === 0) {
    errors.push(`${lockLabel}: holds no ${name}`);
    return null;
  }
  if (versions.length > 1) {
    errors.push(`${lockLabel}: holds ${name} at ${versions.join(' and ')}: east-c-datascience expects one locked version`);
    return null;
  }
  return versions[0];
}

/**
 * Compute the native dependency versions expected by `east-c-datascience` from
 * `libs/east-py/uv.lock`.
 *
 * @param lockText - Contents of `libs/east-py/uv.lock`
 * @param lockLabel - Path label for error messages
 * @returns `{ torch, cudaVariant, xgboost, ortoolsBuild, ortoolsVersion, errors }`
 */
export function expectedNativePins(lockText, lockLabel = C_DATASCIENCE_PINS.lock) {
  const errors = [];
  const torch = singleLocked(lockText, lockLabel, 'torch', errors);
  const xgboost = singleLocked(lockText, lockLabel, 'xgboost', errors);
  const lightgbm = singleLocked(lockText, lockLabel, 'lightgbm', errors);
  const nomad = singleLocked(lockText, lockLabel, 'pynomadbbo', errors);
  const ortoolsBuild = singleLocked(lockText, lockLabel, 'ortools', errors);
  const ortoolsVersion = ortoolsBuild ? ortoolsReleaseVersion(ortoolsBuild) : null;
  if (ortoolsBuild && !ortoolsVersion) {
    errors.push(`${lockLabel}: ortools version '${ortoolsBuild}' has no <major>.<minor> prefix`);
  }

  // cuda-toolkit is optional (e.g. if a lock ever went CPU-only), but when
  // present in uv.lock its <major>.<minor> determines the CUDA libtorch variant
  // and its matching `nvidia-cudnn-cu<major>` wheel supplies the cuDNN 9
  // runtime sub-libraries (`libcudnn_cnn.so.9`, `libcudnn_ops.so.9`, ...) that
  // PyTorch's CUDA libtorch zip omits.
  const toolkits = lockedVersions(lockText, 'cuda-toolkit');
  let cudaVariant = null;
  let cudnn = null;
  if (toolkits.length === 1) {
    cudaVariant = cudaVariantFromToolkit(toolkits[0]);
    if (!cudaVariant) {
      errors.push(`${lockLabel}: cuda-toolkit version '${toolkits[0]}' has no <major>.<minor> prefix`);
    } else {
      const major = /^(\d+)/.exec(String(toolkits[0]).trim())?.[1];
      if (major) {
        const pkgName = `nvidia-cudnn-cu${major}`;
        const wheels = lockedWheels(lockText, pkgName, 'x86_64.whl');
        if (wheels.length === 1) {
          cudnn = { package: pkgName, ...wheels[0] };
        } else if (wheels.length > 1) {
          errors.push(`${lockLabel}: holds multiple x86_64 wheels for ${pkgName}`);
        }
      }
    }
  } else if (toolkits.length > 1) {
    errors.push(`${lockLabel}: holds cuda-toolkit at ${toolkits.join(' and ')}`);
  }

  return { torch, cudaVariant, cudnn, xgboost, lightgbm, nomad, ortoolsBuild, ortoolsVersion, errors };
}

/**
 * Pure lockstep verification between `uv.lock` and east-c-datascience's native
 * dependency pins (libtorch, XGBoost, OR-Tools).
 *
 * @param inputs - Parsed/raw contents and optional archive hash
 * @returns Error strings; empty when every native dep matches `uv.lock`
 */
export function cDatasciencePinErrors({
  lockText,
  libtorchPinsText,
  llamaPinsText = null,
  cmakeText,
  fetchOrtoolsText,
  xgboostArchiveSha256,
  lightgbmArchiveSha256,
  nomadArchiveSha256,
  paths = C_DATASCIENCE_PINS,
}) {
  const expected = expectedNativePins(lockText, paths.lock);
  const errors = [...expected.errors];

  // ── 1. libtorch (torch + CUDA variant) ───────────────────────────────
  let libtorch = null;
  try {
    libtorch = JSON.parse(libtorchPinsText);
  } catch (error) {
    errors.push(`${paths.libtorchPins}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (libtorch && typeof libtorch === 'object') {
    if (expected.torch && libtorch.version !== expected.torch) {
      errors.push(`${paths.libtorchPins}: libtorch is pinned at ${libtorch.version ?? '(missing)'}, but ${paths.lock} holds torch ${expected.torch}`);
    }
    const variants = libtorch.variants && typeof libtorch.variants === 'object' ? libtorch.variants : {};
    const requiredVariants = ['cpu', ...(expected.cudaVariant ? [expected.cudaVariant] : [])];
    for (const v of requiredVariants) {
      const sha = variants[v]?.sha256;
      if (typeof sha !== 'string' || !SHA256_RE.test(sha)) {
        errors.push(`${paths.libtorchPins}: missing or malformed SHA-256 for libtorch variant '${v}' (expected for torch ${expected.torch ?? '?'})`);
      }
    }
    if (expected.cudaVariant && expected.cudnn) {
      const pinned = variants[expected.cudaVariant]?.cudnn;
      if (!pinned || typeof pinned !== 'object') {
        errors.push(`${paths.libtorchPins}: missing 'cudnn' wheel pin on CUDA variant '${expected.cudaVariant}' (expected ${expected.cudnn.package} ${expected.cudnn.version})`);
      } else {
        if (pinned.version !== expected.cudnn.version) {
          errors.push(`${paths.libtorchPins}: cudnn is pinned at ${pinned.version ?? '(missing)'}, but ${paths.lock} holds ${expected.cudnn.package} ${expected.cudnn.version}`);
        }
        if (pinned.url !== expected.cudnn.url) {
          errors.push(`${paths.libtorchPins}: cudnn url does not match ${paths.lock}'s ${expected.cudnn.package} x86_64 wheel`);
        }
        if (typeof pinned.sha256 !== 'string' || !SHA256_RE.test(pinned.sha256) || (expected.cudnn.sha256 && pinned.sha256 !== expected.cudnn.sha256)) {
          errors.push(`${paths.libtorchPins}: cudnn sha256 ${pinned.sha256 ?? '(missing)'} does not match ${paths.lock} (${expected.cudnn.sha256 ?? '?'})`);
        }
      }
    }
  }

  // ── 2. XGBoost (CMakeLists.txt + checked-in source archive) ──────────
  const xgb = readCmakeXgboostPin(cmakeText);
  if (!xgb.version) {
    errors.push(`${paths.cmakeLists}: missing set(EAST_XGBOOST_VERSION ...)`);
  } else if (expected.xgboost && xgb.version !== expected.xgboost) {
    errors.push(`${paths.cmakeLists}: EAST_XGBOOST_VERSION is ${xgb.version}, but ${paths.lock} holds xgboost ${expected.xgboost}`);
  }
  if (!xgb.sha256 || !SHA256_RE.test(xgb.sha256)) {
    errors.push(`${paths.cmakeLists}: missing or malformed xgboost URL_HASH SHA256`);
  }
  if (xgb.version) {
    const archiveRel = `${paths.thirdPartyDir}/xgboost-src-${xgb.version}.tar.gz`;
    if (xgboostArchiveSha256 === null || xgboostArchiveSha256 === undefined) {
      errors.push(`${archiveRel}: checked-in source archive is missing`);
    } else if (xgb.sha256 && xgboostArchiveSha256 !== xgb.sha256) {
      errors.push(`${archiveRel}: SHA-256 ${xgboostArchiveSha256} does not match ${paths.cmakeLists} (${xgb.sha256})`);
    }
  }

  // ── 3. LightGBM (CMakeLists.txt + checked-in source archive) ─────────
  const lgb = readCmakeLightgbmPin(cmakeText);
  if (!lgb.version) {
    errors.push(`${paths.cmakeLists}: missing set(EAST_LIGHTGBM_VERSION ...)`);
  } else if (expected.lightgbm && lgb.version !== expected.lightgbm) {
    errors.push(`${paths.cmakeLists}: EAST_LIGHTGBM_VERSION is ${lgb.version}, but ${paths.lock} holds lightgbm ${expected.lightgbm}`);
  }
  if (!lgb.sha256 || !SHA256_RE.test(lgb.sha256)) {
    errors.push(`${paths.cmakeLists}: missing or malformed lightgbm URL_HASH SHA256`);
  }
  if (lgb.version) {
    const archiveRel = `${paths.thirdPartyDir}/lightgbm-${lgb.version}.tar.gz`;
    if (lightgbmArchiveSha256 === null || lightgbmArchiveSha256 === undefined) {
      errors.push(`${archiveRel}: checked-in source archive is missing`);
    } else if (lgb.sha256 && lightgbmArchiveSha256 !== lgb.sha256) {
      errors.push(`${archiveRel}: SHA-256 ${lightgbmArchiveSha256} does not match ${paths.cmakeLists} (${lgb.sha256})`);
    }
  }

  // ── 4. NOMAD (CMakeLists.txt + checked-in source archive) ────────────
  const nomad = readCmakeNomadPin(cmakeText);
  if (!nomad.version) {
    errors.push(`${paths.cmakeLists}: missing set(EAST_NOMAD_VERSION ...)`);
  } else if (expected.nomad && nomad.version !== expected.nomad) {
    errors.push(`${paths.cmakeLists}: EAST_NOMAD_VERSION is ${nomad.version}, but ${paths.lock} holds pynomadbbo ${expected.nomad}`);
  }
  if (!nomad.sha256 || !SHA256_RE.test(nomad.sha256)) {
    errors.push(`${paths.cmakeLists}: missing or malformed nomad URL_HASH SHA256`);
  }
  if (nomad.version) {
    const archiveRel = `${paths.thirdPartyDir}/nomad-${nomad.version}.tar.gz`;
    if (nomadArchiveSha256 === null || nomadArchiveSha256 === undefined) {
      errors.push(`${archiveRel}: checked-in source archive is missing`);
    } else if (nomad.sha256 && nomadArchiveSha256 !== nomad.sha256) {
      errors.push(`${archiveRel}: SHA-256 ${nomadArchiveSha256} does not match ${paths.cmakeLists} (${nomad.sha256})`);
    }
  }

  // ── 5. OR-Tools (fetch-ortools.sh) ───────────────────────────────────
  const ort = readOrtoolsPin(fetchOrtoolsText);
  if (!ort.version) {
    errors.push(`${paths.fetchOrtools}: missing VERSION=...`);
  } else if (expected.ortoolsVersion && ort.version !== expected.ortoolsVersion) {
    errors.push(`${paths.fetchOrtools}: VERSION is ${ort.version}, but ${paths.lock} holds ortools ${expected.ortoolsBuild} (release ${expected.ortoolsVersion})`);
  }
  if (!ort.build) {
    errors.push(`${paths.fetchOrtools}: missing BUILD=...`);
  } else if (expected.ortoolsBuild && ort.build !== expected.ortoolsBuild) {
    errors.push(`${paths.fetchOrtools}: BUILD is ${ort.build}, but ${paths.lock} holds ortools ${expected.ortoolsBuild}`);
  }
  if (!ort.sha256 || !SHA256_RE.test(ort.sha256)) {
    errors.push(`${paths.fetchOrtools}: missing or malformed SHA256`);
  }

  // ── 6. llama.cpp (llama-pins.json) ───────────────────────────────────
  if (llamaPinsText !== null && llamaPinsText !== undefined) {
    let llama = null;
    try {
      llama = JSON.parse(llamaPinsText);
    } catch (error) {
      errors.push(`${paths.llamaPins}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
    }
    if (llama && typeof llama === 'object') {
      if (typeof llama.tag !== 'string' || !llama.tag.trim()) {
        errors.push(`${paths.llamaPins}: missing or empty 'tag'`);
      }
      if (typeof llama.url !== 'string' || !llama.url.includes('{tag}')) {
        errors.push(`${paths.llamaPins}: 'url' must be a URL template containing '{tag}'`);
      }
      if (typeof llama.sha256 !== 'string' || !SHA256_RE.test(llama.sha256)) {
        errors.push(`${paths.llamaPins}: missing or malformed SHA-256`);
      }
    }
  }

  return errors;
}

/** Compute SHA-256 of a file on disk, or `null` if it does not exist. */
export function sha256FileIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/**
 * Read the lock and east-c-datascience pin files from `repoRoot` and return
 * any lockstep errors (plus the expected versions for reporting).
 */
export function cDatasciencePinErrorsFromDisk(repoRoot, paths = C_DATASCIENCE_PINS) {
  const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
  const lockText = read(paths.lock);
  const libtorchPinsText = read(paths.libtorchPins);
  const llamaPinsText = paths.llamaPins ? read(paths.llamaPins) : null;
  const cmakeText = read(paths.cmakeLists);
  const fetchOrtoolsText = read(paths.fetchOrtools);
  const xgb = readCmakeXgboostPin(cmakeText);
  const xgboostArchiveSha256 = xgb.version
    ? sha256FileIfExists(path.join(repoRoot, paths.thirdPartyDir, `xgboost-src-${xgb.version}.tar.gz`))
    : null;
  const lgb = readCmakeLightgbmPin(cmakeText);
  const lightgbmArchiveSha256 = lgb.version
    ? sha256FileIfExists(path.join(repoRoot, paths.thirdPartyDir, `lightgbm-${lgb.version}.tar.gz`))
    : null;
  const nomad = readCmakeNomadPin(cmakeText);
  const nomadArchiveSha256 = nomad.version
    ? sha256FileIfExists(path.join(repoRoot, paths.thirdPartyDir, `nomad-${nomad.version}.tar.gz`))
    : null;
  const expected = expectedNativePins(lockText, paths.lock);
  const errors = cDatasciencePinErrors({
    lockText,
    libtorchPinsText,
    llamaPinsText,
    cmakeText,
    fetchOrtoolsText,
    xgboostArchiveSha256,
    lightgbmArchiveSha256,
    nomadArchiveSha256,
    paths,
  });
  return { errors, expected };
}

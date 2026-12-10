import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  C_DATASCIENCE_PINS,
  cDatasciencePinErrors,
  cDatasciencePinErrorsFromDisk,
  cudaVariantFromToolkit,
  expectedNativePins,
  ortoolsReleaseVersion,
  readCmakeLightgbmPin,
  readCmakeNomadPin,
  readCmakeXgboostPin,
  readOrtoolsPin,
} from '../lib/c-datascience-pins.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);
const HEX_C = 'c'.repeat(64);
const HEX_D = 'd'.repeat(64);
const HEX_E = 'e'.repeat(64);
const HEX_F = 'f'.repeat(64);

const makeLock = (packages) => 'version = 1\n\n' + Object.entries(packages).flatMap(([name, versions]) =>
  versions.map((version) => `[[package]]\nname = "${name}"\nversion = "${version}"\nsource = { registry = "https://pypi.org/simple" }\n`)).join('\n');

const goodLock = makeLock({
  torch: ['2.15.0'],
  'cuda-toolkit': ['13.2.2'],
  xgboost: ['3.4.1'],
  lightgbm: ['4.6.0'],
  pynomadbbo: ['4.5.1'],
  ortools: ['9.15.6755'],
});

const goodLibtorch = JSON.stringify({
  version: '2.15.0',
  url: 'https://download.pytorch.org/libtorch/{variant}/libtorch-shared-with-deps-{version}%2B{variant}.zip',
  variants: {
    cpu: { sha256: HEX_A },
    cu132: { sha256: HEX_B },
  },
}, null, 2);

const goodCmake = `
set(EAST_XGBOOST_VERSION 3.4.1)
FetchContent_Declare(
    xgboost
    URL "\${CMAKE_CURRENT_SOURCE_DIR}/third_party/xgboost-src-\${EAST_XGBOOST_VERSION}.tar.gz"
    URL_HASH SHA256=${HEX_C}
)
set(EAST_LIGHTGBM_VERSION 4.6.0)
FetchContent_Declare(
    lightgbm
    URL "\${CMAKE_CURRENT_SOURCE_DIR}/third_party/lightgbm-\${EAST_LIGHTGBM_VERSION}.tar.gz"
    URL_HASH SHA256=${HEX_E}
)
set(EAST_NOMAD_VERSION 4.5.1)
FetchContent_Declare(
    nomad
    URL "\${CMAKE_CURRENT_SOURCE_DIR}/third_party/nomad-\${EAST_NOMAD_VERSION}.tar.gz"
    URL_HASH SHA256=${HEX_F}
)
`;

const goodOrtools = `#!/usr/bin/env bash
VERSION=9.15
BUILD=9.15.6755
SHA256="${HEX_D}"
`;

describe('east-c-datascience native dependency pins against libs/east-py/uv.lock', () => {
  it('derives CUDA variant tags and OR-Tools release tags cleanly', () => {
    assert.equal(cudaVariantFromToolkit('13.2.2'), 'cu132');
    assert.equal(cudaVariantFromToolkit('12.8.0'), 'cu128');
    assert.equal(cudaVariantFromToolkit('bad'), null);
    assert.equal(ortoolsReleaseVersion('9.15.6755'), '9.15');
    assert.equal(ortoolsReleaseVersion('10.0.1234'), '10.0');
    assert.equal(ortoolsReleaseVersion('bad'), null);
  });

  it('parses CMakeLists.txt xgboost, lightgbm, nomad and fetch-ortools.sh pins', () => {
    assert.deepEqual(readCmakeXgboostPin(goodCmake), { version: '3.4.1', sha256: HEX_C });
    assert.deepEqual(readCmakeLightgbmPin(goodCmake), { version: '4.6.0', sha256: HEX_E });
    assert.deepEqual(readCmakeNomadPin(goodCmake), { version: '4.5.1', sha256: HEX_F });
    assert.deepEqual(readOrtoolsPin(goodOrtools), { version: '9.15', build: '9.15.6755', sha256: HEX_D });
  });

  it('passes when libtorch, xgboost, lightgbm, nomad and ortools all match uv.lock', () => {
    const errors = cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      cmakeText: goodCmake,
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: HEX_C,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    });
    assert.deepEqual(errors, []);
  });

  it('flags libtorch version drift and missing CUDA variant', () => {
    const drifted = JSON.stringify({
      version: '2.10.0',
      url: 'https://example.invalid/{variant}/{version}',
      variants: { cpu: { sha256: HEX_A }, cu128: { sha256: HEX_B } },
    });
    const errors = cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: drifted,
      cmakeText: goodCmake,
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: HEX_C,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    });
    assert.equal(errors.length, 2);
    assert.match(errors[0], /libtorch is pinned at 2\.10\.0.*torch 2\.15\.0/);
    assert.match(errors[1], /variant 'cu132'/);
  });

  it('flags xgboost, lightgbm and nomad version drift, missing tarball, and SHA-256 mismatch', () => {
    const oldCmake = goodCmake.replace('3.4.1', '3.2.0');
    assert.match(cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      cmakeText: oldCmake,
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: HEX_C,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    })[0], /EAST_XGBOOST_VERSION is 3\.2\.0.*xgboost 3\.4\.1/);

    assert.match(cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      cmakeText: goodCmake,
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: null,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    })[0], /checked-in source archive is missing/);

    assert.match(cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      cmakeText: goodCmake,
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: HEX_A,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    })[0], /SHA-256 .* does not match/);

    assert.match(cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      cmakeText: goodCmake.replace('4.6.0', '4.5.0'),
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: HEX_C,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    })[0], /EAST_LIGHTGBM_VERSION is 4\.5\.0.*lightgbm 4\.6\.0/);

    assert.match(cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      cmakeText: goodCmake.replace('4.5.1', '4.4.0'),
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: HEX_C,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    })[0], /EAST_NOMAD_VERSION is 4\.4\.0.*pynomadbbo 4\.5\.1/);
  });

  it('flags ortools VERSION and BUILD drift', () => {
    const oldOrt = goodOrtools.replace('9.15', '9.14').replace('9.15.6755', '9.14.6206');
    const errors = cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      cmakeText: goodCmake,
      fetchOrtoolsText: oldOrt,
      xgboostArchiveSha256: HEX_C,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    });
    assert.equal(errors.length, 2);
    assert.match(errors[0], /VERSION is 9\.14/);
    assert.match(errors[1], /BUILD is 9\.14\.6206/);
  });

  it('reads expectedNativePins from a lock cleanly', () => {
    const exp = expectedNativePins(goodLock);
    assert.deepEqual(exp, {
      torch: '2.15.0',
      cudaVariant: 'cu132',
      xgboost: '3.4.1',
      lightgbm: '4.6.0',
      nomad: '4.5.1',
      ortoolsBuild: '9.15.6755',
      ortoolsVersion: '9.15',
      errors: [],
    });
  });

  it('holds for this repository\'s own uv.lock and east-c-datascience pins', () => {
    const { errors } = cDatasciencePinErrorsFromDisk(repoRoot, C_DATASCIENCE_PINS);
    assert.deepEqual(errors, []);
  });
});

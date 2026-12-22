import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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
import { fetchLibtorch } from '../../libs/east-c/packages/east-c-datascience/npm/fetch-libtorch.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);
const HEX_C = 'c'.repeat(64);
const HEX_D = 'd'.repeat(64);
const HEX_E = 'e'.repeat(64);
const HEX_F = 'f'.repeat(64);
const HEX_G = '1'.repeat(64);
const CUDNN_URL = 'https://files.pythonhosted.org/packages/example/nvidia_cudnn_cu13-9.26.0.51-py3-none-manylinux_2_27_x86_64.whl';

const makeLock = (packages, wheels = {}) => 'version = 1\n\n' + Object.entries(packages).flatMap(([name, versions]) =>
  versions.map((version) => {
    const whls = wheels[name] ?? [];
    const whlBlock = whls.length > 0
      ? `wheels = [\n${whls.map((w) => `  { url = "${w.url}", hash = "sha256:${w.sha256}" },`).join('\n')}\n]\n`
      : '';
    return `[[package]]\nname = "${name}"\nversion = "${version}"\nsource = { registry = "https://pypi.org/simple" }\n${whlBlock}`;
  })).join('\n');

const goodLock = makeLock({
  torch: ['2.15.0'],
  'cuda-toolkit': ['13.2.2'],
  'nvidia-cudnn-cu13': ['9.26.0.51'],
  xgboost: ['3.4.1'],
  lightgbm: ['4.6.0'],
  pynomadbbo: ['4.5.1'],
  ortools: ['9.15.6755'],
}, {
  'nvidia-cudnn-cu13': [{ url: CUDNN_URL, sha256: HEX_G }],
});

const goodLibtorch = JSON.stringify({
  version: '2.15.0',
  url: 'https://download.pytorch.org/libtorch/{variant}/libtorch-shared-with-deps-{version}%2B{variant}.zip',
  variants: {
    cpu: { sha256: HEX_A },
    cu132: { sha256: HEX_B, cudnn: { version: '9.26.0.51', url: CUDNN_URL, sha256: HEX_G } },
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
    assert.equal(errors.length, 3);
    assert.match(errors[0], /libtorch is pinned at 2\.10\.0.*torch 2\.15\.0/);
    assert.match(errors[1], /variant 'cu132'/);
    assert.match(errors[2], /missing 'cudnn' wheel pin/);
  });

  it('flags cuDNN version and SHA-256 drift on CUDA variant', () => {
    const drifted = JSON.stringify({
      version: '2.15.0',
      url: 'https://example.invalid/{variant}/{version}',
      variants: {
        cpu: { sha256: HEX_A },
        cu132: { sha256: HEX_B, cudnn: { version: '9.10.0.0', url: CUDNN_URL, sha256: HEX_A } },
      },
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
    assert.match(errors[0], /cudnn is pinned at 9\.10\.0\.0.*nvidia-cudnn-cu13 9\.26\.0\.51/);
    assert.match(errors[1], /cudnn sha256/);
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
      cudnn: { package: 'nvidia-cudnn-cu13', version: '9.26.0.51', url: CUDNN_URL, sha256: HEX_G },
      xgboost: '3.4.1',
      lightgbm: '4.6.0',
      nomad: '4.5.1',
      ortoolsBuild: '9.15.6755',
      ortoolsVersion: '9.15',
      errors: [],
    });
  });

  it('extracts cuDNN 9 sub-libraries beside libtorch on CUDA fetchLibtorch', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-libtorch-cudnn-'));
    try {
      const pkgDir = path.join(tmp, 'pkg');
      fs.mkdirSync(path.join(pkgDir, 'lib'), { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'lib', 'libeast-c-nn.so'), 'dummy');

      const torchZip = path.join(tmp, 'libtorch.zip');
      const cudnnWhl = path.join(tmp, 'cudnn.whl');
      execFileSync('python3', ['-c', `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('libtorch/lib/libtorch.so', b'torch-stub')
    z.writestr('libtorch/lib/libtorch_cuda.so', b'torch-cuda-stub')
    z.writestr('libtorch/lib/libcudnn.so.9', b'old-shim')
    z.writestr('libtorch/build-version', b'2.15.0+cu132\\n')
with zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('nvidia/cudnn/lib/libcudnn.so.9', b'cudnn-full-shim')
    z.writestr('nvidia/cudnn/lib/libcudnn_ops.so.9', b'cudnn-ops')
    z.writestr('nvidia/cudnn/lib/libcudnn_cnn.so.9', b'cudnn-cnn')
    z.writestr('nvidia/cudnn/lib/libcudnn_graph.so.9', b'cudnn-graph')
    z.writestr('nvidia/cudnn/include/cudnn.h', b'header-ignored')
`, torchZip, cudnnWhl]);

      const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      const torchSha = sha(torchZip);
      const cudnnSha = sha(cudnnWhl);
      fs.writeFileSync(path.join(pkgDir, 'libtorch-pins.json'), JSON.stringify({
        version: '2.15.0',
        url: 'https://example.invalid/{variant}/{version}.zip',
        variants: {
          cu132: {
            sha256: torchSha,
            cudnn: { version: '9.26.0.51', url: 'https://example.invalid/cudnn.whl', sha256: cudnnSha },
          },
        },
      }));

      const msg = await fetchLibtorch({ dir: pkgDir, variant: 'cu132', archive: torchZip, cudnnArchive: cudnnWhl });
      assert.match(msg, /cuDNN 9\.26\.0\.51/);
      const libDir = path.join(pkgDir, 'libtorch', 'lib');
      assert.equal(fs.readFileSync(path.join(libDir, 'libcudnn.so.9'), 'utf8'), 'cudnn-full-shim');
      assert.equal(fs.readFileSync(path.join(libDir, 'libcudnn_ops.so.9'), 'utf8'), 'cudnn-ops');
      assert.equal(fs.readFileSync(path.join(libDir, 'libcudnn_cnn.so.9'), 'utf8'), 'cudnn-cnn');
      assert.equal(fs.readFileSync(path.join(libDir, 'libcudnn_graph.so.9'), 'utf8'), 'cudnn-graph');
      assert.equal(fs.existsSync(path.join(libDir, 'cudnn.h')), false);

      // Idempotent second call when stamp matches (including cuDNN hash)
      const msg2 = await fetchLibtorch({ dir: pkgDir, variant: 'cu132', archive: torchZip, cudnnArchive: cudnnWhl });
      assert.match(msg2, /already at/);

      // Rejects a corrupted cuDNN wheel
      const badWhl = path.join(tmp, 'bad.whl');
      fs.writeFileSync(badWhl, 'corrupt');
      await assert.rejects(
        () => fetchLibtorch({ dir: pkgDir, variant: 'cu132', force: true, archive: torchZip, cudnnArchive: badWhl }),
        /SHA-256 does not match/,
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('flags malformed llama-pins.json entries', () => {
    const badLlama = JSON.stringify({ tag: '', url: 'https://example.invalid/no-placeholder', sha256: 'short' });
    const errors = cDatasciencePinErrors({
      lockText: goodLock,
      libtorchPinsText: goodLibtorch,
      llamaPinsText: badLlama,
      cmakeText: goodCmake,
      fetchOrtoolsText: goodOrtools,
      xgboostArchiveSha256: HEX_C,
      lightgbmArchiveSha256: HEX_E,
      nomadArchiveSha256: HEX_F,
    });
    assert.equal(errors.length, 3);
    assert.match(errors[0], /missing or empty 'tag'/);
    assert.match(errors[1], /'\{tag\}'/);
    assert.match(errors[2], /missing or malformed SHA-256/);
  });

  it('holds for this repository\'s own uv.lock and east-c-datascience pins', () => {
    const { errors } = cDatasciencePinErrorsFromDisk(repoRoot, C_DATASCIENCE_PINS);
    assert.deepEqual(errors, []);
  });
});

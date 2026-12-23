import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shipsTests, testFiles } from '../lib/packed-tests.mjs';

describe('the spec and test files a tarball holds', () => {
  it('finds a compiled spec in each form tsc writes, and a test, at any depth', () => {
    const files = [
      'dist/src/index.js',
      'dist/src/analyze.spec.js',
      'dist/src/analyze.spec.js.map',
      'dist/src/analyze.spec.d.ts',
      'dist/src/analyze.spec.d.ts.map',
      'dist/src/serialization/beast2/v5/aliasing.spec.js',
      'dist/src/analyze.decoded.spec.js',
      'dist/check.test.mjs',
      'src/record.spec.ts',
    ];
    assert.deepEqual(testFiles(files), files.slice(1));
  });

  it('passes the files a package ships: code, examples, and names that only contain spec or test', () => {
    assert.deepEqual(testFiles([
      'dist/src/index.js',
      'dist/test/layout/box.examples.js',
      'dist/src/spec.js',
      'dist/src/test.js',
      'dist/src/inspect.js',
      'dist/src/testing/index.js',
      'dist/src/contest.d.ts',
      'dist/src/specs/index.js',
      'package.json',
      'README.md',
    ]), []);
  });

  it('passes a scaffolder\'s templates, the files of the project it writes, and no other directory\'s', () => {
    assert.deepEqual(testFiles(['templates/east/src/index.spec.ts', 'dist/templates/index.spec.js']), ['dist/templates/index.spec.js']);
  });

  it('names the package and its first five spec and test files', () => {
    const tests = ['a.spec.js', 'b.spec.js', 'c.spec.js', 'd.spec.js', 'e.spec.js', 'f.spec.js'];
    assert.equal(shipsTests({ name: '@elaraai/pkg', version: '1.0.0' }, tests.slice(0, 1)), '  SHIPS TESTS: @elaraai/pkg@1.0.0\'s tarball holds 1 spec or test file(s): a.spec.js');
    assert.equal(shipsTests({ name: '@elaraai/pkg', version: '1.0.0' }, tests), '  SHIPS TESTS: @elaraai/pkg@1.0.0\'s tarball holds 6 spec or test file(s): a.spec.js, b.spec.js, c.spec.js, d.spec.js, e.spec.js, …');
  });
});

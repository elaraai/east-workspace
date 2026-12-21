import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { C_PACKAGES, C_RULES, cSourceErrors, cSources, codeOf, compiledSources, findingsIn } from '../lib/c-sources.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const spaces = (count) => ' '.repeat(count);

/** A file no rule allows anything. */
const anywhere = 'east-c-std/src/example.c';

/** What the rules refuse in a source: each finding's rule and the text it names. */
const faults = (source, file = anywhere) => findingsIn(file, source)
  .filter((finding) => !finding.allowed)
  .map((finding) => `${finding.rule.id} ${finding.text}`);

const ruleOf = (id) => C_RULES.find((rule) => rule.id === id);

describe('a C source with its comments and literals blanked', () => {
  it('blanks a line comment and keeps the line', () => {
    assert.equal(codeOf('x(); // strcpy(a, b)\ny();'), `x(); ${spaces(15)}\ny();`);
  });

  it('blanks a line comment a backslash carries onto the next line', () => {
    assert.equal(codeOf('// a \\\nstrcpy(a, b)\nf();'), `${spaces(6)}\n${spaces(12)}\nf();`);
  });

  it('blanks a block comment across lines, each line the length it was', () => {
    assert.equal(codeOf('a /* one\ntwo */ b'), `a ${spaces(6)}\n${spaces(6)} b`);
    assert.equal(codeOf('a /* never closed\nstrcpy(a, b)'), `a ${spaces(15)}\n${spaces(12)}`);
  });

  it('blanks a string, an escaped quote inside it included', () => {
    assert.equal(codeOf('p("a\\"b; strcpy(", x);'), `p(${spaces(15)}, x);`);
  });

  it('blanks a character literal, so a quote in one opens no string', () => {
    assert.equal(codeOf('c == \'"\' ? strcat : f'), `c == ${spaces(3)} ? strcat : f`);
    assert.equal(codeOf('c == \'\\\'\' ? g : f'), `c == ${spaces(4)} ? g : f`);
  });

  it('reads a quote after a digit as a digit separator, not a literal', () => {
    const source = 'n = 1\'000\'000; sprintf(b, f);';
    assert.equal(codeOf(source), source);
    assert.deepEqual(faults(source), ['unbounded-write sprintf']);
  });

  it('blanks a C++ raw string to its own closing tag', () => {
    assert.equal(codeOf('s = R"x(sprintf(")x"; strcpy(a, b);'), `s = R${spaces(15)}; strcpy(a, b);`);
  });

  it('ends a string nothing closes at its line, so the next line is still read', () => {
    assert.deepEqual(faults('a = "abc\nsprintf(b, f);'), ['unbounded-write sprintf']);
  });

  it('keeps every line and every length, so a place in it is the place in the source', () => {
    const source = fs.readFileSync(path.join(repoRoot, C_PACKAGES, 'east-c/src/values.c'), 'utf8');
    const code = codeOf(source);
    assert.equal(code.length, source.length);
    assert.deepEqual(code.split('\n').map((line) => line.length), source.split('\n').map((line) => line.length));
  });
});

describe("East's rules for C", () => {
  it('refuses a write that does not know its buffer, and passes one that does', () => {
    assert.deepEqual(faults('sprintf(b, "%d", n); vsprintf(b, f, ap); strcpy(a, b); strcat(a, b); gets(a);'), [
      'unbounded-write sprintf',
      'unbounded-write vsprintf',
      'unbounded-write strcpy',
      'unbounded-write strcat',
      'unbounded-write gets',
    ]);
    assert.deepEqual(faults('snprintf(b, sizeof b, "%d", n); memcpy(a, b, n); strncat(a, b, n); strncpy(a, b, n);'), []);
  });

  it('reads a call by its own name: not a member, a longer name, a comment or a string', () => {
    assert.deepEqual(faults('out->sprintf(b); out.strcpy(a, b); my_sprintf(b); sprintf_s(b, n, f);'), []);
    assert.deepEqual(faults('/* sprintf(b, f) */ puts("strcpy(a, b)"); // gets(a)'), []);
    assert.deepEqual(faults('sprintf\n    (b, f);'), ['unbounded-write sprintf']);
  });

  it("refuses the C library's float parsers, and passes the runtime's", () => {
    assert.deepEqual(faults('strtod(s, &end); strtof(s, 0); strtold(s, 0); atof(s);'), [
      'float-text strtod',
      'float-text strtof',
      'float-text strtold',
      'float-text atof',
    ]);
    assert.deepEqual(faults('east_strtod_c(s, &end); strtol(s, &end, 10); strtoull(s, &end, 10);'), []);
    assert.deepEqual(faults('return strtod(text, end_out);', 'east-c/src/values.c'), [], 'the function that wraps it');
  });

  it('refuses assert, and passes a static assertion', () => {
    assert.deepEqual(faults('assert(n > 0);'), ['assert assert']);
    assert.deepEqual(faults('static_assert(sizeof(x) == 8, "x"); _Static_assert(1, "y"); CU_ASSERT(n > 0);'), []);
  });

  it('refuses a change of the process locale, outside the gates that prove a float is read under one', () => {
    const source = 'setlocale(LC_NUMERIC, "de_DE.UTF-8");';
    assert.deepEqual(faults(source), ['process-locale setlocale']);
    assert.deepEqual(faults(source, 'east-c/tests/test_east_text.c'), []);
  });

  it("refuses a read of a Set's or Dict's store, however it is spaced, and passes the functions", () => {
    assert.deepEqual(
      faults('v->data.set.items[i]; v->data.dict.keys[i]; v->data.dict.values[i]; v->data . set . tree; v.data.dict.dirty; v->data.set.cap;'),
      [
        'collection-store data.set.items',
        'collection-store data.dict.keys',
        'collection-store data.dict.values',
        'collection-store data.set.tree',
        'collection-store data.dict.dirty',
        'collection-store data.set.cap',
      ],
    );
    assert.deepEqual(faults('east_set_at(v, i); east_dict_key_at(v, i); east_dict_val_at(v, i); east_set_len(v);'), []);
    assert.deepEqual(faults('v->data.set.elem_type; v->data.dict.key_type; v->data.dict.val_type; t->data.dict.key; t->data.dict.value;'), [], 'what a collection is of is not its store');
    assert.deepEqual(faults('v->data.set.items[0];', 'east-c/src/values.c'), [], "the collection's own code");
  });

  it("refuses a read of a value's collector header outside the core, and passes the core", () => {
    const source = 'v->iter_lock++; v->gc_refs; head.gc_tracked;';
    assert.deepEqual(faults(source), [
      'collector-header ->iter_lock',
      'collector-header ->gc_refs',
      'collector-header .gc_tracked',
    ]);
    assert.deepEqual(faults(source, 'east-c/src/compiler.c'), []);
    assert.deepEqual(faults(source, 'east-c/include/east/gc.h'), []);
    assert.deepEqual(faults(source, 'east-c/tests/test_gc.c'), [
      'collector-header ->iter_lock',
      'collector-header ->gc_refs',
      'collector-header .gc_tracked',
    ], "a core test is outside the core's sources");
    assert.deepEqual(faults('int iter_lock = 0; east_value_iter_locked(v); east_value_is_tracked(v);'), []);
  });

  it('refuses two East strings handed to a C comparison, and passes one compared with plain text', () => {
    assert.deepEqual(faults('if (strcmp(a->data.string.data, b->data.string.data) == 0) return;'), ['value-compared-by-hand strcmp']);
    assert.deepEqual(faults('memcmp(a->data.string.data, b->data.string.data, a->data.string.len);'), ['value-compared-by-hand memcmp']);
    assert.deepEqual(faults('if (strncmp(a->data.string.data,\n            b->data.string.data, n) == 0) return;'), ['value-compared-by-hand strncmp'], 'across lines');
    assert.deepEqual(faults('strcmp(k->data.string.data, "a") == 0;'), []);
    assert.deepEqual(
      faults('strcmp(a->data.string.data, name) == 0 && strcmp(b->data.string.data, name) == 0;'),
      [],
      'two calls, each with one East string',
    );
    assert.deepEqual(faults('strcmp(name_of(a->data.string.data), other) == 0;'), []);
    assert.deepEqual(faults('east_value_equal(a, b); east_value_compare(a, b);'), []);
  });

  it('refuses two East floats either side of == or !=, and passes one against a number', () => {
    assert.deepEqual(faults('if (a->data.float64 == b->data.float64) return;'), ['value-compared-by-hand ==']);
    assert.deepEqual(faults('ok = x->data.float64 != y->data.float64;'), ['value-compared-by-hand !=']);
    assert.deepEqual(faults('ok = d->data.float64 == 1.5;'), []);
    assert.deepEqual(faults('ok = a->data.float64 == 1.5 && b->data.float64 == 2.5;'), []);
    assert.deepEqual(faults('a->data.float64 = b->data.float64;'), [], 'an assignment');
    assert.deepEqual(faults('ok = a->data.float64 <= b->data.float64;'), [], 'an order of two numbers is the numbers\'');
    assert.deepEqual(faults('a->data.float64 == b->data.float64;', 'east-c/src/values.c'), [], 'where East decides it');
  });

  it('says where a finding is, why it is one and what to write', () => {
    assert.deepEqual(
      cSourceErrors([{ file: anywhere, source: 'int f(void)\n{\n    sprintf(buf, "%d", n);\n}\n' }], [ruleOf('unbounded-write')]),
      [
        'libs/east-c/packages/east-c-std/src/example.c:3:5: sprintf() writes as many bytes as its arguments are long, whatever the buffer holds. '
        + 'Use snprintf with the buffer\'s size (to size an allocation: snprintf(NULL, 0, …) first), or memcpy with a length already checked. [unbounded-write]',
      ],
    );
    assert.deepEqual(
      cSourceErrors([{ file: anywhere, source: '    EastValue *first = v->data.set.items[0];\n' }], [{ ...ruleOf('collection-store'), only: [] }]),
      [
        'libs/east-c/packages/east-c-std/src/example.c:1:27: data.set.items reads a Set\'s or Dict\'s store: '
        + 'its arrays are a cache of the tree once the collection has outgrown them, stale until it is synced. '
        + 'Use east_set_at, east_dict_key_at, east_dict_val_at, east_set_len, east_dict_len (east/values.h). [collection-store]',
      ],
    );
  });

  it('lists findings in the order they are in the file', () => {
    assert.deepEqual(
      findingsIn(anywhere, 'assert(a);\nstrcpy(a, b); atof(s);\n').map((finding) => `${finding.line}:${finding.column} ${finding.text}`),
      ['1:1 assert', '2:1 strcpy', '2:15 atof'],
    );
  });
});

describe('the files a rule allows', () => {
  const rule = { id: 'no-foo', calls: ['foo'], why: 'is not allowed', instead: 'bar', only: ['pkg/src/wrap.c', 'pkg/tests/'] };
  const wrap = { file: 'pkg/src/wrap.c', source: 'foo();' };
  const gate = { file: 'pkg/tests/deep/test_wrap.c', source: 'foo();' };

  it('passes a finding in an allowed file and under an allowed directory', () => {
    assert.deepEqual(cSourceErrors([wrap, gate], [rule]), []);
  });

  it('refuses the same call anywhere else', () => {
    assert.deepEqual(cSourceErrors([wrap, gate, { file: 'pkg/src/other.c', source: 'foo();' }], [rule]), [
      'libs/east-c/packages/pkg/src/other.c:1:1: foo() is not allowed. Use bar. [no-foo]',
    ]);
    assert.deepEqual(cSourceErrors([wrap, gate, { file: 'pkg/src/wrap.c.orig', source: 'foo();' }], [rule]), [
      'libs/east-c/packages/pkg/src/wrap.c.orig:1:1: foo() is not allowed. Use bar. [no-foo]',
    ], 'a file is allowed by its whole path');
  });

  it('refuses an allowance nothing needs any more, a file or a directory', () => {
    assert.deepEqual(cSourceErrors([{ ...wrap, source: 'bar();' }, gate], [rule]), [
      "scripts/lib/c-sources.mjs: pkg/src/wrap.c is allowed no-foo and nothing there needs it: drop it from the rule's `only`",
    ]);
    assert.deepEqual(cSourceErrors([wrap], [rule]), [
      "scripts/lib/c-sources.mjs: pkg/tests/ is allowed no-foo and nothing there needs it: drop it from the rule's `only`",
    ]);
    assert.deepEqual(cSourceErrors([gate], [rule]), [
      "scripts/lib/c-sources.mjs: pkg/src/wrap.c is allowed no-foo and nothing there needs it: drop it from the rule's `only`",
    ], 'a file that is gone');
  });
});

describe("this repository's C sources", () => {
  it('hold the rules, and every allowance is needed', () => {
    assert.deepEqual(cSourceErrors(cSources(path.join(repoRoot, C_PACKAGES))), []);
  });

  it('are found: the core, std, the CLI and the data-science package', () => {
    const files = cSources(path.join(repoRoot, C_PACKAGES)).map(({ file }) => file);
    for (const expected of [
      'east-c/src/values.c',
      'east-c/include/east/values.h',
      'east-c/tests/test_east_text.c',
      'east-c-std/src/fs.c',
      'east-c-cli/src/main.c',
      'east-c-datascience/src/xgboost.cc',
    ]) {
      assert.ok(files.includes(expected), `${expected} is walked`);
    }
    assert.deepEqual(files.filter((file) => /(?:^|\/)(?:_deps|third_party|node_modules|build[^/]*)\//.test(file)), []);
  });

  it('are walked without build trees, fetched dependencies or anything that is not C', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c-sources-'));
    try {
      for (const file of ['b.c', 'a/x.h', 'a/y.cc', 'a/z.cpp', 'a/w.hpp', 'a/notes.txt', 'build/gen.c', 'build-asan/gen.c', '_deps/dep/dep.c', 'third_party/lib.c', 'node_modules/pkg/addon.c']) {
        fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), `/* ${file} */\n`);
      }
      assert.deepEqual(cSources(root), [
        { file: 'a/w.hpp', source: '/* a/w.hpp */\n' },
        { file: 'a/x.h', source: '/* a/x.h */\n' },
        { file: 'a/y.cc', source: '/* a/y.cc */\n' },
        { file: 'a/z.cpp', source: '/* a/z.cpp */\n' },
        { file: 'b.c', source: '/* b.c */\n' },
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the sources a compile database compiles that are East's own", () => {
  const packages = path.join(repoRoot, C_PACKAGES);
  const build = path.join(repoRoot, 'libs/east-c/build-tidy');

  it("keeps a file under the packages, absolute or from the entry's directory, once, in path order", () => {
    assert.deepEqual(compiledSources([
      { directory: build, file: path.join(packages, 'east-c-std/src/fs.c') },
      { directory: path.join(packages, 'east-c'), file: 'src/values.c' },
      { directory: build, file: path.join(packages, 'east-c/src/values.c') },
      { directory: build, file: '../packages/east-c/tests/test_east_text.c' },
    ], packages), [
      path.join(packages, 'east-c-std/src/fs.c'),
      path.join(packages, 'east-c/src/values.c'),
      path.join(packages, 'east-c/tests/test_east_text.c'),
    ]);
  });

  it('leaves out what a build fetches or generates, and anything outside the packages', () => {
    assert.deepEqual(compiledSources([
      { directory: build, file: path.join(build, '_deps/pcre2-src/src/pcre2_compile.c') },
      { directory: build, file: path.join(packages, 'east-c/build/generated.c') },
      { directory: build, file: path.join(packages, 'east-c-datascience/_deps/xgboost-src/src/c_api/c_api.cc') },
      { directory: build, file: path.join(packages, 'east-c/third_party/btree.c') },
      { directory: build, file: path.join(repoRoot, 'libs/east-py/packages/east-py/src/bridge.c') },
      { directory: build, file: `${packages}-old/east-c/src/values.c` },
      { directory: build, file: packages },
    ], packages), []);
  });
});

describe('the rules themselves', () => {
  it('each have an id of their own, one way of finding, and say why and what to write', () => {
    const ids = C_RULES.map((rule) => rule.id);
    assert.deepEqual([...new Set(ids)], ids);
    for (const rule of C_RULES) {
      const ways = [rule.calls, rule.pattern, rule.match].filter((way) => way !== undefined);
      assert.equal(ways.length, 1, `${rule.id} finds one way`);
      assert.ok(rule.why.length > 0 && rule.instead.length > 0, `${rule.id} says why and what to write`);
      if (rule.calls === undefined) assert.ok(rule.what.length > 0, `${rule.id} says what it found`);
      assert.ok(Array.isArray(rule.only), `${rule.id} lists the files it allows`);
    }
  });

  it('are the rules the convention page lists, each one and no other', () => {
    const page = fs.readFileSync(path.join(repoRoot, 'docs/conventions/EAST_C_INTEROP.md'), 'utf8');
    const listed = [...page.matchAll(/^\| `([a-z-]+)` \| \d+ \|/gm)].map((row) => row[1]);
    assert.deepEqual([...listed].sort(), C_RULES.map((rule) => rule.id).sort());
  });

  it('allow only files that are there', () => {
    for (const rule of C_RULES) {
      for (const entry of rule.only) {
        assert.ok(fs.existsSync(path.join(repoRoot, C_PACKAGES, entry)), `${rule.id} allows ${entry}`);
      }
    }
  });
});

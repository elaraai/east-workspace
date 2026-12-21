import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CHEAT_SHEETS,
  KINDS,
  LANGUAGES,
  RULES_PAGE,
  SHEETS,
  cheatSheetErrors,
  cheatSheetRules,
  pythonRuleNames,
  readCell,
  readRulesPage,
  registries,
  ruleTableErrors,
  typescriptRuleNames,
} from '../lib/rule-table.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Three small registries: one rule all three have, one two share, one each alone. */
const RULES = {
  TypeScript: ['no-host-compare', 'no-host-print', 'no-js-thing'],
  Python: ['no-host-compare', 'no-host-print', 'no-python-thing'],
  C: ['compared-by-hand', 'no-host-compare'],
};

const REASON = 'C authors no East program, so a rule over a body has no C source to read';

/** A page over RULES that holds, as lines; a test changes one and says what fails. */
const page = (change = (lines) => lines) => change([
  '| Rule | TypeScript | Python | C |',
  '|---|---|---|---|',
  '| `no-host-compare` | yes | yes | yes |',
  '| `no-host-print` | yes | yes | unread: c-print |',
  '| `no-js-thing` | yes | `no-python-thing` | n/a: c-runs-programs |',
  '| `no-python-thing` | `no-js-thing` | yes | n/a: c-runs-programs |',
  '| `compared-by-hand` | `no-host-compare`, `no-host-print` | not yet: py-by-hand | yes |',
  '',
  '| Key | Kind | Reason |',
  '|---|---|---|',
  `| c-runs-programs | n/a | ${REASON} |`,
  '| c-print | unread | A float written with `%g` reads as any other printf, and nothing refuses it |',
  '| py-by-hand | not yet | python compares two values by hand and no rule reads it from the source |',
]).join('\n');

/** The page with one line replaced. */
const withLine = (from, to) => page((lines) => lines.map((line) => (line === from ? to : line)));

describe('a cell of the table', () => {
  it('says the language has the rule', () => {
    assert.deepEqual(readCell('yes'), { has: true });
  });

  it('names the rules that hold the mistake there', () => {
    assert.deepEqual(readCell('`no-host-compare`'), { held: ['no-host-compare'] });
    assert.deepEqual(readCell('`no-host-compare`, `no-host-print`'), { held: ['no-host-compare', 'no-host-print'] });
  });

  it('gives a reason by its kind and its key', () => {
    for (const kind of Object.keys(KINDS)) assert.deepEqual(readCell(`${kind}: c-runs-programs`), { kind, key: 'c-runs-programs' });
  });

  it('is nothing else: an empty cell, a bare key, a kind of its own, a name out of backticks, prose', () => {
    for (const text of ['', 'no', 'Yes', 'c-runs-programs', 'never: c-runs-programs', 'n/a', 'n/a:', 'no-host-compare', '`no-host-compare` and more', 'n/a: C runs programs']) {
      assert.equal(readCell(text), undefined, text);
    }
  });
});

describe('the page read', () => {
  it('gives each rule its row and each key its reason, with the line each is on', () => {
    const { rows, reasons } = readRulesPage(page());
    assert.deepEqual(rows.map((row) => row.rule), ['no-host-compare', 'no-host-print', 'no-js-thing', 'no-python-thing', 'compared-by-hand']);
    assert.deepEqual(rows[2], { rule: 'no-js-thing', line: 5, cells: { TypeScript: 'yes', Python: '`no-python-thing`', C: 'n/a: c-runs-programs' } });
    assert.deepEqual(reasons[0], { key: 'c-runs-programs', kind: 'n/a', reason: REASON, line: 11 });
    assert.deepEqual(reasons.map((entry) => entry.key), ['c-runs-programs', 'c-print', 'py-by-hand']);
  });

  it('reads no row from a table of another shape, a heading or prose', () => {
    const { rows, reasons } = readRulesPage(['# Rules', '| Cell | Means |', '|---|---|', '| `yes` | The language has the rule |', '| rule names | Held under those names |', 'A `no-host-compare` in a sentence.'].join('\n'));
    assert.deepEqual([rows, reasons], [[], []]);
  });
});

describe('the table held to the registries', () => {
  it('holds when every rule has a row and every cell is what the registries say', () => {
    assert.deepEqual(ruleTableErrors(page(), RULES), []);
  });

  it('fails for a rule with no row, naming its language', () => {
    const errors = ruleTableErrors(page((lines) => lines.filter((line) => !line.startsWith('| `no-python-thing`'))), RULES);
    assert.deepEqual(errors, [
      `${RULES_PAGE}: the Python rule \`no-python-thing\` has no row: add one, and say for each other language \`yes\`, the rules that hold the mistake there, or why none does`,
    ]);
  });

  it('fails for a rule a registry gained, in every language that has it', () => {
    const errors = ruleTableErrors(page(), { ...RULES, TypeScript: [...RULES.TypeScript, 'no-new-thing'], Python: [...RULES.Python, 'no-new-thing'] });
    assert.deepEqual(errors.map((error) => error.replace(/: add one.*$/, '')), [
      `${RULES_PAGE}: the TypeScript rule \`no-new-thing\` has no row`,
      `${RULES_PAGE}: the Python rule \`no-new-thing\` has no row`,
    ]);
  });

  it('fails for a row that names no rule, and for a rule with two rows', () => {
    const dropped = ruleTableErrors(page(), { ...RULES, C: ['no-host-compare'] });
    assert.ok(dropped.some((error) => error.includes('`compared-by-hand` is no rule of any language')), dropped.join('\n'));
    const twice = ruleTableErrors(page((lines) => [...lines.slice(0, 3), '| `no-host-compare` | yes | yes | yes |', ...lines.slice(3)]), RULES);
    assert.deepEqual(twice, [`${RULES_PAGE}:4: \`no-host-compare\` has a row at line 3 already: a rule has one`]);
  });

  it('fails for a yes where the language has no such rule', () => {
    const errors = ruleTableErrors(withLine('| `no-js-thing` | yes | `no-python-thing` | n/a: c-runs-programs |', '| `no-js-thing` | yes | yes | n/a: c-runs-programs |'), RULES);
    assert.deepEqual(errors, [`${RULES_PAGE}:5: \`no-js-thing\`, Python: says yes, and Python has no rule of that name`]);
  });

  it('fails for anything but yes where the language has the rule', () => {
    const errors = ruleTableErrors(withLine('| `no-host-print` | yes | yes | unread: c-print |', '| `no-host-print` | yes | `no-python-thing` | unread: c-print |'), RULES);
    assert.deepEqual(errors, [`${RULES_PAGE}:4: \`no-host-print\`, Python: Python has this rule: its cell is \`yes\``]);
  });

  it('fails for a rule named as holding the mistake that the language does not have', () => {
    const errors = ruleTableErrors(withLine('| `no-python-thing` | `no-js-thing` | yes | n/a: c-runs-programs |', '| `no-python-thing` | `no-python-thing` | yes | n/a: c-runs-programs |'), RULES);
    assert.deepEqual(errors, [`${RULES_PAGE}:6: \`no-python-thing\`, TypeScript: \`no-python-thing\` is not a TypeScript rule`]);
  });

  it('fails for a cell left empty, and one that says something else', () => {
    const empty = ruleTableErrors(withLine('| `no-host-print` | yes | yes | unread: c-print |', '| `no-host-print` | yes | yes |  |'), RULES);
    assert.match(empty[0], /`no-host-print`, C: "" is not a cell/);
    const prose = ruleTableErrors(withLine('| `no-host-print` | yes | yes | unread: c-print |', '| `no-host-print` | yes | yes | not in C |'), RULES);
    assert.match(prose[0], /`no-host-print`, C: "not in C" is not a cell/);
  });

  it('fails for a reason no table gives, and one cited under another kind', () => {
    const missing = ruleTableErrors(withLine('| `no-host-print` | yes | yes | unread: c-print |', '| `no-host-print` | yes | yes | unread: c-prints |'), RULES);
    assert.deepEqual(missing, [
      `${RULES_PAGE}:4: \`no-host-print\`, C: the reason c-prints is not given in the page's table of reasons`,
      `${RULES_PAGE}:12: no cell cites the reason c-print: drop it`,
    ]);
    const kind = ruleTableErrors(withLine('| `no-host-print` | yes | yes | unread: c-print |', '| `no-host-print` | yes | yes | n/a: c-print |'), RULES);
    assert.deepEqual(kind, [`${RULES_PAGE}:4: \`no-host-print\`, C: says n/a, and the reason c-print is of kind unread`]);
  });

  it('fails for a reason no cell cites, one given twice, one of no kind, and one that says nothing', () => {
    const stale = ruleTableErrors(page((lines) => [...lines, `| c-old | n/a | ${REASON} |`]), RULES);
    assert.deepEqual(stale, [`${RULES_PAGE}:14: no cell cites the reason c-old: drop it`]);
    const twice = ruleTableErrors(page((lines) => [...lines, `| c-print | unread | ${REASON} |`]), RULES);
    assert.deepEqual(twice, [`${RULES_PAGE}:14: the reason c-print is given at line 12 already`]);
    const noKind = ruleTableErrors(withLine(`| c-runs-programs | n/a | ${REASON} |`, `| c-runs-programs | never | ${REASON} |`), RULES);
    assert.ok(noKind.some((error) => error.includes('c-runs-programs is of kind "never": one of n/a, unread, not yet')), noKind.join('\n'));
    const short = ruleTableErrors(withLine(`| c-runs-programs | n/a | ${REASON} |`, '| c-runs-programs | n/a | Not in C |'), RULES);
    assert.deepEqual(short, [`${RULES_PAGE}:11: c-runs-programs gives no reason: say why, in a sentence`]);
  });
});

describe('a registry read from its sources', () => {
  it("reads a TypeScript rule's name from its file, the index aside", () => {
    assert.deepEqual(typescriptRuleNames([
      { file: 'index.ts', text: 'export const allRules = [];\n' },
      { file: 'no-js-thing.ts', text: 'const NAME = "no-js-thing";\nconst CODE = 1;\n' },
      { file: 'no-host-print.ts', text: 'import x from "y";\nconst NAME = "no-host-print";\n' },
      { file: 'README.md', text: 'const NAME = "not-a-rule";\n' },
    ]), ['no-host-print', 'no-js-thing']);
  });

  it('refuses a TypeScript rule file that declares no name, two, or another than its own', () => {
    assert.throws(() => typescriptRuleNames([{ file: 'no-js-thing.ts', text: 'export const rule = { name: "no-js-thing" };\n' }]), /no-js-thing\.ts: expected one `const NAME = "…";`, found 0/);
    assert.throws(() => typescriptRuleNames([{ file: 'no-js-thing.ts', text: 'const NAME = "no-js-thing";\nconst NAME = "no-other";\n' }]), /found 2/);
    assert.throws(() => typescriptRuleNames([{ file: 'no-js-thing.ts', text: 'const NAME = "no-other-thing";\n' }]), /declares the rule no-other-thing: a rule's file is named as the rule is/);
  });

  it("reads a Python rule's name from its class, the package's own file aside", () => {
    assert.deepEqual(pythonRuleNames([
      { file: '__init__.py', text: 'ALL_RULES = ()\n' },
      { file: 'no_python_thing.py', text: 'class NoPythonThing:\n    name = "no-python-thing"\n    code = 1\n' },
      { file: 'body_first.py', text: 'NAME = "x"\n\n\nclass BodyFirst:\n    name = "body-takes-block-first"\n' },
    ]), ['body-takes-block-first', 'no-python-thing']);
  });

  it('refuses a Python rule file that declares no name, or two', () => {
    assert.throws(() => pythonRuleNames([{ file: 'no_python_thing.py', text: 'name = "no-python-thing"\n' }]), /no_python_thing\.py: expected one `name = "…"` on a rule's class, found 0/);
    assert.throws(() => pythonRuleNames([{ file: 'two.py', text: 'class A:\n    name = "no-a"\n\n\nclass B:\n    name = "no-b"\n' }]), /found 2/);
  });
});

describe("a cheat-sheet held to its language's rules", () => {
  const sheets = (typescript, python) => [
    'export const EAST_RULES_CONTEXT: string = [',
    '  "What the East linter checks:",',
    '  "",',
    ...typescript.map((name) => `  "- ${name} — avoid one thing; use another.",`),
    '].join("\\n");',
    '',
    'export const EAST_RULES_CONTEXT_PY: string = [',
    ...python.map((name) => `  "- ${name} — avoid one thing; use another.",`),
    '].join("\\n");',
  ].join('\n');

  it('reads the rule each line names, each sheet its own', () => {
    const text = sheets(['no-js-thing', 'no-host-print'], ['no-python-thing']);
    assert.deepEqual(cheatSheetRules(text, 'EAST_RULES_CONTEXT'), ['no-js-thing', 'no-host-print']);
    assert.deepEqual(cheatSheetRules(text, 'EAST_RULES_CONTEXT_PY'), ['no-python-thing']);
    assert.throws(() => cheatSheetRules(text, 'EAST_RULES_CONTEXT_C'), /exports no EAST_RULES_CONTEXT_C/);
  });

  it('holds when each sheet has one line for each of its rules', () => {
    assert.deepEqual(cheatSheetErrors(sheets(RULES.TypeScript, RULES.Python), RULES), []);
  });

  it('fails for a rule with no line, a line for no rule, and a rule with two', () => {
    const errors = cheatSheetErrors(sheets(['no-host-compare', 'no-host-print', 'no-host-print', 'no-python-thing'], RULES.Python), RULES);
    assert.deepEqual(errors.map((error) => error.replace(/: (?:drop|add) .*$/, '')), [
      `${CHEAT_SHEETS}: EAST_RULES_CONTEXT has a line for \`no-python-thing\`, which is not a TypeScript rule`,
      `${CHEAT_SHEETS}: EAST_RULES_CONTEXT has more than one line for \`no-host-print\``,
      `${CHEAT_SHEETS}: EAST_RULES_CONTEXT has no line for the TypeScript rule \`no-js-thing\``,
    ]);
  });
});

describe("the repository's rules", () => {
  const rules = registries(repoRoot);

  it('are read from all three registries', () => {
    assert.deepEqual(Object.keys(rules), LANGUAGES);
    for (const language of LANGUAGES) assert.ok(rules[language].length > 0, `${language} has rules`);
    // One each, to say the right place was read
    assert.ok(rules.TypeScript.includes('no-host-in-east-block'));
    assert.ok(rules.Python.includes('body-takes-block-first'));
    assert.ok(rules.C.includes('value-compared-by-hand'));
  });

  it('each have a row, and every cell is what the registries say', () => {
    const errors = ruleTableErrors(fs.readFileSync(path.join(repoRoot, RULES_PAGE), 'utf8'), rules);
    assert.deepEqual(errors, [], `\n${errors.join('\n')}\n`);
  });

  it('each have a line in the cheat-sheet of their language', () => {
    assert.deepEqual(Object.keys(SHEETS), ['TypeScript', 'Python']);
    const errors = cheatSheetErrors(fs.readFileSync(path.join(repoRoot, CHEAT_SHEETS), 'utf8'), rules);
    assert.deepEqual(errors, [], `\n${errors.join('\n')}\n`);
  });
});

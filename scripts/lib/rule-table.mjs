/**
 * The table of every East rule against every language
 * (docs/conventions/EAST_RULES.md), and what holds it to the rules there are.
 *
 * East's rules are in three registries, one a language: TypeScript's in
 * east-diagnostics, Python's in east-py, C's in c-sources.mjs. A mistake one
 * language can make is usually one another can make, so the page gives every
 * rule a row and every language a cell: the rule is there, other rules hold
 * the same mistake there, or a written reason says why none does. This module
 * reads the registries from their sources, with nothing built, and says where
 * the page parts from them.
 *
 * It holds the agent plugins' cheat-sheets too
 * (libs/east-plugin/lib/east-rules-context.ts): one line for every TypeScript
 * rule and every Python rule, and no line for a rule there is not.
 */

import fs from 'node:fs';
import path from 'node:path';
import { C_RULES } from './c-sources.mjs';

/** The page, from the repository's root. */
export const RULES_PAGE = 'docs/conventions/EAST_RULES.md';

/** The languages, in the order of the page's columns. */
export const LANGUAGES = ['TypeScript', 'Python', 'C'];

/** Where TypeScript's rules are: a file a rule, named as the rule is. */
export const TYPESCRIPT_RULES = 'libs/east-diagnostics/src/rules';

/** Where Python's rules are: a file a rule. */
export const PYTHON_RULES = 'libs/east-py/packages/east-py/east/diagnostics/rules';

/** The cheat-sheets the agent plugins give a session. */
export const CHEAT_SHEETS = 'libs/east-plugin/lib/east-rules-context.ts';

/** What a cell says of a rule a language does not have, and what each means. */
export const KINDS = {
  'n/a': 'the mistake cannot be made there',
  unread: 'it can be made there, and no rule can read it from the source',
  'not yet': 'it can be made there, a rule could read it, and none does',
};

/** A rule's name, as every registry spells one. */
const NAME = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*';

/**
 * The names of TypeScript's rules, read from their sources.
 *
 * @param sources - Each file of TYPESCRIPT_RULES: its name and its text
 * @returns The names, sorted
 * @throws When a file but `index.ts` declares no rule name, more than one, or
 *   one that is not its file's name
 */
export function typescriptRuleNames(sources) {
  const names = [];
  for (const { file, text } of sources) {
    if (file === 'index.ts' || !file.endsWith('.ts')) continue;
    const declared = [...text.matchAll(new RegExp(`^const NAME = "(${NAME})";$`, 'gm'))].map((hit) => hit[1]);
    if (declared.length !== 1) {
      throw new Error(`${TYPESCRIPT_RULES}/${file}: expected one \`const NAME = "…";\`, found ${declared.length}`);
    }
    if (`${declared[0]}.ts` !== file) {
      throw new Error(`${TYPESCRIPT_RULES}/${file}: declares the rule ${declared[0]}: a rule's file is named as the rule is`);
    }
    names.push(declared[0]);
  }
  return names.sort();
}

/**
 * The names of Python's rules, read from their sources.
 *
 * @param sources - Each file of PYTHON_RULES: its name and its text
 * @returns The names, sorted
 * @throws When a file but `__init__.py` declares no rule name, or more than one
 */
export function pythonRuleNames(sources) {
  const names = [];
  for (const { file, text } of sources) {
    if (file === '__init__.py' || !file.endsWith('.py')) continue;
    const declared = [...text.matchAll(new RegExp(`^    name = "(${NAME})"$`, 'gm'))].map((hit) => hit[1]);
    if (declared.length !== 1) {
      throw new Error(`${PYTHON_RULES}/${file}: expected one \`name = "…"\` on a rule's class, found ${declared.length}`);
    }
    names.push(declared[0]);
  }
  return names.sort();
}

/** The files of a directory, each with its text, in name order. */
function sourcesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort()
    .map((file) => ({ file, text: fs.readFileSync(path.join(dir, file), 'utf8') }));
}

/**
 * Every language's rules, read from the repository's sources.
 *
 * @param root - The repository's root
 * @returns Each language's rule names, sorted
 */
export function registries(root) {
  return {
    TypeScript: typescriptRuleNames(sourcesIn(path.join(root, TYPESCRIPT_RULES))),
    Python: pythonRuleNames(sourcesIn(path.join(root, PYTHON_RULES))),
    C: C_RULES.map((rule) => rule.id).sort(),
  };
}

/** The cells of a table's line, its outer bars aside. */
const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());

/**
 * What a cell says.
 *
 * @param text - The cell's text
 * @returns `{ has: true }` for `yes`; `{ held: names }` for rules named in
 *   backticks; `{ kind, key }` for a reason; `undefined` for anything else
 */
export function readCell(text) {
  if (text === 'yes') return { has: true };
  const named = new RegExp(`^\`${NAME}\`(?:, \`${NAME}\`)*$`);
  if (named.test(text)) return { held: text.split(', ').map((name) => name.slice(1, -1)) };
  const reason = new RegExp(`^(${Object.keys(KINDS).join('|')}): (${NAME})$`).exec(text);
  if (reason !== null) return { kind: reason[1], key: reason[2] };
  return undefined;
}

/**
 * The page's two tables: a row for each rule, and a reason for each key.
 *
 * @param text - The page's text
 * @returns `rows`: each rule's name, its line and its cell for each language,
 *   as written. `reasons`: each key, its kind, its reason and its line
 */
export function readRulesPage(text) {
  const rows = [];
  const reasons = [];
  const rule = new RegExp(`^\\| \`(${NAME})\` \\|`);
  const reason = new RegExp(`^\\| (${NAME}) \\|`);
  text.split('\n').forEach((line, index) => {
    const cells = cellsOf(line);
    if (rule.test(line) && cells.length === LANGUAGES.length + 1) {
      rows.push({
        rule: cells[0].slice(1, -1),
        line: index + 1,
        cells: Object.fromEntries(LANGUAGES.map((language, column) => [language, cells[column + 1]])),
      });
    } else if (reason.test(line) && cells.length === 3) {
      reasons.push({ key: cells[0], kind: cells[1], reason: cells[2], line: index + 1 });
    }
  });
  return { rows, reasons };
}

/**
 * Where the page parts from the registries.
 *
 * @param page - The page's text
 * @param rules - Each language's rule names
 * @returns One line for each fault, saying what to do; none when the page holds
 */
export function ruleTableErrors(page, rules) {
  const errors = [];
  const { rows, reasons } = readRulesPage(page);
  const at = (line) => `${RULES_PAGE}:${line}`;
  const everyRule = new Set(LANGUAGES.flatMap((language) => rules[language]));

  const seen = new Map();
  for (const row of rows) {
    if (seen.has(row.rule)) errors.push(`${at(row.line)}: \`${row.rule}\` has a row at line ${seen.get(row.rule)} already: a rule has one`);
    else seen.set(row.rule, row.line);
    if (!everyRule.has(row.rule)) errors.push(`${at(row.line)}: \`${row.rule}\` is no rule of any language: drop its row, or name the rule as its registry does`);
  }
  for (const language of LANGUAGES) {
    for (const name of rules[language]) {
      if (!seen.has(name)) {
        errors.push(`${RULES_PAGE}: the ${language} rule \`${name}\` has no row: add one, and say for each other language \`yes\`, the rules that hold the mistake there, or why none does`);
      }
    }
  }

  const defined = new Map();
  for (const entry of reasons) {
    if (defined.has(entry.key)) errors.push(`${at(entry.line)}: the reason ${entry.key} is given at line ${defined.get(entry.key).line} already`);
    else defined.set(entry.key, entry);
    if (!(entry.kind in KINDS)) errors.push(`${at(entry.line)}: ${entry.key} is of kind "${entry.kind}": one of ${Object.keys(KINDS).join(', ')}`);
    if (entry.reason.length < 40) errors.push(`${at(entry.line)}: ${entry.key} gives no reason: say why, in a sentence`);
  }

  const cited = new Set();
  for (const row of rows) {
    for (const language of LANGUAGES) {
      const text = row.cells[language];
      const cell = readCell(text);
      const where = `${at(row.line)}: \`${row.rule}\`, ${language}`;
      const has = rules[language].includes(row.rule);
      if (cell === undefined) {
        errors.push(`${where}: "${text}" is not a cell: \`yes\`, rule names in backticks, or a kind (${Object.keys(KINDS).join(', ')}), a colon and a reason's key`);
      } else if (cell.has === true) {
        if (!has) errors.push(`${where}: says yes, and ${language} has no rule of that name`);
      } else if (has) {
        errors.push(`${where}: ${language} has this rule: its cell is \`yes\``);
      } else if (cell.held !== undefined) {
        for (const name of cell.held) {
          if (!rules[language].includes(name)) errors.push(`${where}: \`${name}\` is not a ${language} rule`);
        }
      } else {
        cited.add(cell.key);
        const entry = defined.get(cell.key);
        if (entry === undefined) errors.push(`${where}: the reason ${cell.key} is not given in the page's table of reasons`);
        else if (entry.kind !== cell.kind) errors.push(`${where}: says ${cell.kind}, and the reason ${cell.key} is of kind ${entry.kind}`);
      }
    }
  }
  for (const entry of defined.values()) {
    if (!cited.has(entry.key)) errors.push(`${at(entry.line)}: no cell cites the reason ${entry.key}: drop it`);
  }
  return errors;
}

/**
 * The rules a cheat-sheet has a line for.
 *
 * @param text - The text of CHEAT_SHEETS
 * @param sheet - The constant a sheet is exported as
 * @returns The rule each of its `- name — …` lines names, in the sheet's order
 * @throws When the file exports no such constant
 */
export function cheatSheetRules(text, sheet) {
  const start = text.indexOf(`export const ${sheet}: string = [`);
  if (start < 0) throw new Error(`${CHEAT_SHEETS}: exports no ${sheet}`);
  const body = text.slice(start, text.indexOf('].join("\\n");', start));
  return [...body.matchAll(new RegExp(`^  "- (${NAME}) — `, 'gm'))].map((hit) => hit[1]);
}

/** The constant each language's cheat-sheet is exported as. */
export const SHEETS = { TypeScript: 'EAST_RULES_CONTEXT', Python: 'EAST_RULES_CONTEXT_PY' };

/**
 * Where the cheat-sheets part from the registries.
 *
 * @param text - The text of CHEAT_SHEETS
 * @param rules - Each language's rule names
 * @returns One line for each fault; none when each sheet lists its language's
 *   rules, each once
 */
export function cheatSheetErrors(text, rules) {
  const errors = [];
  for (const [language, sheet] of Object.entries(SHEETS)) {
    const listed = cheatSheetRules(text, sheet);
    for (const name of listed) {
      if (!rules[language].includes(name)) errors.push(`${CHEAT_SHEETS}: ${sheet} has a line for \`${name}\`, which is not a ${language} rule: drop it, or name the rule as its registry does`);
    }
    for (const name of new Set(listed.filter((each, index) => listed.indexOf(each) !== index))) {
      errors.push(`${CHEAT_SHEETS}: ${sheet} has more than one line for \`${name}\``);
    }
    for (const name of rules[language]) {
      if (!listed.includes(name)) errors.push(`${CHEAT_SHEETS}: ${sheet} has no line for the ${language} rule \`${name}\`: add one, \`- ${name} — avoid …; use …\``);
    }
  }
  return errors;
}

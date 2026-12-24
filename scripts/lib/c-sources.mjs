/**
 * East's own rules over the C runtime's sources (libs/east-c/packages).
 *
 * The compiler holds what C itself asks; these hold what East asks of C, and
 * what no compiler flag says: a call the runtime has its own function for, a
 * field of a value only the value's own code may touch, and two values
 * compared by hand. Each rule names what to write in its place and the files
 * that may do otherwise — the function that wraps the call, the code the field
 * belongs to, a gate that proves the representation — and a file allowed what
 * it no longer does is a fault too, so the lists stay what the sources are.
 *
 * The rules read text, not types: a comment, a string and a character literal
 * are blanked first, and what is left is matched by name. So a rule is only
 * here when its name says what it is — `strtod` is the C library's wherever it
 * is called — and a finding is fixed where it is, never passed over: there is
 * no comment that silences one.
 */

import fs from 'node:fs';
import path from 'node:path';

/** The sources' root, as the rules' paths are written from it. */
export const C_PACKAGES = 'libs/east-c/packages';

/** This module, as the messages name it. */
const RULES_FILE = 'scripts/lib/c-sources.mjs';

/**
 * The rules. `calls` are functions that must not be called; `pattern` is text
 * that must not appear; `match` finds what neither can say. `only` lists the
 * files (or, ending in `/`, the directories) that may: paths from C_PACKAGES.
 */
export const C_RULES = [
  {
    id: 'unbounded-write',
    calls: ['sprintf', 'vsprintf', 'strcpy', 'strcat', 'gets'],
    why: 'writes as many bytes as its arguments are long, whatever the buffer holds',
    instead: 'snprintf with the buffer\'s size (to size an allocation: snprintf(NULL, 0, …) first), or memcpy with a length already checked',
    only: [],
  },
  {
    id: 'float-text',
    calls: ['strtod', 'strtof', 'strtold', 'atof'],
    why: 'reads the decimal point as the host\'s LC_NUMERIC spells it, so "1.5" is 1 where that is a comma',
    instead: 'east_strtod_c (east/values.h), which reads \'.\' under any locale; east_fmt_double writes one',
    only: ['east-c/src/values.c'],
  },
  {
    id: 'assert',
    calls: ['assert'],
    why: 'is compiled out of a Release build, the build the gates and CI run, and its check goes with it',
    instead: 'a check that counts a failure in a test, an error result in the runtime',
    only: [],
  },
  {
    id: 'process-locale',
    calls: ['setlocale'],
    why: 'changes the locale of the whole process, and with it how every thread reads and writes text',
    instead: 'east_strtod_c and east_fmt_double (east/values.h), which read and write a float the same under any locale',
    only: [
      'east-c/tests/test_east_text.c',
      'east-c-std/tests/test_csv_reader.c',
      'east-c-std/tests/test_json_reader.c',
    ],
  },
  {
    id: 'collection-store',
    pattern: /\bdata\s*\.\s*(?:set\s*\.\s*(?:items|tree|dirty|cap)|dict\s*\.\s*(?:keys|values|tree|dirty|cap))\b/g,
    what: 'reads a Set\'s or Dict\'s store',
    why: 'its arrays are a cache of the tree once the collection has outgrown them, stale until it is synced',
    instead: 'east_set_at, east_dict_key_at, east_dict_val_at, east_set_len, east_dict_len (east/values.h)',
    only: [
      'east-c/include/east/values.h',
      'east-c/src/values.c',
      'east-c/tests/test_key_range.c',
      'east-c/tests/test_order_walk.c',
      'east-c/tests/test_small_collections.c',
    ],
  },
  {
    id: 'collector-header',
    pattern: /(?:->|\.)\s*(?:gc_next|gc_prev|gc_refs|gc_tracked|gc_gen|iter_lock)\b/g,
    what: 'reads a value\'s collector header',
    why: 'the fields after `data` exist only on the kinds the collector tracks: on any other they are past the end of the value',
    instead: 'east_value_is_tracked, east_value_iter_locked, east_value_iter_lock and east_value_iter_unlock (east/values.h)',
    only: ['east-c/include/east/', 'east-c/src/'],
  },
  {
    id: 'value-compared-by-hand',
    match: handComparisons,
    what: 'compares two East values by hand',
    why: 'East decides what is equal and what comes first (for a float, NaN equals NaN and -0.0 is not 0.0)',
    instead: 'east_value_equal and east_value_compare (east/values.h)',
    only: ['east-c/src/builtins/comparison.c', 'east-c/src/values.c'],
  },
];

/** The extensions of a C or C++ source, without their dot. */
export const C_SOURCE_EXTENSIONS = ['c', 'cc', 'cpp', 'h', 'hh', 'hpp'];

/** A file's name that ends in one of them. */
const SOURCE = new RegExp(`\\.(?:${C_SOURCE_EXTENSIONS.join('|')})$`);

/** Directories whose files are not this repository's sources. */
const skipped = (name) => name === 'node_modules' || name === '_deps' || name === 'third_party' || name.startsWith('build');

/**
 * A source with every comment, string and character literal blanked: the same
 * length and the same lines, so a place in it is the place in the source.
 *
 * @param source - The text of a C or C++ file
 * @returns The text, each character of a comment or a literal a space
 */
export function codeOf(source) {
  const out = source.split('');
  const blank = (from, to) => {
    for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' ';
  };
  const n = source.length;
  let i = 0;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      let j = i;
      // A line comment runs to its line's end, or the next's where a backslash joins them
      while (j < n && (source[j] !== '\n' || source[j - 1] === '\\')) j += 1;
      blank(i, j);
      i = j;
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const j = end < 0 ? n : end + 2;
      blank(i, j);
      i = j;
    } else if (c === 'R' && next === '"' && !/\w/.test(source[i - 1] ?? '')) {
      // A C++ raw string: R"tag( … )tag"
      const open = source.indexOf('(', i + 2);
      const tag = open < 0 ? '' : source.slice(i + 2, open);
      const end = open < 0 ? -1 : source.indexOf(`)${tag}"`, open + 1);
      const j = end < 0 ? n : end + tag.length + 2;
      blank(i + 1, j);
      i = j;
    } else if (c === '"' || (c === '\'' && !/\w/.test(source[i - 1] ?? ''))) {
      // A string or a character literal; a quote after a digit separates digits (C++14)
      let j = i + 1;
      while (j < n && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
      j = Math.min(j + 1, n);
      blank(i, j);
      i = j;
    } else {
      i += 1;
    }
  }
  return out.join('');
}

/**
 * Where code compares two East values itself: the bytes of two East strings
 * handed to a C comparison, or two East floats on either side of `==`.
 *
 * @param code - A source, blanked by `codeOf`
 * @returns Each comparison's offset and text
 */
export function handComparisons(code) {
  const found = [];
  const bytes = /\bdata\s*\.\s*string\s*\.\s*data\b/g;
  for (const call of code.matchAll(/(?<![\w.]|->)\b(?:strcmp|strncmp|memcmp|strcoll)\s*\(/g)) {
    // The call's arguments: to the parenthesis that closes it
    let depth = 0;
    let end = call.index + call[0].length - 1;
    for (; end < code.length; end += 1) {
      if (code[end] === '(') depth += 1;
      else if (code[end] === ')' && (depth -= 1) === 0) break;
    }
    const text = code.slice(call.index, end + 1);
    if ((text.match(bytes) ?? []).length >= 2) found.push({ index: call.index, text: call[0].replace(/\s*\($/, '') });
  }
  for (const floats of code.matchAll(/\bdata\s*\.\s*float64\s*[!=]=[^;,&|?]*?\bdata\s*\.\s*float64\b/g)) {
    found.push({ index: floats.index, text: floats[0].includes('!=') ? '!=' : '==' });
  }
  return found.sort((a, b) => a.index - b.index);
}

/** The line and column (each from 1) of an offset in a text. */
function placeOf(text, index) {
  const before = text.slice(0, index);
  const line = before.split('\n').length;
  return { line, column: index - before.lastIndexOf('\n') };
}

/** What a rule finds in blanked code: each hit's offset and the text it names. */
function hitsOf(rule, code) {
  if (rule.calls !== undefined) {
    // A call by its own name: not a member, and not the end of a longer name
    const call = new RegExp(`(?<![\\w.]|->)\\b(${rule.calls.join('|')})\\s*\\(`, 'g');
    return [...code.matchAll(call)].map((hit) => ({ index: hit.index, text: hit[1] }));
  }
  if (rule.pattern !== undefined) {
    return [...code.matchAll(rule.pattern)].map((hit) => ({ index: hit.index, text: hit[0].replace(/\s+/g, '') }));
  }
  return rule.match(code);
}

/** Whether a rule's `only` lets this file (a path from C_PACKAGES) do as it likes. */
const allowed = (rule, file) => rule.only.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));

/**
 * What the rules find in one source, whether or not its file is allowed it.
 *
 * @param file - The file's path from C_PACKAGES, `/` between its parts
 * @param source - Its text
 * @param rules - The rules to hold it to
 * @returns Each finding: its rule, its place, the text it names, and whether
 *   the rule allows this file
 */
export function findingsIn(file, source, rules = C_RULES) {
  const code = codeOf(source);
  const findings = [];
  for (const rule of rules) {
    for (const { index, text } of hitsOf(rule, code)) {
      findings.push({ rule, file, ...placeOf(code, index), text, allowed: allowed(rule, file) });
    }
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** A finding, as a line that says what is wrong and what to write. */
function sayFinding({ rule, file, line, column, text }) {
  const what = rule.calls !== undefined ? `${text}() ${rule.why}` : `${text} ${rule.what}: ${rule.why}`;
  return `${C_PACKAGES}/${file}:${line}:${column}: ${what}. Use ${rule.instead}. [${rule.id}]`;
}

/**
 * Where a set of sources parts from the rules: each finding in a file its rule
 * does not allow, and each allowance no source needs any more.
 *
 * @param sources - Each source's path from C_PACKAGES and its text
 * @param rules - The rules to hold them to
 * @returns One line for each fault, saying what to do; none when they hold
 */
export function cSourceErrors(sources, rules = C_RULES) {
  const errors = [];
  const used = new Set();
  for (const { file, source } of sources) {
    for (const finding of findingsIn(file, source, rules)) {
      if (!finding.allowed) {
        errors.push(sayFinding(finding));
        continue;
      }
      for (const entry of finding.rule.only) {
        if (entry.endsWith('/') ? file.startsWith(entry) : file === entry) used.add(`${finding.rule.id} ${entry}`);
      }
    }
  }
  for (const rule of rules) {
    for (const entry of rule.only) {
      if (!used.has(`${rule.id} ${entry}`)) {
        errors.push(`${RULES_FILE}: ${entry} is allowed ${rule.id} and nothing there needs it: drop it from the rule's \`only\``);
      }
    }
  }
  return errors;
}

/**
 * The C and C++ sources under a directory, third-party and build trees left out.
 *
 * @param root - The directory to walk (C_PACKAGES, from the repository's root)
 * @returns Each source's path from `root`, `/` between its parts, and its
 *   text, in path order
 */
export function cSources(root) {
  const sources = [];
  const walk = (dir, from) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = from === '' ? entry.name : `${from}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skipped(entry.name)) walk(path.join(dir, entry.name), file);
      } else if (SOURCE.test(entry.name)) {
        sources.push({ file, source: fs.readFileSync(path.join(dir, entry.name), 'utf8') });
      }
    }
  };
  walk(root, '');
  return sources;
}

/**
 * The sources a compile database compiles that are East's own: each file under
 * the packages, once, in path order. The third-party sources a build fetches
 * beside them are compiled with their own warnings, and are not East's to hold.
 *
 * @param database - The entries of a compile_commands.json: each names a
 *   `file`, absolute or from its `directory`
 * @param packagesRoot - C_PACKAGES, as an absolute path
 * @returns The absolute path of each of East's sources the database compiles
 */
export function compiledSources(database, packagesRoot) {
  const root = path.resolve(packagesRoot);
  const files = new Set();
  for (const entry of database) {
    const file = path.resolve(entry.directory ?? '.', entry.file);
    const from = path.relative(root, file);
    const inside = from !== '' && !from.startsWith('..') && !path.isAbsolute(from);
    if (inside && !from.split(path.sep).some(skipped)) files.add(file);
  }
  return [...files].sort();
}

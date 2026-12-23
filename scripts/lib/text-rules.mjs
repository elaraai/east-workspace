// The text check's rules, and where a text meets them (scripts/text-check.mjs).
//
// Two kinds of rule. The list of terms lives only in the TEXT_RULES secret,
// as JSON:
//
//   { "patterns":     [{ "group": "<name>", "source": "<regular expression>" }, ...],
//     "generic":      ["<word>", ...],   words of `genericGroup` that are let through
//     "genericGroup": "<name>",
//     "allowed":      ["<text>", ...],   a match that is exactly one of these is let through, whatever its group
//     "icons":        "<regular expression>",   a match among icon names is let through
//     "base64":       "<regular expression>" }  a match inside inlined data is let through
//
// Every pattern is matched without regard to case, a line at a time. Nothing
// here returns or prints the words a text was found to hold: a hit is a line
// number and the name of the pattern's group.
//
// The other rule needs no secret: design documents, specifications and mocks
// are kept outside this repository, and `isDesignDocument` says whether a
// path is one by where it is and what it is called.

/** Where a line ends: every separator Python's `str.splitlines` takes, which the list's own scanner reads text with. */
const LINE_END = new RegExp(`\\r\\n|[\\n\\r\\v\\f\\x1c\\x1d\\x1e\\x85${String.fromCharCode(0x2028, 0x2029)}]`, 'u');

/**
 * The rules, as the secret holds them.
 *
 * @param {string} json - The TEXT_RULES secret
 * @returns The rules, their patterns compiled
 * @throws {Error} When the secret is not the JSON above, naming what is missing and never its content
 */
export function loadRules(json) {
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('TEXT_RULES is not JSON');
  }
  for (const key of ['patterns', 'generic', 'genericGroup', 'icons', 'base64']) {
    if (raw?.[key] === undefined) throw new Error(`TEXT_RULES has no "${key}"`);
  }
  if (!Array.isArray(raw.patterns) || raw.patterns.length === 0) throw new Error('TEXT_RULES has no patterns');
  return {
    patterns: raw.patterns.map((pattern, i) => {
      try {
        return { group: String(pattern.group), re: new RegExp(pattern.source, 'giu') };
      } catch {
        throw new Error(`TEXT_RULES: pattern ${i + 1} is not a regular expression`);
      }
    }),
    generic: new Set(raw.generic.map((word) => String(word).toLowerCase())),
    genericGroup: String(raw.genericGroup),
    allowed: new Set((raw.allowed ?? []).map((text) => String(text).toLowerCase())),
    icons: new RegExp(raw.icons, 'iu'),
    base64: new RegExp(raw.base64, 'gu'),
  };
}

/**
 * The spans of a line that meet the rules: one per span, the first pattern to
 * cover a span taking it.
 *
 * @param rules - What {@link loadRules} gave
 * @param {string} line - One line of a text
 * @returns {{ start: number, end: number, group: string }[]} Each span, by where it starts and ends in the line, and its pattern's group
 */
function spans(rules, line) {
  const found = [];
  const taken = [];
  for (const { group, re } of rules.patterns) {
    for (const match of line.matchAll(re)) {
      const start = match.index;
      const end = start + match[0].length;
      if (taken.some(([s, e]) => start < e && s < end)) continue;
      taken.push([start, end]);
      if (group === rules.genericGroup && rules.generic.has(match[0].toLowerCase())) continue;
      if (rules.allowed.has(match[0].toLowerCase())) continue;
      const from = Math.max(0, start - 80);
      const within = [...line.slice(from, end + 80).matchAll(rules.base64)]
        .some((run) => run.index <= start - from && end - from <= run.index + run[0].length);
      if (within) continue;
      const around = line.slice(Math.max(0, start - 60), end + 60);
      if (rules.icons.test(around) && rules.icons.test(line.slice(Math.max(0, start - 20), end + 20))) continue;
      found.push({ start, end, group });
    }
  }
  return found;
}

/**
 * Where a text meets the rules.
 *
 * @param rules - What {@link loadRules} gave
 * @param {string | null | undefined} text - The text
 * @returns {{ line: number, group: string }[]} Each hit's line, counted from 1, and its pattern's group
 */
export function hits(rules, text) {
  const found = [];
  for (const [index, line] of (text ?? '').split(LINE_END).entries()) {
    for (const span of spans(rules, line)) found.push({ line: index + 1, group: span.group });
  }
  return found;
}

/** What stands where a span that met the rules stood. */
export const REDACTED = '[redacted]';

/**
 * A text with every span that meets the rules blanked out, the rest of it,
 * its line ends among it, as it was. What it gives meets no rule: a line that
 * still does once its spans are blanked out is blanked out whole.
 *
 * @param rules - What {@link loadRules} gave
 * @param {string | null | undefined} text - The text
 * @returns {{ text: string, count: number }} The text, and how many spans were blanked out
 */
export function redact(rules, text) {
  let count = 0;
  // Split with the line ends kept: lines at the even places, what ended each at the odd ones
  const parts = (text ?? '').split(new RegExp(`(${LINE_END.source})`, 'u'));
  for (let index = 0; index < parts.length; index += 2) {
    const found = spans(rules, parts[index]).sort((a, b) => b.start - a.start);
    if (found.length === 0) continue;
    let line = parts[index];
    for (const span of found) line = `${line.slice(0, span.start)}${REDACTED}${line.slice(span.end)}`;
    // Blanking a span out moves what stands around the others: a match that was let through may not be now
    parts[index] = spans(rules, line).length === 0 ? line : REDACTED;
    count += found.length;
  }
  return { text: parts.join(''), count };
}

/**
 * Whether a text meets the rules at all.
 *
 * @param rules - What {@link loadRules} gave
 * @param {string | null | undefined} text - The text
 * @returns {boolean} True when it holds at least one hit
 */
export function meets(rules, text) {
  return hits(rules, text).length > 0;
}

/** Where a design document is kept, or what it is called: a path that matches one is taken for one. */
const DESIGN_PATHS = [
  // a folder for design work
  /(^|\/)(design|designs|proposals|mocks|specs)\//i,
  // a page or a style sheet among documents: a mock
  /(^|\/)(docs|devdocs)\/.*\.(html?|css)$/i,
  // a document named as a design, a proposal or a mock
  /(^|\/)[^/]*(design|proposal|mock)[^/]*\.(md|html?|txt)$/i,
  // a document named as a specification
  /(^|\/)(docs|devdocs)\/(.*\/)?[^/]*\bspec\b[^/]*\.(md|html?|txt)$/i,
];

/** Where the repository keeps its contributors' guides, one of which is the design gate's page: none is a design document, whatever its name. */
const GUIDES = /^docs\/conventions\/[^/]+\.md$/;

/**
 * Whether a path is a design document's: by its folder or its name, never by
 * what it holds.
 *
 * @param {string} path - A file's path in the repository
 * @returns {boolean} True when the path is a design document's
 */
export function isDesignDocument(path) {
  return !GUIDES.test(path) && DESIGN_PATHS.some((pattern) => pattern.test(path));
}

/**
 * The design gate, as a pull request's description must show it was gone
 * through (docs/conventions/EAST_UI_DESIGN_GATE.md › What the pull request
 * says).
 *
 * The gate is four lookups made before any UI is drawn: the design system,
 * a mock in its styles, the part that already draws it, and a sibling that
 * does the same. Nothing can check that they were made. What can be checked
 * is that a pull request which changes what is drawn says what each found:
 * the saying is what makes the lookup happen, and what a reviewer reads to
 * see which part the change stands on.
 *
 * This module is the whole of that check: which changed files draw UI, the
 * `Design gate` section of a description, and what is missing from it. The
 * `Design Gate` workflow (.github/workflows/design-gate.yml) runs it over a
 * pull request read from the API, and reads this file as the base branch has
 * it, never as the pull request does.
 */

/** The page the gate is written on, as the messages name it. */
export const GATE_PAGE = 'docs/conventions/EAST_UI_DESIGN_GATE.md';

/** What each step looks up, in the gate's order: what a problem names the step by. */
export const GATE_STEPS = ['the design system', 'the mock', 'the part reused', 'the sibling read'];

/**
 * The section to put in a description, each step's answer still to write: its
 * guidance is in comments, which GitHub does not draw and the check does not
 * read, so a section left as it is here answers nothing.
 */
export const GATE_TEMPLATE = [
  '## Design gate',
  '',
  '1. Design system: <!-- the cards and guidelines read, and what they say of this -->',
  '2. Mock: <!-- the mock, in the design system\'s own styles, or why there is none -->',
  '3. Reuse: <!-- the reuse map\'s row and the part started from, or why none fits -->',
  '4. Sibling: <!-- the sibling read in full, and what was taken from it -->',
].join('\n');

/** The two renderer packages' source, where UI is drawn. */
const RENDERER_SOURCE = /^libs\/east-ui\/packages\/(?:east-ui-components|e3-ui-components)\/src\//;
/** The theme: tokens, recipes and slots, which draw as much as a renderer does. */
const THEME_SOURCE = /^libs\/east-ui\/packages\/east-ui-components\/src\/theme\//;
/** A test or a test's helper, as the packages' lint names them. */
const TEST_FILE = /\.test(?:-utils)?\.tsx?$/;

/**
 * Whether a file draws UI: a renderer's `.tsx`, or a file of the theme, in
 * either renderer package, tests aside. A model, a state machine or a parse
 * (a `.ts` outside the theme) draws nothing.
 *
 * @param path - The file's path from the repository's root
 * @returns Whether a change to it changes what is drawn
 */
export function drawsUi(path) {
  if (!RENDERER_SOURCE.test(path) || TEST_FILE.test(path)) return false;
  return path.endsWith('.tsx') || (THEME_SOURCE.test(path) && path.endsWith('.ts'));
}

/**
 * A description's own text: without its comments, which GitHub does not
 * draw, and without its fenced code, which quotes text and says none.
 *
 * @param body - The description, as markdown
 * @returns Its lines
 */
function prose(body) {
  const lines = [];
  let fence = null;
  for (const line of (body ?? '').replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '').split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (mark !== null && mark[1][0] === fence[0] && mark[1].length >= fence.length && line.trim() === mark[1]) fence = null;
      continue;
    }
    if (mark !== null) { fence = mark[1]; continue; }
    lines.push(line);
  }
  return lines;
}

/** A heading: its level and its words, without emphasis or a closing colon. */
function heading(line) {
  const found = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
  if (found === null) return undefined;
  return { level: found[1].length, title: found[2].replace(/[*_`]/g, '').replace(/[:.]\s*$/, '').trim().toLowerCase() };
}

/**
 * The `Design gate` section of a description: what stands under a heading of
 * those words, at any level, down to the next heading of its level or above.
 *
 * @param body - The description, as markdown
 * @returns The section's lines, or `undefined` where the description has none
 */
export function gateSection(body) {
  const lines = prose(body);
  const start = lines.findIndex((line) => heading(line)?.title === 'design gate');
  if (start < 0) return undefined;
  const level = heading(lines[start]).level;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => { const next = heading(line); return next !== undefined && next.level <= level; });
  return end < 0 ? rest : rest.slice(0, end);
}

/**
 * What each numbered step of a section says: the text of its item `1.` to
 * `4.`, with the lines that carry it on.
 *
 * @param section - The section's lines
 * @returns Each step's text, in the gate's order; `undefined` for a step with no item
 */
export function gateAnswers(section) {
  const answers = GATE_STEPS.map(() => undefined);
  let step = -1;
  for (const line of section) {
    const item = /^ {0,3}(\d+)[.)](?:\s+(.*))?$/.exec(line);
    if (item !== null) {
      step = Number(item[1]) - 1;
      if (step >= 0 && step < answers.length && answers[step] === undefined) answers[step] = item[2] ?? '';
      else step = -1;
    } else if (step >= 0 && heading(line) === undefined) {
      answers[step] += `\n${line}`;
    }
  }
  return answers;
}

/** Words that answer nothing by themselves: a step with only these has not said what it found. */
const SAYS_NOTHING = new Set([
  'none', 'no', 'not', 'nothing', 'nil', 'n', 'a', 'na', 'n/a', 'applicable', 'tbd', 'todo', 'wip', 'pending',
  'yes', 'ok', 'okay', 'done', 'same', 'ditto', 'see', 'above', 'as',
]);

/**
 * Whether a step's text says what the step found. Its label (`Mock:`, or
 * whatever few words stand before its first colon) is no answer, and neither
 * is a word that could answer any question (`none`, `n/a`, `done`): a step
 * with nothing to find says so and why.
 *
 * @param answer - The step's text
 * @returns Whether it holds an answer
 */
export function saysSomething(answer) {
  const text = answer.replace(/[*_`]/g, '');
  const colon = text.indexOf(':');
  const label = colon < 0 ? '' : text.slice(0, colon);
  const said = colon >= 0 && colon <= 40 && label.trim().split(/\s+/).length <= 4 ? text.slice(colon + 1) : text;
  const words = said.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}/'’-]*/gu) ?? [];
  return words.some((word) => !SAYS_NOTHING.has(word));
}

/**
 * What a pull request's description lacks of the design gate.
 *
 * @param pull - Its changed files, as GitHub lists them (`filename`, `status`), and its description
 * @returns The changed files that draw UI, and one line for each thing missing: none where no file draws UI, or the
 *   section answers every step
 */
export function designGate({ files, body }) {
  const drawn = files.filter((file) => file.status !== 'removed' && drawsUi(file.filename)).map((file) => file.filename);
  if (drawn.length === 0) return { drawn, problems: [] };
  const section = gateSection(body);
  if (section === undefined) return { drawn, problems: ['its description has no section headed "Design gate"'] };
  const problems = [];
  gateAnswers(section).forEach((answer, i) => {
    const step = `step ${i + 1} (${GATE_STEPS[i]})`;
    if (answer === undefined) problems.push(`${step} is not in its "Design gate" section, as a numbered item`);
    else if (!saysSomething(answer)) problems.push(`${step} says nothing: say what it found, or that there was nothing to find and why`);
  });
  return { drawn, problems };
}

/**
 * What a pull request that fails the gate is told.
 *
 * @param drawn - Its changed files that draw UI
 * @param problems - What its description lacks
 * @returns The message
 */
export function gateFailure(drawn, problems) {
  const shown = drawn.slice(0, 5).join(', ');
  const more = drawn.length > 5 ? ` and ${drawn.length - 5} more` : '';
  return `This pull request changes what is drawn (${shown}${more}), and ${problems.join('; ')}. `
    + `Go through the design gate (${GATE_PAGE}) and add this to the description, each step saying what it found:\n\n${GATE_TEMPLATE}`;
}

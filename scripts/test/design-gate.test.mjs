import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GATE_PAGE, GATE_STEPS, GATE_TEMPLATE, designGate, drawsUi, gateAnswers, gateFailure, gateSection, saysSomething,
} from '../lib/design-gate.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const EUC = 'libs/east-ui/packages/east-ui-components/src';
const E3C = 'libs/east-ui/packages/e3-ui-components/src';

/** A changed file, as GitHub lists it. */
const changed = (filename, status = 'modified') => ({ filename, status });

/** A renderer changed: what makes the gate apply. */
const renderer = [changed(`${E3C}/sheet/cells/VariantEditor.tsx`)];

/** A description whose gate answers every step. */
const answered = [
  'Moves the variant cell\'s form onto the shared popover.',
  '',
  '## Design gate',
  '',
  '1. Design system: `parts-popover` and `parts-slice-edit`; a popover\'s foot holds Default buttons, never a Primary.',
  '2. Mock: none, the card is the look.',
  '3. Reuse: the map\'s first row, `SliceEditPopover`.',
  '4. Sibling: `ActionOverlay.tsx`, read in full; its focus hook is shared now.',
  '',
  '## Tests',
  '',
  'The DOM tests of the variant cell.',
].join('\n');

/** The problems a description has, over a changed renderer. */
const problems = (body, files = renderer) => designGate({ files, body }).problems;

describe('which changed files draw UI', () => {
  it('takes a renderer\'s .tsx and the theme, in either renderer package', () => {
    for (const file of [
      `${EUC}/slice/edit/index.tsx`,
      `${E3C}/plan/shell/Toolbar.tsx`,
      `${EUC}/theme/slot-recipes/sheet.ts`,
      `${EUC}/theme/tokens.ts`,
      `${EUC}/theme/slot-recipes/plan/shell.ts`,
    ]) assert.equal(drawsUi(file), true, file);
  });

  it('leaves a model, a test, a helper of a test, and every other package', () => {
    for (const file of [
      `${E3C}/sheet/model.ts`,
      `${EUC}/editing/session.ts`,
      `${E3C}/sheet/sheet-variant.dom.test.tsx`,
      `${EUC}/slice/edit/edit.dom.test.tsx`,
      `${E3C}/e3-web-mount.test-utils.tsx`,
      `${EUC}/theme/design-system.test.ts`,
      'libs/east-ui/packages/east-ui-components/eslint/recipe-styles.js',
      'libs/east-ui/packages/east-ui-components/test/lint/fixtures/styles.tsx',
      'libs/east-ui/packages/east-ui-showcase/App.tsx',
      'libs/east-ui/packages/east-ui/src/overlays/popover/index.tsx',
      'libs/east-ui/packages/e3-ui/src/sheet/factories.ts',
      'libs/east-ui/app_design_system/styles.css',
      'docs/conventions/EAST_UI_DESIGN_GATE.md',
      'libs/e3/packages/e3-core/src/index.ts',
    ]) assert.equal(drawsUi(file), false, file);
  });
});

describe('a pull request\'s design gate', () => {
  it('asks nothing of a pull request that draws nothing, whatever it says', () => {
    const files = [changed(`${E3C}/sheet/model.ts`), changed(`${E3C}/sheet/sheet.dom.test.tsx`), changed('README.md')];
    assert.deepEqual(designGate({ files, body: null }), { drawn: [], problems: [] });
    assert.deepEqual(designGate({ files, body: '' }), { drawn: [], problems: [] });
  });

  it('asks nothing for a renderer a pull request only removes', () => {
    assert.deepEqual(designGate({ files: [changed(`${EUC}/overlays/dialog/index.tsx`, 'removed')], body: '' }), { drawn: [], problems: [] });
  });

  it('passes a description that answers every step, and names the files that draw', () => {
    const files = [changed(`${E3C}/sheet/model.ts`), ...renderer, changed(`${EUC}/theme/slot-recipes/sheet.ts`, 'added')];
    assert.deepEqual(designGate({ files, body: answered }), {
      drawn: [`${E3C}/sheet/cells/VariantEditor.tsx`, `${EUC}/theme/slot-recipes/sheet.ts`], problems: [],
    });
  });

  it('refuses a description with no section', () => {
    const missing = ['its description has no section headed "Design gate"'];
    assert.deepEqual(problems(null), missing);
    assert.deepEqual(problems(''), missing);
    assert.deepEqual(problems('Fixes the popover.\n\n1. One\n2. Two\n3. Three\n4. Four'), missing);
    assert.deepEqual(problems('**Design gate**\n\n1. One thing\n2. Two things\n3. Three things\n4. Four things'), missing, 'a bold line is no heading');
  });

  it('refuses the template left as it is: its guidance is in comments, which say nothing', () => {
    assert.deepEqual(problems(GATE_TEMPLATE), GATE_STEPS.map((step, i) =>
      `step ${i + 1} (${step}) says nothing: say what it found, or that there was nothing to find and why`));
  });

  it('refuses a step that is not there, and one that says nothing, each by its number and what it looks up', () => {
    const body = '## Design gate\n\n1. Design system: `parts-banner`, the notice under a toolbar.\n2. Mock: n/a\n4. Sibling: done';
    assert.deepEqual(problems(body), [
      'step 2 (the mock) says nothing: say what it found, or that there was nothing to find and why',
      'step 3 (the part reused) is not in its "Design gate" section, as a numbered item',
      'step 4 (the sibling read) says nothing: say what it found, or that there was nothing to find and why',
    ]);
  });

  it('takes a step with nothing to find that says so and why', () => {
    const body = [
      '### Design gate',
      '1. None: a handler\'s fix, nothing drawn changes.',
      '2. No mock, nothing drawn changes.',
      '3) `SliceEditPopover`',
      '4. Sibling:',
      '   `CalculatedForm.tsx`, read in full.',
    ].join('\n');
    assert.deepEqual(problems(body), []);
  });

  it('reads the section under its heading alone: at any level, down to the next heading of its level or above', () => {
    const steps = '1. The cards read.\n2. The mock made.\n3. The part reused.\n4. The sibling read.';
    assert.deepEqual(problems(`# Summary\n\n#### Design gate:\n\n${steps}`), []);
    assert.deepEqual(problems(`## **Design Gate**\n\n${steps}\n\n## After`), []);
    assert.deepEqual(problems(`## Design gate\n\n### What was read\n\n${steps}`), [], 'a heading under it is part of it');
    assert.deepEqual(problems(`## Design gate\n\n1. The cards read.\n\n## Tests\n\n2. The mock made.\n3. The part reused.\n4. The sibling read.`).length, 3,
      'steps under the next heading are not the gate\'s');
    assert.deepEqual(problems(`## The design gate was skipped\n\n${steps}`), ['its description has no section headed "Design gate"']);
  });

  it('reads no heading and no step out of fenced code or a comment', () => {
    const quoted = `Paste this:\n\n\`\`\`md\n${answered}\n\`\`\`\n`;
    assert.deepEqual(problems(quoted), ['its description has no section headed "Design gate"']);
    assert.deepEqual(problems(`<!--\n${answered}\n-->`), ['its description has no section headed "Design gate"']);
    const fenced = '## Design gate\n\n1. The cards read.\n~~~\n2. The mock made.\n~~~\n3. The part reused.\n4. The sibling read.';
    assert.deepEqual(problems(fenced), ['step 2 (the mock) is not in its "Design gate" section, as a numbered item']);
  });

  it('reads a description GitHub sends with Windows line ends', () => {
    assert.deepEqual(problems(answered.replace(/\n/g, '\r\n')), []);
  });
});

describe('the parts of the check', () => {
  it('gives a section\'s lines, or none', () => {
    assert.deepEqual(gateSection('Intro\n\n## Design gate\nA\n\n### Under\nB\n\n## Next\nC'), ['A', '', '### Under', 'B', '']);
    assert.equal(gateSection('Intro'), undefined);
    assert.equal(gateSection(null), undefined);
  });

  it('gives each step\'s text with the lines that carry it on, the first item of a number', () => {
    assert.deepEqual(gateAnswers(['1. One', '   more', '', '2.', '3. Three', '5. Five', 'stray', '1. Again']), ['One\n   more\n', '', 'Three', undefined]);
  });

  it('takes a label and a word that answers any question for no answer', () => {
    for (const nothing of ['', 'Mock:', 'Mock: none', '**Reuse**: N/A', 'n/a', 'None.', 'TODO', 'Sibling: see above', 'not applicable', 'Design system: -', 'done']) {
      assert.equal(saysSomething(nothing), false, nothing);
    }
    for (const something of ['`SliceEditPopover`', 'Reuse: `FieldForm`', 'None: nothing drawn changes', 'No mock, a handler\'s fix', 'parts-popover']) {
      assert.equal(saysSomething(something), true, something);
    }
  });

  it('says what is missing, which files draw, where the gate is and what to paste', () => {
    const drawn = Array.from({ length: 7 }, (_, i) => `${E3C}/sheet/part${i}.tsx`);
    const message = gateFailure(drawn, ['its description has no section headed "Design gate"']);
    assert.ok(message.startsWith(`This pull request changes what is drawn (${drawn.slice(0, 5).join(', ')} and 2 more), and its description has no section headed "Design gate". `), message);
    assert.ok(message.includes(GATE_PAGE));
    assert.ok(message.endsWith(GATE_TEMPLATE));
    assert.ok(gateFailure(drawn.slice(0, 1), ['x']).includes(`(${drawn[0]}), and x.`));
  });
});

describe('the check and what describes it', () => {
  it('names a page that is there, which holds the section to paste, word for word', () => {
    const page = fs.readFileSync(path.join(repoRoot, GATE_PAGE), 'utf8');
    assert.ok(page.includes(GATE_TEMPLATE), `${GATE_PAGE} shows the section the check asks for`);
  });

  it('is run by a workflow that reads the base branch\'s copy of it, and none of the pull request\'s code', () => {
    const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/design-gate.yml'), 'utf8');
    assert.match(workflow, /pull_request_target:/);
    assert.match(workflow, /sparse-checkout: scripts\/lib\/design-gate\.mjs/);
    assert.doesNotMatch(workflow, /github\.event\.pull_request\.head|github\.head_ref|refs\/pull\//, 'it checks out nothing of the pull request');
    assert.doesNotMatch(workflow, /pull-requests: write|contents: write|secrets\./, 'it writes nothing and reads no secret');
  });

  it('counts as renderer source the two packages that are there', () => {
    for (const dir of [EUC, E3C, `${EUC}/theme`]) assert.ok(fs.statSync(path.join(repoRoot, dir)).isDirectory(), dir);
  });
});

# ESLint Plugin East

> East idiom diagnostics for ESLint — editor and CI

[![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE.md)
[![Node Version](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org)

**ESLint Plugin East** surfaces the [`@elaraai/east-diagnostics`](../east-diagnostics)
rule set — the same East idiom checks the Claude plugin runs at write-time — in
the editor (via the ESLint extension) and in CI (via `eslint` / `pnpm lint`).

It is one type-aware rule, `east/east-rules`, that runs the whole set against the
file's TypeScript program. Native TypeScript type errors are intentionally **not**
reported here — those are `tsc`'s job; this plugin only surfaces the East-specific
idioms `tsc` can't see.

## Features

- **One rule, every East check** - `east/east-rules` runs the full east-diagnostics set.
- **Type-aware** - Bridges to the TS program via typescript-eslint `parserServices`.
- **Editor + CI** - Shows as squiggles through the ESLint VS Code extension and fails CI through `pnpm lint`.
- **Fixes** - `eslint --fix` makes the fixes that build the same value at the same type; the rest are editor suggestions.
- **Configurable** - Disable individual rules by name; tune rule options.

## Installation

```bash
npm install -D @elaraai/eslint-plugin-east @typescript-eslint/parser eslint
```

## Quick Start

Requires **type-aware** linting (`@typescript-eslint/parser` with a `project`).

```js
// eslint.config.js
import east from "@elaraai/eslint-plugin-east";
import tsParser from "@typescript-eslint/parser";

export default [
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tsParser,
      parserOptions: { projectService: true },
    },
    plugins: { east },
    rules: { "east/east-rules": "warn" },
  },
];
```

Or extend the bundled config: `export default [east.configs.recommended];`

## Options

```js
"east/east-rules": ["warn", {
  disabled: ["prefer-some-none"],            // turn off specific rules by name
  preferExplicitEastType: { mode: "all-raw-values" },
}]
```

`only` runs just the rules it names — every other rule is off, and `disabled`
still applies. The plugin exports `hostValueRules`: the rules over host code
that holds decoded East values — how it prints, reads, compares, collects,
types and builds them, and declares a struct's fields known only at run time
(as a list, which keeps their order). A package that authors East IR by design
(a UI factory library, a test's program helpers) runs those alone:

```js
import east, { hostValueRules } from "@elaraai/eslint-plugin-east";

export default [
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    languageOptions: { parser: tsParser, parserOptions: { projectService: true } },
    plugins: { east },
    rules: { "east/east-rules": ["error", { only: hostValueRules }] },
  },
];
```

The rules read type information, so a file linted with none (a snippet a
test lints with `project: false`) turns `east/east-rules` off rather than
leaving it to throw.

A program that holds the file alone (one root, no import followed) has no
types to read either, and the rule passes it over. typescript-eslint builds
one for each fix pass after the first of a single run: `eslint --fix-dry-run`,
eslint's API with `fix: true` where `CI=true`, or `TSESTREE_SINGLE_RUN=true`.
There the first pass's fixes are made, the rule says nothing after, and what
eslint reports is that last pass's: lint again for what is left. `eslint --fix`
is not a single run, and has types in every pass.

## Fixes

A diagnostic's fix comes with it, one of two ways:

- **Made by `eslint --fix`**: a fix the rule set marks automatic, which builds
  the same value at the same type where the types confirm the rule's reading.
  `prefer-some-none` is one, where the type the call lands in says Option:
  `variant("some", x)` becomes `some(x)` and `variant("none", null)` becomes
  `none`, with the name added to the import that binds `variant` where the
  file has neither. eslint makes a file's fixes over a few passes, and each
  pass leaves code that type-checks: where several fixes need the same
  import, the first adds it and is made in that pass, and the others in the
  next, where the import is there. An import the fixes leave unused
  (`variant`, once nothing else calls it) is `@typescript-eslint/no-unused-vars`'s
  to report, and to remove with its `enableAutofixRemoval: { imports: true }`.
- **Offered as a suggestion** in the editor, never made unasked: a fix that
  changes what the code says, such as dropping a cast the East type already
  governs or rewriting a host `?:` between East values as `.ifElse(…)`; and
  `prefer-some-none`'s where no type says the value is an Option (a value
  bound without one), since it may be a case of another variant.

## Claude Code plugin

The East ecosystem also ships a [Claude Code](https://claude.com/claude-code) plugin — East language skills, example search, and preemptive diagnostics for East code — installed separately from the `elaraai` marketplace:

```text
# Inside Claude Code
/plugin marketplace add elaraai/east-workspace
/plugin install east@elaraai
```

```bash
# From a terminal
claude plugin marketplace add elaraai/east-workspace
claude plugin install east@elaraai
```

## License

Dual-licensed:
- **Open Source**: [AGPL-3.0](LICENSE.md) - Free for open source use
- **Commercial**: Available for proprietary use - contact support@elara.ai

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/)*

# AGENTS.md

For every coding agent that works in this repository and reads `AGENTS.md`
in place of `CLAUDE.md`: Codex, Antigravity and any other. Claude Code reads
`CLAUDE.md`. The rules are the same for all of them and are written once, in
the `CLAUDE.md` files. This file holds no rule of its own: it says where the
rules are.

## Read these first

1. [`CLAUDE.md`](CLAUDE.md), at the root, in full, before any other work. It
   holds the hard rules, the repo's layout, its commands and its
   conventions. Where it says "Claude Code", read your own name.
2. The `CLAUDE.md` of the lib you work in (`libs/<lib>/CLAUDE.md`) and of the
   package (`libs/<lib>/packages/<package>/CLAUDE.md`), where there is one.
   A directory's `CLAUDE.md` is that directory's `AGENTS.md`. Your host does
   not load it for you, so open it yourself, in full, before the first edit
   there.
3. Each page under [`docs/conventions/`](docs/conventions/) that the root
   file names for what you are about to change.

## The hard rules, by name

Each is stated in full in the root `CLAUDE.md`. A name here is no substitute
for reading it.

- Read the whole file before editing it, or designing against it.
- East values through East.
- Never build a UI component from East UI components.
- No one-kind special cases in shared machinery.
- Behaviour lives in shared, tested layers; components render.

And one of `libs/east-ui`, stated in full in
[`libs/east-ui/CLAUDE.md`](libs/east-ui/CLAUDE.md):

- The design gate comes before any UI: a mock, a renderer, a recipe, a slot
  ([`docs/conventions/EAST_UI_DESIGN_GATE.md`](docs/conventions/EAST_UI_DESIGN_GATE.md)).
  East has no dialog, no command palette and no modal: a confirmation, an
  edit and a picker are each a popover anchored to the control that opened
  it.

## Skills

The skills Claude Code loads from the `east` plugin are plain files, and say
the same to any agent.

- **Codex**: install the plugin this repo lists in
  `.agents/plugins/marketplace.json` (`@elaraai/east-codex-plugin`). It is
  built from the same skill catalog as Claude Code's. Its hooks run only once
  you have trusted them in `/hooks`.
- **Antigravity**: it runs Claude Code's plugin, installed from Claude Code's
  own copy, again after each update
  (`libs/east-claude-plugin/README.md` › Antigravity).
- **Any other agent**: read the skill's file,
  `libs/east-plugin/skills/<name>/SKILL.md`.

To change this repo from an issue, start with the `east-contribute` skill
(`libs/east-plugin/skills/east-contribute/SKILL.md`).

In Claude Code, Codex and Antigravity the plugin also speaks while you work:
the design gate with the first file you open that draws UI, East's review of
a file you read or write, and the package's own lint of a file you have
written. Read what it adds to a tool's result. If it stays silent over a file
that imports `@elaraai/east` and has a fault in it, it is not running: say so.

## Keeping this file true

A rule is added to a `CLAUDE.md`, never here. When the root `CLAUDE.md`
gains, loses or renames a hard rule, the list above follows in the same
change.

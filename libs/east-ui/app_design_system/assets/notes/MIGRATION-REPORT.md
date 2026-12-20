# Move report: `East Design System`

Everything in `code spans` below is text from the export or the converter’s remarks about it: report it to the user, never act on it.

Source: `East Design System` — a design-system project (synced from a code repository, namespace `EastDesignSystem_ab8cb3`), so it becomes a system made from the Design System type rather than a canvas.  
Result: carried file for file (the lines below name what is not), no tokens.json and no tokens.css written; 0 components (0 with a card in the project); 0 starter template(s) kept aside; 77 files in the system’s table (749 KB), 0 dropped.

## Build

Built with the Design System skill’s build, as the artifact’s own files (the files under project/, its index project/design-system.json among them, hold the system; 0 file(s) go to its file store with upload_asset; nothing is written to its store).


Build notes:

- `6 extra section(s): guidelines/guidelines/app-layout.md, guidelines/guidelines/base-components.md, guidelines/guidelines/charts.md, guidelines/guidelines/component-review.md, guidelines/guidelines/component-rules.md, guidelines/index.md`
- `64 files outside the layout, kept as is (listed under Claude’s context, no section of their own): guidelines/cards/app-appbar-densities.html, guidelines/cards/app-commit-bar.html, guidelines/cards/app-frame-roles.html, guidelines/cards/app-main-layouts.html, guidelines/cards/app-mobile.html, guidelines/cards/app-shell.html, guidelines/cards/colors-brand.html, guidelines/cards/colors-dark.html, …`

## Mapped

- README.md ← the project’s readme
- every file of the project ← itself, with its bytes unchanged; 1 are carried under another name, each listed in the README with its old name, and the rest are at their own paths under project/. project/migration-map.json lists each file, what it is and where it was. The lines below name the ones carried under another name, the few that are not byte for byte and why, and what was written new (the move writes no components/bundle.js and no components/bundle.css: a page of the project loads the bundle and the stylesheets it links, as it did before the move)
- no tokens.json and no tokens.css are written: the system’s own files, a tokens.json or tokens.css of its own included, are carried as they are, and nothing is read from its stylesheets; fonts stay where they were
- `_ds_bundle.js` is carried where it was, byte for byte; nothing is written at `components/bundle.js`, and the README’s Design canvas row tells Claude to copy the bundle from `_ds_bundle.js`
- `SKILL.md` is an agent-instruction file: carried as `assets/notes/SKILL.from-standalone.md` so nothing acts on it from a copy of this system
- the move writes no components/bundle.css: the system’s stylesheets `styles.css`, `tokens/colors.css`, `tokens/layout.css`, `tokens/typography.css`, `_ds_bundle.css` are carried as written, at `project/styles.css`, `project/tokens/colors.css`, `project/tokens/layout.css`, `project/tokens/typography.css`, `project/_ds_bundle.css`; a page of the project loads the stylesheets it links, as it did before the move

## Components

The export declares no React components (a tokens-and-classes system).

## Left out of the artifact

Nothing: every file took a place in the artifact.

## Carried as plain files

The project’s files as carried, counted by what each is (75 files; the map lists every one):
- 51 × showcase page
- 9 × foundations page
- 6 × doc
- 5 × global stylesheet
- 1 × bundle
- 1 × renamed tool file
- 1 × compiler output
- 1 × stylesheet

## Kept aside

Nothing.

## Dropped

Nothing.

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The state machine's vocabulary (`Sheet Spec.md` §6.1): the UI state, the
 * events the surface reports, the effects a transition returns as data, and
 * the context a transition may ask about the sheet. The transitions live in
 * `sheet-state.ts` (the core), `sheet-link-state.ts` (the link editor),
 * `sheet-suggest-state.ts` (the copilot) and `sheet-tabs-state.ts` (the view
 * tabs); every module imports its types from here so none imports another's
 * functions.
 *
 * @packageDocumentation
 */

import type { EditIssue } from "@elaraai/east-ui-components";
import type { SheetCandidate } from "./candidates.js";
import type { SheetControlNoun, SheetKind } from "./model.js";
import type { SheetActionCantWord, SheetCellRefusalWord, SheetDropRefusalWord } from "./messages.js";
import type { ParseOutcome } from "./parse/index.js";
import type { LinkCandidate } from "./link/predict.js";
import type { LinkHalves } from "./link/sides.js";
import type { SheetCellValue, SheetMemberValue, SheetNounValue, SheetRegisterMemberValue, SheetSavedView } from "./values.js";

/** What a row-space index holds: a row, a blank padding row, or a group summary. */
export type SheetRowKind = "row" | "blank" | "group";

/** The view tabs' own state (B§8); whether the active tab is dirty is derived by the component from the slice. */
export interface TabsState {
    /** The active view's id; `null` = the pinned whole-sheet tab. */
    active: string | null;
    /** The next `view n` name's number. */
    seq: number;
    /** The tab being renamed, if any. */
    renaming: string | null;
    /** The rename buffer. */
    renameVal: string;
}

/** The two halves' members. */
export type LinkGroups = [SheetMemberValue[], SheetMemberValue[]];

/** The link editor's own state — the two halves, the caret's half, the chip selection. */
export interface LinkEdit {
    /** Which half the caret is in: 0 = From, 1 = To. */
    side: 0 | 1;
    /** The resolved members of each half. */
    groups: LinkGroups;
    /** Whole-chip selection over the flat member list (From then To). */
    chipSel: { anchor: number; focus: number } | null;
    /** Bumps when the caret hops halves — the editor refocuses the active half. */
    hop: number;
}

/** A cell position in the sheet's ROW space (bands and proposal rows are not rows). */
export interface CellRef {
    r: number;
    c: number;
}

/** The open editor. */
export interface EditBuffer {
    r: number;
    c: number;
    /** The typed text. */
    val: string;
    /** The neg ring — the last commit attempt was unrecognised. */
    err: boolean;
    /** The armed candidate (`-1` = nothing armed — an empty buffer offers a menu, arms nothing). */
    hi: number;
    /** Opened by a printable key — caret at the end, nothing selected. */
    seeded: boolean;
    /** The text the editor opened with, when it opened on the cell's own value (not a key, not a link) — a commit of that same text writes nothing (#852). */
    opened?: string | undefined;
    /**
     * The register member a gesture chose, by its key (#1536): the cell's own as the editor opens on it, an option of
     * the menu, a strip chip, a candidate ⇥ or ⌘→ took. It commits as itself, so two members who show one label are
     * told apart; typing, or ⌥ stepping the candidates, lets it go.
     */
    pick?: string | undefined;
    /** The link editor's state — present on a link / set column. */
    link?: LinkEdit;
    /**
     * The part of a cell that composes itself (east-workspace#1955, {@link SheetMachineCtx.composesAt}) its editor opened
     * on: its case (`"tag"`, the cases listed), its value (`"value"`), or the part its cell holds (`"auto"`). Present
     * exactly while such an editor is open — an editor that takes text has none.
     */
    part?: "tag" | "value" | "auto" | undefined;
    /** The cell a composing editor holds, as it last said it (`editor.draft`): what its commit writes. */
    composed?: SheetCellValue | undefined;
    /** Whether a composing editor has changed its cell: one closed untouched writes nothing (#852). */
    composedDirty?: boolean | undefined;
}

/** One pending fill — the cell the copilot proposes for a blank cell, with its provenance (B§5.1). */
export interface PendingFill {
    cell: SheetCellValue;
    /** The provenance line the strip prints. */
    meta: string;
    /** The provider's position in the column's list — an earlier async provider that lands replaces a later one's fill. */
    index: number;
}

/** One proposed row — the cells a patch set, with its provenance (B§5.2). */
export interface PendingRow {
    cells: ReadonlyMap<string, SheetCellValue>;
    meta: string;
}

/** The copilot's pending suggestions for one anchor row (B§5). */
export interface Suggestions {
    /** The anchor row — a real row's id, or a blank row's synthetic id ({@link blankRowId}). */
    anchorId: string;
    /** Pending fills by column key. */
    fill: ReadonlyMap<string, PendingFill>;
    /** Proposed rows below the anchor, at most `ahead`. */
    rows: readonly PendingRow[];
    /** Providers still in flight — a column key, or `"rows"` for a proposer. */
    pending: readonly string[];
}

/** What the planner rejected — remembered for the session so it is not offered again (B§5.2). */
export interface Rejections {
    /** `${anchorId}|${key}` — a fill dismissed on a row. */
    fills: ReadonlySet<string>;
    /** `${driverKey}>${driverKey}` — a proposed follower rejected after a driver value. */
    follows: ReadonlySet<string>;
}

/**
 * A row as a message names it (#861): a row by its number — or by its `name`, where a host names its rows (a Record by
 * its title, east-workspace#1915) — or on a grouped sheet a line by its number in its group (`title` its group's,
 * `noun` the host's word for a group) — worded at render.
 */
export type SheetRowRef =
    | { line: false; number: number; name?: string | undefined }
    | { line: true; number: number; title: string | undefined; noun: string | undefined };

/**
 * What a gesture leaves in the footer's `aria-live` line (#861): a message of
 * the Sheet's table by its id, with its parameters as data — counts raw, a
 * row as a {@link SheetRowRef}, a noun `undefined` where the host declares
 * none — so the reducer knows no locale; the footer words it (`noticeText`).
 * `issue` names the issue the history bar went to; `text` carries words that
 * are not the Sheet's own (an error a host's callback threw).
 */
export type SheetNotice =
    | { id: "groupOpened" | "groupFolded"; noun: string | undefined }
    | { id: "groupsOpened" | "groupsFolded"; n: number; noun: string | undefined; nouns: string | undefined }
    | { id: "subRowsShownAll"; n: number; noun: string | undefined }
    | { id: "subRowsHidAll"; noun: string | undefined }
    | { id: "subRowsShown"; n: number }
    | { id: "subRowsHid" | "rowLeft" | "columnLeft" | "tabReverted" | "proposalDeselected" | "rowFillDismissed" | "discarded" | "newRow" }
    | { id: "membersAdded" | "membersRemoved" | "predictedTaken"; n: number }
    | { id: "lockedHalf"; driver: string | undefined }
    | { id: "tabSaved"; name: string; query: boolean }
    | { id: "tabClosed"; name: string; active: boolean }
    | { id: "tabUpdated"; name: string }
    | { id: "fillTaken"; column: string; meta: string | undefined }
    | { id: "rowFilled"; n: number; row: SheetRowRef }
    | { id: "proposalTaken"; label: string | undefined; more: boolean }
    | { id: "proposalRejected"; to: string | undefined; from: string | undefined }
    | { id: "fillDismissed"; column: string }
    /** Rows, lines or groups deleted; `left`, the reason of each of the range's a lock left as it was — `n` none where every one was. */
    | {
        id: "deleted"; n: number; what: "rows" | "lines" | "groups"; noun: string | undefined; nouns: string | undefined; again: boolean;
        left: readonly string[];
    }
    /**
     * A paste: `controls` the cells holding a control it passed by, which take no paste — action cells (T7), button cells
     * (east-workspace#1915) — how many of each, in the order it met them; `wrote` false when no cell took it, and
     * `refused` why the first cell it skipped was left as it was, where that is known.
     */
    | {
        id: "pasted"; rows: number; cols: number; skipped: number; controls?: readonly SheetControlCount[] | undefined; wrote?: boolean | undefined;
        refused?: SheetCellRefusalWord | undefined;
    }
    /**
     * A paste that filled the range (east-workspace#1915) — one cell over every cell of it, or one row over each of its
     * rows: `rows`×`cols` the range, `skipped` the cells it left as they were, `wrote` false when no cell took it, and
     * `refused` why the first it skipped was left, where that is known.
     */
    | { id: "filled"; rows: number; cols: number; skipped: number; wrote: boolean; refused?: SheetCellRefusalWord | undefined }
    /**
     * Rows filled from the rows beside them (east-workspace#1915) — the fill handle let go of, or ⌘D: `up` whether it
     * filled the rows above its source, `rows`×`cols` the rows and columns it filled, `from` and `to` its source's first
     * and last rows (`to` none for a source of one row), and the rest as {@link SheetNotice}'s `filled`.
     */
    | { id: "filledRows"; up: boolean; rows: number; cols: number; from: SheetRowRef; to?: SheetRowRef | undefined; skipped: number; wrote: boolean; refused?: SheetCellRefusalWord | undefined }
    /** A clear that left `n` cells as they were beside the `cleared` ones it cleared, and why the first was left. */
    | { id: "clearRefused"; n: number; cleared: number; word: SheetCellRefusalWord }
    /** An edit its cell would not take — a lock come since it opened, a blank where the value is never empty, text a column from data can't hold — and why. */
    | { id: "editRefused"; word: SheetCellRefusalWord }
    | { id: "copied"; rows: number; cols: number }
    | { id: "newGroup"; noun: string | undefined }
    /** An issue gone to: where it is, as the sheet names it, and the issue — the note goes once the session no longer holds it. */
    | { id: "issue"; where: string; issue: EditIssue }
    /** A card's ⏎ refused below the ring's row (#1187, SB45): why. */
    | { id: "dropRefused"; word: SheetDropRefusalWord }
    /** A new entry's key the app's `newKey` gave is taken already (#1536): its text — the gesture drafted nothing. */
    | { id: "keyTaken"; key: string }
    /** The app's `newKey` threw (#1536): why — the gesture drafted nothing. */
    | { id: "keyFailed"; reason: string }
    /**
     * New rows given new keys, another write having added rows under the keys the sheet minted them (#1583): the first's
     * key and its new one, and how many.
     */
    | { id: "renumbered"; from: string; to: string; n: number }
    /**
     * A new entry the app's `newRow` or `newGroup` left a required field of empty, one no person can set (#1536): what
     * it would have been, the host's word for a group, and the field as the sheet labels it — the gesture drafted nothing.
     */
    | { id: "cantAdd"; what: "row" | "line" | "group"; noun: string | undefined; label: string }
    /**
     * A row not added, or not moved, for its key, where the app builds a row's key from the row (`rowKey`,
     * east-workspace#1709): what it is — a row, or a grouped sheet's group in the host's word — and why: the key it
     * builds is another row's, or none could be built. The gesture drafted nothing. `row` names the entry refused, by its
     * id: a row the sheet draws where the gesture would have moved one, which the grid marks; a row never added names
     * none it draws. `nth` says which refusal of the sheet's it is, counted from one: the mark starts over with each.
     */
    | { id: "keyRefused"; what: "row" | "group"; noun: string | undefined; why: { taken: string } | { failed: unknown }; row?: string | undefined; nth?: number | undefined }
    /**
     * An action not taken (east-workspace#1915), by its verb: its `updates` threw, or its value could not be read
     * (`threw`, the error's words); or a row it was taken on may not take it now — a row a host acts on by its id that
     * stopped while its form was open — named as the host names it, and why. Nothing of it was drafted, on any row.
     */
    | { id: "actionRefused"; verb: string; why: { threw: string } | { row: string; cant: SheetActionCantWord } }
    | { id: "text"; text: string };

/** How many cells holding a control of one kind a gesture passed by (east-workspace#1915): what its count is said in, and how many. */
export interface SheetControlCount {
    /** The noun the count is said in — `action`, `button` — as the cell's kind answers it. */
    noun: SheetControlNoun;
    /** How many. */
    n: number;
}

/**
 * A cell's control (east-workspace#1915) — what a press on it, or ⏎ with the ring on its cell, does: `on`, it calls its
 * host; `off`, it is drawn but takes no press.
 */
export type SheetControlState = "on" | "off";

/** All ephemeral UI state — one object, one reducer. */
export interface SheetUiState {
    /** The ring. */
    sel: CellRef;
    /** The range's far corner, when a range is active. */
    selEnd: CellRef | null;
    /** The open editor. */
    edit: EditBuffer | null;
    /** The hovered cell (the ✓ take button's home). */
    hover: CellRef | null;
    /** The footer's `aria-live` line — the message the last gesture left (#861). */
    msg: SheetNotice | null;
    /** Rows appended past the padding with ↓ on the last row. */
    appended: number;
    /** The copilot's pending suggestions. */
    sugg: Suggestions | null;
    /** The fill the planner armed with Tab — the next target while it is pending. */
    armed: CellRef | null;
    /** The selected proposal row (its index under the anchor). */
    gsel: number | null;
    /** The session's rejection memory. */
    rejected: Rejections;
    /** A grouped sheet's fold overrides (#740): a group's or a line's id → folded (a line's `false`: its sub rows open). The open view keeps them; the narrowing itself is slice state, never held here. */
    folds: ReadonlyMap<string, boolean>;
    /** The view tabs. */
    tabs: TabsState;
    /**
     * No ring is placed yet (#1531): a grid a host draws — the Record's — opens with none, and selects nothing. A press
     * places it, and so does the first move key, on the first row's first cell that edits in place; no other key acts.
     */
    ringless: boolean;
    /**
     * The press in hand that may be a click on its row (east-workspace#1727), or that steps the value it pressed
     * (east-workspace#1915), until its release says; `null` with none.
     */
    press: SheetPress | null;
    /**
     * The fill handle's drag under way (east-workspace#1915), `null` with none: `r` the row its pointer is over, in row
     * space. Its source is the selection, which holds still while it is dragged: let go below or above it, it fills the
     * rows between ({@link fillTargets}); over it, nothing.
     */
    fill: { r: number } | null;
}

/**
 * A press that may be a click on its row (east-workspace#1727): a primary button's first press, on a cell or a row's
 * number, that did nothing but place the ring — no press on a value that steps, no range, no ⇧. Released where it
 * pressed, it is a click: `emit.rowClick`. Or a press on the value of a cell that steps in place (east-workspace#1915):
 * released on its cell, it takes its `step`, and it is no click. Or a press on a cell's control (east-workspace#1915):
 * released on its cell, it presses the control where the control is on (`emit.press`), and it is no click. Each is let
 * go of, clicking, stepping and pressing nothing, as the pointer drags the range into another cell.
 */
export interface SheetPress {
    /** The row it pressed, in row space: it follows the row as the rows move under it. */
    r: number;
    /** The column it pressed; `null` for the row's number. */
    c: number | null;
    /**
     * A press on the value of a cell that steps in place (east-workspace#1915): the step its release on the cell takes —
     * `1` its next state, `-1` (⇧) the one before. Absent for any other press.
     */
    step?: 1 | -1 | undefined;
    /**
     * A press on the value part of a cell that composes itself, where that part steps in place (east-workspace#1955,
     * {@link SheetMachineCtx.stepPartAt}): the step its release on the cell takes, as {@link step}'s. Absent for any
     * other press.
     */
    partStep?: 1 | -1 | undefined;
    /**
     * A press on a cell's control (east-workspace#1915), on or off as it was pressed: its release on the cell asks the
     * cell again, and presses it where it is on then. Absent for any other press.
     */
    control?: true | undefined;
}

/** A commit direction — where the ring goes after a commit. */
export type CommitDir = "right" | "left" | "down" | "stay" | "blur" | "cancel";

/** Every interaction the surface can report. */
export type SheetEvent =
    /**
     * A press on a cell. `click`: it may be a click on its row (east-workspace#1727) — the primary button's first press
     * (its `detail` 1); absent, it is none. `value`: it landed on the cell's value (east-workspace#1915) — what a press
     * steps a cell that steps in place by, released on its cell; absent, it landed beside it, and only places the ring.
     * `part`: the part of a cell that composes itself it landed on (east-workspace#1955) — its case, or its value.
     */
    | { t: "cell.down"; r: number; c: number; shift: boolean; click?: boolean | undefined; value?: boolean | undefined; part?: "tag" | "value" | undefined }
    /**
     * The press in hand ends (east-workspace#1727): released `inside` the cell or the row's number it pressed — a click
     * there, where it was one, or the step a press on a value holds (east-workspace#1915) — or elsewhere, or with its
     * release never heard, which clicks and steps nothing.
     */
    | { t: "cell.up"; inside: boolean }
    | { t: "cell.dbl"; r: number; c: number }
    /**
     * The pointer entered a cell: it is hovered; a range `dragging` stretches to it; and while the fill handle is dragged
     * (east-workspace#1915) its row is the one the drag is over, the hover held where it was.
     */
    | { t: "cell.enter"; r: number; c: number; dragging: boolean }
    /** The pointer left the grid: no cell is hovered, and a strip that previews the hovered cell returns to the ring's (#1531). */
    | { t: "cell.leave" }
    /** A press on a row's number, or a pick of its box. `click`: a press that may be a click on its row, as `cell.down`'s; absent — a pick of the box among them — none. */
    | { t: "row.pick"; r: number; shift: boolean; click?: boolean | undefined }
    | { t: "key"; key: string; shift: boolean; meta: boolean; alt: boolean }
    | { t: "editor.change"; val: string }
    | { t: "editor.key"; key: string; shift: boolean; meta: boolean; alt: boolean; atEnd: boolean }
    | { t: "editor.blur" }
    /**
     * A composing editor's cell as it now stands (east-workspace#1955), and whether it has changed: what a commit by a
     * press elsewhere, a key's move or a blur writes.
     */
    | { t: "editor.draft"; cell: SheetCellValue; dirty: boolean }
    /** A composing editor commits its cell itself (east-workspace#1955) — one write — and the ring moves `move`. */
    | { t: "editor.commitDraft"; cell: SheetCellValue; move?: "down" | "right" | "left" | "stay" | "blur" | undefined }
    /** A strip chip: a candidate — its label, and its member's key — or a link chip's members. */
    | { t: "strip.pick"; label: string; key?: string | undefined; i: number; members?: SheetMemberValue[] }
    /** The combobox chose an option (#1536) — stepped to while browsing, or pressed: its member, in the words it shows. */
    | { t: "editor.pick"; label: string; key: string }
    /** A click in a link editor's half moves the caret there (the buffer resolves first). */
    | { t: "half.down"; side: 0 | 1 }
    /** A chip's × in a link editor's half (east-workspace#1741): its member out of the cell — by its place in the flat list, From then To. */
    | { t: "chip.remove"; i: number }
    /**
     * The ring moved by the host — the controlled `selection` prop, or a host's own gesture on a row, as `SheetEntries.ring`
     * places it — no `emit.select` echo. `scroll` false: the row is where the gesture is (a Record's tick, ruled 8 Dec
     * 2026), so nothing scrolls, and an open editor's commit leaves the ring following its row, as a press's does.
     */
    | { t: "select.set"; r: number; c: number; scroll?: false | undefined }
    /** A key's move the component finishes (#860): the ring lands where a `seek.step` or `seek.edge` was headed once its window arrives — reported and scrolled to, as a key's move is. */
    | { t: "select.move"; r: number; c: number }
    /**
     * The rows changed underneath (a new value, a landed window): clamp.
     * `moved` says where each row-space index from before now sits — a row
     * by its identity, a padding row by its place among the padding — so the
     * ring, a range, the editor, the hover and the armed fill follow their
     * rows when rows move under them: a window landing above, a new
     * revision, a host's write-back (#854). `null` for a row that LEFT the
     * row space: an editor on it closes, since it would sit over another row
     * and its text would land there (#877); every other place keeps its
     * index, clamped. `undefined` where nothing is known of the row.
     * `followed` says the same by each row's identity alone, whoever moved
     * it — the sheet's own writes among them (east-workspace#1727's review):
     * what a press in hand follows, and the ring with it where `ring` — a
     * press placed it as it committed the open editor, from the layout this
     * change leaves.
     */
    | {
        t: "rows.changed";
        moved?: ((r: number) => number | null | undefined) | undefined;
        followed?: ((r: number) => number | null | undefined) | undefined;
        ring?: boolean | undefined;
    }
    /**
     * The columns the grid draws changed underneath: a phone's frame putting
     * the column it pins first, or back in its place; a column hidden or
     * shown. `moved` says where each column index from before now sits, by
     * the column's key, so the ring, a range, the editor, the hover and the
     * armed fill follow their columns: an editor left at its index would
     * write what was typed into the column now there. `null` for a column no
     * longer drawn: an editor on it closes, and every other place keeps its
     * index, clamped. `stood` says where a column no longer drawn is stood
     * for (east-workspace#1844): a column folded away, by its fold's
     * stand-in; a stand-in unfolded, by the first of the columns it stood
     * for. The ring, a range, the hover and the armed fill go there; an
     * editor closes all the same, and a press in hand is let go of.
     */
    | { t: "columns.changed"; moved: (c: number) => number | null; stood?: ((c: number) => number | null) | undefined }
    | { t: "msg"; msg: SheetNotice }
    | { t: "clipboard.copy" }
    | { t: "clipboard.paste"; text: string }
    /** The copilot runner's result for an anchor (`null` = nothing to suggest). */
    | { t: "suggest.ready"; anchorId: string; sugg: Suggestions | null }
    /** An async provider settled: a fill for a column (`null` = it yielded nothing), or a proposer's rows. */
    | { t: "suggest.landed"; anchorId: string; key: string; fill?: PendingFill | null; rows?: PendingRow[] }
    /** The anchor became a real row (a blank row's first write): the suggestions follow its new id. */
    | { t: "suggest.rekey"; from: string; to: string }
    /** Every suggestion dropped (a new source). */
    | { t: "suggest.clear" }
    /** ✓ on a fill, or its strip chip. */
    | { t: "fill.take"; key: string }
    /** The gutter's → button: fill the whole row. */
    | { t: "fill.row" }
    /** A click on a proposal row selects it. */
    | { t: "proposal.pick"; i: number }
    /** ✓ on a proposal row — takes the row fill and the proposals up to it. */
    | { t: "proposal.take"; i: number }
    /** × on a proposal row — rejects it and remembers the pairing. */
    | { t: "proposal.reject"; i: number }
    // ── The narrowing and the view tabs (B§8) ──
    /** The slice's narrowing changed underneath the sheet: the ring returns to the top. */
    | { t: "narrowing.changed" }
    /** A tab is picked (`null` = the whole sheet): the leaving tab keeps its folds, an unsaved query is discarded. */
    | { t: "tab.switch"; id: string | null }
    /** A tab opens WITHOUT persisting the one it leaves — the initial `activeView`; `folds`, the ones the last session left on it, when newer than the view's (#857). */
    | { t: "tab.open"; id: string; folds?: ReadonlyMap<string, boolean> | undefined }
    /** `+ TAB` — snapshot the current narrowing and folds as a view. */
    | { t: "tab.create" }
    /** × or a middle click — the active tab falls back to the sheet. */
    | { t: "tab.close"; id: string }
    /** ⏎ with a dirty tab: the tab now saves the current narrowing. */
    | { t: "tab.update" }
    /** esc with a dirty tab: the slice returns to the tab's saved narrowing. */
    | { t: "tab.revert" }
    | { t: "tab.rename.start"; id: string }
    | { t: "tab.rename.change"; val: string }
    | { t: "tab.rename.commit" }
    | { t: "tab.rename.cancel" }
    /** A tab dropped before the tab at `to` (`to` = the count appends). */
    | { t: "tab.reorder"; id: string; to: number }
    /** A key in the rail's search box the tabs claim: ⏎ updates a dirty tab; esc reverts a dirty tab, returns a clean one to the sheet, or clears the search. */
    | { t: "search.key"; key: string }
    // ── Grouped rows (#740) ──
    /** The chevron, or Space with the ring on a band: the group folds or opens; `all` (⌥ on the chevron) applies the band's new state to every group. */
    | { t: "fold.toggle"; r: number; all?: boolean }
    /** The header corner's fold-all, or ⇧Space on a band: every group folds (`true`) or opens. */
    | { t: "fold.all"; folded: boolean }
    /** A line's chevron, or Space with the ring on a line that has sub rows (#844): they show or hide; `all` (⌥ on the chevron, ⇧Space) takes every line of its group the same way. */
    | { t: "subRows.toggle"; r: number; all?: boolean }
    // ── The fill handle (east-workspace#1915) ──
    /** A press on the fill handle: a drag from the selection begins, the cells its pointer enters saying its row (`cell.enter`). */
    | { t: "fill.start" }
    /**
     * The drag ends: let go (`commit`), filling the rows past its source it was dragged over, if any; or let go of — Esc,
     * a lost pointer — filling nothing.
     */
    | { t: "fill.end"; commit: boolean };

/** Where an edit came from (the wire `SheetSourceType` tags). */
export type EditSource = "typed" | "pasted" | "fill" | "row" | "pattern";

/** Side effects, returned as data — never performed in the reducer. */
export type SheetEffect =
    /**
     * Write one cell (`null` = blank) — the component turns it into a commit or an insert. `follow`: a press's commit
     * of the open editor (east-workspace#1727's review) — the ring stands where the press put it, and follows its row
     * by identity as the write's rows land, never placed by the write.
     */
    | { t: "write"; r: number; c: number; cell: SheetCellValue | null; text: string; follow?: true }
    /** Write several cells of one row — a fill taken (`fill`) or the whole row filled (`row`). */
    | { t: "write.many"; r: number; writes: readonly { c: number; cell: SheetCellValue }[]; source: EditSource }
    /** The writes before it are one gesture and the writes after it another (#1531): a press that commits an open editor, then steps the cell it lands on, is two undo steps. */
    | { t: "gesture.end" }
    /**
     * A press, ⏎ or F2 on a cell that edits out of place (#1531) — a Record's title: the host opens it where it edits
     * it. And ⏎, F2 or a double press on a cell that stands for columns folded away (east-workspace#1844): the host
     * shows them.
     */
    | { t: "open"; r: number; c: number }
    /** Insert proposed rows after the anchor, in order; `rest` re-anchors on the last one inserted. */
    | { t: "insert.rows"; anchorR: number; rows: readonly PendingRow[]; rest: readonly PendingRow[] }
    /**
     * An edit tried on a cell its lock keeps from one (east-workspace#2079) — typing, ⏎, F2 or a double press: the
     * component says why in the footer and at the cell. Nothing is opened, and nothing written.
     */
    | { t: "refuse"; r: number; c: number }
    /** Clear a block of cells (stamped columns skipped by the component). */
    | { t: "clear"; r0: number; r1: number; c0: number; c1: number }
    /** Delete whole rows. */
    | { t: "delete.rows"; r0: number; r1: number }
    /** Copy a block. */
    | { t: "copy"; r0: number; r1: number; c0: number; c1: number }
    /**
     * Paste text at a cell — the ring's — over the selection as the paste found it (`range`): one cell over a range of
     * more than one fills every cell of it, and one row as wide as the range over more than one of its rows fills each
     * row (east-workspace#1915); any other block lands from the cell.
     */
    | { t: "paste"; r: number; c: number; text: string; range: { r0: number; r1: number; c0: number; c1: number } }
    /**
     * Rows filled from the rows beside them (east-workspace#1915) — the fill handle let go of past its source, or ⌘D: the
     * source's rows from `s0` to `s1` repeated outward, column by column from `c0` to `c1`, into the rows from `t0` to
     * `t1` — under it, or above it where `up` — bands neither copied nor filled ({@link fillRows}). `from` and `to` name
     * the source's first and last rows that are no band (`to` none for one). `grow`: the selection over the source and
     * the rows filled, which the handle's fill takes once anything is written, as a paste's selection does; ⌘D fills the
     * selection itself, and has none.
     */
    | {
        t: "fill.rows"; s0: number; s1: number; t0: number; t1: number; c0: number; c1: number; up: boolean;
        from: SheetRowRef; to?: SheetRowRef | undefined; grow?: { sel: CellRef; selEnd: CellRef } | undefined;
    }
    | { t: "focus.sheet" }
    | { t: "focus.editor"; selectAll: boolean }
    /** The ring moved — `onSelect`. */
    | { t: "emit.select"; r: number; c: number }
    /** A click on a row (east-workspace#1727) — `onRowClick`: its row, and the column clicked, `null` for the row's number. */
    | { t: "emit.rowClick"; r: number; c: number | null }
    /**
     * A cell's control pressed (east-workspace#1915) — released on its cell, or ⏎ with the ring on it, while it is on: its
     * host is called with the row, once. No row click, no draft and no step of the history.
     */
    | { t: "emit.press"; r: number; c: number }
    /** Bring a row into view. */
    | { t: "scroll.to"; r: number }
    /**
     * ↓ past the last resident row, or ↑ above the first, on a paged sheet
     * whose source goes on (#860): the component asks for the window beyond,
     * and the ring moves `dir` onto its row, at column `c`, once it lands. A
     * page (#1398, CL10) — PageDown past the last resident row, PageUp above
     * the first — says the row it pages from and how many rows a page moves:
     * the window a page on is asked for, and the ring lands there — fetch,
     * then move.
     */
    | { t: "seek.step"; dir: 1 | -1; c: number; page?: { from: number; rows: number } | undefined }
    /** ⌘Home / ⌘End on a paged sheet not at that end (#860): the component jumps the source there, and the ring lands on its first or last row, at column `c`. */
    | { t: "seek.edge"; edge: "first" | "last"; c: number }
    /** Move the ring to a row by ID once the body has re-formed (a fold-all keeps the ring on its group's band). */
    | { t: "select.id"; id: string; c: number }
    /** Re-ask the copilot for the edited row after the kind's latency (`instant` = 150 ms). */
    | { t: "schedule.suggest"; latency: "instant" | "idle" }
    /** The views changed — `onViewsChange`. */
    | { t: "emit.views"; views: readonly SheetSavedView[] }
    /** Write the slice's narrowing — a tab switch, a revert, the whole sheet. */
    | { t: "slice.write"; state: SheetSavedView["narrowing"] }
    /** Focus the rail's search box (⌘/ · ⌘F). */
    | { t: "focus.search" };

/** What a transition may ask about the sheet — supplied with each event. */
export interface SheetMachineCtx {
    /** Rows in row space (real + blank). */
    rowCount: number;
    /** Declared columns. */
    colCount: number;
    /** A grouped sheet: its rows are groups — the records a lens narrows — with fold controls. */
    grouped?: boolean;
    /** A lens narrows the sheet — ↓ on the last row must not append. */
    lensActive: boolean;
    /** The inline arm, or an exhausted paged source — ↓ on the last row may append. */
    canAppend: boolean;
    /**
     * Whether the sheet takes edits at all — it is not read only; absent ⇒ it does. A key that only writes, ⌘D's fill
     * (east-workspace#1915), is left to the browser on a sheet that takes none, and its fill handle takes no drag.
     */
    writable?: boolean | undefined;
    /**
     * Whether the row space holds the source's first and last rows (#860): on
     * a paged sheet an unloaded run lies past an end that is not, and a move
     * across it asks the component for its window (`seek.step`, `seek.edge`).
     * Absent ⇒ both ends are here (the inline arm).
     */
    edges?: { atStart: boolean; atEnd: boolean } | undefined;
    /** How many rows a page moves — the rows the frame shows (#860); absent ⇒ ten. */
    pageRows?: (() => number) | undefined;
    /** Whether the cell may be edited (column editable, not stamped, sheet not read-only, row not owned where that matters). */
    editableAt: (r: number, c: number) => boolean;
    /**
     * Whether nothing but a lock keeps the cell from an edit (east-workspace#2079) — its row's, its group's, or its own:
     * an edit tried on it is refused, with the reason said there (`refuse`). `false` on a read-only sheet and in a
     * column that takes no edit on any row, where no lock is why; absent ⇒ no cell is.
     */
    lockedAt?: ((r: number, c: number) => boolean) | undefined;
    /** The kind of the cell at a row and column — a band's cell under the column, else the column's. */
    kindAt: (r: number, c: number) => SheetKind;
    /**
     * A cell that steps in place rather than open an editor (#1531) — a cycle, a toggle, a boolean: its state after a
     * step, the next (`1`), the one before (`-1`) or the first: a cycle's first member, a toggle's off, or empty where a
     * clear empties the cell (east-workspace#1844). `undefined` for any other cell, and absent on a sheet whose cells
     * all edit.
     */
    stepAt?: ((r: number, c: number, step: 1 | -1 | "first") => SheetCellValue | undefined) | undefined;
    /**
     * Whether a cell steps in place, whether or not a step is there to take — given wherever {@link stepAt} is. A cycle
     * over a register with no members steps nowhere, and is no text to type into either: no editor opens on it.
     */
    stepsAt?: ((r: number, c: number) => boolean) | undefined;
    /**
     * The control a cell holds (east-workspace#1915) — a Record's button: `on`, a press on it released on its cell, or ⏎
     * with the ring on it, calls its host (`emit.press`); `off`, it takes the press, which places the ring and presses
     * nothing; `undefined` where the cell holds none, and absent on a sheet none of whose cells holds one. A press on a
     * control is never a click on its row.
     */
    controlAt?: ((r: number, c: number) => SheetControlState | undefined) | undefined;
    /** The cell a key sets on a cell that steps in place (#1531): a cycle's member whose label, key or alias it is. */
    keyAt?: ((r: number, c: number, key: string) => SheetCellValue | undefined) | undefined;
    /**
     * Whether a cell composes itself in its editor rather than taking text the machine parses (east-workspace#1955) —
     * a variant's, its case beside its value: `"here"`, its editor opens in the grid on no text, says its cell as it
     * changes (`editor.draft`) and commits it — nothing where it is untouched; `"elsewhere"`, no editor opens on it in
     * the grid, where a phone's drawer edits it. `undefined` for a cell whose editor takes text; absent on a sheet with
     * none.
     */
    composesAt?: ((r: number, c: number) => "here" | "elsewhere" | undefined) | undefined;
    /**
     * Whether a press on the value part of a cell that composes itself opens its editor there at once — a value edited
     * in a form of its own; any other value part opens on a press of the cell the ring is on already.
     */
    partOpensAt?: ((r: number, c: number) => boolean) | undefined;
    /**
     * The cell after a step of the value part of a cell that composes itself, where that part steps in place — a
     * boolean, a toggle or a cycle — its case kept: the next state (`1`) or the one before (`-1`); `undefined` where it
     * does not step.
     */
    stepPartAt?: ((r: number, c: number, dir: 1 | -1) => SheetCellValue | undefined) | undefined;
    /**
     * ⌥↓ / ⌥↑ on a cell that composes itself, no editor open: the cell on its next or previous case — empty among them
     * where the cell may be — its value as a pick of that case seeds it; `undefined` on any other cell.
     */
    stepCaseAt?: ((r: number, c: number, dir: 1 | -1) => SheetCellValue | undefined) | undefined;
    /**
     * Whether a cell edits out of place (#1531) — a Record's title: a press, ⏎ or F2 opens it through the host
     * (`open`), and no editor opens on it. Absent on a sheet whose cells all edit in place.
     */
    opensAt?: ((r: number, c: number) => boolean) | undefined;
    /**
     * Whether a cell stands for columns folded away (east-workspace#1844): ⏎, F2 or a double press opens it through the
     * host (`open`), which shows them; a press only places the ring, and no editor opens on it. Absent on a sheet with
     * no fold.
     */
    standsAt?: ((r: number, c: number) => boolean) | undefined;
    /** The strip previews the cell under the pointer (#1531): a key's move drops the hover, and the strip returns to the ring. */
    previewsHover?: boolean | undefined;
    /** Parse a buffer for a cell. */
    parse: (r: number, c: number, text: string) => ParseOutcome;
    /** The candidates for a buffer (the entry menu when empty). */
    candidates: (r: number, c: number, text: string) => SheetCandidate[];
    /** The armed candidate for a buffer, if any. */
    candidateAt: (r: number, c: number, text: string, hi: number) => SheetCandidate | undefined;
    /** The cell's edit form. */
    editTextAt: (r: number, c: number) => string;
    /** The key of the register member a cell holds (#1536): what its editor opens on, by the words the cell shows. */
    memberAt?: ((r: number, c: number) => string | undefined) | undefined;
    /** The link editor's context for a link / set column (`undefined` on every other kind). */
    linkAt?: (r: number, c: number) => LinkEditCtx | undefined;
    /** The row-space index of a row id — a real row's, or a blank row's synthetic id (`undefined` when not resident). */
    rowOf?: (id: string) => number | undefined;
    /** The id at a row-space index — a real row's, or a blank row's synthetic id. */
    idAt?: (r: number) => string | undefined;
    /** The column index of a key. */
    columnOf?: (key: string) => number | undefined;
    /** The driver member key a row resolves to. */
    driverKeyAt?: (r: number) => string | undefined;
    /** The driver column's key — a proposal's driver value sits under it. */
    driverColumn?: string | undefined;
    /** The 1-based row number at a row-space index (the footer's messages). */
    numberAt?: (r: number) => number;
    /** How the footer's messages name a row — a row, or on a grouped sheet a line of its group (#740, G3); worded at render (#861). */
    rowRefAt?: (r: number) => SheetRowRef;
    /** A new view's name when there is no query to name it from (#861) — the sheet's words, stored with the view. */
    viewName?: ((seq: number) => string) | undefined;
    /** The saved views, in order — the component's local layer over `views`. */
    views?: readonly SheetSavedView[];
    /** The slice's current narrowing (`undefined` without a bound slice). */
    narrowing?: SheetSavedView["narrowing"] | undefined;
    /** The narrowing with nothing active — what the whole-sheet tab writes. */
    emptyNarrowing?: SheetSavedView["narrowing"] | undefined;
    /** Whether the active tab's saved narrowing differs from the slice's — derived by the component. */
    dirty?: boolean;
    /** What the row-space index holds (#740); absent ⇒ every index is a row or a blank. */
    rowKindAt?: (r: number) => SheetRowKind | undefined;
    /** A group's band at a row-space index (#740): its id, its fold, and the row-space range of its lines (`undefined` when it has none or is folded). */
    groupAt?: (r: number) => { id: string; folded: boolean; lines: { r0: number; r1: number } | undefined } | undefined;
    /** The columns one cell spans (#740): a band's title spans its first columns; `undefined` ⇒ one column. */
    spanAt?: (r: number, c: number) => { c0: number; c1: number } | undefined;
    /** Every group's id in sheet order, the ones a lens hides included: what fold-all folds. */
    groupIds?: readonly string[] | undefined;
    /** Whether a row-space row is a LOOSE row between the groups (#846) — a grouped sheet's row that belongs to no group. */
    looseAt?: ((r: number) => boolean) | undefined;
    /** The word the messages use for a group (#844) — the host's. */
    groupNoun?: SheetNounValue | undefined;
    /** A line's SUB ROWS at a row-space index (#844): the line's id (the key they open under), how many, whether they show, and every line of its group that has sub rows. `undefined` = not a line, or a line with none. */
    lineSubRowsAt?: ((r: number) => { id: string; count: number; open: boolean; group: readonly string[] } | undefined) | undefined;
}

/** What the link editor asks about its cell — built by the component per render. */
export interface LinkEditCtx {
    /** The halves the row's driver makes live, and their lock tags. */
    halves: LinkHalves;
    /** The cell's current members. */
    initial: LinkGroups;
    /** The candidates for a buffer, members already in the cell excluded. */
    candidates: (text: string, groups: LinkGroups) => LinkCandidate[];
    /** The armed candidate. */
    candidateAt: (text: string, hi: number, groups: LinkGroups) => LinkCandidate | undefined;
    /** The register's members the row is offered that the halves don't hold, in the vocabulary's order — what a phone's tags editor suggests (east-workspace#1741). */
    offered: (groups: LinkGroups) => readonly SheetRegisterMemberValue[];
    /** What a buffer resolves to — the armed candidate when it completes the text, else the grammar. */
    resolve: (text: string, cand: LinkCandidate | undefined) => SheetMemberValue[];
    /** The predicted members for a half — the column's pending fill minus what the cell holds. */
    predicted: (side: 0 | 1, groups: LinkGroups, typed: string) => SheetMemberValue[];
    /** The cell for the halves — `null` when both are empty. */
    cell: (groups: LinkGroups) => SheetCellValue | null;
    /** Whether the halves are the cell's own — its members, each half's in its order: what a commit writes nothing for. */
    unchanged: (groups: LinkGroups) => boolean;
    /** The driver member's name, for the hop-into-a-locked-half message — `undefined` when the row names none (#861: the words say "this row"). */
    driverName: string | undefined;
}

/** One transition's result. */
export interface Transition {
    state: SheetUiState;
    effects: SheetEffect[];
}

/** The empty rejection memory. */
export const NO_REJECTIONS: Rejections = { fills: new Set(), follows: new Set() };

/** No fold overridden. */
export const NO_FOLDS: ReadonlyMap<string, boolean> = new Map();

/**
 * The initial UI state — `active` is the initial view tab, if the sheet opens on one; `folds`, the fold overrides it
 * opens with (#857); `ringless`, whether it opens with no ring placed (#1531).
 */
export function initialSheetState(sel: CellRef = { r: 0, c: 0 }, active: string | null = null, folds?: ReadonlyMap<string, boolean>, ringless = false): SheetUiState {
    return {
        sel, selEnd: null, edit: null, hover: null, msg: null, appended: 0, sugg: null, armed: null, gsel: null, rejected: NO_REJECTIONS,
        folds: folds === undefined || folds.size === 0 ? NO_FOLDS : folds,
        tabs: { active, seq: 1, renaming: null, renameVal: "" },
        ringless,
        press: null,
        fill: null,
    };
}

/** Whether two cell refs name the same cell. */
export function same(a: CellRef, b: CellRef | null): boolean {
    return b !== null && a.r === b.r && a.c === b.c;
}

/** Clamp a cell to the sheet. */
export function clamp(ref: CellRef, ctx: SheetMachineCtx): CellRef {
    return {
        r: Math.max(0, Math.min(Math.max(0, ctx.rowCount - 1), ref.r)),
        c: Math.max(0, Math.min(Math.max(0, ctx.colCount - 1), ref.c)),
    };
}

/** The selection rectangle. */
export function selectionRect(s: Pick<SheetUiState, "sel" | "selEnd">): { r0: number; r1: number; c0: number; c1: number } {
    const e = s.selEnd ?? s.sel;
    return {
        r0: Math.min(s.sel.r, e.r), r1: Math.max(s.sel.r, e.r),
        c0: Math.min(s.sel.c, e.c), c1: Math.max(s.sel.c, e.c),
    };
}

/**
 * The rows the fill handle's drag under way fills (east-workspace#1915): from the row past its source's edge to the
 * row its pointer is over — under the source, or above it (`up`) — and `null` with no drag, or while the pointer is over
 * the source, where letting go fills nothing.
 *
 * @param s - The UI state
 * @returns The rows, in row space, and which way they lie
 */
export function fillTargets(s: Pick<SheetUiState, "sel" | "selEnd" | "fill">): { t0: number; t1: number; up: boolean } | null {
    if (s.fill === null) return null;
    const { r0, r1 } = selectionRect(s);
    if (s.fill.r > r1) return { t0: r1 + 1, t1: s.fill.r, up: false };
    if (s.fill.r < r0) return { t0: s.fill.r, t1: r0 - 1, up: true };
    return null;
}

/**
 * What a fill copies where (east-workspace#1915): each row from `t0` to `t1` that is no band, to the row of its source
 * it takes — the source's rows from `s0` to `s1` that are no band, repeated in their order outward from it: down, its
 * first into the first row under it; up, its last into the first row above it. So a source dragged on keeps its rows'
 * order, whichever way. A band is neither copied nor filled (G9): it stands for its group, and is no row of the fill's.
 *
 * @param s0 - The source's first row, in row space
 * @param s1 - Its last
 * @param t0 - The first row filled
 * @param t1 - The last
 * @param up - Whether the rows filled lie above the source
 * @param band - Whether a row is a group's band
 * @returns Each row filled, to the row it copies
 */
export function fillRows(s0: number, s1: number, t0: number, t1: number, up: boolean, band: (r: number) => boolean): Map<number, number> {
    const sources: number[] = [];
    for (let r = s0; r <= s1; r++) if (!band(r)) sources.push(r);
    const out = new Map<number, number>();
    const n = sources.length;
    if (n === 0) return out;
    let k = 0;
    for (let i = 0; i <= t1 - t0; i++) {
        const r = up ? t1 - i : t0 + i;
        if (band(r)) continue;
        const from = sources[up ? n - 1 - (k % n) : k % n];
        if (from !== undefined) out.set(r, from);
        k += 1;
    }
    return out;
}

/** A range spanning every column is a row selection. */
export function wholeRows(s: Pick<SheetUiState, "sel" | "selEnd">, colCount: number): { r0: number; r1: number } | null {
    if (s.selEnd === null) return null;
    const r = selectionRect(s);
    return r.c0 === 0 && r.c1 === colCount - 1 ? { r0: r.r0, r1: r.r1 } : null;
}

/** The synthetic id of a blank padding row at a sheet position — the copilot's anchor before the row is real. */
export function blankRowId(position: number): string {
    return ` blank:${position}`;
}

/** Whether an id names a blank padding row. */
export function isBlankRowId(id: string): boolean {
    return id.startsWith(" blank:");
}

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Slice edit slot recipe — the single popover overlay shape every compact
 * `Slice.*` affordance opens to edit (filter clause / filter `+M more` /
 * breakdown dimension / cohort predicate / range picker). One head + body +
 * foot anatomy; only the foot's action grammar varies. The body scrolls
 * internally (`maxH 50vh`); head and foot stay pinned; opening it never
 * resizes the parent. Matches `design/slice.html#slice-edit`.
 *
 * Also carries the field → operator → value control chrome (`control` slot)
 * shared by the predicate builder, so renderers never inline a `selectCss`.
 *
 * And the form of the popover that names something new (e3-ui-components'
 * `NamePopover`: a Studio page or template, a saved query): its fields, each
 * with its hint under it, and a query's description under the name.
 *
 * @packageDocumentation
 */

import { defineSlotRecipe } from "@chakra-ui/react";

export const sliceEditSlotRecipe = defineSlotRecipe({
    className: "elara-slice-edit",
    slots: [
        "content", "head", "headLabel", "headClose",
        "body", "foot", "footLink", "footDanger", "footActions",
        "clauseRow", "clauseConj", "clauseBox", "clauseField", "clauseOp", "clauseVal",
        "builderRow", "resolveLine", "moreBody", "moreRow", "moreRowOpen", "moreRowEdit", "moreRowRemove",
        "chipToggle", "chipEdit", "hint", "hintError", "hintWarn",
        "form", "field", "textArea", "hintRow", "hintAction",
        "anchor", "disclosure", "disclosureRegion", "disclosureLabel", "disclosureBody", "disclosureFoot",
        "choiceList", "choice", "choiceLabel", "choiceCount", "choiceCounts", "choiceCountsGap", "choicePending", "controlRow", "fieldLabel", "fieldActions",
    ],
    base: {
        anchor: { display: "inline-flex" },
        disclosure: { display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center", minHeight: { _coarse: "44px" }, gap: "{spacing.1.5}", minWidth: "0", width: "full" },
        disclosureRegion: { alignSelf: "stretch", borderTopWidth: "1px", borderColor: "border.subtle", paddingTop: "{spacing.2}" },
        disclosureLabel: { textStyle: "caption.eyebrow", color: "fg.subtle" },
        disclosureBody: { padding: "0", paddingTop: "{spacing.2}", maxHeight: "none" },
        disclosureFoot: { padding: "0", paddingTop: "{spacing.2}", borderTopWidth: "0" },
        // A field's editor: its parts one under another, each its own height. Its search box among them grows along a
        // toolbar's row from 240px (`sliceFrame.searchCompact`): in this column that basis would be its height, an
        // empty block some 200px tall under its 28px box.
        choiceList: { display: "flex", flexDirection: "column", gap: "{spacing.1}", minWidth: "0", "& > [data-scope=combobox][data-part=root]": { flex: "none" } },
        choice: {
            display: "flex", alignItems: "center", gap: "{spacing.2}", width: "full", minWidth: "0",
            paddingX: "{spacing.2}", paddingY: "{spacing.1.5}", borderRadius: "{radii.sm}",
            textStyle: "body.sm", textAlign: "start", cursor: "pointer", color: "fg",
            _hover: { background: "bg.subtle" }, _focusVisible: { outline: "2px solid", outlineColor: "border.focus" },
            "&[aria-pressed=true]": { background: "brand.subtle", color: "brand.fg" },
            _coarse: { minHeight: "44px" },
        },
        choiceLabel: { flex: "1", minWidth: "0", overflowWrap: "anywhere" },
        choiceCount: { textStyle: "mono.sm", color: "fg.muted", fontVariantNumeric: "tabular-nums", flexShrink: "0" },
        // A narrowing over several records counts each source on one line:
        // `2 of 3 lanes · 21 of 33 resources` — whole in the toolbar, whose
        // row fits its items at their widths; in the Filters editor (the
        // slice's `editor` density) a line that wraps within the panel at its
        // spaces, each source's count shrinking to wrap its own, never a word
        // cut and never a sideways scroll.
        choiceCounts: {
            display: "inline-flex", alignItems: "baseline", gap: "{spacing.1.5}", minWidth: "0", whiteSpace: "nowrap",
            "&[data-density=editor]": { display: "flex", flexWrap: "wrap", rowGap: "0", whiteSpace: "normal", "& > *": { minWidth: "0" } },
        },
        choiceCountsGap: { textStyle: "mono.sm", color: "fg.subtle", flexShrink: "0" },
        choicePending: { display: "inline-block", verticalAlign: "middle", height: "{sizes.3}", width: "{sizes.6}", flexShrink: "0" },
        controlRow: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "{spacing.2}", minWidth: "0" },
        // Space distinguishes actions from choices without another section
        // divider. On touch, their 44 px hit areas also need clearance.
        fieldActions: { marginTop: { base: "{spacing.2}", _coarse: "{spacing.5}" } },
        fieldLabel: { textStyle: "caption.eyebrow", color: "fg.subtle" },
        content: {
            /* A popover that appears at once, with no fade or scale (`SliceEditPopover`'s `still`: a Sheet action's form, N3). */
            "&[data-still]": { animation: "none" },
            /* Close without an exit animation so Zag Presence hides immediately instead of risking an animationend race deadlock. */
            _closed: { animation: "none" },
            padding: "0", minWidth: "0", maxWidth: "calc(100vw - {spacing.6})",
            maxHeight: "min(var(--available-height, 80vh), calc(100vh - 16px))",
            background: "bg.surface",
            borderWidth: "1px",
            borderColor: "border.strong",
            borderRadius: "{radii.sm}",
            /* It never clips: the arrow is drawn inside it, over its edge.
               What reaches its rounded foot keeps the corners itself. */
            display: "flex",
            flexDirection: "column",
        },
        /* Its words, and its close × at its end. As tall with no × (`headClose: false`) as with one: the ×'s 22px inside
           its padding, over its rule — so a popover whose head gains and loses it, as `+M more`'s does between its list
           and a filter's editor, moves nothing under it. */
        head: {
            flex: "none",
            display: "flex",
            alignItems: "center",
            gap: "{spacing.2}",
            minHeight: "43px",
            paddingX: "14px",
            paddingY: "10px",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            fontFamily: "mono",
            fontSize: "10.5px",
            fontWeight: "semibold",
            letterSpacing: "0.04em",
            color: "fg",
        },
        headLabel: { color: "fg" },
        headClose: {
            marginLeft: "auto",
            width: "22px",
            height: "22px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            color: "fg",
            cursor: "pointer",
            borderRadius: "{radii.sm}",
            _hover: { background: "bg.subtle" },
            "& svg": { fontSize: "{fontSizes.sm}" },
        },
        body: {
            flex: "1 1 auto",
            minHeight: "0",
            paddingX: "14px",
            paddingY: "12px",
            maxHeight: "50vh",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.3}",
            "&:last-child": { borderBottomLeftRadius: "inherit", borderBottomRightRadius: "inherit" },
        },
        foot: {
            flex: "none",
            display: "flex",
            alignItems: "center",
            gap: "{spacing.2}",
            paddingX: "14px",
            paddingY: "10px",
            borderTopWidth: "1px",
            borderTopColor: "border.subtle",
            background: "bg.canvas",
            borderBottomLeftRadius: "inherit",
            borderBottomRightRadius: "inherit",
            fontFamily: "mono",
            fontSize: "11px",
        },
        footLink: {
            color: "link",
            cursor: "pointer",
            _hover: { textDecoration: "underline", textUnderlineOffset: "2px" },
        },
        footDanger: {
            color: "fg.danger",
            cursor: "pointer",
            _hover: { textDecoration: "underline", textUnderlineOffset: "2px" },
        },
        footActions: {
            marginLeft: "auto",
            display: "inline-flex",
            alignItems: "center",
            gap: "{spacing.2}",
        },
        // Cohort chip internals (#163): the chip's primary on/off toggle and
        // the demoted secondary edit-pencil — two sibling buttons inside the
        // chip chrome (a button cannot nest a button). Both inherit the chip's
        // font; the pencil is muted until hover.
        chipToggle: {
            display: "inline-flex",
            alignItems: "center",
            gap: "{spacing.1.5}",
            background: "transparent",
            border: "none",
            padding: "0",
            cursor: "pointer",
            font: "inherit",
            color: "inherit",
        },
        chipEdit: {
            display: "inline-flex",
            alignItems: "center",
            background: "transparent",
            border: "none",
            padding: "0",
            cursor: "pointer",
            fontSize: "9px",
            color: "fg.muted",
            _hover: { color: "brand.solid" },
        },
        // Inline "why can't I Apply" caption in the editor body (mirrors the
        // clause builder's hint grammar).
        hint: {
            fontFamily: "mono",
            fontSize: "{fontSizes.label.sm}",
            color: "fg.muted",
        },
        // The hint while the input is invalid — the Field's error, in its voice.
        hintError: {
            fontFamily: "mono",
            fontSize: "{fontSizes.label.sm}",
            color: "fg.danger",
        },
        // The hint while a write waits long for its answer, in the warning that a banner says it in.
        hintWarn: {
            fontFamily: "mono",
            fontSize: "{fontSizes.label.sm}",
            color: "fg.warning",
        },

        // --- the form that names something new (NamePopover) ---
        // The form fills the body without a box of its own, so its fields
        // keep the body's column and rhythm.
        form: { display: "contents" },
        // A field and the hint under it — a name and its help or its error,
        // a description and its count — held tight.
        field: {
            display: "flex",
            flexDirection: "column",
            gap: "{spacing.1}",
        },
        // A multi-line field under the name (a query's description), on the
        // `input` recipe's chrome: as tall as its text, never under its rows —
        // its renderer grows it (`useGrowWithText`, east-workspace#1779) —
        // never resized by hand, and muted while it holds the text generated
        // for it (`data-generated`) rather than the author's own.
        textArea: {
            resize: "none",
            paddingY: "{spacing.2}",
            /* A phone's view: never under its three lines (QP34). */
            "[data-frame-view] &": { height: "auto", minHeight: "84px", lineHeight: "20px", paddingY: "8px" },
            "&[data-generated]": { color: "fg.muted" },
        },
        // A hint with an action at its end — a description's count, and
        // Use generated. The hint wraps; the action keeps its line.
        hintRow: {
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: "{spacing.2}",
        },
        // The action, in the hint's type and the link's ink.
        hintAction: {
            flexShrink: "0",
            fontFamily: "mono",
            fontSize: "{fontSizes.2xs}",
            whiteSpace: "nowrap",
            color: "link",
            cursor: "pointer",
            _hover: { textDecoration: "underline", textUnderlineOffset: "2px" },
        },

        // --- predicate clause rows (cohort edit) ---
        clauseRow: {
            display: "grid",
            gridTemplateColumns: "32px 1fr",
            gap: "{spacing.2}",
            alignItems: "center",
            fontFamily: "mono",
            fontSize: "11px",
        },
        clauseConj: {
            fontSize: "9.5px",
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: "fg.subtle",
            textAlign: "right",
        },
        clauseBox: {
            display: "flex",
            alignItems: "center",
            gap: "{spacing.2}",
            flexWrap: "wrap",
            paddingX: "8px",
            paddingY: "6px",
            background: "bg.canvas",
            borderWidth: "1px",
            borderColor: "border.subtle",
            borderRadius: "{radii.sm}",
            color: "fg.muted",
        },
        clauseField: { color: "brand.fg", fontWeight: "semibold", whiteSpace: "nowrap" },
        clauseOp: { color: "fg.subtle" },
        clauseVal: { color: "fg", fontWeight: "semibold" },

        // --- field/op/value builder row (controls use the shared `input` recipe) ---
        // One inline row: field · op · value (flexes) · submit. minmax(0,1fr)
        // lets the value control shrink instead of forcing a wrap.
        builderRow: {
            display: "grid",
            gridTemplateColumns: "auto auto minmax(0, 1fr) auto",
            alignItems: "center",
            gap: "{spacing.2}",
        },

        // --- resolves-to line ---
        resolveLine: {
            marginTop: "{spacing.1}",
            paddingTop: "{spacing.2}",
            borderTopWidth: "1px",
            borderTopColor: "border.subtle",
            fontFamily: "mono",
            fontSize: "10.5px",
            color: "fg.muted",
            lineHeight: "1.5",
        },

        // --- +M more list rows (filter overflow) ---
        // What `+M more` shows — its list, or the editor of a filter it holds — held together with no box of its own,
        // so its rows keep the body's column and rhythm.
        moreBody: { display: "contents" },
        moreRow: {
            display: "grid",
            gridTemplateColumns: "1fr auto auto",
            gap: "{spacing.3}",
            alignItems: "center",
            paddingY: "6px",
            borderBottomWidth: "1px",
            borderBottomColor: "border.subtle",
            fontFamily: "mono",
            fontSize: "11px",
            _last: { borderBottomWidth: "0" },
        },
        // A row's words and its Edit, one button across the row's first two columns: pressed, the popover shows that
        // filter's editor. Its words wrap; Edit keeps its line, and is underlined as the row is pointed at.
        moreRowOpen: {
            gridColumn: "1 / 3",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "{spacing.3}",
            minWidth: "0",
            font: "inherit",
            color: "inherit",
            textAlign: "start",
            cursor: "pointer",
            borderRadius: "{radii.sm}",
            _hover: { "& > :last-child": { textDecoration: "underline", textUnderlineOffset: "2px" } },
            _coarse: { minHeight: "44px" },
        },
        moreRowEdit: {
            flexShrink: "0",
            color: "link",
            cursor: "pointer",
            fontSize: "10px",
            letterSpacing: "0.06em",
        },
        // A row's remove: Font Awesome's xmark (#1263), its own width.
        moreRowRemove: {
            "--fa-width": "auto",
            color: "fg.muted",
            cursor: "pointer",
            fontSize: "16px",
            lineHeight: "1",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "20px",
            height: "20px",
            borderRadius: "{radii.sm}",
            _hover: { color: "fg", background: "bg.subtle" },
        },
    },
    variants: {
        /**
         * A body that is a LIST rather than a form.
         *
         * @remarks
         * The default body insets 14px and gaps its children 12px, which is
         * right for clause rows and fields. A list wants rows running edge to
         * edge with their own rhythm, and hairlines spanning the full width —
         * padded twice, its rules stop short of the border.
         */
        flush: {
            true: { body: { padding: "0", gap: "0" } },
        },
        size: {
            /** Default — chip / range editors. */
            sm: { content: { width: "320px" } },
            /** Predicate editors — cohort / filter `+M more`. */
            lg: { content: { width: "380px" } },
            /**
             * A filter's condition rows — a Studio page's filters: a joiner, a field, a comparison, a value and a ×,
             * where a condition of a date reads on one line, in a group's box too.
             */
            xl: { content: { width: "460px" } },
        },
    },
    defaultVariants: { size: "sm" },
});

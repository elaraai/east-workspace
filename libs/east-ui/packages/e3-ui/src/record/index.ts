/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Record` — the tag and the namespace at once, as `Sheet` is: `<Record>`,
 * the table for a system of records, with the record binding beside it
 * (`Record.bind`, `Record.onApply`, `Record.toDraft`) and the vocabulary its tables are
 * written with: the columns (`Record.column.*`), the registers
 * (`Record.register.*`), the inspector's hints (`Record.field.*`), a new
 * row's values (`Record.patch`) and the types (`Record.Types.*`).
 *
 * @packageDocumentation
 */

import { Record as RecordBinding } from "../bind/record.js";
import { text, stamped, integer, quantity, date, enumColumn, reference, set } from "../sheet/columns.js";
import { title, person, booleanColumn, toggle, cycle, age, audit, button } from "../sheet/record-columns.js";
import { action } from "../sheet/actions.js";
import { calculatedColumn, SheetCalculated } from "../sheet/calculated.js";
import { variantColumn } from "../sheet/variant.js";
import { meter, sparkline, trace } from "../sheet/display-columns.js";
import { createMembers, concatMembers } from "../sheet/registers.js";
import { SheetField } from "../sheet/fields.js";
import { createPatch } from "../sheet/index.js";
import {
    RecordChangeType, RecordMarkType, SheetCalculatedOutcomeTypeFor, SheetLinkType, SheetMemberType, SheetPatchTypeFor, SheetRowClickTypeFor, sheetContextType,
} from "../sheet/types.js";
import { SheetNewRowType, SheetReadinessType, SheetFieldIssueType, SheetDraftTypeFor } from "../sheet/transactions.js";
import { RecordTag, RecordComponent, createRecordPayload, type RecordTagType } from "./record.js";

export {
    RecordTag,
    RecordComponent,
    RecordPayloadType,
    createRecordPayload,
    type RecordTagType,
    type RecordColumnSpec,
    type RecordColumnGroupInput,
    type RecordHoldInput,
    type RecordNounInput,
    type RecordCommon,
    type RecordTickOptions,
} from "./record.js";

/**
 * The type of `Record`: the `<Record>` tag — every form its props take — the
 * record binding, and the vocabulary a Record is written with. Declared
 * explicitly so the declaration emit stays within TypeScript's serialization
 * limit.
 */
export interface RecordNamespace extends RecordTagType {
    /** Binds an `e3.record` and its mutations to a reactive read/mutate handle. */
    bind: typeof RecordBinding.bind;
    /** Commits an editable collection's batches to the record, each Apply one commit through its patch door. */
    onApply: typeof RecordBinding.onApply;
    /** Answers an editable collection's batch as a draft of the commit `Record.onApply` would make, for a bound function's call; nothing is committed. */
    toDraft: typeof RecordBinding.toDraft;
    /** The column builders — each takes the row type first. */
    column: {
        /** Free text, edited in place. */
        text: typeof text;
        /** A read-only code an upstream system owns. */
        stamped: typeof stamped;
        /** A whole number. */
        integer: typeof integer;
        /** A float, with one `unit` for every row — or, as columns from data, each column's: its struct field's, or the unit its register member carries (east-workspace#1844). */
        quantity: typeof quantity;
        /** A date, with the Sheet's date grammar. */
        date: typeof date;
        /** An upper-cased register word with a valence dot. */
        enum: typeof enumColumn;
        /** A lookup over a register. */
        reference: typeof reference;
        /** Comma members of a register. */
        set: typeof set;
        /** A variant's state machine — each case a state and the action into it. */
        action: typeof action;
        /** A typed variant column — inline select tag picker plus conditional typed value subcell, including `Dict` (`each`) support (east-workspace#1955). */
        variant: typeof variantColumn;
        /** A calculated input cell: opens a typed form, runs a synchronous East formula on input changes, previews the result, and writes `V` on Apply. */
        calculated: typeof calculatedColumn;
        /** A checkbox. */
        boolean: typeof booleanColumn;
        /** A record's title, its initials before it with `avatar`. */
        title: typeof title;
        /** A person, by a register's key. */
        person: typeof person;
        /** Two states on a Boolean, each a word. */
        toggle: typeof toggle;
        /** A register's members, stepped by a click. */
        cycle: typeof cycle;
        /** Whole units from a moment to the browser's clock, keyed by a name of its own. */
        age: typeof age;
        /** The last change the app kept. */
        audit: typeof audit;
        /** A row's series as one track of value-coloured steps, with a now-line; read only (east-workspace#1728). */
        trace: typeof trace;
        /** A row's series as a line or an area across the cell; read only (east-workspace#1729). */
        sparkline: typeof sparkline;
        /** A row's value against its max as a filled bar and its percent, in the row's tone; read only (east-workspace#1730). */
        meter: typeof meter;
        /** One control in each row — its label, its icon or both — whose press calls the app with the row's key; keyed by a name of its own, it edits nothing (east-workspace#1915). */
        button: typeof button;
    };
    /** Registers — the members the reference, enum, set, person and cycle columns name, and those a column from data makes a column for. */
    register: {
        /** Members from rows through accessors, reified once; duplicates fold by key. Given `unit`, each carries the unit a quantity column from data prints beside its values. */
        members: typeof createMembers;
        /** Joins member sets of different kinds into one register. */
        concat: typeof concatMembers;
    };
    /** The inspector's hints — `Fields`' own. */
    field: typeof SheetField;
    /** Builders for a calculated column's ordered `inputs` and explicit `ok` / `invalid` outcomes. */
    calculated: typeof SheetCalculated;
    /** A row patch — `newRow`'s values: the fields it sets, every other `none`. */
    patch: typeof createPatch;
    /** The Record's East types. */
    Types: {
        /** The last change to a row, as the app keeps it — what an audit column shows and an age column counts from ({@link RecordChangeType}). */
        Change: typeof RecordChangeType;
        /** A cell's mark, what a column's `mark` returns: words drawn in the cell, or a lock the grid then won't edit through ({@link RecordMarkType}). */
        Mark: typeof RecordMarkType;
        /** What `newRow` is asked: where the new row lands. */
        NewRow: typeof SheetNewRowType;
        /** `Patch(R)` — a row patch, every field an `Option`. */
        Patch: typeof SheetPatchTypeFor;
        /** `Draft(R)` — a row's draft, each field missing, a value or unread text: what `ready.row` checks. */
        Draft: typeof SheetDraftTypeFor;
        /** `DraftContext(R)` — the draft-aware context `ready.row` reads. */
        DraftContext: typeof sheetContextType;
        /** A row's readiness, as `ready.row` answers. */
        Readiness: typeof SheetReadinessType;
        /**
         * One field's issue in a readiness answer: its `field` the row's field — or one cell of a column from data, by
         * the cell's column key (`hours:P-100`); an issue naming the field such columns write marks no cell.
         */
        FieldIssue: typeof SheetFieldIssueType;
        /** The typed link a set column holds — `{ from, to }` member lists. */
        Link: typeof SheetLinkType;
        /** One member of a link. */
        Member: typeof SheetMemberType;
        /** `RowClick(K)` — a click on a row as `onRowClick` hears it: its key at the record's key type `K`, and the column clicked ({@link SheetRowClickTypeFor}). */
        RowClick: typeof SheetRowClickTypeFor;
        /** `CalculatedResult(V)` — `{ ok: V, invalid: String }` outcome for `Record.column.calculated` ({@link SheetCalculatedOutcomeTypeFor}). */
        CalculatedResult: typeof SheetCalculatedOutcomeTypeFor;
    };
}

/** The namespace's members — everything `Record` carries beside the tag itself. */
const RECORD_MEMBERS = {
    bind: RecordBinding.bind,
    onApply: RecordBinding.onApply,
    toDraft: RecordBinding.toDraft,
    column: {
        text, stamped, integer, quantity, date, enum: enumColumn, reference, set, action, variant: variantColumn, calculated: calculatedColumn,
        boolean: booleanColumn, title, person, toggle, cycle, age, audit, trace, sparkline, meter, button,
    },
    register: { members: createMembers, concat: concatMembers },
    field: SheetField,
    calculated: SheetCalculated,
    patch: createPatch,
    Types: {
        Change: RecordChangeType,
        Mark: RecordMarkType,
        NewRow: SheetNewRowType,
        Patch: SheetPatchTypeFor,
        Draft: SheetDraftTypeFor,
        DraftContext: sheetContextType,
        Readiness: SheetReadinessType,
        FieldIssue: SheetFieldIssueType,
        Link: SheetLinkType,
        Member: SheetMemberType,
        RowClick: SheetRowClickTypeFor,
        CalculatedResult: SheetCalculatedOutcomeTypeFor,
    },
};

/**
 * The table for a system of records, `<Record>`: the record's entries in the
 * east-ui Table's anatomy, its columns the Sheet's kinds and the Record's own
 * — a title, a person, a boolean, a toggle, a cycle, the time since a moment,
 * the last change the app kept, a row's numbers drawn as a trace, a sparkline
 * or a meter, and a button that calls the app with the row's key — each edit
 * a draft of the shared editing
 * session behind one history bar. It renders in its `BuilderFrame`: one
 * toolbar (the title, the rail, the status line, Add and Delete, the history
 * bar), the Columns pane, the grid with the strip under it, the footer, and
 * the inspector pane.
 *
 * @remarks
 * - **The rows** are `record`'s entries, in key order, each row's id its
 *   key's text (`window` reads a large one a window at a time), or the record
 *   the `rows` source of `slice` narrows, paged from it, the narrowing drawn
 *   over them; `record` is handed beside the rail too, and commits.
 * - **The columns** are keyed by the row's fields, each built over the row
 *   type: a kind on a field it cannot sit on is a type error. An age column
 *   and a button column are keyed by a name of their own, since they show no
 *   field.
 * - **Button columns** (`Record.column.button`, east-workspace#1915) draw one
 *   control in each row, its label, its icon or both: a press calls
 *   `onPress` with the row's key, at the record's key type, and edits
 *   nothing, in a read-only Record too. `tip` says what it does for a row,
 *   `when` leaves a row without one and `disabled` turns a row's off, saying
 *   why.
 * - **The journal** is the row's own fields: an audit column shows a
 *   `Record.Types.Change` field the app's own processes write, and an age
 *   column counts from it to the browser's clock. The Record never writes it.
 * - **Column groups** run over adjacent columns under one label, and the
 *   inspector's sections follow them. A Record draws no group rows: the rail
 *   filters by a field, over the record's index on it.
 * - **The Columns pane**, the frame's start pane, lists the columns in the
 *   grid's order under their groups, each with an eye: a viewer hides a column
 *   from the grid, or shows it again, kept in their browser and no change to
 *   the record (east-workspace#1844). `columnsPane="none"` draws no pane.
 * - **Held columns** stay in place as a Record wider than its frame scrolls
 *   sideways: the title at the left beside the select column, and the columns
 *   `hold` names at the left (`start`) and at the right (`end`). A viewer
 *   holds any column, or lets one go, in the Columns pane, kept in their
 *   browser (east-workspace#1915).
 * - **Items of the app's own** stand in the toolbar where `toolbarItems`
 *   lists them, each declared with `Toolbar.button`, `Toolbar.segment` or
 *   `Toolbar.component`: a start item after the title, an end item before the
 *   history, folding with the Record's own (east-workspace#1844).
 * - **Add** drafts an empty record, every field empty unless `newRow` sets it;
 *   **Delete** drafts the ticked rows' removal. Apply waits for every issue —
 *   a new row's empty required field, and each refusal of `ready`.
 *
 * The Record fills its parent and draws no border of its own. `name` keeps two
 * Records on one surface apart.
 *
 * @example
 * ```tsx
 * // .tsx file with the `@jsxImportSource @elaraai/east-ui` pragma
 * import { ArrayType, BooleanType, DictType, East, StringType, StructType, some } from "@elaraai/east";
 * import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
 * import { Record } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * export const Crew = StructType({ name: StringType, inducted: BooleanType, forklift: StringType });
 * export const recordCrew = e3.record("record_crew", DictType(StringType, Crew), {
 *     initial: new Map([
 *         ["C-001", { name: "A. Morgan", inducted: true, forklift: "2" }],
 *         ["C-002", { name: "B. Ellis", inducted: false, forklift: "0" }],
 *     ]),
 *     mutations: (mutation) => ({ patch: mutation.patch() }),
 * });
 *
 * const crew = East.function([], UIComponentType, (_$) => (
 *     <Reactive>{$ => {
 *         const members = $.let(Record.bind(recordCrew));
 *         const LevelType = StructType({ key: StringType, name: StringType });
 *         const levels = $.let([
 *             { key: "0", name: "Not trained" },
 *             { key: "1", name: "Supervised" },
 *             { key: "2", name: "Competent" },
 *         ], ArrayType(LevelType));
 *         return (
 *             <Box height="360px">
 *                 <Record
 *                     record={members}
 *                     title="Crew"
 *                     noun={{ singular: "crew member", plural: "crew members" }}
 *                     registers={{ levels: Record.register.members(levels, { kind: "level", key: l => l.key, label: l => l.key, meta: l => some(l.name) }) }}
 *                     columns={{
 *                         name:     Record.column.title(Crew, { header: "Name", width: "160px" }),
 *                         inducted: Record.column.toggle(Crew, { header: "Inducted", width: "80px", on: "yes", off: "no" }),
 *                         forklift: Record.column.cycle(Crew, "levels", { header: "Forklift", width: "72px", scale: true }),
 *                     }}
 *                 />
 *             </Box>
 *         );
 *     }}</Reactive>
 * ));
 * ```
 */
export const Record: RecordNamespace = Object.assign(RecordTag, RECORD_MEMBERS);

/**
 * The type of the internal Record namespace — the public one, the payload the
 * tag returns through its carrier, and the carrier the renderer registers
 * against.
 */
export interface RecordInternalNamespace extends RecordNamespace {
    /** Creates the Record's payload alone ({@link createRecordPayload}). */
    Payload: typeof createRecordPayload;
    /** The `Record` carrier ({@link RecordComponent}). */
    Component: typeof RecordComponent;
}

/** `<Record>`, for the internal namespace: the tag, on an object of its own, so the public `Record` carries none of the internal members. */
function RecordInternalTag(props: { columns: unknown }): ReturnType<RecordTagType> {
    return (RecordTag as (p: { columns: unknown }) => ReturnType<RecordTagType>)(props);
}

/**
 * The internal Record namespace — `@elaraai/e3-ui/internal`'s `Record`: the
 * public one, `Record.Payload` and the `Record` carrier, for the renderer and
 * the tests.
 *
 * @internal
 */
export const RecordInternal: RecordInternalNamespace = Object.assign(RecordInternalTag as RecordTagType, RECORD_MEMBERS, {
    Payload: createRecordPayload,
    Component: RecordComponent,
});

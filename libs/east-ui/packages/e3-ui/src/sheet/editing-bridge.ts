/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Typed author callbacks behind a closed renderer transport. @packageDocumentation */
import {
    ArrayType, BlobType, DateTimeType, DictType, East, Expr, FunctionType, IntegerType,
    NullType, OptionType, StringType, StructType, equalFor, isTypeEqual, none, some, toEastTypeValue, variant,
    type BlockBuilder, type EastType, type ExprType, type SubtypeExprOrValue, type VariantType,
} from "@elaraai/east";
import {
    buildInlineApply, buildWireApply, buildWireObserver, buildWireToDraft, checkedEditingCallback, withEditingSave, type ResolvedRowSource,
} from "@elaraai/east-ui/internal";
import { SheetRowType, SheetPatchTypeFor, SheetReadyBatchType } from "./types.js";
import { buildPatchCells, type SheetBridge } from "./bridge.js";
import { SheetApplyResultType, SheetChangeSetTypeFor, SheetNewRowType, SheetNewGroupType, SheetReadinessType, SheetDraftTypeFor } from "./transactions.js";
import { SheetDraftEntryTypeFor, SheetDraftGroupTypeFor, SheetPatchEventTypeFor } from "./drafts.js";
import { SheetEditingType, SheetSeedType, SheetWireApplyType } from "./editing-types.js";
import { buildSheetSeed } from "./seed-bridge.js";
import { resolveSheetEdits, type SheetEditsInput } from "./edits.js";
import { keyBuilderOf } from "../utils/record-kind.js";
import { checkRecordKeyField, resolvedSolutionSource, type RecordBindingSource } from "../bind/record.js";

/** Author editing behavior, erased only at the factory boundary. @internal */
export interface SheetEditingInput {
    edits?: SheetEditsInput;
    ready?: { row?: unknown; group?: unknown };
    newRow?: unknown;
    newGroup?: unknown;
    onPatch?: unknown;
    onApply?: unknown;
    onUpdate?: unknown;
    /** The Apply over the session's keyed batches as they come — e3-ui's record forms only (#1182). */
    applyKeyed?: unknown;
    /** The session's source identity, when e3-ui's record forms name it (#1182). */
    sourceId?: unknown;
    /** A new row's (a line's) and a new group's required fields no person can set, each with its label (#1536). */
    unsettable?: { row: readonly SheetUnsettableInput[]; group: readonly SheetUnsettableInput[] };
    /** The field of a record's entries that holds each one's key, checked against the record — e3-ui's record forms only. */
    keyField?: string | undefined;
    /** An entry's key, built from the entry by the app (`rowKey`) — e3-ui's record forms only. */
    rowKey?: unknown;
    /** Composite sources declared on the bound record (`[]` for plain records). */
    recordSources?: readonly RecordBindingSource[] | undefined;
}

/**
 * One field only the app gives a new entry, as the root finds it (#1536) — what
 * crosses as a `SheetUnsettableType`.
 *
 * @internal
 */
export interface SheetUnsettableInput {
    /** The field's name. */
    field: string;
    /** What the sheet calls it: a hint's label, a column's header (a literal or an expression), or the name spelled out. */
    label: SubtypeExprOrValue<StringType>;
}

/**
 * Captures source identity, codecs and authoritative callbacks for one Sheet.
 * @internal
 * @param source - Resolved rows, retaining the live handle when provided
 * @param bridge - The typed column bridge
 * @param idField - Positional entry identity field
 * @param input - Author editing behavior
 * @param rowOf - The row projection the source draws its rows with: an entry and its id to its wire row (#1409)
 * @param driverColumn - The lookup field used to resolve a row readiness context
 * @returns The closed transaction transport stored in the root IR
 */
export function buildSheetEditing(source: ResolvedRowSource, bridge: SheetBridge, idField: string | undefined, input: SheetEditingInput,
    rowOf: ExprType<FunctionType<[EastType, StringType], typeof SheetRowType>>, driverColumn?: string): ExprType<typeof SheetEditingType> {
    // The Save handed over as a draft (#1620). What `Record.onApply` answered is the Save with its draft form: bound
    // once where the session is made, its apply the sheet's Apply and its draft form the session's. A Save of the
    // host's own is a function, and carries none.
    const keyed = input.applyKeyed !== undefined;
    return withEditingSave(keyed ? input.applyKeyed : input.onApply, SheetEditingType, (apply, draftForm) => sheetEditing(
        source, bridge, idField, apply === undefined ? input : keyed ? { ...input, applyKeyed: apply } : { ...input, onApply: apply },
        draftForm, rowOf, driverColumn));
}

/**
 * {@link buildSheetEditing}, over an Apply that is a function of the batch.
 *
 * @param draftForm - The Apply's draft form, over the batch the Apply takes; `undefined` for a Save of the host's own
 */
function sheetEditing(source: ResolvedRowSource, bridge: SheetBridge, idField: string | undefined, input: SheetEditingInput,
    draftForm: ExprType<EastType> | undefined, rowOf: ExprType<FunctionType<[EastType, StringType], typeof SheetRowType>>,
    driverColumn?: string): ExprType<typeof SheetEditingType> {
    // A Dict source is keyed: a keyed paged source, or a record's whole Dict
    // read in key order (#1182) — the only inline Dict the root admits.
    const keyed = source.collectionType.type === "Dict";
    const edits = resolveSheetEdits(input.edits, bridge.group !== undefined, keyed);
    // The entry: a row, a group — or, with loose rows between the groups
    // (#846), `Sheet.Types.Entry(P, "lines")`. The algorithm treats it
    // opaquely; its runtime East type is exact.
    const rowType = bridge.rowType as StructType<Record<never, never>>;
    const rowsType = ArrayType(rowType);
    const field = bridge.group?.linesField;
    const groupType = bridge.group?.groupType ?? rowType;
    const draftType = SheetDraftEntryTypeFor(rowType, field);
    const eventType = SheetPatchEventTypeFor(rowType, field);
    const batchType = SheetChangeSetTypeFor(rowType as StructType<Record<never, never>>);
    // A keyed source's key type (#880, #1182). The shared session speaks keyed
    // batches over it — `ChangeSet(R, K)` — while the author's `onApply` takes
    // the Sheet's own `ChangeSet(R)`; a paged batch is checked by revision,
    // which both spell alike, so the wrapper below restates the one as the
    // other. A record's keyed Apply (`applyKeyed`) takes the keyed batch as it is.
    const keyType = keyed ? (source.collectionType as DictType<EastType, EastType>).key : undefined;
    const wireBatchType = keyType !== undefined ? SheetChangeSetTypeFor(rowType as StructType<Record<never, never>>, keyType) : batchType;
    const toAuthorBatch = keyType === undefined ? undefined : East.function([wireBatchType], batchType, ($, wire) => {
        const base = $.let(variant("revision", ""), batchType.fields.base);
        $.match(wire.base as unknown as ExprType<VariantType<{ revision: StringType; snapshot: EastType }>>, {
            revision: ($2, revision) => { $2.assign(base, variant("revision", revision)); },
            snapshot: ($2) => { $2.error("Sheet: a keyed paged source's batch is checked by its revision, never a snapshot"); },
        });
        return $.let({ requestId: wire.requestId, base, label: wire.label, changes: wire.changes }, batchType);
    });
    if (input.onApply !== undefined && input.onUpdate !== undefined) throw new Error("Sheet: choose onApply or the inline onUpdate adapter, not both");
    if (input.applyKeyed !== undefined && (input.onApply !== undefined || input.onUpdate !== undefined)) {
        throw new Error("Sheet: a sheet over a record commits through the record — it takes no onApply or onUpdate of its own");
    }
    if (input.applyKeyed !== undefined && keyType === undefined) throw new Error("Sheet: a keyed Apply needs a keyed source — a record's entries, read whole or paged");
    if (input.onUpdate !== undefined && (source.kind !== "inline" || source.live === undefined)) {
        throw new Error("Sheet: onUpdate requires data={liveHandle} so each batch reads the latest collection — pass the handle itself or provide onApply");
    }
    if (source.kind !== "inline" && !source.pinned && (input.onApply !== undefined || input.applyKeyed !== undefined)) {
        throw new Error("Sheet: editing paged rows needs a pinned source — one that names its snapshot with revision and refresh " +
            "(Data.bindPaged's handle): a batch is checked against the snapshot it was drafted on, and the drafts " +
            "retire once the rows read back at the snapshot it wrote");
    }
    const live = source.kind === "inline" ? source.live : undefined;
    const reader = live !== undefined ? live.read as ExprType<FunctionType<[], typeof rowsType>> : undefined;
    const authorApply = input.onApply !== undefined ? checkedEditingCallback("Sheet", input.onApply, [batchType], SheetApplyResultType, "onApply", true,
        "over this sheet's batch, Sheet.Types.ChangeSet(R), returning Sheet.Types.ApplyResult") : undefined;
    const sourceId = input.sourceId !== undefined ? East.value(input.sourceId as SubtypeExprOrValue<StringType>, StringType)
        : source.kind === "paged" ? source.source.id as ExprType<StringType>
        : reader !== undefined ? East.print(East.Blob.encodeBeast(reader, "v2"))
        : authorApply !== undefined ? East.print(East.Blob.encodeBeast(authorApply, "v2"))
        : East.value("readonly-inline", StringType);
    const readEntry = East.function([StringType, IntegerType], OptionType(BlobType), ($, id, offset) => {
        const read = $.const(bridge.rowById);
        return read(id, offset).match({
            none: ($) => $.const(none, OptionType(BlobType)),
            some: ($, row) => $.const(some(East.Blob.encodeBeast(row, "v2")), OptionType(BlobType)),
        });
    });
    // A gesture's cells over the draft so far — and, on a sheet with columns from data, each cell of theirs it changed
    // written through its column at the day (#1559).
    const decode = East.function([BlobType, OptionType(BlobType), OptionType(BlobType), DateTimeType], BlobType, ($, rowBlob, payload, previousBlob, day) => {
        const row = $.const(rowBlob.decodeBeast(SheetRowType, "v2"));
        const base = $.const(payload.match({ none: () => none, some: (_$, blob) => some(blob.decodeBeast(draftType, "v2")) }), OptionType(draftType));
        const previous = $.const(previousBlob.match({ none: () => none, some: (_$, blob) => some(blob.decodeBeast(SheetRowType, "v2")) }), OptionType(SheetRowType));
        const decoder = $.const(bridge.draftDecode);
        if (bridge.writeData === undefined) return East.Blob.encodeBeast(decoder(row, base, previous), "v2");
        const write = $.const(bridge.writeData);
        return East.Blob.encodeBeast(write(row.cells, base as never, decoder(row, base, previous) as never, day), "v2");
    });
    // An entry's wire row (#1409): the row the source would show for it, as the optimiser's answer lands in the session.
    const project = East.function([BlobType, StringType], BlobType, ($, entryBlob, id) => {
        const toRow = $.const(rowOf);
        return East.Blob.encodeBeast(toRow(entryBlob.decodeBeast(rowType, "v2") as ExprType<EastType>, id), "v2");
    });
    let onApply: ExprType<typeof SheetWireApplyType> | undefined;
    if (reader !== undefined && input.onUpdate !== undefined) {
        const writer = checkedEditingCallback("Sheet", input.onUpdate, [rowsType], NullType, "onUpdate", false,
            "over the whole Array<R> the batch leaves, returning Null");
        onApply = East.value(variant("sync", buildInlineApply(rowType, idField!, sourceId, reader, writer as ExprType<FunctionType>)), SheetWireApplyType);
    } else if (input.applyKeyed !== undefined) {
        // A record's Apply (#1182): the session's keyed batch, decoded at its
        // own type and handed over as it is — `Record.onApply(record, { keyed: true })`.
        const keyedApply = East.value(input.applyKeyed as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
        const type = Expr.type(keyedApply as Expr<EastType>) as EastType;
        if ((type.type !== "Function" && type.type !== "AsyncFunction") || type.inputs.length !== 1
            || !isTypeEqual(type.inputs[0]!, wireBatchType) || !isTypeEqual(type.output, SheetApplyResultType)) {
            throw new Error("Sheet: a keyed Apply must be an East function over this sheet's keyed batch, ChangeSet(R, K), returning ApplyResult");
        }
        onApply = buildWireApply(wireBatchType, keyedApply);
    } else if (authorApply !== undefined) {
        // An author's Apply takes the Sheet's own batch: a keyed source's restated for it.
        onApply = buildWireApply(wireBatchType, authorApply, toAuthorBatch);
    }
    // The Save's draft form is over the batch its Apply takes: a record's keyed Apply the session's batch as it
    // comes, an author's the Sheet's own, restated as it is for the Apply.
    const keyedDraft = input.applyKeyed !== undefined ? draftForm : undefined;
    const authorDraft = input.onApply !== undefined ? draftForm : undefined;
    const toDraft = keyedDraft !== undefined ? buildWireToDraft(wireBatchType, keyedDraft)
        : authorDraft !== undefined ? buildWireToDraft(wireBatchType, authorDraft, toAuthorBatch) : undefined;
    const authorPatch = input.onPatch !== undefined ? checkedEditingCallback("Sheet", input.onPatch, [eventType], NullType, "onPatch", false,
        "over this sheet's Sheet.Types.PatchEvent(R), returning Null") : undefined;
    const onPatch = authorPatch !== undefined ? buildWireObserver(eventType, authorPatch) : undefined;
    if (input.newGroup !== undefined && bridge.group === undefined) throw new Error("Sheet: newGroup requires a group declaration");
    const rowConstructor = input.newRow === undefined ? undefined : checkedEditingCallback("Sheet", input.newRow, [SheetNewRowType], bridge.patchType, "newRow",
        false, "over Sheet.Types.NewRow, returning this sheet's row patch");
    const groupConstructor = input.newGroup === undefined ? undefined : checkedEditingCallback("Sheet", input.newGroup, [SheetNewGroupType],
        SheetPatchTypeFor(groupType), "newGroup", false, "over Sheet.Types.NewGroup, returning this sheet's group patch");
    const newRow = rowConstructor === undefined ? undefined : buildSheetSeed(SheetNewRowType, bridge.lineType,
        rowConstructor as ExprType<FunctionType<[StructType], StructType>>, bridge.seedCells);
    const newGroup = groupConstructor === undefined || bridge.group === undefined ? undefined : buildSheetSeed(SheetNewGroupType, groupType,
        groupConstructor as ExprType<FunctionType<[StructType], StructType>>, buildPatchCells(groupType, bridge.group.cellMetas, {}, false),
        { field: bridge.group.linesField, project: bridge.projectRow });
    // An entry's draft and its row as they stand under a key, where the entries hold their key in a field: the field
    // holding it, and the cell of any column over the field showing it. The cells come from the code a constructor's do.
    const recordSources = input.recordSources ?? [];
    const externalSources = recordSources.filter((s) => s.external).map((s) => s.name);
    const solutionSource = keyType !== undefined ? resolvedSolutionSource(DictType(keyType, groupType), recordSources) : undefined;
    const keyField = input.keyField;
    let underKey: ExprType<FunctionType<[BlobType, BlobType, StringType], typeof SheetSeedType>> | undefined;
    if (keyField !== undefined) {
        if (keyType === undefined || draftType.type !== "Struct") {
            throw new Error("Sheet: `keyField` names a field of a record's own entries — its rows, or its groups — which a sheet over them reads by key");
        }
        const keyFieldMode = checkRecordKeyField("Sheet", DictType(keyType, groupType), keyField, recordSources);
        const entryPatchType = SheetPatchTypeFor(groupType) as unknown as StructType;
        const entryCells = bridge.group === undefined ? bridge.seedCells : buildPatchCells(groupType, bridge.group.cellMetas, {}, false);
        underKey = East.function([BlobType, BlobType, StringType], SheetSeedType, ($, draftBlob, rowBlob, id) => {
            const cellsOf = $.const(entryCells);
            const draft = $.const(draftBlob.decodeBeast(draftType, "v2")) as unknown as Record<string, ExprType<EastType>>;
            const row = $.const(rowBlob.decodeBeast(SheetRowType, "v2"));
            const key = $.const((keyType.type === "String" ? id : id.parse(keyType)) as ExprType<EastType>, keyType);
            if (keyFieldMode.kind === "whole") {
                const patch = $.const(Object.fromEntries(Object.keys(groupType.fields).map((name) => [name, name === keyField ? some(key) : none])) as never, entryPatchType);
                const cells = $.let(row.cells);
                $.for(cellsOf(patch), ($, cell, column) => { $(cells.insertOrUpdate(column, cell)); });
                const keyed = $.const(Object.fromEntries(Object.keys(draftType.fields).map((name) => [name, name === keyField ? variant("value", key) : draft[name]!])) as never, draftType);
                return {
                    draft: East.Blob.encodeBeast(keyed, "v2"),
                    row: East.Blob.encodeBeast($.const({ id: row.id, owned: row.owned, locked: row.locked, cells, lines: row.lines, band: row.band, subRows: row.subRows }, SheetRowType), "v2"),
                };
            }
            const cells = $.let(row.cells);
            const keyed = $.let(draft as unknown as ExprType<StructType>, draftType);
            $.match(key as never, Object.fromEntries(
                Object.keys((keyType as VariantType).cases as Record<string, EastType>).map((name) => [
                    name,
                    equalFor(StringType)(name, keyFieldMode.source)
                        ? ($2: BlockBuilder<EastType>, inner: ExprType<EastType>) => {
                            const patch = $2.const(Object.fromEntries(Object.keys(groupType.fields).map((f) => [f, f === keyField ? some(inner) : none])) as never, entryPatchType);
                            $2.for(cellsOf(patch), ($3, cell, column) => { $3(cells.insertOrUpdate(column, cell)); });
                            $2.assign(keyed, Object.fromEntries(Object.keys(draftType.fields).map((f) => [f, f === keyField ? variant("value", inner) : draft[f]!])) as never);
                        }
                        : () => {},
                ]),
            ) as never);
            return {
                draft: East.Blob.encodeBeast(keyed, "v2"),
                row: East.Blob.encodeBeast($.const({ id: row.id, owned: row.owned, locked: row.locked, cells, lines: row.lines, band: row.band, subRows: row.subRows }, SheetRowType), "v2"),
            };
        });
    }
    // An entry's key the app builds from the entry (`rowKey`): on the wire, the entry's bytes to its key's text — what a
    // sheet makes a new entry under, and moves an entry to as an edit changes what its key reads.
    if (input.rowKey !== undefined && (keyType === undefined || draftType.type !== "Struct")) {
        throw new Error("Sheet: `rowKey` builds the key of a record's own entries — its rows, or its groups — which a sheet over them reads by key");
    }
    const rowKey = keyType === undefined ? undefined : keyBuilderOf(keyType, rowType, "Sheet", bridge.group === undefined ? "a row" : "a group", input.rowKey, keyField);
    const readyGroupExpr = input.ready?.group;
    if (readyGroupExpr !== undefined && field === undefined) throw new Error("Sheet: ready.group requires a group declaration");
    // A group's check takes its DraftGroup; the renderer sends the entry's
    // draft — on a source with loose rows (#846), the group arm of it.
    const groupDraft = bridge.group?.loose === true && field !== undefined ? SheetDraftGroupTypeFor(groupType, field as never) : draftType;
    const authorGroup = readyGroupExpr === undefined ? undefined : checkedEditingCallback("Sheet", readyGroupExpr, [groupDraft], SheetReadinessType,
        "ready.group", false, "over this sheet's group draft, returning Sheet.Types.Readiness");
    const readyGroup = authorGroup === undefined ? undefined : East.function([BlobType], SheetReadinessType, ($, blob) => {
        const check = $.const(authorGroup as ExprType<FunctionType<[EastType], typeof SheetReadinessType>>);
        if (groupDraft === draftType) return check(blob.decodeBeast(draftType, "v2"));
        const entry = $.const(blob.decodeBeast(draftType, "v2") as unknown as ExprType<VariantType<{ group: StructType; row: StructType }>>);
        return check(entry.unwrap("group"));
    });
    let readyRow: ExprType<FunctionType<[BlobType], ArrayType<typeof SheetReadinessType>>> | undefined;
    if (input.ready?.row !== undefined) {
        const fn = checkedEditingCallback("Sheet", input.ready.row, [SheetDraftTypeFor(bridge.lineType), bridge.ctxType], SheetReadinessType,
            "ready.row", false, "over this row's Draft and this sheet's DraftContext, returning Readiness");
        // One call per evaluation (#882): the batch's rows are built once, and
        // each check's result returns in the batch's order. A check that
        // throws fails its own row alone — the rest still report.
        readyRow = East.function([BlobType], ArrayType(SheetReadinessType), ($, blob) => {
            const contexts = $.const(bridge.bridgeReady);
            const check = $.const(fn as ExprType<FunctionType<[StructType, StructType], typeof SheetReadinessType>>);
            const typed = $.const(contexts(blob.decodeBeast(SheetReadyBatchType, "v2")));
            return typed.map(($, context) => {
                const result = $.let(variant("ready", null), SheetReadinessType);
                $.try(($) => {
                    $.assign(result, check(context.row as ExprType<StructType>, context));
                }).catch(($, message) => {
                    $.assign(result, variant("invalid", [{ field: "", message: East.str`Row readiness failed: ${message}` }]));
                });
                return result;
            });
        });
    }
    return East.value({
        edits,
        readyRow: readyRow === undefined ? none : some(readyRow),
        readyGroup: readyGroup === undefined ? none : some(readyGroup),
        driverColumn: driverColumn === undefined ? none : some(driverColumn),
        newRow: newRow === undefined ? none : some(newRow),
        newGroup: newGroup === undefined ? none : some(newGroup),
        unsettable: { row: [...input.unsettable?.row ?? []], group: [...input.unsettable?.group ?? []] },
        sourceId, entryType: toEastTypeValue(rowType), draftType: toEastTypeValue(draftType),
        idField: idField !== undefined ? some(idField) : none,
        children: field !== undefined ? some(field) : none,
        // A keyed paged source's key type (#880): its entries sort by key, a
        // reconcile seeks an entry by its key's `.east` literal, and its
        // batches arrive keyed (restated for the author above).
        keyType: keyType !== undefined ? some(toEastTypeValue(keyType)) : none,
        snapshot: source.kind === "inline" ? some(East.Blob.encodeBeast(source.rows, "v2")) : none,
        readEntry, decode, project, underKey: underKey !== undefined ? some(underKey) : none,
        rowKey: rowKey !== undefined ? some(rowKey) : none,
        onApply: onApply !== undefined ? some(onApply) : none,
        toDraft: toDraft !== undefined ? some(toDraft) : none,
        onPatch: onPatch !== undefined ? some(onPatch) : none,
        externalSources,
        solutionSource: solutionSource !== undefined ? some(solutionSource.name) : none,
    }, SheetEditingType);
}

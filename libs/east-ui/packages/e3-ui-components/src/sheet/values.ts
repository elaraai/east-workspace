/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The decoded Sheet value types — one place the renderer names them, so
 * every module reads the same shapes off `Sheet.Types.*`.
 *
 * @packageDocumentation
 */

import type { ValueTypeOf } from "@elaraai/east";
import type { Sheet, SheetReadyBatchType, SheetReadyCheckType, SheetRowClickType } from "@elaraai/e3-ui/internal";
import type { WindowedSourceValue } from "@elaraai/east-ui-components/internal";

/** The decoded Sheet root. */
export type SheetRootValue = ValueTypeOf<typeof Sheet.Types.Root>;
/** One decoded wire row — `{ id, owned, cells, lines, band, subRows }`. */
export type SheetRowValue = ValueTypeOf<typeof Sheet.Types.Row>;
/** One line of a group row on the wire (#740) — `{ key, cells, subRows }`. */
export type SheetLineValue = ValueTypeOf<typeof Sheet.Types.Line>;
/** One read-only sub row under a line (#844) — `{ code, name, chips, facets, id }`. */
export type SheetSubRowValue = ValueTypeOf<typeof Sheet.Types.SubRow>;
/** The word the renderer prints for a group (#844) — `{ singular, plural }`. */
export type SheetNounValue = ValueTypeOf<typeof Sheet.Types.Noun>;
/** The band a group row draws (#740) — `{ sub, folded }`. */
export type SheetBandValue = ValueTypeOf<typeof Sheet.Types.Band>;
/** The group declaration on the wire (#740) — the lines field, the band's cells, the noun and whether loose rows stand between the groups. */
export type SheetGroupValue = ValueTypeOf<typeof Sheet.Types.Group>;
/** One decoded cell — a `LiteralValue`-style variant, or a `Link`. */
export type SheetCellValue = ValueTypeOf<typeof Sheet.Types.Cell>;
/** The typed link value. */
export type SheetLinkValue = ValueTypeOf<typeof Sheet.Types.Link>;
/** One link member. */
export type SheetMemberValue = ValueTypeOf<typeof Sheet.Types.Member>;
/** One decoded column. */
export type SheetColumnValue = ValueTypeOf<typeof Sheet.Types.Column>;
/** The decoded column kind — the arms narrow on `type`. */
export type SheetColumnKindValue = SheetColumnValue["kind"];
/** A custom kind's payload — the compiled parse / print pair. */
export type SheetCustomKindValue = Extract<SheetColumnKindValue, { type: "custom" }>["value"];
/** A link column's applied sides declaration. */
export type SheetSidesDeclValue = ValueTypeOf<typeof Sheet.Types.SidesDeclaration>;
/** A link column's arity rule on the wire. */
export type SheetArityValue = ValueTypeOf<typeof Sheet.Types.Arity>;
/** One member check on the wire. */
export type SheetCheckValue = ValueTypeOf<typeof Sheet.Types.Check>;
/** The wire check context. */
export type SheetCheckContextValue = ValueTypeOf<typeof Sheet.Types.WireCheckContext>;
/** The wire fill — a proposed cell with its provenance. */
export type SheetFillValue = ValueTypeOf<typeof Sheet.Types.WireFill>;
/** The wire proposal — the cells a patch set, with its provenance. */
export type SheetProposalValue = ValueTypeOf<typeof Sheet.Types.WireProposal>;
/** One register member. */
export type SheetRegisterMemberValue = ValueTypeOf<typeof Sheet.Types.RegisterMember>;
/** The decoded driver. */
export type SheetDriverValue = ValueTypeOf<typeof Sheet.Types.Driver>;
/** The wire edit event. */
export type SheetEditValue = ValueTypeOf<typeof Sheet.Types.WireEdit>;
/** The selection value. */
export type SheetSelectionValue = ValueTypeOf<typeof Sheet.Types.Selection>;
/** A click on a row as the grid reports it to `onRowClick` (east-workspace#1727): the row's id, its place in its group, the column. */
export type SheetRowClickValue = ValueTypeOf<typeof SheetRowClickType>;
/** The wire copilot context. */
export type SheetContextValue = ValueTypeOf<typeof Sheet.Types.WireContext>;
/**
 * A readiness batch (#882) — rows checked over the rows they stand among — as an action column's gate is asked of rows
 * a batch at a time (east-workspace#1915).
 */
export type SheetReadyBatchValue = ValueTypeOf<typeof SheetReadyBatchType>;
/** One check of a readiness batch: its row's index among the batch's rows, a line's index in its group, its driver. */
export type SheetReadyCheckValue = ValueTypeOf<typeof SheetReadyCheckType>;
/** The copilot's row-proposal declaration. */
export type SheetSuggestValue = ValueTypeOf<typeof Sheet.Types.Suggest>;
/** One fill provider on the wire — `{ type: "sync" | "async", value }`. */
export type SheetProviderValue = ValueTypeOf<typeof Sheet.Types.Provider>;
/** One row proposer on the wire. */
export type SheetProposerValue = ValueTypeOf<typeof Sheet.Types.Proposer>;
/** The decoded windowed arm — `paged`, `pinned` with its revision and refresh, or a `rows` source's record (#1349) — the source at the sheet's own row collection. */
export type SheetPagedSourceValue = WindowedSourceValue<SheetRootValue["rows"]>;
/** One window of that source, as it serves it: its rows, and the stored entries they were made from (#1599, east-ui's `CarriedWindowType`). */
export type SheetWindowValue = Extract<ReturnType<SheetPagedSourceValue["page"]>, { type: "some" }>["value"];
/**
 * One saved view (B§8, #1345) — every source's narrowing of the sheet's
 * `Slice.bindRecords`, by the source's name, with a grouped sheet's folds.
 */
export type SheetSavedView = ValueTypeOf<typeof Sheet.Types.RecordView>;
/** Every source's narrowing, by the source's name: what a view saves, and what the rail holds now. */
export type SheetNarrowing = SheetSavedView["narrowing"];

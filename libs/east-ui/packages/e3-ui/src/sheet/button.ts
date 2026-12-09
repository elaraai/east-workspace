/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Record.column.button` at build time (east-workspace#1915) — one control in
 * each row, which calls the app with the row's key and edits nothing.
 *
 * The builder (`record-columns.ts`) only captures. {@link describeButton}
 * checks the declaration against the row type: a column on no field of the
 * row, its cell `Null`. {@link buttonRuleCells} compiles what the app says of
 * each row — what the control does, whether the row has one and why it is
 * off — into rule cells, projected with the row's other cells as the action
 * column's summary is. {@link buttonPress} holds the app's `onPress` to the
 * record's key type and wraps it so the row's id reaches it as the key, as
 * the row click's is.
 *
 * @packageDocumentation
 */

import {
    BooleanType,
    East,
    Expr,
    FunctionType,
    NullType,
    OptionType,
    StringType,
    isTypeEqual,
    printType,
    type EastType,
    type ExprType,
    type StructType,
    type SubtypeExprOrValue,
} from "@elaraai/east";

import { sheetRuleCell, type SheetButtonShowsLiteral } from "./types.js";
import type { SheetAnyColumnConfig, SheetColumn } from "./columns.js";
import { describeType, optionPayload, type SheetColumnMeta, type SheetRuleCellMeta } from "./column-meta.js";
import { keyOfText } from "../schedule/window.js";

/** What a button column's control may draw. */
const SHOWS: readonly SheetButtonShowsLiteral[] = ["label", "icon", "both"];

/**
 * The options a button column takes no part of, each with the remedy its
 * refusal names: it draws a control, holds no value and edits nothing.
 */
const NOT_A_BUTTON_OPTION: Readonly<Record<"editable" | "fill" | "options" | "value" | "mark" | "detail", string>> = {
    editable: "it edits nothing, in a read-only Record too — turn a row's control off with `disabled`",
    fill: "it holds no value to fill",
    options: "it holds no register's member",
    value: "it holds no value to project — what its control does for a row is its `tip`",
    mark: "it holds no value to mark — turn a row's control off with `disabled`",
    detail: "what its control does for a row is its `tip`",
};

/**
 * What a button column's control draws: its `shows`, else both where it has an
 * icon and its label alone where it has none.
 *
 * @param config - The column's config
 * @returns What the control draws
 * @internal
 */
export function buttonShows(config: SheetAnyColumnConfig): SheetButtonShowsLiteral {
    return config.shows ?? (config.icon !== undefined ? "both" : "label");
}

/**
 * Describes a button column against the row type: keyed by a name of its own,
 * on no field of the row, its cell `Null` — a derived read of nothing, so no
 * draft, patch or form reaches it — and never written.
 *
 * @param key - The column key
 * @param col - The built column
 * @param rowType - The row type
 * @returns The column's metadata
 * @throws Error naming the column and the remedy: a key that is a field of the row; an option of a column that holds a value; no `label`, or no `onPress`; an `icon` that is no name; a `shows` that is none of the three, or that draws an icon the column does not give
 * @internal
 */
export function describeButton(key: string, col: SheetColumn<StructType, EastType>, rowType: StructType): SheetColumnMeta {
    const where = `Sheet: button column "${key}"`;
    const fields = rowType.fields as Record<string, EastType>;
    if (fields[key] !== undefined) {
        throw new Error(`${where} shows no field — key it by a name of its own ("open"), not the row's "${key}" field`);
    }
    const cfg = col.config;
    for (const [option, remedy] of Object.entries(NOT_A_BUTTON_OPTION) as [keyof typeof NOT_A_BUTTON_OPTION, string][]) {
        if (cfg[option] !== undefined) throw new Error(`${where} draws a control in each row and takes no \`${option}\` — ${remedy}`);
    }
    if (cfg.label === undefined) {
        throw new Error(`${where} needs a \`label\` — the control's words; with an icon alone, its name and its tooltip`);
    }
    if (cfg.icon !== undefined && (typeof cfg.icon !== "string" || cfg.icon === "")) {
        throw new Error(`${where} has an \`icon\` that is no name — give it a Font Awesome solid icon's name ("arrow-up-right-from-square")`);
    }
    if (cfg.shows !== undefined && !SHOWS.includes(cfg.shows)) {
        throw new Error(`${where} shows "${String(cfg.shows)}" — a control shows its "label", its "icon" or "both"`);
    }
    const shows = buttonShows(cfg);
    if (shows !== "label" && cfg.icon === undefined) {
        throw new Error(`${where} shows ${shows === "icon" ? "an icon alone" : "an icon and its label"}, and gives no \`icon\` — give it a Font Awesome solid icon's name, or show its label alone (\`shows: "label"\`)`);
    }
    if (cfg.onPress === undefined) {
        throw new Error(`${where} needs \`onPress\` — called with the row's key when its control is pressed`);
    }
    const derived = East.function([rowType], NullType, (_$, _r) => null) as unknown as ExprType<FunctionType<[StructType], EastType>>;
    return {
        key, field: key, kind: "button", config: cfg, fieldType: NullType, optional: false,
        payloadType: NullType, cellTag: "Null", editable: false, derived, derivedOptional: false,
    };
}

/**
 * The rule cells a button column projects: what its control does for the row
 * (`tip`), whether the row has one (`when`) and why it is off (`disabled`),
 * each where the column gives it. Each is computed with the row's other
 * cells, over the row as stored, as an action column's summary is: `tip` a
 * String, `Null` where it gives none; `when` a Boolean; `disabled` the reason
 * a String, `Null` where the control is on.
 *
 * @param key - The column key
 * @param col - The built column
 * @param rowType - The row type
 * @returns The rule cells
 * @throws Error naming the column and the rule whose function returns another type
 * @internal
 */
export function buttonRuleCells(key: string, col: SheetColumn<StructType, EastType>, rowType: StructType): SheetRuleCellMeta[] {
    const cfg = col.config;
    const where = `Sheet: button column "${key}"`;
    const out: SheetRuleCellMeta[] = [];
    /** One rule over the row, compiled, and what it returns. */
    const compiled = (rule: (row: ExprType<StructType>) => unknown): { fn: SheetRuleCellMeta["fn"]; out: EastType } => {
        const fn = East.function([rowType], undefined, (_$, r) => rule(r) as SubtypeExprOrValue<EastType>) as unknown as SheetRuleCellMeta["fn"];
        return { fn, out: (Expr.type(fn) as FunctionType).output as EastType };
    };
    if (cfg.tip !== undefined) {
        const tip = compiled(cfg.tip);
        const payload = optionPayload(tip.out);
        if (!isTypeEqual(payload ?? tip.out, StringType)) {
            throw new Error(`${where} has a \`tip\` returning ${describeType(tip.out)} — it says what the control does for the row: String or Option<String>`);
        }
        out.push({ key: sheetRuleCell("tip", key), fn: tip.fn, tag: "String", optional: payload !== undefined });
    }
    if (cfg.when !== undefined) {
        const when = compiled(cfg.when);
        if (!isTypeEqual(when.out, BooleanType)) {
            throw new Error(`${where} has a \`when\` returning ${describeType(when.out)} — it says whether the row has a control: Boolean`);
        }
        out.push({ key: sheetRuleCell("when", key), fn: when.fn, tag: "Boolean", optional: false });
    }
    if (cfg.disabled !== undefined) {
        const disabled = compiled(cfg.disabled);
        if (!isTypeEqual(disabled.out, OptionType(StringType))) {
            throw new Error(`${where} has a \`disabled\` returning ${describeType(disabled.out)} — it says why the row's control is off: Option<String>, \`none\` where it is on`);
        }
        out.push({ key: sheetRuleCell("disabled", key), fn: disabled.fn, tag: "String", optional: true });
    }
    return out;
}

/**
 * A button column's `onPress` on the wire: held to the rows' key type, and
 * wrapped so the grid's press — the row by its id, as every wire row is —
 * reaches it with the row's key, read back from the id as every builder reads
 * a key's text ({@link keyOfText}), as the row click's is. Never called here.
 *
 * @param key - The column key
 * @param keyType - The rows' key type: a record's own; `String` where the rows are identified by an id field
 * @param onPress - The app's function over the key, or a bare lambda, built at that type
 * @returns The function the grid calls with the pressed row's id
 * @throws Error when the function takes anything but the rows' key, or gives anything but Null
 * @internal
 */
export function buttonPress(key: string, keyType: EastType, onPress: unknown): ExprType<FunctionType<[StringType], NullType>> {
    if (onPress instanceof Expr) {
        const type = Expr.type(onPress) as EastType;
        if (type.type !== "Function" || type.inputs.length !== 1 || !isTypeEqual(type.inputs[0]!, keyType) || !isTypeEqual(type.output, NullType)) {
            throw new Error(`Sheet: button column "${key}"'s \`onPress\` is called with the row's key — East.function([K], NullType, …), K the rows' key type, here ${printType(keyType)}`);
        }
    }
    const app = East.value(onPress as SubtypeExprOrValue<FunctionType<[EastType], NullType>>, FunctionType([keyType], NullType));
    const keyOf = keyOfText(keyType);
    return East.function([StringType], NullType, ($, id) => {
        const press = $.const(app);
        const parse = $.const(keyOf);
        $(press(parse(id)));
    });
}

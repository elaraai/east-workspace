/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Each column's kind on the wire ({@link SheetColumnKindType}) — what pass 2
 * of the root (`root.ts`) builds for every column, each of a column from
 * data's columns and every band cell: its kind's settings as the wire holds
 * them, its rule cells by their keys, and the author's functions in their
 * wire twins (`wrap-bridge.ts`).
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    DateTimeType,
    DictType,
    East,
    IntegerType,
    OptionType,
    StringType,
    none,
    some,
    variant,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue, isVariant,
} from "@elaraai/east";

import { TickFormatType, resolveTag, type NumberDomainInput, NumberDomainType, numberDomainOf } from "@elaraai/east-ui/internal";
import {
    SheetAuditModeType,
    SheetCheckType,
    SheetColumnKindType,
    SheetLookType,
    SheetMemberKindType,
    SheetMultipleType,
    SheetOptionsRuleType,
    SheetSideLockType,
    SheetSidesType,
    SheetSidesValueType,
    SheetStoreType,
    sheetRuleCell,
    type SheetAgeUnitLiteral,
    type SheetHalfLiteral,
    type SheetSidesLiteral,
} from "./types.js";
import { buildPatchCells, type SheetBridge } from "./bridge.js";
import { fieldUnits, type SheetColumnMeta } from "./column-meta.js";
import { wrapArity, wrapCheck, wrapCustomParse, wrapCustomPrint, wrapOptions } from "./wrap-bridge.js";
import { buildActionKind } from "./actions.js";
import { buildCalculatedKind } from "./calculated.js";
import { buildVariantKind } from "./variant.js";
import { buttonPress, buttonShows } from "./button.js";
import type { SheetMemberKindInput, SheetMultipleInput } from "./columns.js";
import type { SheetDriverValue, SheetRegisterValue } from "./registers.js";
import { isExistsCheck, type SheetLocksInput } from "./link.js";
import { Trace, Sparkline } from "@elaraai/east-ui";

/** The wire member-kind list of a `set` / `link` column. @internal */
export function memberKinds(input: SheetMemberKindInput[] | undefined): ExprType<ArrayType<SheetMemberKindType>> {
    return East.value((input ?? []).map((k) => ({
        kind:       k.kind,
        identified: k.identified ?? false,
        countable:  k.countable ?? false,
        resolvesTo: k.resolvesTo !== undefined ? some(k.resolvesTo) : none,
        ranged:     k.ranged ?? false,
    })), ArrayType(SheetMemberKindType));
}

/** The wire counted-member grammar, with the B§4.1 defaults. @internal */
export function multipleOpt(input: SheetMultipleInput | undefined): ExprType<OptionType<SheetMultipleType>> {
    if (input === undefined) return East.value(none, OptionType(SheetMultipleType));
    return East.value(some({
        forms:     input.forms ?? ["N x kind", "kind x N"],
        ops:       input.ops ?? ["x", "X", "*", "×"],
        appliesTo: input.appliesTo ?? "countable",
    }), OptionType(SheetMultipleType));
}

/** The wire lock rules of a link column's sides declaration. @internal */
export function lockRules(locks: SheetLocksInput | undefined): ExprType<ArrayType<SheetSideLockType>> {
    const rules: { half: unknown; when: unknown; label: string }[] = [];
    for (const [half, byWhen] of Object.entries(locks ?? {}) as [SheetHalfLiteral, Partial<Record<SheetSidesLiteral, string>>][]) {
        for (const [when, label] of Object.entries(byWhen ?? {}) as [SheetSidesLiteral, string][]) {
            rules.push({ half: variant(half, null), when: variant(when, null), label });
        }
    }
    return East.value(rules as unknown as SubtypeExprOrValue<ArrayType<SheetSideLockType>>, ArrayType(SheetSideLockType));
}

/** `some(x)` at an East type, or `none`. @internal */
export function optionOf<T extends EastType>(v: SubtypeExprOrValue<T> | undefined, type: T): ExprType<OptionType<T>> {
    return v !== undefined
        ? East.value(some(v), OptionType(type))
        : East.value(none, OptionType(type));
}

/** The wire key of a column's rule cell, when the column declares that rule (#844; a button column's, east-workspace#1915). @internal */
export function ruleCellKey(meta: SheetColumnMeta, rule: "level" | "actual" | "detail" | "tip" | "when" | "disabled"): ExprType<OptionType<StringType>> {
    const key = sheetRuleCell(rule, meta.key);
    return optionOf((meta.ruleCells ?? []).some((c) => c.key === key) ? key : undefined, StringType);
}

/** What an action column's kind needs beside the column and the bridge (#1474) — and a button column's, the rows' key type (east-workspace#1915). @internal */
export interface SheetActionKindContext {
    /** Every declared column. */
    metas: readonly SheetColumnMeta[];
    /** The registers, by name. */
    registers: Record<string, SheetRegisterValue>;
    /** A grouped sheet's band cells, described against the group. */
    groupCells?: SheetColumnMeta[] | undefined;
    /** The rows' key type — a record's own; `String` where the rows are identified by an id field — which a button column's `onPress` is called with. */
    keyType?: EastType | undefined;
}

/**
 * One of a column from data's columns, as its kind is built for it: its key, which the cells an audit's change projects
 * beside its own are keyed by — and the unit a quantity prints there (east-workspace#1844), by the struct field the
 * column shows or the unit its register's member carries.
 *
 * @internal
 */
export interface SheetKindMember {
    /** The column's key, `column:member`. */
    key: ExprType<StringType>;
    /** Over a struct's fields: the field the column shows. */
    field?: string;
    /** Over a register whose members carry units: the member's — `none` where it carries none — read only by a kind that prints one. */
    unit?: () => ExprType<OptionType<StringType>>;
    /** Over a struct's fields: whether this field clears to `none` (is an `Option`). */
    clears?: boolean;
}

/**
 * The unit a quantity column prints beside its values (east-workspace#1844): its own `unit`, one for every row — or, over a
 * struct's fields, its field's own of a unit for each; else, over a register whose members carry units, its member's;
 * else none.
 *
 * @param meta - The column, described
 * @param member - One of a column from data's columns; `undefined` for any other column
 * @returns The unit, as the wire's quantity holds it
 */
function quantityUnit(meta: SheetColumnMeta, member: SheetKindMember | undefined): ExprType<OptionType<StringType>> {
    const given = meta.config.unit;
    const byField = fieldUnits(given);
    if (byField !== undefined) return optionOf(member?.field !== undefined ? byField[member.field] : undefined, StringType);
    if (given !== undefined || member?.unit === undefined) return optionOf(given as SubtypeExprOrValue<StringType> | undefined, StringType);
    return member.unit();
}

/**
 * A display column's one scale for every row, `[min, max]` (east-workspace#1728), as the wire holds it: `none` without one.
 *
 * @param key - The column, as a refusal names it
 * @param domain - The column's `domain`, each bound a Float or an expression of one
 * @returns The domain, or `none`
 * @throws {Error} When both bounds are written and draw no scale: one is no finite number, or the min is not below the max
 */
function domainOf(key: string, domain: NumberDomainInput | undefined): ExprType<OptionType<typeof NumberDomainType>> {
    return numberDomainOf(domain, `Sheet: column "${key}"`, "one scale for every row");
}

/** The kinds a column and a variant case's value cell (east-workspace#1955) hold their settings alike on the wire. @internal */
export type SheetSharedKindLiteral =
    | "text" | "integer" | "boolean" | "date" | "quantity" | "reference" | "enum" | "set" | "link" | "custom" | "calculated" | "toggle"
    | "cycle" | "person";

/**
 * A kind's settings as the wire holds them, for a kind a column and a variant case's value cell share
 * ({@link SheetSharedKindLiteral}): what both {@link buildKind} and a variant's case (`buildVariantKind`) send, built once.
 * A date's are its `base` and `format` — a column's rule cells beside them are its own.
 *
 * @param kind - The kind
 * @param meta - The column, described — for a case's value cell, the cell as a column of its own
 * @param bridge - The sheet's bridge, which the author's functions are wrapped over
 * @param driver - The sheet's driver, which a quantity's `uom` and a link's `sides` are read off
 * @param where - The column as a refusal names it: `column "qty"`, `variant column "lead" case "days"`
 * @param member - One of a column from data's columns; `undefined` for any other column
 * @returns The kind's payload, as its arm of the wire kind holds it
 * @throws {Error} When a `uom` or `sides` is read off the driver's row and the sheet declares no driver
 * @internal
 */
export function kindSettings(kind: SheetSharedKindLiteral, meta: SheetColumnMeta, bridge: SheetBridge, driver: SheetDriverValue | undefined, where: string, member?: SheetKindMember): unknown {
    const cfg = meta.config;
    const noDriver = (what: string): Error =>
        new Error(`Sheet: ${where} reads \`${what}\` off the driver's row, but the sheet declares no driver — pass \`driver={Sheet.driver(…)}\``);
    const options = (): ExprType<OptionType<typeof SheetOptionsRuleType>> => cfg.options !== undefined
        ? East.value(some(wrapOptions(bridge, meta, cfg.options)), OptionType(SheetOptionsRuleType))
        : East.value(none, OptionType(SheetOptionsRuleType));
    switch (kind) {
        case "text":
        case "integer":
        case "boolean": return null;
        case "date": return {
            base:   optionOf(cfg.base as string | undefined, StringType),
            format: optionOf(cfg.format as SubtypeExprOrValue<StringType> | undefined, StringType),
        };
        case "quantity": {
            let uom: ExprType<OptionType<DictType<StringType, StringType>>> = East.value(none, OptionType(DictType(StringType, StringType)));
            if (cfg.uom !== undefined) {
                if (driver === undefined) throw noDriver("uom");
                const uomFn = East.function([driver.rowType], StringType, (_$, d) => cfg.uom!(d));
                const byDriver = driver.data.toDict((_$, d) => driver.keyFn(d), (_$, d) => uomFn(d));
                uom = East.value(some(byDriver), OptionType(DictType(StringType, StringType)));
            }
            return {
                uom,
                unit: quantityUnit(meta, member),
                format: cfg.format !== undefined
                    ? East.value(some(East.value(cfg.format as SubtypeExprOrValue<TickFormatType>, TickFormatType)), OptionType(TickFormatType))
                    : East.value(none, OptionType(TickFormatType)),
            };
        }
        case "reference": return { register: meta.register };
        case "enum":      return { register: meta.register, options: options() };
        case "set": return {
            register: meta.register,
            members:  memberKinds(cfg.members),
            multiple: multipleOpt(cfg.multiple),
            store:    resolveTag(cfg.store ?? "asTyped", SheetStoreType),
        };
        case "link": {
            let sides: ExprType<OptionType<SheetSidesType>> = East.value(none, OptionType(SheetSidesType));
            if (cfg.sides !== undefined) {
                if (driver === undefined) throw noDriver("sides");
                const sidesCfg = cfg.sides;
                const sidesFn = East.function([driver.rowType], SheetSidesValueType, (_$, d) => resolveTag(sidesCfg.value(d), SheetSidesValueType));
                const byDriver = driver.data.toDict((_$, d) => driver.keyFn(d), (_$, d) => sidesFn(d));
                sides = East.value(some({ byDriver, locks: lockRules(sidesCfg.locks) }), OptionType(SheetSidesType));
            }
            return {
                register: meta.register,
                members:  memberKinds(cfg.members),
                multiple: multipleOpt(cfg.multiple),
                sides,
                arity: cfg.arity !== undefined
                    ? some({ half: variant(cfg.arity.half, null), implied: wrapArity(bridge, meta, cfg.arity.implied) })
                    : none,
                check: East.value((cfg.check ?? []).map((c, i) =>
                    isExistsCheck(c)
                        ? East.value(variant("exists", null), SheetCheckType)
                        : wrapCheck(bridge, meta, c, i)), ArrayType(SheetCheckType)),
                store: resolveTag(cfg.store ?? "asTyped", SheetStoreType),
                options: options(),
            };
        }
        case "custom": return {
            accepts: cfg.accepts,
            parse:   wrapCustomParse(bridge, meta, cfg.parse),
            print:   wrapCustomPrint(meta, cfg.print),
        };
        case "calculated": return buildCalculatedKind(meta, bridge, driver, where);
        case "toggle": return { on: cfg.on, off: cfg.off, look: resolveTag(cfg.look ?? "chip", SheetLookType) };
        case "cycle":  return { register: meta.register, scale: cfg.scale === true, look: resolveTag(cfg.look ?? "chip", SheetLookType) };
        case "person": return { register: meta.register, unassigned: optionOf(cfg.unassigned, StringType) };
    }
}

/**
 * Build one column's wire kind value — a column from data's for one of its
 * columns, `member` that column ({@link SheetKindMember}): its key, which the
 * cells an audit's change projects beside its own are keyed by, and what a
 * quantity's unit is read from.
 */
export function buildKind(meta: SheetColumnMeta, bridge: SheetBridge, driver: SheetDriverValue | undefined, actions?: SheetActionKindContext, member?: SheetKindMember): ExprType<SheetColumnKindType> {
    const cfg = meta.config;
    const kindOf = (tag: string, payload: unknown): ExprType<SheetColumnKindType> =>
        East.value(variant(tag, payload) as unknown as SubtypeExprOrValue<SheetColumnKindType>, SheetColumnKindType);
    const where = `column "${meta.key}"`;
    switch (meta.kind) {
        case "text":
        case "integer":
        case "boolean":
        case "quantity":
        case "reference":
        case "enum":
        case "set":
        case "link":
        case "custom":
        case "calculated":
        case "toggle":
        case "cycle":
        case "person":  return kindOf(meta.kind, kindSettings(meta.kind, meta, bridge, driver, where, member));
        // A date column's rule cells, beside the settings a case's date cell shares.
        case "date":    return kindOf("date", {
            ...(kindSettings("date", meta, bridge, driver, where, member) as object),
            level:  ruleCellKey(meta, "level"),
            actual: ruleCellKey(meta, "actual"),
        });
        case "lookup":  return kindOf("lookup", {
            register: meta.register,
            options: cfg.options !== undefined
                ? East.value(some(wrapOptions(bridge, meta, cfg.options)), OptionType(SheetOptionsRuleType))
                : East.value(none, OptionType(SheetOptionsRuleType)),
        });
        case "stamped": return kindOf("stamped", { owner: optionOf(cfg.owner as SubtypeExprOrValue<StringType> | undefined, StringType) });
        case "action": {
            if (actions === undefined) throw new Error(`Sheet: "${meta.key}" is an action column — a band draws no action cell`);
            // A group patch lands as the band's cells, read-only ones too: the action writes them.
            const groupType = bridge.group?.groupType;
            const encodeGroup = groupType !== undefined && actions.groupCells !== undefined
                ? buildPatchCells(groupType, actions.groupCells, actions.registers, false)
                : undefined;
            return kindOf("action", buildActionKind({
                meta, bridge, metas: actions.metas, registers: actions.registers,
                groupCells: actions.groupCells, encodeGroup,
            }));
        }
        case "variant":
            return kindOf("variant", buildVariantKind(meta, bridge, driver, actions?.registers, member?.key, member?.clears));
        case "title":   return kindOf("title", { avatar: cfg.avatar === true });
        case "age": {
            const unit = (cfg as { unit?: SheetAgeUnitLiteral }).unit ?? "days";
            const span = unit === "weeks" ? 604_800_000n : 86_400_000n;
            // The renderer's to call: hours from the moment to the browser's clock; days and weeks the calendar's, from the
            // moment's date — read in UTC, as every East DateTime is — to the Record's day: the day its page sets, as it gives
            // it, else the viewer's own, which the renderer gives at UTC midnight, so the count turns over at their midnight, as
            // the columns read at the day do. A moment ahead counts 0.
            const elapsed = unit === "hours"
                ? East.function([DateTimeType, DateTimeType], IntegerType, ($, since, now) => {
                    const ms = $.const(since.durationMilliseconds(now));
                    return ms.less(0n).ifElse(() => 0n, () => ms.divide(3_600_000n));
                })
                : East.function([DateTimeType, DateTimeType], IntegerType, ($, since, day) => {
                    const ms = $.const(East.DateTime.roundDownDay(since, 1n).durationMilliseconds(day));
                    return ms.less(0n).ifElse(() => 0n, () => ms.divide(span));
                });
            return kindOf("age", {
                unit:   variant(unit, null),
                stale:  optionOf(cfg.stale, IntegerType),
                absent: optionOf(cfg.absent, StringType),
                elapsed,
            });
        }
        case "audit":   return kindOf("audit", {
            mode:   resolveTag(cfg.mode ?? "date", SheetAuditModeType),
            absent: optionOf(cfg.absent, StringType),
            by:     member !== undefined ? East.str`$by:${member.key}` : sheetRuleCell("by", meta.key),
            verb:   member !== undefined ? East.str`$verb:${member.key}` : sheetRuleCell("verb", meta.key),
        });
        case "trace": {
            // A trace's `scale` is read by its own name: a cycle's is whether it steps up the heat ramp.
            const scale = (cfg as unknown as { scale?: "brand" | "diverge" | "categorical" | SubtypeExprOrValue<typeof Trace.Types.Scale> }).scale ?? "brand";
            // Its word, or its case given as a value: an expression's is drawn as the brand's, a cell's one track the first.
            const named = typeof scale === "string" ? scale : isVariant(scale) ? scale.type : undefined;
            if (named === "categorical") {
                throw new Error(`Sheet: trace column "${meta.key}" is drawn \`categorical\`, which colours a Trace's tracks apart — a cell has one: give it "brand" or "diverge"`);
            }
            return kindOf("trace", {
                now:    optionOf(cfg.now, IntegerType),
                axis:   optionOf(cfg.axis, ArrayType(StringType)),
                scale:  resolveTag(scale, Trace.Types.Scale),
                future: resolveTag(cfg.future ?? "ghost", Trace.Types.Future),
                domain: domainOf(meta.key, cfg.domain),
                absent: optionOf(cfg.absent, StringType),
            });
        }
        case "sparkline": return kindOf("sparkline", {
            type:   resolveTag(cfg.type ?? "line", Sparkline.Types.ChartType),
            domain: domainOf(meta.key, cfg.domain),
            absent: optionOf(cfg.absent, StringType),
        });
        // The cells a row's max and its tone's name are read into, at the day (east-workspace#1730).
        case "meter": return kindOf("meter", {
            max:    sheetRuleCell("max", meta.key),
            tone:   optionOf(meta.meter?.tone !== undefined ? sheetRuleCell("tone", meta.key) : undefined, StringType),
            absent: optionOf(cfg.absent, StringType),
        });
        // One control in each row (east-workspace#1915): its words and what it draws, its rule cells by their keys, and the
        // app's `onPress` held to the rows' key type.
        case "button": {
            if (actions?.keyType === undefined) throw new Error(`Sheet: "${meta.key}" is a button column — only a column of the rows draws one`);
            return kindOf("button", {
                label:    cfg.label,
                icon:     optionOf(cfg.icon, StringType),
                shows:    variant(buttonShows(cfg), null),
                tip:      ruleCellKey(meta, "tip"),
                when:     ruleCellKey(meta, "when"),
                disabled: ruleCellKey(meta, "disabled"),
                press:    buttonPress(meta.key, actions.keyType, cfg.onPress),
            });
        }
    }
}

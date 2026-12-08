/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Sheet.register` and `Sheet.driver` — registers are the grammar's
 * vocabulary, projected from the host's rows through accessors reified once
 * (Plan's `derive` move, `Sheet Spec.md` §3.3). There is no attribute bag:
 * a value another declaration needs is read off a TYPED row by an accessor.
 *
 * A register's members are keyed by any type a Dict may be keyed by
 * (east-workspace#1747): an Integer line number, a DateTime, a struct — never an
 * Option, which a column's field holds as no member. The register carries its
 * key type, and a column over it holds one member's key in a field of that
 * type. On the wire a key is its text — a String key as itself,
 * any other as East prints it — as every builder's wire spells a key
 * (`schedule/window.ts`), and the bridge reads it back at the field's type.
 *
 * @packageDocumentation
 */

import {
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
    East,
    Expr,
    ArrayType,
    DictType,
    FunctionType,
    OptionType,
    SetType,
    StringType,
    StructType,
    isImmutableType,
    isTypeEqual,
    none,
} from "@elaraai/east";

import { StatusValueType } from "@elaraai/east-ui";
import { keyText, typeText } from "../schedule/window.js";
import { SheetRegisterMemberType } from "./types.js";
import { SheetRegisterMembersType } from "./link.js";
import { optionPayload } from "./column-meta.js";

/**
 * The units a register's members carry, by their keys' text (east-workspace#1844):
 * the members that carry one, each key standing for its first member.
 *
 * @internal
 */
export const SheetMemberUnitsType = DictType(StringType, StringType);

/**
 * A built register — what `Sheet.register.*` returns and `registers={…}` takes:
 * its members, the type of their keys, which a column over it holds one of
 * (east-workspace#1747), and the units its members carry, where they were
 * given one (east-workspace#1844).
 *
 * @property members - The members, in the register's order, each key as its text: a String key as itself, any other as East prints it
 * @property keyType - The type of the members' keys — what `key` returns
 * @property units - The unit each member carries, by its key's text, for those that carry one: where the members were given `unit`, a key met twice standing for its first member
 */
export interface SheetRegisterValue {
    /** The members, in the register's order, each key as its text. */
    readonly members: ExprType<ArrayType<SheetRegisterMemberType>>;
    /** The type of the members' keys. */
    readonly keyType: EastType;
    /** The unit each member carries, by its key's text — where the members were given `unit`. */
    readonly units?: ExprType<typeof SheetMemberUnitsType>;
}

/**
 * The accessors `Sheet.register.members` reifies over one data ENTRY — its
 * value and its key: over a `Dict`, the entry's key at the Dict's own key type
 * (`(_v, k) => k` is the normal spelling); over an `Array`, the index, printed.
 *
 * @typeParam T - The data's element type
 * @typeParam K - The entry's key, as the accessors take it: a Dict's key type, or an Array's index as a String
 * @property kind - The member kind (`"machine"`, `"bay"`, `"family"`)
 * @property key - The member's identity, of any type a Dict may be keyed by: what a cell holds, in a field of that type, and the grammar resolves — accessor
 * @property label - What a cell, a chip and the menu show, and typed text resolves too — accessor
 * @property aliases - Alternative spellings — accessor returning the field's array
 * @property meta - Chip meta — accessor returning the field's `Option`
 * @property parent - The parent's key as its text (a String key as itself, any other as East prints it) — accessor returning the field's `Option`
 * @property tone - An `enum` member's valence — accessor returning the field's `Option`
 * @property unit - The unit a quantity column from data over the register prints beside the member's values (`"kg"`) — accessor returning an `Option`
 */
export interface SheetMembersConfig<T extends EastType, K extends EastType = StringType> {
    /** The member kind. */
    kind: string;
    /**
     * The member's identity, of any type a Dict may be keyed by but an Option — every member of one register's of one
     * type: what a cell holds, in a field of that type or its Option, and the grammar resolves.
     */
    key: (value: ExprType<T>, key: ExprType<K>) => SubtypeExprOrValue<EastType>;
    /**
     * What a cell, a chip and the menu show — and a spelling typed text resolves, beside the key and the aliases.
     * Two members may show one label: typed, the first is meant; a pick from the menu or the strip tells them apart.
     */
    label: (value: ExprType<T>, key: ExprType<K>) => SubtypeExprOrValue<StringType>;
    /** Alternative spellings the grammar and typed text also resolve. */
    aliases?: (value: ExprType<T>, key: ExprType<K>) => SubtypeExprOrValue<ArrayType<StringType>>;
    /** Chip meta — return the field's `Option`. */
    meta?: (value: ExprType<T>, key: ExprType<K>) => SubtypeExprOrValue<OptionType<StringType>>;
    /** The parent's key as its text — return the field's `Option`. */
    parent?: (value: ExprType<T>, key: ExprType<K>) => SubtypeExprOrValue<OptionType<StringType>>;
    /** The valence dot — return the field's `Option`. */
    tone?: (value: ExprType<T>, key: ExprType<K>) => SubtypeExprOrValue<OptionType<StatusValueType>>;
    /**
     * The unit a quantity column from data over the register prints beside the member's values — `some("kg")`, or
     * `none` for none (east-workspace#1844): its members measured each in their own, ink in kg and paper in sheets. A
     * column's own `unit` stands over every member's.
     */
    unit?: (value: ExprType<T>, key: ExprType<K>) => SubtypeExprOrValue<OptionType<StringType>>;
}

/**
 * Fold duplicate keys, keeping the FIRST occurrence in declaration order — a
 * register's members as `Sheet.register.members` gives them, and a column from
 * data's columns, one per key.
 *
 * @internal
 */
export const dedupeMembers = East.function([SheetRegisterMembersType], SheetRegisterMembersType, ($, ms) => {
    const out = $.let([], SheetRegisterMembersType);
    const seen = $.let(new Set<string>(), SetType(StringType));
    $.for(ms, ($2, m, _i, _label) => {
        $2.if(seen.has(m.key).not(), ($3) => {
            $3(seen.insert(m.key));
            $3(out.pushLast(m));
        });
    });
    return out;
});

/** One entry's member key, as its text, and the unit it carries (east-workspace#1844). */
const SheetMemberUnitEntryType = StructType({ key: StringType, unit: OptionType(StringType) });

/**
 * The units of a register's members as `Sheet.register.members` reads them
 * off its entries, in its order (east-workspace#1844): each key's first
 * member's, as {@link dedupeMembers} keeps it — a key whose first member
 * carries none has none, whatever a later one carries.
 */
const firstUnits = East.function([ArrayType(SheetMemberUnitEntryType)], SheetMemberUnitsType, ($, entries) => {
    const out = $.let(new Map(), SheetMemberUnitsType);
    const seen = $.let(new Set<string>(), SetType(StringType));
    $.for(entries, ($2, entry) => {
        $2.if(seen.has(entry.key).not(), ($3) => {
            $3(seen.insert(entry.key));
            $3.match(entry.unit, { some: ($4, unit) => { $4(out.insert(entry.key, unit)); } });
        });
    });
    return out;
});

/** One of the registers `Sheet.register.concat` joins: its members, and the units they carry. */
const SheetRegisterPartType = StructType({ members: SheetRegisterMembersType, units: SheetMemberUnitsType });

/**
 * The units of a joined register's members (east-workspace#1844): each key's
 * first member's across the parts, in their order, as its columns take them —
 * a part whose members carry no unit standing for its keys all the same.
 */
const joinedUnits = East.function([ArrayType(SheetRegisterPartType)], SheetMemberUnitsType, ($, parts) => {
    const out = $.let(new Map(), SheetMemberUnitsType);
    const seen = $.let(new Set<string>(), SetType(StringType));
    $.for(parts, ($2, part) => {
        $2.for(part.members, ($3, member) => {
            $3.if(seen.has(member.key).not(), ($4) => {
                $4(seen.insert(member.key));
                $4.match(part.units.tryGet(member.key), { some: ($5, unit) => { $5(out.insert(member.key, unit)); } });
            });
        });
    });
    return out;
});

/**
 * A column from data's members in their groups, by its `groups` register:
 * each label, and the members under it, in their columns' order.
 *
 * @internal
 */
export const SheetMemberGroupsType = ArrayType(StructType({ label: StringType, members: SheetRegisterMembersType }));

/**
 * A column from data's members under the members of its `groups` register:
 * each group in that register's order, with the members whose `parent` is its
 * key, in their own order; then, unlabelled, the members with no parent or
 * one the groups lack. A group with no members is left out, and a key met
 * twice — a member's or a group's — stands for its first. The columns follow
 * these groups, so each group is a run of adjacent columns.
 *
 * @internal
 */
export const groupMembers = East.function([SheetRegisterMembersType, SheetRegisterMembersType], SheetMemberGroupsType, ($, members, groups) => {
    const dedupe = $.const(dedupeMembers);
    const all = $.const(dedupe(members));
    const heads = $.const(dedupe(groups));
    const known = $.const(heads.toSet((_$, group) => group.key));
    const out = $.let([], SheetMemberGroupsType);
    $.for(heads, ($2, group) => {
        const under = $2.const(all.filter((_$3, member) => member.parent.match({ some: (_$4, parent) => parent.equal(group.key), none: () => false })));
        $2.if(under.size().greater(0n), ($3) => { $3(out.pushLast({ label: group.label, members: under })); });
    });
    const loose = $.const(all.filter((_$2, member) => member.parent.match({ some: (_$3, parent) => known.has(parent).not(), none: () => true })));
    $.if(loose.size().greater(0n), ($2) => { $2(out.pushLast({ label: "", members: loose })); });
    return out;
});

/**
 * Projects the host's rows into register members — `Sheet.register.members`.
 *
 * @remarks
 * The accessors are reified ONCE into a describe function which the map
 * then CALLS (`shared/reify.ts`, `EAST_UI_PROP_PATTERNS.md`). Duplicate keys
 * fold, first occurrence wins — a countable-by-attribute kind (`"CNC router"`
 * from every machine of that family) declares one member per distinct value.
 *
 * The members' keys are of the type `key` returns, any type a Dict may be keyed
 * by (east-workspace#1747), and the register carries it: a column over the
 * register holds one member's key in a field of that type, or its Option. Over a
 * Dict the accessors take each entry's key at the Dict's own type; over an Array,
 * its index printed.
 *
 * Given `unit`, the members carry their units (east-workspace#1844): a quantity
 * column from data over the register prints each member's beside its values,
 * where the column gives no `unit` of its own. A member met twice carries its
 * first's.
 *
 * @typeParam K - The Dict's key type
 * @typeParam T - The data's element type
 * @param data - The rows — a `Dict<K, T>` value or expression, or an `Array<T>` one
 * @param config - The accessors ({@link SheetMembersConfig})
 * @returns The register: its members, their keys' type, and — given `unit` — the units they carry
 * @throws {Error} For data that is no Array or Dict, and a `key` returning a type no Dict is keyed by, or an Option
 *
 * @example
 * ```tsx
 * // .tsx file with the `@jsxImportSource @elaraai/e3-ui` pragma
 * import { ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, OptionType, StringType, StructType, none, some, variant } from "@elaraai/east";
 * import { Box, Format, Reactive, Slice, State, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Sheet } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * export const StressJob = StructType({
 *     id: StringType, start: OptionType(DateTimeType), activity: StringType, notes: StringType,
 *     stations: Sheet.Types.Link, status: StringType, qty: OptionType(FloatType),
 * });
 * export const generateStressJobs = East.function([IntegerType], ArrayType(StressJob), ($, count) => {
 *     const activities = $.const(["Routing", "Spraying", "Wrapping", "Set-up", "Maintenance"], ArrayType(StringType));
 *     const words = $.const(["PLANNED", "RELEASED", "COMPLETE"], ArrayType(StringType));
 *     const codes = $.const(["R2140", "R2141", "R2145", "P3210", "A7301"], ArrayType(StringType));
 *     const first = $.const(new Date("2026-01-05T00:00:00Z"), DateTimeType);
 *     const noMembers = $.const([], ArrayType(Sheet.Types.Member));
 *     const blank = $.const(none, OptionType(FloatType));
 *     return East.Array.generate(count, StressJob, (_$, i) => ({
 *         id: East.str`S${i}`,
 *         start: some(first.addDays(i.divide(4n))),
 *         activity: activities.get(i.remainder(5n)),
 *         notes: i.remainder(7n).equal(0n).ifElse((_$2) => "urgent — inspect before delivery", (_$2) => East.str`batch ${i.add(100n)}`),
 *         // Routing runs name a count of routers; the rest a machine by code.
 *         stations: i.remainder(5n).equal(0n).ifElse(
 *             (_$2) => East.value({ from: noMembers, to: [variant("counted", { n: i.remainder(3n).add(2n), key: "CNC router" })] }, Sheet.Types.Link),
 *             (_$2) => East.value({ from: noMembers, to: [variant("identified", { key: codes.get(i.remainder(5n)) })] }, Sheet.Types.Link)),
 *         status: words.get(i.remainder(3n)),
 *         qty: i.remainder(11n).equal(0n).ifElse((_$2) => blank, (_$2) => East.value(some(i.multiply(7n).toFloat().add(50.0)), OptionType(FloatType))),
 *     }));
 * });
 * export const sheetStressJobs = e3.record("sheet_stress_jobs", DictType(StringType, StressJob), {
 *     initial: () => East.compile(East.function([IntegerType], DictType(StringType, StressJob), ($, count) => {
 *         const generate = $.const(generateStressJobs);
 *         return generate(count).toDict((_$, job) => job.id, (_$, job) => job);
 *     }), [])(2000n),
 *     indexes: (index) => ({
 *         // The jobs by activity, by status and by their notes: what the rail narrows them by, each choice one index's runs.
 *         sheet_stress_by_activity: index.on(["activity"]),
 *         sheet_stress_by_status: index.on(["status"]),
 *         sheet_stress_by_notes: index.on(["notes"]),
 *     }),
 * });
 *
 * const sheet = East.function([], UIComponentType, (_$) => (
 *     <Reactive>{$ => {
 *         const MachineType = StructType({ code: StringType, family: StringType });
 *         const machines = $.const([
 *             { code: "R2140", family: "CNC router" }, { code: "R2141", family: "CNC router" }, { code: "R2145", family: "CNC router" },
 *             { code: "P3210", family: "4-side planer" }, { code: "A7301", family: "assembly bench" },
 *         ], ArrayType(MachineType));
 *         // One rail over the jobs: the sheet's rows are the record's, its `rows` source's narrowing drawn over them as the lens.
 *         const slice = $.let(Slice.bindRecords("sheet_stress", {
 *             rows: {
 *                 source: Data.bindPaged(sheetStressJobs, { indexes: ["sheet_stress_by_activity", "sheet_stress_by_status", "sheet_stress_by_notes"] }),
 *                 fields: {
 *                     activity: { label: "Activity", hints: ["Routing", "Spraying", "Wrapping", "Set-up", "Maintenance"] },
 *                     status:   { label: "Status", hints: ["PLANNED", "RELEASED", "COMPLETE"] },
 *                     notes:    { label: "Notes" },
 *                 },
 *                 search: ["notes"],
 *             },
 *         }));
 *         // Each view keeps every source's narrowing, by name: an activity's value is its `.east` literal, a search its prefix.
 *         const views = $.let(State.bind([ArrayType(Sheet.Types.RecordView)], "sheet_stress_views", [
 *             { id: "spraying", name: "SPRAYING", folds: new Map(),
 *               narrowing: new Map([["rows", { where: new Map([["activity", variant("values", ["\"Spraying\""])]]), preset: none, resolution: none }]]) },
 *             { id: "routers", name: "ROUTERS", folds: new Map(),
 *               narrowing: new Map([["rows", { where: new Map([["activity", variant("values", ["\"Routing\""])]]), preset: none, resolution: none }]]) },
 *             { id: "urgent", name: "URGENT", folds: new Map(),
 *               narrowing: new Map([["rows", { where: new Map([["notes", variant("prefix", "urgent")]]), preset: none, resolution: none }]]) },
 *         ]));
 *         return (
 *             <Box height="480px">
 *                 <Sheet
 *                     slice={{ slice }}
 *                     name="stress"
 *                     registers={{
 *                         stations: Sheet.register.concat([
 *                             Sheet.register.members(machines, { kind: "machine", key: m => m.code, label: m => m.code, meta: m => some(m.family) }),
 *                             Sheet.register.members(machines, { kind: "family", key: m => m.family, label: m => m.family, meta: _m => some("family") }),
 *                         ]),
 *                     }}
 *                     columns={{
 *                         start:    Sheet.column.date(StressJob, { header: "Start", width: "96px" }),
 *                         activity: Sheet.column.text(StressJob, { header: "Activity", width: "160px" }),
 *                         notes:    Sheet.column.text(StressJob, { header: "Notes", sub: "free text", width: "240px" }),
 *                         stations: Sheet.column.set(StressJob, "stations", { header: "Work centres", sub: "3 x router · machine", width: "220px",
 *                                       members: [{ kind: "machine", identified: true }, { kind: "family", countable: true, resolvesTo: "machine" }] }),
 *                         status:   Sheet.column.text(StressJob, { header: "Status", width: "120px" }),
 *                         qty:      Sheet.column.quantity(StressJob, { header: "Qty", width: "112px", format: Format.Number({ maximumFractionDigits: 0n }) }),
 *                     }}
 *                     views={views} activeView={some("spraying")}
 *                     readOnly
 *                     footer={[{ text: "virtualised" }]}
 *                 />
 *             </Box>
 *         );
 *     }}</Reactive>
 * ));
 * ```
 */
export function createMembers<K extends EastType, T extends EastType>(
    data: SubtypeExprOrValue<DictType<K, T>>,
    config: SheetMembersConfig<T, K>,
): SheetRegisterValue;
/**
 * Projects an Array's rows into register members — `Sheet.register.members`,
 * as over a Dict, the accessors taking each row's index printed.
 *
 * @typeParam T - The data's element type
 * @param data - The rows — an `Array<T>` value or expression
 * @param config - The accessors ({@link SheetMembersConfig})
 * @returns The register: its members, their keys' type, and — given `unit` — the units they carry
 * @throws {Error} For a `key` returning a type no Dict is keyed by, or an Option
 */
export function createMembers<T extends EastType>(
    data: SubtypeExprOrValue<ArrayType<T>>,
    config: SheetMembersConfig<T>,
): SheetRegisterValue;
export function createMembers(data: unknown, config: unknown): SheetRegisterValue {
    const expr = East.value(data as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
    // The data is an Array or a Dict whatever the cast above says: widen to
    // read its real East type.
    const t = Expr.type(expr as never) as EastType;
    if (t.type !== "Array" && t.type !== "Dict") {
        throw new Error(`Sheet.register.members: data must be an Array or a Dict — got a ${t.type}`);
    }
    const elem: EastType = t.value;
    // The entry's key as the accessors take it: a Dict's at its own type, an Array's index printed.
    const entryKey: EastType = t.type === "Dict" ? t.key : StringType;
    const cfg = config as SheetMembersConfig<EastType, EastType>;
    // The members' key type: what `key` returns, read off it reified alone.
    const probe = East.function([elem, entryKey], undefined, (_$, v, k) => cfg.key(v, k) as SubtypeExprOrValue<EastType>);
    const keyType = (Expr.type(probe as never) as FunctionType).output as EastType;
    if (!isImmutableType(keyType)) {
        throw new Error(`Sheet.register.members: "${cfg.kind}"'s \`key\` returns ${typeText(keyType)} — a member's key is of a type a Dict may be keyed by`);
    }
    // An Option field is how a column holds no member: a member keyed by none could not be told from no member.
    const payload = optionPayload(keyType);
    if (payload !== undefined) {
        throw new Error(`Sheet.register.members: "${cfg.kind}"'s \`key\` returns ${typeText(keyType)} — a member's key is never an Option, as an Option field is how a column holds no member: ` +
            `return ${typeText(payload)}, and sit the column on an Option of it`);
    }
    // Each key as its text: a String as itself, any other as East prints it.
    const text = keyText(keyType);
    const describe = East.function([elem, entryKey], SheetRegisterMemberType, (_$, v, k) => ({
        key:     text(East.value(cfg.key(v, k) as SubtypeExprOrValue<EastType>, keyType) as ExprType<EastType>),
        label:   cfg.label(v, k),
        kind:    cfg.kind,
        aliases: cfg.aliases !== undefined ? cfg.aliases(v, k) : East.value([], ArrayType(StringType)),
        meta:    cfg.meta !== undefined ? cfg.meta(v, k) : East.value(none, OptionType(StringType)),
        parent:  cfg.parent !== undefined ? cfg.parent(v, k) : East.value(none, OptionType(StringType)),
        tone:    cfg.tone !== undefined ? cfg.tone(v, k) : East.value(none, OptionType(StatusValueType)),
    }));
    const list = t.type === "Dict"
        ? (expr as unknown as ExprType<DictType<EastType, EastType>>).toArray((_$, v, k) => describe(v, k))
        : (expr as unknown as ExprType<ArrayType<EastType>>).map((_$, v, i) => describe(v, East.print(i)));
    const members = dedupeMembers(list as ExprType<ArrayType<SheetRegisterMemberType>>);
    const unit = cfg.unit;
    if (unit === undefined) return { members, keyType };
    // The unit each member carries (east-workspace#1844): read off each entry beside its key's text, reified once as
    // the description is, each key standing for its first member.
    const unitOf = East.function([elem, entryKey], SheetMemberUnitEntryType, (_$, v, k) => ({
        key:  text(East.value(cfg.key(v, k) as SubtypeExprOrValue<EastType>, keyType) as ExprType<EastType>),
        unit: unit(v, k),
    }));
    const units = t.type === "Dict"
        ? (expr as unknown as ExprType<DictType<EastType, EastType>>).toArray((_$, v, k) => unitOf(v, k))
        : (expr as unknown as ExprType<ArrayType<EastType>>).map((_$, v, i) => unitOf(v, East.print(i)));
    return { members, keyType, units: firstUnits(units as ExprType<ArrayType<typeof SheetMemberUnitEntryType>>) };
}

/**
 * Joins member sets of different kinds into one register — `Sheet.register.concat`.
 * Every member of one register is keyed by one type, which a column over it
 * holds (east-workspace#1747). Where any part's members carry units
 * (east-workspace#1844), the register's carry theirs: a key met in two parts
 * stands for its first member, unit and all, as its column does.
 *
 * @param parts - The member sets, in order
 * @returns The register: the members concatenated, their keys' type, and the units they carry where any part's do
 * @throws {Error} Naming the two key types, where two of the parts are keyed by different ones
 */
export function concatMembers(parts: SheetRegisterValue[]): SheetRegisterValue {
    const [first, ...rest] = parts;
    if (first === undefined) return { members: East.value([], SheetRegisterMembersType), keyType: StringType };
    for (const [at, part] of rest.entries()) {
        if (!isTypeEqual(part.keyType, first.keyType)) {
            throw new Error(`Sheet.register.concat: register 1 is keyed by ${typeText(first.keyType)} and register ${at + 2} by ${typeText(part.keyType)} — ` +
                "the members of one register share one key type, which a column over it holds");
        }
    }
    const members = rest.reduce((all, part) => all.concat(part.members) as ExprType<ArrayType<SheetRegisterMemberType>>, first.members);
    if (parts.every((part) => part.units === undefined)) return { members, keyType: first.keyType };
    // Each part's members beside the units they carry — none for a part given no `unit` — joined in the parts' order.
    const units = joinedUnits(East.value(parts.map((part) => ({
        members: part.members,
        units:   part.units ?? East.value(new Map(), SheetMemberUnitsType),
    })), ArrayType(SheetRegisterPartType)));
    return { members, keyType: first.keyType, units };
}

/**
 * The accessors `Sheet.driver` reifies over one driver row.
 *
 * @typeParam D - The driver's row type
 */
export interface SheetDriverConfig<D extends StructType> {
    /** The member key — what the driver column's cell stores. */
    key: (row: ExprType<D>) => SubtypeExprOrValue<StringType>;
    /** What the driver column's cell, a chip and a candidate show — and a spelling typed text resolves, beside the key and the aliases. */
    label: (row: ExprType<D>) => SubtypeExprOrValue<StringType>;
    /** Alternative spellings. */
    aliases?: (row: ExprType<D>) => SubtypeExprOrValue<ArrayType<StringType>>;
    /** Chip meta — return the field's `Option`. */
    meta?: (row: ExprType<D>) => SubtypeExprOrValue<OptionType<StringType>>;
}

/**
 * The driver declaration — the column, its data, the row type `D` every
 * driver-reading accessor is typed by, and the reified key lookup.
 *
 * @remarks
 * The typed parts (`rowType`, `data`, `keyFn`) never reach the IR: the root
 * applies a column's `uom` / `sides` accessors over `data` and the bridge
 * folds `data` into the `ctx.driver` lookup. Only `column` and its
 * register's members ride ({@link SheetDriverType}).
 *
 */
export interface SheetDriverValue {
    /** The driver column's key — must be a `lookup` column on a `String` field. */
    readonly column: string;
    /** The driver's row type (erased here; the builders that read the driver's row take it explicitly). */
    readonly rowType: StructType;
    /** The driver rows. */
    readonly data: ExprType<ArrayType<StructType>>;
    /** The reified key accessor. */
    readonly keyFn: ExprType<FunctionType<[StructType], StringType>>;
    /** The driver's register: its members, keyed by String. */
    readonly register: SheetRegisterValue;
}

/**
 * Declares the driver — `Sheet.driver(column, data, { key, label })`: the
 * `lookup` column whose member decides what the row does, with its data,
 * so `D` reaches every `uom` / `sides` accessor and `ctx.driver` (§3.3).
 *
 * @typeParam D - The driver's row type (inferred from `data`)
 * @param column - The driver column's key
 * @param data - The driver rows — an `Array<D>` value or expression
 * @param config - The accessors ({@link SheetDriverConfig})
 * @returns The driver declaration the `driver` prop takes
 *
 * @example
 * ```tsx
 * // .tsx file with the `@jsxImportSource @elaraai/e3-ui` pragma
 * import { ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, OptionType, StringType, StructType, none, some, variant } from "@elaraai/east";
 * import { Box, Format, Reactive, Slice, State, StatusValueType, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Record, Sheet } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * export const WorkshopActivity = StructType({
 *     name: StringType, uom: StringType, days: IntegerType, rate: FloatType, family: StringType, sides: Sheet.Types.Sides,
 * });
 * export const WorkshopMachine = StructType({ family: StringType, bay: StringType });
 * export const WorkshopStatus = StructType({ word: StringType, tone: StatusValueType });
 * export const WorkshopOperation = StructType({
 *     activity:   StringType,                    // the driver: an activity's name
 *     start:      OptionType(DateTimeType),
 *     end:        OptionType(DateTimeType),
 *     qty:        OptionType(FloatType),         // in the activity's unit
 *     machines:   Sheet.Types.Link,              // work centres, from → to
 *     notes:      StringType,
 *     created_by: StringType,                    // no column: the inspector shows it
 * });
 * export const WorkshopOrder = StructType({
 *     name:     StringType,
 *     customer: StringType,
 *     due:      OptionType(DateTimeType),
 *     status:   StringType,                      // a word of the statuses register
 *     ops:      ArrayType(WorkshopOperation),
 * });
 * export const sheetWorkshopActivities = e3.input("sheet_workshop_activities", ArrayType(WorkshopActivity), variant("value", [
 *     { name: "Panel cutting", uom: "panels", days: 1n, rate: 12.0, family: "beam saw", sides: variant("both", null) },
 *     { name: "Edge banding", uom: "metres", days: 1n, rate: 60.0, family: "edge bander", sides: variant("both", null) },
 *     { name: "CNC routing", uom: "panels", days: 2n, rate: 6.0, family: "CNC router", sides: variant("both", null) },
 *     { name: "Drilling", uom: "panels", days: 1n, rate: 10.0, family: "CNC router", sides: variant("both", null) },
 *     { name: "Sanding", uom: "panels", days: 1n, rate: 20.0, family: "", sides: variant("in", null) },
 *     { name: "Assembly", uom: "units", days: 2n, rate: 2.0, family: "assembly bench", sides: variant("both", null) },
 *     { name: "Spray finish", uom: "doors", days: 3n, rate: 8.0, family: "spray booth", sides: variant("both", null) },
 *     { name: "Wrapping", uom: "units", days: 1n, rate: 10.0, family: "", sides: variant("in", null) },
 *     { name: "Delivery", uom: "loads", days: 1n, rate: 1.0, family: "", sides: variant("from", null) },
 * ]));
 * export const sheetWorkshopMachines = e3.record("sheet_workshop_machines", DictType(StringType, WorkshopMachine), {
 *     initial: new Map([
 *         ["S101", { family: "beam saw", bay: "Bay 1" }],
 *         ["S102", { family: "beam saw", bay: "Bay 1" }],
 *         ["S103", { family: "beam saw", bay: "Bay 1" }],
 *         ["E201", { family: "edge bander", bay: "Bay 2" }],
 *         ["E202", { family: "edge bander", bay: "Bay 2" }],
 *         ["R301", { family: "CNC router", bay: "Bay 3" }],
 *         ["R302", { family: "CNC router", bay: "Bay 3" }],
 *         ["R303", { family: "CNC router", bay: "Bay 3" }],
 *         ["F401", { family: "spray booth", bay: "Bay 4" }],
 *         ["F402", { family: "spray booth", bay: "Bay 4" }],
 *         ["A701", { family: "assembly bench", bay: "Bay 7" }],
 *         ["A702", { family: "assembly bench", bay: "Bay 7" }],
 *     ]),
 * });
 * export const sheetWorkshopOrders = e3.record("sheet_workshop_orders", DictType(StringType, WorkshopOrder), {
 *     initial: new Map([
 *         ["WO-2201", { name: "WO-2201 · Kitchen, oak", customer: "Quillfeather Interiors", due: some(new Date("2026-10-23T00:00:00Z")), status: "RELEASED", ops: [
 *             { activity: "Panel cutting", start: some(new Date("2026-10-12T00:00:00Z")), end: some(new Date("2026-10-13T00:00:00Z")), qty: some(48.0),
 *               machines: { from: [variant("identified", { key: "S101" })], to: [variant("identified", { key: "E201" })] }, notes: "Oak veneered board", created_by: "planner" },
 *             { activity: "Edge banding", start: some(new Date("2026-10-14T00:00:00Z")), end: some(new Date("2026-10-15T00:00:00Z")), qty: some(120.0),
 *               machines: { from: [variant("identified", { key: "E201" })], to: [variant("identified", { key: "R301" })] }, notes: "", created_by: "planner" },
 *             { activity: "CNC routing", start: some(new Date("2026-10-15T00:00:00Z")), end: some(new Date("2026-10-17T00:00:00Z")), qty: some(48.0),
 *               machines: { from: [variant("identified", { key: "R301" })], to: [variant("identified", { key: "A701" })] }, notes: "Hinge cups and handle slots", created_by: "planner" },
 *             { activity: "Assembly", start: none, end: none, qty: some(12.0),
 *               machines: { from: [], to: [variant("identified", { key: "A701" })] }, notes: "Twelve carcasses", created_by: "planner" },
 *             { activity: "Spray finish", start: none, end: none, qty: some(24.0),
 *               machines: { from: [], to: [variant("identified", { key: "F401" })] }, notes: "Matt lacquer", created_by: "planner" },
 *         ] }],
 *         ["WO-2202", { name: "WO-2202 · Wardrobes, ash", customer: "Marrowby Lettings", due: some(new Date("2026-10-30T00:00:00Z")), status: "PLANNED", ops: [
 *             { activity: "Panel cutting", start: some(new Date("2026-10-13T00:00:00Z")), end: some(new Date("2026-10-14T00:00:00Z")), qty: some(36.0),
 *               machines: { from: [variant("identified", { key: "S102" })], to: [variant("identified", { key: "E202" })] }, notes: "", created_by: "planner" },
 *             { activity: "Edge banding", start: none, end: none, qty: some(90.0),
 *               machines: { from: [variant("identified", { key: "E202" })], to: [] }, notes: "", created_by: "planner" },
 *             { activity: "Drilling", start: none, end: none, qty: some(36.0),
 *               machines: { from: [], to: [variant("identified", { key: "R302" })] }, notes: "Hinge and shelf pins", created_by: "planner" },
 *             { activity: "Assembly", start: none, end: none, qty: some(6.0),
 *               machines: { from: [], to: [variant("identified", { key: "A702" })] }, notes: "", created_by: "planner" },
 *         ] }],
 *         ["WO-2203", { name: "WO-2203 · Vanity unit, walnut", customer: "Tallowmere Homes", due: some(new Date("2026-11-02T00:00:00Z")), status: "PLANNED", ops: [
 *             { activity: "Panel cutting", start: none, end: none, qty: some(12.0),
 *               machines: { from: [], to: [variant("identified", { key: "S101" })] }, notes: "", created_by: "planner" },
 *             { activity: "CNC routing", start: none, end: none, qty: some(12.0),
 *               machines: { from: [], to: [variant("counted", { n: 1n, key: "CNC router" })] }, notes: "Basin cut-out", created_by: "planner" },
 *             { activity: "Spray finish", start: none, end: none, qty: some(4.0),
 *               machines: { from: [], to: [variant("identified", { key: "F402" })] }, notes: "", created_by: "planner" },
 *             { activity: "Assembly", start: none, end: none, qty: some(2.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *         ] }],
 *         ["WO-2204", { name: "WO-2204 · Shelving, birch", customer: "Pebblecombe School", due: some(new Date("2026-10-20T00:00:00Z")), status: "ON HOLD", ops: [
 *             { activity: "Panel cutting", start: none, end: none, qty: some(60.0),
 *               machines: { from: [], to: [variant("counted", { n: 2n, key: "beam saw" })] }, notes: "Awaiting board delivery", created_by: "planner" },
 *             { activity: "Edge banding", start: none, end: none, qty: some(150.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *             { activity: "Sanding", start: none, end: none, qty: some(60.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *         ] }],
 *         ["WO-2205", { name: "WO-2205 · Office fit-out, maple", customer: "", due: none, status: "PLANNED", ops: [
 *             { activity: "Panel cutting", start: none, end: none, qty: some(80.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *             { activity: "CNC routing", start: none, end: none, qty: some(40.0),
 *               machines: { from: [], to: [] }, notes: "Cable ports", created_by: "planner" },
 *             { activity: "Assembly", start: none, end: none, qty: some(10.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *             { activity: "Wrapping", start: none, end: none, qty: some(10.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *             { activity: "Delivery", start: none, end: none, qty: some(2.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *         ] }],
 *         ["WO-2206", { name: "WO-2206 · Kitchen, painted", customer: "Orrisdale Cottages", due: some(new Date("2026-11-06T00:00:00Z")), status: "PLANNED", ops: [
 *             { activity: "Panel cutting", start: none, end: none, qty: some(30.0),
 *               machines: { from: [], to: [variant("identified", { key: "S103" })] }, notes: "", created_by: "planner" },
 *             { activity: "Edge banding", start: none, end: none, qty: some(70.0),
 *               machines: { from: [], to: [variant("counted", { n: 1n, key: "edge bander" })] }, notes: "", created_by: "planner" },
 *             { activity: "Spray finish", start: none, end: none, qty: some(18.0),
 *               machines: { from: [], to: [variant("identified", { key: "F401" })] }, notes: "Primer, then two coats", created_by: "planner" },
 *             { activity: "Assembly", start: none, end: none, qty: some(8.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *             { activity: "Wrapping", start: none, end: none, qty: some(8.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *             { activity: "Delivery", start: none, end: none, qty: some(1.0),
 *               machines: { from: [], to: [] }, notes: "", created_by: "planner" },
 *         ] }],
 *     ]),
 *     indexes: (index) => ({
 *         // The orders by status and by customer: what the rail narrows them by, each choice one index's runs.
 *         sheet_workshop_orders_by_status: index.on(["status"]),
 *         sheet_workshop_orders_by_customer: index.on(["customer"]),
 *     }),
 *     mutations: (mutation) => ({
 *         // The orders' patch door — every Save commits through it.
 *         patch: mutation.patch(),
 *     }),
 * });
 * export const WorkshopOperationTemplate = StructType({ name: StringType, group: StringType, activity: StringType, machines: Sheet.Types.Link });
 * export const sheetWorkshopOperationTemplates = e3.record("sheet_workshop_operation_templates", DictType(StringType, WorkshopOperationTemplate), {
 *     initial: new Map([
 *         ["assemble", { name: "Assembly", group: "Operations", activity: "Assembly", machines: { from: [], to: [] } }],
 *         ["cut", { name: "Panel cutting", group: "Operations", activity: "Panel cutting", machines: { from: [], to: [variant("counted", { n: 1n, key: "beam saw" })] } }],
 *         ["deliver", { name: "Delivery", group: "Dispatch", activity: "Delivery", machines: { from: [], to: [] } }],
 *         ["edge", { name: "Edge banding", group: "Operations", activity: "Edge banding", machines: { from: [], to: [variant("counted", { n: 1n, key: "edge bander" })] } }],
 *         ["route", { name: "CNC routing", group: "Operations", activity: "CNC routing", machines: { from: [], to: [variant("counted", { n: 1n, key: "CNC router" })] } }],
 *         ["sand", { name: "Sanding", group: "Operations", activity: "Sanding", machines: { from: [], to: [] } }],
 *         ["spray", { name: "Spray finish", group: "Operations", activity: "Spray finish", machines: { from: [], to: [variant("counted", { n: 1n, key: "spray booth" })] } }],
 *         ["wrap", { name: "Wrapping", group: "Dispatch", activity: "Wrapping", machines: { from: [], to: [] } }],
 *     ]),
 *     indexes: (index) => ({
 *         // The operation templates by their group: what the rail narrows them by.
 *         sheet_workshop_operation_templates_by_group: index.on(["group"]),
 *     }),
 * });
 * export const WorkshopOrderTemplate = StructType({ name: StringType, group: StringType, ops: ArrayType(WorkshopOperation) });
 * export const sheetWorkshopOrderTemplates = e3.record("sheet_workshop_order_templates", DictType(StringType, WorkshopOrderTemplate), {
 *     initial: new Map([
 *         ["kitchen", { name: "Kitchen order", group: "Orders", ops: [
 *             { activity: "Panel cutting", start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Edge banding",  start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Assembly",      start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Spray finish",  start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *         ] }],
 *         ["vanity", { name: "Vanity unit", group: "Orders", ops: [
 *             { activity: "Panel cutting", start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "CNC routing",   start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Spray finish",  start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Assembly",      start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *         ] }],
 *         ["wardrobe", { name: "Wardrobe order", group: "Orders", ops: [
 *             { activity: "Panel cutting", start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Edge banding",  start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Drilling",      start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *             { activity: "Assembly",      start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "" },
 *         ] }],
 *     ]),
 *     indexes: (index) => ({
 *         // The order templates by their group: what the rail narrows them by.
 *         sheet_workshop_order_templates_by_group: index.on(["group"]),
 *     }),
 * });
 * const workshopRecommend = East.asyncPlatform(
 *     "sheet_workshop_recommend",
 *     [Sheet.Types.DraftContext(WorkshopOrder, "ops", WorkshopActivity)],
 *     ArrayType(Sheet.Types.Proposal(WorkshopOperation)),
 *     { optional: true },
 * );
 *
 * const sheet = East.function([], UIComponentType, (_$) => (
 *     <Reactive>{$ => {
 *         const orders     = $.let(Record.bind(sheetWorkshopOrders));
 *         const machines   = $.let(Record.bind(sheetWorkshopMachines, []));
 *         const activities = $.let(Data.bind(sheetWorkshopActivities));
 *         const operationTemplates = $.let(Data.bind(sheetWorkshopOperationTemplates));
 *         const orderTemplates     = $.let(Data.bind(sheetWorkshopOrderTemplates));
 *         // The orders read whole, for the footer's count: the sheet reads its rows through the rail's `rows` source,
 *         // so `orders`, the record it is handed, is what its Save commits through, never read whole.
 *         const allOrders  = $.let(Data.bind(sheetWorkshopOrders));
 *         const views      = $.let(State.bind([ArrayType(Sheet.Types.RecordView)], "sheet.workshop.views", []));
 *         const statuses   = $.let([
 *             { word: "PLANNED",  tone: variant("neutral", null) },
 *             { word: "RELEASED", tone: variant("info", null) },
 *             { word: "ON HOLD",  tone: variant("warning", null) },
 *         ], ArrayType(WorkshopStatus));
 *         const BayType = StructType({ name: StringType, aliases: ArrayType(StringType) });
 *         const bays = $.let([
 *             { name: "Bay 1", aliases: ["b1", "saw bay"] },
 *             { name: "Bay 2", aliases: ["b2", "banding bay"] },
 *             { name: "Bay 3", aliases: ["b3", "router bay"] },
 *             { name: "Bay 4", aliases: ["b4", "spray bay"] },
 *             { name: "Bay 7", aliases: ["b7", "assembly bay"] },
 *         ], ArrayType(BayType));
 *         // Every operation of every order: what the footer counts, whatever the rail shows.
 *         const operations = $.let(allOrders.read().toArray((_$, o) => o.ops).flatMap((_$, ops) => ops));
 *         // One rail over three records: the orders — the sheet's rows — and each templates record, its own source.
 *         const slice = $.let(Slice.bindRecords("sheet.workshop", {
 *             rows: {
 *                 source: Data.bindPaged(sheetWorkshopOrders, { indexes: ["sheet_workshop_orders_by_status", "sheet_workshop_orders_by_customer"] }),
 *                 label: "Orders",
 *                 fields: { status: { label: "Status", hints: ["PLANNED", "RELEASED", "ON HOLD"] }, customer: { label: "Customer" } },
 *                 search: ["customer"],
 *             },
 *             rowTemplates: {
 *                 source: Data.bindPaged(sheetWorkshopOperationTemplates, { indexes: ["sheet_workshop_operation_templates_by_group"] }),
 *                 label: "Operation templates",
 *                 fields: { group: { label: "Group", hints: ["Operations", "Dispatch"] } },
 *             },
 *             groupTemplates: {
 *                 source: Data.bindPaged(sheetWorkshopOrderTemplates, { indexes: ["sheet_workshop_order_templates_by_group"] }),
 *                 label: "Order templates",
 *                 fields: { group: { label: "Group", hints: ["Orders"] } },
 *             },
 *         }));
 *         const Ctx = Sheet.Types.DraftContext(WorkshopOrder, "ops", WorkshopActivity);
 *         const DateFill = OptionType(Sheet.Types.Fill(DateTimeType));
 *         const FloatFill = OptionType(Sheet.Types.Fill(FloatType));
 *         const TextFill = OptionType(Sheet.Types.Fill(StringType));
 *         const LinkFill = OptionType(Sheet.Types.Fill(Sheet.Types.Link));
 *         const Counted = OptionType(Sheet.Types.Counted);
 *         const Proposals = ArrayType(Sheet.Types.Proposal(WorkshopOperation));
 *         // derive — End = start + the activity's days.
 *         const endFromStart = $.const(East.function([Ctx], DateFill, ($, ctx) => {
 *             const noFill = $.const(none, DateFill);
 *             return ctx.row.start.match({
 *                 value: (_$, supplied) => supplied.match({
 *                     none: () => noFill,
 *                     some: (_$, start) => ctx.driver.match({
 *                         none: () => noFill,
 *                         some: (_$, a) => some({ value: start.addDays(a.days), meta: East.str`+${a.days}d · ${a.name}` }),
 *                     }),
 *                 }),
 *             }, () => noFill);
 *         }));
 *         // sequence — the day after the last dated line above; else next Monday.
 *         const nextSlot = $.const(East.function([Ctx], DateFill, ($, ctx) => {
 *             const dated = $.let(ctx.rows.slice(0n, ctx.rowIndex).filter((_$, r) => r.start.hasTag("value").and(() => r.start.unwrap("value").hasTag("some"))));
 *             return dated.length().greater(0n).ifElse(
 *                 ($2) => {
 *                     const last = $2.let(dated.get(dated.length().subtract(1n)));
 *                     return East.value(some({ value: last.start.unwrap("value").unwrap("some").addDays(1n), meta: "the day after the line above" }), DateFill);
 *                 },
 *                 ($2) => {
 *                     const daysToMonday = $2.let(East.value(8n, IntegerType).subtract(ctx.today.getDayOfWeek()).remainder(7n));
 *                     const monday = $2.let(ctx.today.addDays(daysToMonday.equal(0n).ifElse((_$) => 7n, (_$) => daysToMonday)));
 *                     return East.value(some({ value: monday, meta: "next Monday" }), DateFill);
 *                 });
 *         }));
 *         // history — the quantity of the last like operation in the order.
 *         const lastQuantity = $.const(East.function([Ctx], FloatFill, ($, ctx) => {
 *             const noFill = $.const(none, FloatFill);
 *             return ctx.row.activity.match({
 *                 value: ($, activity) => {
 *                     const similar = $.let(ctx.rows.slice(0n, ctx.rowIndex).filter((_$, r) =>
 *                         r.activity.hasTag("value").and(() => r.activity.unwrap("value").equal(activity))
 *                             .and(() => r.qty.hasTag("value")).and(() => r.qty.unwrap("value").hasTag("some"))));
 *                     return similar.size().equal(0n).ifElse(() => noFill, ($) => {
 *                         const row = $.let(similar.get(similar.size().subtract(1n)));
 *                         return some({ value: row.qty.unwrap("value").unwrap("some"), meta: "the last like operation's quantity" });
 *                     });
 *                 },
 *             }, () => noFill);
 *         }));
 *         // default — a shift's worth at the activity's rate.
 *         const shiftQuantity = $.const(East.function([Ctx], FloatFill, ($, ctx) => {
 *             const noFill = $.const(none, FloatFill);
 *             return ctx.driver.match({
 *                 none: (_$) => noFill,
 *                 some: (_$, a) => East.value(some({ value: a.rate.multiply(8.0), meta: East.str`${a.rate}/h × 8 h` }), FloatFill),
 *             });
 *         }));
 *         // phrase — the notes, from the supplied quantity and the activity's unit.
 *         const phrase = $.const(East.function([Ctx], TextFill, ($, ctx) => {
 *             const noFill = $.const(none, TextFill);
 *             return ctx.row.qty.hasTag("value").and(() => ctx.row.qty.unwrap("value").hasTag("some")).ifElse(($) => {
 *                 const qty = $.const(ctx.row.qty.unwrap("value").unwrap("some"));
 *                 return ctx.driver.match({
 *                     none: (_$) => noFill,
 *                     some: (_$, a) => East.value(some({ value: East.str`${qty} ${a.uom} · ${a.name}`, meta: "phrasing from the supplied activity and quantity" }), TextFill),
 *                 });
 *             }, () => noFill);
 *         }));
 *         // The arity rule — one machine of the activity's family for every sixty units.
 *         const impliedMachines = $.const(East.function([Ctx], Counted, ($, ctx) => {
 *             const noCount = $.const(none, Counted);
 *             $.if(ctx.row.qty.hasTag("value").not(), ($) => { $.return(noCount); });
 *             const supplied = $.const(ctx.row.qty.unwrap("value"));
 *             $.if(supplied.hasTag("some").not(), ($) => { $.return(noCount); });
 *             const qty = $.const(supplied.unwrap("some"));
 *             // ⌈qty ÷ 60⌉ by hand — `toInteger` refuses a fraction.
 *             const share = $.let(qty.divide(60.0));
 *             const frac = $.let(share.remainder(1.0));
 *             const needed = $.let(frac.equal(0.0).ifElse((_$) => share, (_$) => share.subtract(frac).add(1.0)).toInteger());
 *             return ctx.driver.match({
 *                 none: (_$) => noCount,
 *                 some: (_$, a) => a.family.equal("").or(() => qty.greater(0.0).not()).ifElse(
 *                     (_$2) => noCount,
 *                     (_$2) => East.value(some({ n: needed, key: a.family }), Counted)),
 *             });
 *         }));
 *         // capacity — the machines the quantity implies, counted.
 *         const capacity = $.const(East.function([Ctx], LinkFill, ($, ctx) => {
 *             const noFill = $.const(none, LinkFill);
 *             const noMembers = $.const([], ArrayType(Sheet.Types.Member));
 *             const implied = $.const(impliedMachines);
 *             return implied(ctx).match({
 *                 none: (_$) => noFill,
 *                 some: (_$, c) => East.value(some({ value: { from: [variant("counted", { n: c.n, key: c.key })], to: noMembers }, meta: "capacity · from the quantity" }), LinkFill),
 *             });
 *         }));
 *         // history — the work centres of the last like operation in the order.
 *         const lastMachines = $.const(East.function([Ctx], LinkFill, ($, ctx) => {
 *             const noFill = $.const(none, LinkFill);
 *             return ctx.row.activity.match({
 *                 value: ($, activity) => {
 *                     const similar = $.let(ctx.rows.slice(0n, ctx.rowIndex).filter((_$, r) =>
 *                         r.activity.hasTag("value").and(() => r.activity.unwrap("value").equal(activity)).and(() => r.machines.hasTag("value"))));
 *                     return similar.size().equal(0n).ifElse(() => noFill, ($) => {
 *                         const link = $.let(similar.get(similar.size().subtract(1n)).machines.unwrap("value"));
 *                         return link.from.size().add(link.to.size()).equal(0n).ifElse(
 *                             () => noFill, () => some({ value: link, meta: "the work centres of the last like operation" }));
 *                     });
 *                 },
 *             }, () => noFill);
 *         }));
 *         // A member check — a machine on the From half runs the operation, so it is of the activity's family.
 *         const familyOf = $.let(activities.read().toDict((_$, a) => a.name, (_$, a) => a.family));
 *         const machineDict = $.let(machines.read());
 *         const familyFits = $.const(East.function([Sheet.Types.CheckContext(WorkshopOrder, "ops")], OptionType(StringType), ($, c) => {
 *             const noFlag = $.const(none, OptionType(StringType));
 *             return c.half.match({
 *                 to: (_$) => noFlag,
 *                 from: (_$) => c.member.match({
 *                     identified: (_$2, m) => c.row.activity.match({
 *                         value: (_$3, activity) => familyOf.has(activity)
 *                             .and(() => familyOf.get(activity).equal("").not())
 *                             .and(() => machineDict.has(m.key))
 *                             .and(() => machineDict.get(m.key).family.equal(familyOf.get(activity)).not())
 *                             .ifElse(
 *                                 (_$4) => East.value(some(East.str`${m.key} is a ${machineDict.get(m.key).family}, not a ${familyOf.get(activity)}`), OptionType(StringType)),
 *                                 (_$4) => noFlag),
 *                     }, (_$3) => noFlag),
 *                 }, (_$2) => noFlag),
 *             });
 *         }));
 *         // A pattern — panels cut are banded, then routed.
 *         const followUps = $.const(East.function([Ctx], Proposals, ($, ctx) => {
 *             const empty = $.const([], Proposals);
 *             return ctx.row.activity.hasTag("value")
 *                 .and(() => ctx.row.activity.unwrap("value").equal("Panel cutting"))
 *                 .and(() => ctx.row.end.hasTag("value"))
 *                 .and(() => ctx.row.end.unwrap("value").hasTag("some")).ifElse(($) => {
 *                     const end = $.const(ctx.row.end.unwrap("value").unwrap("some"));
 *                     return $.const([
 *                         { patch: Sheet.patch(WorkshopOperation, { activity: "Edge banding", start: some(end), end: some(end.addDays(1n)), notes: "Band the cut panels" }), meta: "edge banding after the cut" },
 *                         { patch: Sheet.patch(WorkshopOperation, { activity: "CNC routing", start: some(end.addDays(1n)), end: some(end.addDays(3n)), notes: "Route the banded panels" }), meta: "routing · end +1…+3 d" },
 *                     ], Proposals);
 *                 }, () => empty);
 *         }));
 *         // Learned from the order — what followed this activity in it, after how long.
 *         const lastFollower = $.const(East.function([Ctx], Proposals, ($, ctx) => {
 *             const empty = $.const([], Proposals);
 *             return ctx.row.activity.hasTag("value")
 *                 .and(() => ctx.row.start.hasTag("value"))
 *                 .and(() => ctx.row.start.unwrap("value").hasTag("some")).ifElse(($) => {
 *                     const activity = $.const(ctx.row.activity.unwrap("value"));
 *                     const start = $.const(ctx.row.start.unwrap("value").unwrap("some"));
 *                     const dated = $.const(ctx.rows.filter((_$, r) => r.start.hasTag("value")
 *                         .and(() => r.start.unwrap("value").hasTag("some"))
 *                         .and(() => r.activity.hasTag("value"))));
 *                     const upper = $.const(dated.size().greater(1n).ifElse(() => dated.size().subtract(1n), () => 0n));
 *                     const pairs = $.const(East.Array.range(0n, upper).filter((_$, i) =>
 *                         dated.get(i).activity.unwrap("value").equal(activity)
 *                             .and(() => dated.get(i.add(1n)).activity.unwrap("value").equal(activity).not())));
 *                     return pairs.size().equal(0n).ifElse(() => empty, ($) => {
 *                         const index = $.const(pairs.get(pairs.size().subtract(1n)));
 *                         const from = $.const(dated.get(index));
 *                         const next = $.const(dated.get(index.add(1n)));
 *                         const gap = $.const(next.start.unwrap("value").unwrap("some").toEpochMilliseconds()
 *                             .subtract(from.start.unwrap("value").unwrap("some").toEpochMilliseconds()));
 *                         return $.const([{ patch: Sheet.patch(WorkshopOperation, { activity: next.activity.unwrap("value"), start: some(start.addMilliseconds(gap)) }),
 *                             meta: "follower learned from the order" }], Proposals);
 *                     });
 *                 }, () => empty);
 *         }));
 *         // A model — an ASYNC proposer; the strip shows a pending chip, and a newer context cancels the wait.
 *         const modelProposals = $.const(East.asyncFunction([Ctx], Proposals, ($, ctx) => {
 *             const result = $.let([], Proposals);
 *             $.try(($) => { $.assign(result, workshopRecommend(ctx)); }).catch(($, message) => {
 *                 // The showcase has no model behind it; any other failure still reaches the sheet's provider diagnostic.
 *                 $.if(message.notEqual("Platform function 'sheet_workshop_recommend' is not available"), ($) => { $.error(message); });
 *             });
 *             return result;
 *         }));
 *         // A new operation's and a new order's defaults, and the check every order passes before Save.
 *         const newRow = $.const(East.function([Sheet.Types.NewRow], Sheet.Types.Patch(WorkshopOperation), () =>
 *             Sheet.patch(WorkshopOperation, { start: none, end: none, qty: none, machines: { from: [], to: [] }, notes: "", created_by: "planner" })));
 *         const newGroup = $.const(East.function([Sheet.Types.NewGroup], Sheet.Types.Patch(WorkshopOrder), () =>
 *             Sheet.patch(WorkshopOrder, { status: "PLANNED", due: none, ops: [] })));
 *         const readyOrder = $.const(East.function([Sheet.Types.DraftGroup(WorkshopOrder, "ops")], Sheet.Types.Readiness, ($, order) => {
 *             $.if(order.customer.hasTag("value").and(() => order.customer.unwrap("value").length().equal(0n)), $ => {
 *                 $.return(East.value(variant("incomplete", [{ field: "customer", message: "Name the customer" }]), Sheet.Types.Readiness));
 *             });
 *             return East.value(variant("ready", null), Sheet.Types.Readiness);
 *         }));
 *         return (
 *             <Box height="760px">
 *                 <Sheet
 *                     slice={{ slice }}
 *                     group={Sheet.group(WorkshopOrder, "ops", {
 *                         title: "name", sub: o => o.customer, noun: { singular: "order", plural: "orders" },
 *                         cells: { activity: Sheet.group.cell.enum(WorkshopOrder, "statuses", "status"),
 *                                  end:      Sheet.group.cell.date(WorkshopOrder, "due") },
 *                     })}
 *                     driver={Sheet.driver("activity", activities.read(), { key: a => a.name, label: a => a.name, meta: a => some(a.uom) })}
 *                     registers={{
 *                         machines: Sheet.register.concat([
 *                             // A Dict's key rides as the accessors' second argument.
 *                             Sheet.register.members(machines.read(), { kind: "machine", key: (_m, code) => code, label: (_m, code) => code,
 *                                 meta: m => some(m.family), parent: m => some(m.bay) }),
 *                             Sheet.register.members(bays, { kind: "bay", key: b => b.name, label: b => b.name, aliases: b => b.aliases,
 *                                 meta: _b => some("bay") }),
 *                             // Every machine names a family — duplicate keys fold, the first wins.
 *                             Sheet.register.members(machines.read(), { kind: "family", key: m => m.family, label: m => m.family,
 *                                 meta: _m => some("family") }),
 *                         ]),
 *                         statuses: Sheet.register.members(statuses, { kind: "status", key: s => s.word, label: s => s.word, tone: s => some(s.tone) }),
 *                     }}
 *                     columns={{
 *                         activity: Sheet.column.lookup(WorkshopOperation, { header: "Activity", width: "160px" }),
 *                         start:    Sheet.column.date(WorkshopOperation, { header: "Start", width: "96px", fill: [nextSlot] }),
 *                         end:      Sheet.column.date(WorkshopOperation, { header: "End", sub: "start + days", width: "96px",
 *                                       base: "start", fill: [endFromStart] }),
 *                         qty:      Sheet.column.quantity(WorkshopOperation, WorkshopActivity, { header: "Qty", sub: "unit per activity",
 *                                       width: "104px", uom: a => a.uom, format: Format.Number({ maximumFractionDigits: 0n }), fill: [lastQuantity, shiftQuantity] }),
 *                         machines: Sheet.column.link(WorkshopOperation, WorkshopActivity, "machines", {
 *                                       header: "Work centres", sub: "from → to · 2 x edge bander", width: "340px",
 *                                       members: [{ kind: "machine", identified: true },
 *                                                 { kind: "bay", countable: true, resolvesTo: "machine" },
 *                                                 { kind: "family", countable: true, resolvesTo: "machine" }],
 *                                       multiple: { forms: ["N x kind", "kind x N"], ops: ["x", "X", "*", "×"], appliesTo: "countable" },
 *                                       sides: { value: a => a.sides, locks: { from: { to: "external", in: "in place" }, to: { from: "external" } } },
 *                                       arity: Sheet.link.arity("from", impliedMachines),
 *                                       check: [Sheet.link.check.exists(), familyFits],
 *                                       fill: [lastMachines, capacity] }),
 *                         notes:    Sheet.column.text(WorkshopOperation, { header: "Notes", width: "240px", fill: [phrase] }),
 *                     }}
 *                     suggest={{ ahead: 2n, triggers: ["activity", "start", "end", "qty", "notes", "machines"],
 *                                propose: [followUps, modelProposals, lastFollower] }}
 *                     // The inspector pane: every field of an operation; created_by, which no column shows, read only.
 *                     inspector
 *                     fields={{ created_by: Sheet.field.readonly() }}
 *                     // The templates: two records, each list following its source of the rail.
 *                     templates={[
 *                         Sheet.templates(operationTemplates.read(), { name: t => t.name, group: t => some(t.group),
 *                             values: t => Sheet.patch(WorkshopOperation, { activity: t.activity, machines: t.machines }), source: "rowTemplates" }),
 *                         Sheet.templates(orderTemplates.read(), { name: t => t.name, group: t => some(t.group),
 *                             values: t => Sheet.patch(WorkshopOrder, { status: "PLANNED", due: none, ops: t.ops }), source: "groupTemplates" }),
 *                     ]}
 *                     library={[
 *                         Sheet.library.rows(),
 *                         // The statuses an order takes: a card dropped on an order's band sets its status.
 *                         Sheet.library.tab(statuses, { name: "Statuses", icon: "flag",
 *                             key: s => s.word, label: s => s.word, drop: s => Sheet.patch(WorkshopOrder, { status: s.word }) }),
 *                         Sheet.library.columns(),
 *                     ]}
 *                     newRow={newRow}
 *                     newGroup={newGroup}
 *                     ready={{ group: readyOrder }}
 *                     views={views}
 *                     record={orders}
 *                     footer={[{ text: East.str`${operations.size()} operations` }]}
 *                     name="workshop"
 *                 />
 *             </Box>
 *         );
 *     }}</Reactive>
 * ));
 * ```
 */
export function createDriver<D extends StructType>(
    column: string,
    data: SubtypeExprOrValue<ArrayType<D>>,
    config: SheetDriverConfig<D>,
): SheetDriverValue {
    const expr = East.value(data as SubtypeExprOrValue<ArrayType<StructType>>) as ExprType<ArrayType<StructType>>;
    const t = Expr.type(expr) as EastType;
    if (t.type !== "Array" || (t.value as EastType).type !== "Struct") {
        throw new Error(`Sheet.driver("${column}"): data must be an Array of structs — got a ${t.type}`);
    }
    const rowType = t.value as StructType;
    const cfg = config as unknown as SheetDriverConfig<StructType>;
    const keyFn = East.function([rowType], StringType, (_$, d) => cfg.key(d));
    const register = createMembers(expr, {
        kind:  column,
        key:   (d) => keyFn(d),
        label: (d) => cfg.label(d),
        ...(cfg.aliases !== undefined ? { aliases: (d: ExprType<StructType>) => cfg.aliases!(d) } : {}),
        ...(cfg.meta !== undefined ? { meta: (d: ExprType<StructType>) => cfg.meta!(d) } : {}),
    });
    return { column, rowType, data: expr, keyFn, register };
}

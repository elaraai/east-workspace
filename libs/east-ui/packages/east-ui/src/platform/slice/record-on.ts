/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A generated index's `on` (#1432): the row fields it is led by, nested in its
 * key beside e3's own parts — `{ on, node, at }`, `{ on, area }`,
 * `{ on, tile, key }`. A range bounds the key flattened, so a planner's ranges
 * name the leading values one by one; a search of the key's own fields names
 * `on` as one literal, which this prints.
 */
import {
    StructType, keyLeafAt, keyLeaves, parseFor, printFor, variant,
    type EastType, type ValueTypeOf,
} from "@elaraai/east";
import type { SeekQueryType } from "../../contracts/source.js";

/**
 * A generated index's leading values as one `.east` literal of its `on`: each
 * value — a field's `.east` literal, in the index's order — parsed at its
 * field's type, and the struct printed at `on`'s type, never text joined by
 * hand.
 */
export type RecordOnPrinter = (values: readonly string[]) => string;

/** Each generated index's `on` printer, by its name: what a planner names its leading values with. */
export type RecordOnPrinters = (index: string) => RecordOnPrinter;

/**
 * The `on` printer of a generated index, from its key's `on` type.
 *
 * @param on - The index key's `on`: a struct of the leading fields at their key types
 * @returns The printer
 */
export function recordOnPrinter(on: StructType): RecordOnPrinter {
    const names = Object.keys(on.fields);
    const parsers = names.map((name) => parseFor(on.fields[name] as EastType));
    const print = printFor(on);
    return (values) => {
        if (values.length !== names.length) {
            throw new Error(`A generated index led by ${names.length} field${names.length === 1 ? "" : "s"} names ${values.length} leading value${values.length === 1 ? "" : "s"}`);
        }
        const parsed: Record<string, unknown> = {};
        names.forEach((name, i) => {
            const result = parsers[i]!(values[i]!);
            if (!result.success) throw new Error(`'${name}' is not a value of its field: ${result.error}`);
            parsed[name] = result.value;
        });
        return print(parsed);
    };
}

/**
 * A generated index's `on` type, read off its key type: the struct its key
 * names `on`, or `undefined` for a plain index's key.
 *
 * @param keyType - The index's key type
 * @returns Its `on`, or `undefined`
 */
export function recordOnTypeOf(keyType: EastType | undefined): StructType | undefined {
    if (keyType?.type !== "Struct") return undefined;
    const on = (keyType as StructType).fields.on as EastType | undefined;
    return on?.type === "Struct" ? on as StructType : undefined;
}

/**
 * The `on` printers of a binding's generated indexes, from its index key types
 * (`IndexedSourceType`'s `IK`, a variant over the indexes), each made once.
 *
 * @param indexKeys - The binding's index key types, by index name
 * @returns The printers; refusing an index whose key holds no `on`
 */
export function recordOnPrinters(indexKeys: Readonly<Record<string, EastType>>): RecordOnPrinters {
    const made = new Map<string, RecordOnPrinter>();
    return (index) => {
        let printer = made.get(index);
        if (printer === undefined) {
            const on = recordOnTypeOf(indexKeys[index]);
            if (on === undefined) throw new Error(`'${index}' is no generated index: its key holds no on`);
            printer = recordOnPrinter(on);
            made.set(index, printer);
        }
        return printer;
    };
}

/** A key type walked when flattening a range query's bounds into {@link keyLeaves} order. */
type BoundNode =
    | { readonly struct: false }
    | {
        readonly struct: true;
        readonly parse: ReturnType<typeof parseFor>;
        readonly leaves: readonly { readonly path: readonly string[]; readonly print: ReturnType<typeof printFor> }[];
        readonly fields: readonly BoundNode[];
    };

function boundNode(type: EastType): BoundNode {
    if (type.type !== "Struct") return { struct: false };
    const leaves = keyLeaves(type).map((leaf) => ({ path: leaf.path, print: printFor(leaf.type) }));
    const fields = Object.values(type.fields as Record<string, EastType>).map(boundNode);
    return { struct: true, parse: parseFor(type), leaves, fields };
}

function flattenAt(node: BoundNode, bound: readonly string[], pos: number, out: string[]): number {
    if (pos >= bound.length) return pos;
    if (!node.struct) {
        out.push(bound[pos]!);
        return pos + 1;
    }
    // An empty struct (such as a generated index's `on: Struct({})`) has zero leaves and emits no literal in a
    // planner's prefix; consume only an explicit `()` literal if one was passed.
    if (node.fields.length === 0) return bound[pos]!.trim() === "()" ? pos + 1 : pos;
    const literal = bound[pos]!;
    if (literal.trimStart().startsWith("(")) {
        const parsed = node.parse(literal);
        if (parsed.success) {
            for (const leaf of node.leaves) out.push(leaf.print(keyLeafAt(parsed.value, leaf.path)));
            return pos + 1;
        }
    }
    let next = pos;
    for (const field of node.fields) {
        if (next >= bound.length) break;
        next = flattenAt(field, bound, next, out);
    }
    return next;
}

/**
 * Flatten a range bound's `.east` literals into the leaf literals of `keyType`
 * (`keyLeaves`, #1616, #1979). Planners name each leading field or series key
 * as a single `.east` literal; when that field is itself a `Struct`, e3's
 * range search expects its leaves flattened in declaration order. Non-struct
 * literals and already-flattened bounds pass through unchanged.
 *
 * @param keyType - The collection's key type (`{ ik, k }` for a secondary index, or the primary key type)
 * @returns A flattener for one range bound (`from` or `to`)
 */
export function recordRangeFlattener(keyType: EastType): (bound: readonly string[]) => string[] {
    let node: BoundNode | undefined;
    return (bound) => {
        if (bound.length === 0 || !bound.some((literal) => literal.trimStart().startsWith("("))) return [...bound];
        node ??= boundNode(keyType);
        const out: string[] = [];
        let next = flattenAt(node, bound, 0, out);
        while (next < bound.length) out.push(bound[next++]!);
        return out;
    };
}

/**
 * Normalize a binding's range queries by flattening any `Struct`-typed field
 * literal in `from` or `to` into its leaf literals (`keyLeaves`, #1979), so
 * series, summary, totals, interval, area and plain-index range searches work
 * identically for struct keys and struct leading fields.
 *
 * @param indexKeys - The binding's index key types, by index name (`IndexedSourceType`'s `IK`)
 * @param primaryKey - The record's primary key type
 * @returns A normalizer applied before forwarding a query to the binding
 */
export function recordRangeNormalizer(
    indexKeys: Readonly<Record<string, EastType>>,
    primaryKey: EastType,
): (index: string, query: ValueTypeOf<SeekQueryType>) => ValueTypeOf<SeekQueryType> {
    const made = new Map<string, (bound: readonly string[]) => string[]>();
    const flattenerOf = (index: string): ((bound: readonly string[]) => string[]) | undefined => {
        const cached = made.get(index);
        if (cached !== undefined) return cached;
        const keyType = index === "primary"
            ? primaryKey
            : indexKeys[index] === undefined ? undefined : StructType({ ik: indexKeys[index]!, k: primaryKey });
        if (keyType === undefined) return undefined;
        const fn = recordRangeFlattener(keyType);
        made.set(index, fn);
        return fn;
    };
    return (index, query) => {
        if (query.type !== "range") return query;
        const { from, to } = query.value;
        if (!from.some((literal) => literal.trimStart().startsWith("("))
            && !to.some((literal) => literal.trimStart().startsWith("("))) {
            return query;
        }
        const flatten = flattenerOf(index);
        if (flatten === undefined) return query;
        return variant("range", { from: flatten(from), to: flatten(to) });
    };
}

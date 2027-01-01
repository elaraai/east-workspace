/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pairs of functions whose programs are one but for the names in them, or
 * differ in one thing (#2165): the corpus asks a patch of each pair, so every
 * runtime compares the very same two ("Patch - Functions" in `patch.spec.ts`).
 *
 * The builders give every variable a name of its own, so a pair whose names
 * meet is a built program with names changed, and the pairs are kept as bytes.
 */

import {
  ArrayType, AsyncFunctionType, BooleanType, DictType, East, EastIR, FunctionType, IntegerType, NullType, OptionType,
  SetType, StringType, StructType, VariantType, encodeBeast2For, isVariant, some, toEastTypeValue, variant, walkIR,
  type BlockBuilder, type EastType, type ExprType, type FunctionIR, type IR, type ValueTypeOf,
} from "../src/index.js";

const Rule = FunctionType([IntegerType], IntegerType);
const Later = AsyncFunctionType([IntegerType], IntegerType);
const Program = VariantType({ rule: Rule, later: Later });

/** The pairs: what tells the two apart, if anything does, and whether they are one program. */
export const ProgramPairsType = ArrayType(StructType({ what: StringType, one: Program, other: Program, same: BooleanType }));

type Pair = ValueTypeOf<typeof ProgramPairsType>[number];
type Int = ExprType<IntegerType>;
type Block = BlockBuilder<IntegerType>;

/** A part of a program with each node in it, the inner ones first, what `f` gives for it. */
function rewritten(part: unknown, f: (node: IR) => IR): unknown {
  if (Array.isArray(part)) return part.map((item) => rewritten(item, f));
  if (part === null || typeof part !== "object") return part;
  if (isVariant(part)) return f((part.type === "Value" ? part : variant(part.type, rewritten(part.value, f))) as IR);
  return Object.fromEntries(Object.entries(part).map(([key, held]) => [key, key === "type" || key === "type_parameters" ? held : rewritten(held, f)]));
}

/** The program with its variables and loops named what `name` gives for each. */
function renamed(ir: IR, name: (was: string) => string): IR {
  return rewritten(ir, (node) => {
    if (node.type === "Variable") return variant("Variable", { ...node.value, name: name(node.value.name) });
    return "label" in node.value ? variant(node.type, { ...node.value, label: { ...node.value.label, name: name(node.value.label.name) } }) as IR : node;
  }) as IR;
}

/** The program with one of its names, which it must hold, changed to another. */
function naming(ir: IR, was: string, to: string): IR {
  let found = false;
  const out = renamed(ir, (name) => {
    if (name !== was) return name;
    found = true;
    return to;
  });
  if (!found) throw new Error(`the program names nothing ${was}`);
  return out;
}

/** The programs that each differ from this one by one of its numbers. */
function raised(ir: IR): IR[] {
  const raise = (place: number): { readonly ir: IR; readonly numbers: number } => {
    let numbers = 0;
    const out = rewritten(ir, (node) => node.type === "Value" && node.value.value.type === "Integer" && numbers++ === place
      ? variant("Value", { ...node.value, value: variant("Integer", node.value.value.value + 1n) }) : node) as IR;
    return { ir: out, numbers };
  };
  return Array.from({ length: raise(-1).numbers }, (_, place) => raise(place).ir);
}

interface Node {
  /** The names that the node declares for itself. */
  readonly declares: readonly string[];
  /** Writes the node, with a number in each part of it, and `read` where none of its names is in scope. */
  readonly write: ($: Block, outside: { readonly x: Int; readonly total: Int; readonly read: Int }) => void;
}

/** Each node that declares a name, and two that hold a `let` which stands in no block. */
const NODES: Readonly<Record<string, Node>> = {
  "a let": {
    declares: ["held"],
    write: ($, { x, total }) => {
      $.if(x.greater(11n), ($) => {
        const held = $.let(x.add(12n));
        $.assign(total, held.add(13n));
      });
    },
  },
  "a function": {
    declares: ["y"],
    write: ($, { total }) => {
      const made = $.const(East.function([IntegerType], IntegerType, (_$, y) => y.add(21n)));
      $.assign(total, made(22n));
    },
  },
  "an async function": {
    declares: ["y"],
    write: ($) => { const _made = $.const(East.asyncFunction([IntegerType], IntegerType, (_$, y) => y.add(31n))); },
  },
  "a try": {
    declares: ["message", "stack"],
    write: ($, { x, total, read }) => {
      $.try(($) => { $.assign(total, x.divide(41n)); })
        .catch(($, message, stack) => { $.assign(total, message.length().add(stack.size()).add(42n)); })
        .finally(($) => { $.assign(total, read.add(43n)); });
    },
  },
  "a try that is one let": {
    declares: ["_held"],
    write: ($, { x, total, read }) => {
      $.try(($) => { const _held = $.let(x.divide(51n)); })
        .catch(($) => { $.assign(total, read.add(52n)); });
    },
  },
  "a branch that is one let": {
    declares: ["_held"],
    write: ($, { x, total, read }) => {
      $.if(x.greater(61n), ($) => { const _held = $.let(x.add(62n)); })
        .else(($) => { $.assign(total, read.add(63n)); });
    },
  },
  "a while": {
    declares: [],
    write: ($, { total }) => {
      $.while(total.less(71n), ($, label) => {
        $.assign(total, total.add(72n));
        $.if(total.greater(73n), ($) => { $.break(label); });
      });
    },
  },
  "a loop over a list": {
    declares: ["item", "at"],
    write: ($, { total }) => {
      $.for(East.Array.range(81n, 82n), ($, item, at, label) => {
        $.if(item.greater(at), ($) => { $.continue(label); });
        $.assign(total, total.add(83n));
      });
    },
  },
  "a loop over a set": {
    declares: ["key"],
    write: ($, { total }) => {
      $.for(East.value(new Set([91n]), SetType(IntegerType)), ($, key, label) => {
        $.if(key.greater(92n), ($) => { $.break(label); });
        $.assign(total, total.add(93n));
      });
    },
  },
  "a loop over a dict": {
    declares: ["held", "key"],
    write: ($, { total }) => {
      $.for(East.value(new Map([[101n, 102n]]), DictType(IntegerType, IntegerType)), ($, held, key, label) => {
        $.if(key.greater(held), ($) => { $.continue(label); });
        $.assign(total, total.add(103n));
      });
    },
  },
  "a match": {
    declares: ["held"],
    write: ($, { x, total, read }) => {
      $.match(East.value(some(x.add(111n)), OptionType(IntegerType)), {
        none: ($) => { $.assign(total, read.add(112n)); },
        some: ($, held) => { $.assign(total, held.add(113n)); },
      });
    },
  },
};

/** A program that holds a node, and reads the first or the second of two variables beside and after it. */
const around = ({ write }: Node, which: "first" | "second"): IR => East.function([IntegerType], IntegerType, ($, x) => {
  const first = $.let(1n);
  const second = $.let(2n);
  const total = $.let(0n);
  const read = { first, second }[which];
  write($, { x, total, read });
  return total.add(read);
}).toIR().ir;

const rule = (body: ($: Block, x: Int) => Int): IR => East.function([IntegerType], IntegerType, body).toIR().ir;

/** A program that holds an empty list of this type and never reads it. */
const beside = (type: EastType): IR => rule((_$, x) => East.value({ list: [], x }, StructType({ list: ArrayType(type), x: IntegerType })).x);

/** A program that gives the type to a platform function that takes no value of it. */
const marking = (type: EastType): IR => rule(($, x) => { $(East.genericPlatform("mark", ["T"], [], NullType, { optional: true })([type])); return x; });

/** A program of three loops, one in another, that leaves the innermost, then one of the other two. */
const leaving = (which: "outer" | "inner"): IR => rule(($, x) => {
  $.for(East.Array.range(0n, x), ($, _a, _i, outer) => {
    $.for(East.Array.range(0n, x), ($, _b, _j, inner) => {
      $.for(East.Array.range(0n, x), ($, _c, _k, last) => { $.break(last); });
      $.break({ outer, inner }[which]);
    });
  });
  return x;
});

/** A program of a loop whose body ends the loop, or its turn. */
const ending = (how: "break" | "continue"): IR => rule(($, x) => {
  $.for(East.Array.range(0n, x), ($, _item, _at, label) => { $[how](label); });
  return x;
});

/** The labels of a program's loops, the outermost first. */
function labels(ir: IR): string[] {
  const out: string[] = [];
  walkIR(ir, (node) => { if (node.type === "ForArray") out.push(node.value.label.name); });
  return out;
}

/** The function that a program gives for a number: one that captured it, or `extra` too, which it never reads. */
function making(output: typeof Rule | typeof Later, extra?: EastType): IR {
  const ir = East.function([IntegerType], output, ($, n) => {
    const _extra = $.const([], ArrayType(extra ?? NullType));
    return output.type === "Function" ? East.function([IntegerType], IntegerType, (_$, x) => x.add(n)) : East.asyncFunction([IntegerType], IntegerType, (_$, x) => x.add(n));
  }).toIR().ir;
  if (extra === undefined) return ir;
  const held = variant("Variable", { type: toEastTypeValue(ArrayType(extra)), loc_id: 0n, name: "_extra", mutable: false, captured: true });
  return rewritten(ir, (node) => node.type === "Function" && node.value.captures.length > 0
    ? variant("Function", { ...node.value, captures: [...node.value.captures, held] }) : node) as IR;
}

function pairs(): Pair[] {
  const out: Pair[] = [];
  const add = (what: string, one: IR, other: IR, same: boolean) => {
    const made = (ir: IR) => variant("rule", new EastIR<[bigint], bigint>(ir as FunctionIR).compile([]) as ValueTypeOf<typeof Rule>);
    out.push({ what, one: made(one), other: made(other), same });
  };
  /** The same of the functions that two programs give. */
  const addMade = (what: string, one: IR, other: IR, same: boolean, tag: "rule" | "later" = "rule") => {
    const made = (ir: IR) => variant(tag, new EastIR<[bigint], never>(ir as FunctionIR).compile([])(5n));
    out.push({ what, one: made(one), other: made(other), same });
  };
  const again = (ir: IR) => renamed(ir, (name) => `${name}_2`);

  // The numbers outside the node come first, and are the same whichever node it is: asked once
  const empty = around({ declares: [], write: () => {} }, "first");
  const outside = raised(empty);
  outside.forEach((other, i) => { add(`the number ${i} outside a node another`, empty, other, false); });
  for (const [what, node] of Object.entries(NODES)) {
    const first = around(node, "first");
    const second = around(node, "second");
    add(`${what}, every name another`, first, again(first), true);
    raised(first).slice(outside.length).forEach((other, i) => { add(`${what}, its number ${i} another`, first, other, false); });
    add(`${what}, another variable read outside it`, first, second, false);
    for (const name of node.declares) {
      add(`${what}, its ${name} named as the variable read outside it`, first, naming(first, name, "first"), true);
      add(`${what}, its ${name} named as each of the two read outside it`, naming(first, name, "first"), naming(second, name, "second"), false);
    }
  }

  const [held, loop] = [around(NODES["a let"]!, "first"), around(NODES["a loop over a list"]!, "first")];
  add("a let, named as the variable that its value reads", held, naming(held, "held", "x"), true);
  add("a let, named as the variable assigned to where it is in scope", held, naming(held, "held", "total"), false);
  add("a loop, named as a variable of its own", loop, naming(loop, labels(loop)[0]!, "item"), true);

  add("a variable that can be assigned to", rule(($, x) => { const _y = $.let(x); return x; }), rule(($, x) => { const _y = $.const(x); return x; }), false);
  add("the type of a node", beside(IntegerType), beside(StringType), false);
  add("a field more in a type", beside(StructType({ a: IntegerType })), beside(StructType({ a: IntegerType, b: IntegerType })), false);
  add("a type parameter", marking(IntegerType), marking(StringType), false);
  add("an item more in a list", rule((_$, x) => East.value([x], ArrayType(IntegerType)).size()), rule((_$, x) => East.value([x, x], ArrayType(IntegerType)).size()), false);

  add("the operation", rule((_$, x) => x.add(x)), rule((_$, x) => x.subtract(x)), false);
  add("the kind of a node", ending("break"), ending("continue"), false);

  const cases = rule((_$, x) => East.value(variant("a", x), VariantType({ a: IntegerType, b: IntegerType })).match({ a: (_$, n) => n.add(1n), b: (_$, n) => n.add(2n) }));
  add("the tags of two cases, exchanged", cases, rewritten(cases, (node) => node.type !== "Match" ? node
    : variant("Match", { ...node.value, cases: node.value.cases.map((each) => ({ ...each, case: each.case === "a" ? "b" : "a" })) })) as IR, false);

  const [outer, inner] = [leaving("outer"), leaving("inner")];
  const [o, i, last] = labels(outer) as [string, string, string];
  add("which of two loops is left", outer, inner, false);
  add("a loop that ended, named as the one left after it", outer, naming(outer, last, o), true);
  add("a loop that ended, named as each of the two left after it", naming(outer, last, o), naming(inner, last, i), false);

  addMade("what a function captured, named another", making(Rule), again(making(Rule)), true);
  addMade("what an async function captured, named another", making(Later), again(making(Later)), true, "later");
  addMade("a variable more that a function captured and never reads", making(Rule), making(Rule, NullType), false);
  addMade("the type of what a function captured and never reads", making(Rule, IntegerType), making(Rule, StringType), false);
  return out;
}

/** The pairs, as beast2 bytes. */
export const PROGRAM_PAIRS: Uint8Array = encodeBeast2For(ProgramPairsType)(pairs());

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, test as hostTest } from "node:test";
import assert from "node:assert/strict";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import {
    ArrayType, AsyncFunctionType, DictType, East, Expr, FunctionType, IntegerType, NullType, OptionType, PatchType, SortedMap, StringType, StructType, VariantType,
    UNIT_LOST_EXIT_CODE, compareFor, constValueOf, decodeBeast2For, diffFor, encodeBeast2For, equalFor, fromEastTypeValue, isTypeEqual, none, printFor, some, unitExitCode, variant, walkIR,
    type BlockBuilder, type EastType, type ExprType, type IR, type ValueTypeOf,
} from "@elaraai/east";
import { Editing, Reactive, Stat, Button, UIComponentType } from "@elaraai/east-ui/internal";
import {
    FuncDraftType, Record, RecordOutcomeType, RecordSaveTypeFor, RecordSourceTagsType, RecordToDraftResultType, Data, deriveManifest, deriveUiAccess, ui, type RecordSourceTags,
} from "@elaraai/e3-ui";
import { NotSavedType, RecordCommitInfoType } from "@elaraai/e3-types";
import e3 from "@elaraai/e3";
import { refusingPlatform } from "../../refusing-platform.js";
import * as ex from "./record.examples.js";
import * as draftEx from "./record-draft.examples.js";

// `Record.bind(record, names?)` takes the state type from the record def
// and each mutation's name + arg types from its def, so the tests declare the
// package-side record + mutations once and bind them everywhere.
const counter = e3.record("counter", IntegerType, {
    initial: 0n,
    mutations: (mutation) => ({
        increment: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, ($, state, by) => state.add(by))),
        reset: mutation.reduce(East.function([IntegerType], IntegerType, (_$, _state) => 0n)),
    }),
});

describeEast("Record", (test) => {
    Assert.examples(test, {
        recordBindMutate: ex.recordBindMutate,
        recordBindStatus: ex.recordBindStatus,
        recordBindHistory: ex.recordBindHistory,
        recordSheetApply: ex.recordSheetApply,
        recordBindDraft: ex.recordBindDraft,
    });

    test("Record.bind exposes read + a typed mutate closure inside Reactive.Root", $ => {
        const root = $.let(Reactive.Root(East.function([], UIComponentType, $ => {
            const r = $.let(Record.bind(counter, ["increment"]));
            const bump = $.const(East.function([], NullType, $ => {
                $(r.mutate.increment(1n));
            }));
            return Button.Root("Increment", { onClick: bump });
        })));
        $(Assert.equal(root.unwrap().getTag(), "ReactiveComponent"));
    });

    test("Record.bind exposes read/status/history + mutate.{pending,status,error,cancel}", $ => {
        const root = $.let(Reactive.Root(East.function([], UIComponentType, $ => {
            const r = $.let(Record.bind(counter));
            const _value = $.let(r.read());
            const _status = $.let(r.status());
            const _history = $.let(r.history());
            const _pending = $.let(r.mutate.pending());
            const _mstatus = $.let(r.mutate.status());
            const _error = $.let(r.mutate.error());
            const _cancel = $.const(r.mutate.cancel);
            return Stat.Root({ label: "Counter", value: East.print(_value) });
        })));
        $(Assert.equal(root.unwrap().getTag(), "ReactiveComponent"));
    });

    test("binding descriptor carries the record name + mutation names", $ => {
        const root = $.let(Reactive.Root(East.function([], UIComponentType, $ => {
            const r = $.let(Record.bind(counter));
            $(Assert.equal(r.binding.name, "counter"));
            return Stat.Root({ label: "Name", value: r.binding.name });
        })));
        $(Assert.equal(root.unwrap().getTag(), "ReactiveComponent"));
    });
}, { platformFns: TestImpl });

describe("Record.bind's mutations", () => {
    /** The mutations a handle exposes on `mutate`, by name, from its East type. */
    const mutated = (handle: unknown): string[] => Object.keys(((Expr.type(handle as Expr) as StructType).fields.mutate as StructType).fields)
        .filter((name) => !["pending", "status", "error", "cancel"].includes(name));

    hostTest("binds every mutation the record declares, those named, or none", () => {
        assert.deepEqual(mutated(Record.bind(counter)), ["increment", "reset"]);
        assert.deepEqual(mutated(Record.bind(counter, ["reset"])), ["reset"]);
        assert.deepEqual(mutated(Record.bind(counter, [])), []);
    });
});

/** `draft.<name>`'s type checks (#1620): never called — `tsc` checks what each line says. */
function draftTypeChecks($: BlockBuilder<NullType>): void {
    const tally = $.let(Record.bind(counter));
    const board = $.let(Record.bind(ex.jobs));
    // What fits: the arguments `mutate.<name>` takes, and one type whatever the record.
    const bumped: ExprType<FuncDraftType> = tally.draft.increment(1n);
    const cleared: ExprType<FuncDraftType> = tally.draft.reset();
    const moved: ExprType<FuncDraftType> = board.draft.patch(East.diff(board.read(), board.read()));
    $.const([bumped, cleared, moved], ArrayType(FuncDraftType));
    // @ts-expect-error — `increment` takes an Integer, as `mutate.increment` does
    tally.draft.increment("one");
    // @ts-expect-error — and one of them
    tally.draft.increment();
    // @ts-expect-error — `rename` is no mutation of the counter
    tally.draft.rename("tally");
    // @ts-expect-error — a handle bound with `reset` alone has no draft of `increment`
    $.let(Record.bind(counter, ["reset"])).draft.increment(1n);
}

// `draft.<name>` (#1620): a mutation's call as a draft — what `mutate.<name>` takes, not committed. What the record
// runtime does with one runs in e3-ui-components' record-runtime spec, on e3.
describe("Record.bind's drafts", () => {
    /** A handle's `mutate` and `draft` doors, by mutation, from its East type. */
    const doors = (handle: unknown) => {
        const fields = (Expr.type(handle as Expr) as StructType).fields;
        return { mutate: (fields.mutate as StructType).fields as { [name: string]: FunctionType }, draft: (fields.draft as StructType).fields as { [name: string]: EastType } };
    };

    hostTest("a draft of each mutation the handle binds, of the arguments `mutate.<name>` takes, each answering the one draft type", () => {
        assert.equal(typeof draftTypeChecks, "function");
        for (const handle of [Record.bind(counter), Record.bind(counter, ["reset"]), Record.bind(counter, []), Record.bind(ex.jobs)]) {
            const { mutate, draft } = doors(handle);
            assert.deepEqual(Object.keys(draft), Object.keys(mutate).filter((name) => !["pending", "status", "error", "cancel"].includes(name)));
            for (const [name, door] of Object.entries(draft)) {
                assert.ok(isTypeEqual(door, FunctionType(mutate[name]!.inputs, FuncDraftType)), `draft.${name} takes what mutate.${name} takes`);
            }
        }
    });

    hostTest("a draft names its record and its mutation and holds each argument as a commit sends it; drafts of two records are one list, and nothing of either record is read or written", () => {
        const Jobs = ex.jobs.type;
        const cut = new SortedMap([["a", { task: "Cut", qty: 2n }]], compareFor(StringType));
        // Compiled against a platform whose every read, write and call refuses: making a draft reaches none of them.
        const drafts = East.compile(East.function([], ArrayType(FuncDraftType), ($) => {
            const tally = $.let(Record.bind(counter));
            const board = $.let(Record.bind(ex.jobs));
            const before = $.const(new Map(), Jobs);
            const after = $.const(cut, Jobs);
            return [tally.draft.increment(3n), tally.draft.reset(), board.draft.patch(East.diff(before, after))];
        }), refusingPlatform)();
        const [bumped, cleared, added] = drafts;
        assert.ok(equalFor(FuncDraftType)(bumped!, { record: "counter", mutation: "increment", args: [encodeBeast2For(IntegerType)(3n)] }));
        assert.ok(equalFor(FuncDraftType)(cleared!, { record: "counter", mutation: "reset", args: [] }), "a mutation of no arguments holds none");
        assert.deepEqual([added!.record, added!.mutation, added!.args.length], ["jobs", "patch", 1]);
        assert.ok(equalFor(PatchType(Jobs))(decodeBeast2For(PatchType(Jobs))(added!.args[0]!), diffFor(Jobs)(new Map(), cut)), "the patch, at the patch door's type");
    });
});

describeEast("Record — bind validation", (_test) => {
    _test("refuses a mutation the record does not declare, naming those it does", _ => {
        // @ts-expect-error 'wrong' is not one of the counter's mutations
        assert.throws(() => Record.bind(counter, ["wrong"]), /^Error: Record\.bind: record 'counter' declares no mutation 'wrong' — it declares 'increment', 'reset'$/);
    });
}, { platformFns: TestImpl });

// A page whose cells a layout edits inside its one entry: what `Record.onApply` and `Record.toDraft` take in their
// form over a collection inside one entry.
const Cell = StructType({ key: StringType, span: IntegerType });
const Page = StructType({ title: StringType, cells: ArrayType(Cell) });
const pages = e3.record("pages", DictType(StringType, Page), {
    initial: new Map(),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

/** The type of what `build` returns, from inside a bound handle's block. */
function typeOf(build: ($: BlockBuilder<NullType>) => Expr): EastType {
    let type: EastType | undefined;
    East.function([], NullType, $ => { type = Expr.type(build($)) as EastType; });
    return type!;
}

/** A Save with its draft form over a batch, as its two fields: the Save, and the same batch as a draft. */
function isSaveOver(type: EastType, batch: EastType): boolean {
    return isTypeEqual(type, RecordSaveTypeFor(batch))
        && isTypeEqual(type, StructType({
            apply: AsyncFunctionType([batch], Editing.Types.ApplyResult),
            toDraft: FunctionType([batch], RecordToDraftResultType),
        }));
}

/**
 * The jobs' record as a handle typed by hand: its read, its history and its commit door, and no draft door — what a
 * function that takes a record's handle as a parameter may declare, as the Studio's pages do.
 */
const JobsCommitHandle = StructType({
    read: FunctionType([], ex.jobs.type),
    history: FunctionType([], OptionType(ArrayType(RecordCommitInfoType))),
    commit: StructType({ patch: AsyncFunctionType([StringType, PatchType(ex.jobs.type)], RecordOutcomeType) }),
});

/** The type of what `build` returns over a handle of `handleType`, a function's parameter. */
function typeOver<H extends EastType>(handleType: H, build: (handle: ExprType<H>) => unknown): EastType {
    let type: EastType | undefined;
    East.function([handleType], NullType, (_$, handle) => { type = Expr.type(build(handle as ExprType<H>) as Expr) as EastType; });
    return type!;
}

/** Each function a program makes as a value: one called where it is made is never a value, so never written. */
function functionValues(ir: IR): Extract<IR, { type: "Function" | "AsyncFunction" }>[] {
    const found: Extract<IR, { type: "Function" | "AsyncFunction" }>[] = [];
    walkIR(ir, (node, { parent }) => {
        if (node.type !== "Function" && node.type !== "AsyncFunction") return;
        if (parent !== null && (parent.type === "Call" || parent.type === "CallAsync") && Object.is(parent.value.function, node)) return;
        found.push(node);
    });
    return found;
}

/** How many times a program writes out a String literal. */
function literals(ir: IR, text: string): number {
    let count = 0;
    walkIR(ir, (node) => {
        if (node.type === "Value" && node.value.value.type === "String" && node.value.value.value === text) count++;
    });
    return count;
}

// `Record.onApply` (#988): the Save each collection takes, built from the handle alone, and with it the draft form of
// that Save (#1620). Its behaviour over a record runs in e3-ui-components' record-apply spec, against the runtime.
describeEast("Record.onApply", (test) => {
    test("over the record's own entries it answers the Save with its draft form over a Sheet's batch, or with keyed a Plan's", _ => {
        const sheet = typeOf($ => {
            const record = $.let(Record.bind(ex.jobs));
            return Record.onApply(record);
        });
        assert.ok(isSaveOver(sheet, Editing.Types.ChangeSet(ex.JobType)));
        const plan = typeOf($ => {
            const record = $.let(Record.bind(ex.jobs));
            return Record.onApply(record, { keyed: true });
        });
        assert.ok(isSaveOver(plan, Editing.Types.ChangeSet(ex.JobType, StringType)));
    });

    test("over a collection inside one entry the Save and its draft form take that collection's batch", _ => {
        const inside = typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.onApply(record, {
                entry: "home",
                get: East.function([Page], ArrayType(Cell), (_$, page) => page.cells),
                set: East.function([Page, ArrayType(Cell)], Page, (_$, page, cells) => ({ title: page.title, cells })),
                idField: "key",
            });
        });
        assert.ok(isSaveOver(inside, Editing.Types.ChangeSet(Cell)));
    });

    test("a copy bound in a block is the Save with its draft form still: its type holds both", _ => {
        const copy = typeOf($ => {
            const record = $.let(Record.bind(ex.jobs));
            return $.const(Record.onApply(record, { keyed: true }));
        });
        assert.ok(isSaveOver(copy, Editing.Types.ChangeSet(ex.JobType, StringType)));
    });

    test("over a handle that makes no drafts, typed by hand with its read, its history and its commit, it answers the Save alone; one that holds drafts and none of the patch mutation is refused", _ => {
        const alone = typeOver(JobsCommitHandle, (handle) => Record.onApply(handle, { keyed: true }));
        assert.ok(isTypeEqual(alone, AsyncFunctionType([Editing.Types.ChangeSet(ex.JobType, StringType)], Editing.Types.ApplyResult)));
        const Drafting = StructType({ ...JobsCommitHandle.fields, draft: StructType({}) });
        assert.throws(() => typeOver(Drafting, (handle) => Record.onApply(handle as never, { keyed: true })),
            /Record\.onApply: "patch" is not bound as this record's patch door/);
    });

    test("the Save and its draft form call one plan of the write, written out once, and hold what they call: no function the program makes holds the handle", _ => {
        const refusal = "Rows inside a record entry are checked against the rows the edit began from — a snapshot, never a revision";
        const options = {
            entry: "home",
            get: East.function([Page], ArrayType(Cell), (_$: unknown, page: ExprType<typeof Page>) => page.cells),
            set: East.function([Page, ArrayType(Cell)], Page, (_$: unknown, page: ExprType<typeof Page>, cells: ExprType<ArrayType<typeof Cell>>) => ({ title: page.title, cells })),
            idField: "key",
        };
        let handleType: EastType | undefined;
        const program = East.function([], NullType, ($) => {
            const record = $.let(Record.bind(pages));
            handleType = Expr.type(record as unknown as Expr) as EastType;
            $.const(Record.onApply(record, options));
        }).toIR().ir;
        assert.equal(literals(program, refusal), 1, "the plan's refusal is written once, for the Save and its draft form");
        const made = functionValues(program);
        assert.ok(made.length >= 3, "the plan, the Save and its draft form");
        const holding = made.flatMap((fn) => fn.value.captures.filter((capture) => isTypeEqual(fromEastTypeValue(capture.value.type), handleType!)));
        assert.deepEqual(holding.map((capture) => capture.value.name), []);
        // The Save alone and the draft form alone hold no handle either.
        const alone = East.function([], NullType, ($) => {
            const record = $.let(Record.bind(pages));
            $.const(Record.toDraft(record, options));
        }).toIR().ir;
        assert.equal(literals(alone, refusal), 1);
        assert.deepEqual(functionValues(alone).flatMap((fn) => fn.value.captures.filter((capture) => isTypeEqual(fromEastTypeValue(capture.value.type), handleType!))), []);
    });

    test("refuses a record that is not keyed, a handle bound without the patch door, and a get that does not fit", _ => {
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(counter, ["increment"]));
            return Record.onApply(record as never);
        }), /the record must be a Dict — this one holds \.Integer/);
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(ex.jobs, []));
            return Record.onApply(record);
        }), /"patch" is not bound as this record's patch door/);
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(ex.jobs));
            return Record.onApply(record, { mutation: "save" });
        }), /"save" is not bound as this record's patch door — bind the record with save: mutation.patch\(\) among the mutations it declares/);
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.onApply(record, {
                entry: "home",
                get: East.function([Page], StringType, (_$, page) => page.title) as never,
                set: East.function([Page, ArrayType(Cell)], Page, (_$, page, cells) => ({ title: page.title, cells })),
                idField: "key",
            });
        }), /`get` must be an East function from the record's entry to an Array of rows — row structs, or entries of groups and loose rows/);
    });

    test("inside one entry the rows may be entries of groups and loose rows — a Sheet's — each arm carrying the id", _ => {
        const Line = StructType({ id: StringType, task: StringType });
        const Group = StructType({ id: StringType, name: StringType, lines: ArrayType(Line) });
        const Entry = Editing.Types.Entry(Group, "lines");
        const Plan = StructType({ entries: ArrayType(Entry) });
        const plans = e3.record("loose_plans", DictType(StringType, Plan), {
            initial: new Map(),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
        });
        const inside = typeOf($ => {
            const record = $.let(Record.bind(plans));
            return Record.onApply(record, {
                entry: "week",
                get: East.function([Plan], ArrayType(Entry), (_$, plan) => plan.entries),
                set: East.function([Plan, ArrayType(Entry)], Plan, (_$, _plan, entries) => ({ entries })),
                idField: "id",
            });
        });
        assert.ok(isSaveOver(inside, Editing.Types.ChangeSet(Entry)));
        // An arm that is not a struct is no row; an arm without the id names no entry.
        const Odd = VariantType({ group: Group, note: StringType });
        const Oddly = StructType({ entries: ArrayType(Odd) });
        const odd = e3.record("odd_plans", DictType(StringType, Oddly), {
            initial: new Map(),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
        });
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(odd));
            return Record.onApply(record, {
                entry: "week",
                get: East.function([Oddly], ArrayType(Odd), (_$, plan) => plan.entries),
                set: East.function([Oddly, ArrayType(Odd)], Oddly, (_$, _plan, entries) => ({ entries })),
                idField: "id",
            });
        }), /an Array of rows — row structs, or entries of groups and loose rows/);
        const Unnamed = VariantType({ group: Group, row: StructType({ task: StringType }) });
        const Unnamedly = StructType({ entries: ArrayType(Unnamed) });
        const unnamed = e3.record("unnamed_plans", DictType(StringType, Unnamedly), {
            initial: new Map(),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
        });
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(unnamed));
            return Record.onApply(record, {
                entry: "week",
                get: East.function([Unnamedly], ArrayType(Unnamed), (_$, plan) => plan.entries),
                set: East.function([Unnamedly, ArrayType(Unnamed)], Unnamedly, (_$, _plan, entries) => ({ entries })),
                idField: "id",
            });
        }), /"id" must be a String field on every entry/);
    });

    test("the Sheet over a record binds the record and pages it — no new platform bind", _ => {
        const manifest = deriveManifest(ex.recordSheetApply.fn as never);
        assert.deepEqual(manifest.records, ["jobs"]);
    });
}, { platformFns: TestImpl });

// `current` (east-workspace#1892): the one-entry form over a record its surface reads a window at a time. The entry is
// the one the surface read by key, and the record's own read — which fails on e3 beside a paged read — is never made.
describe("Record.onApply over one entry read by key", () => {
    type PageValue = ValueTypeOf<typeof Page>;
    const Pages = pages.type;
    const CellBatch = Editing.Types.ChangeSet(Cell);
    const cellChange = diffFor(OptionType(Cell));
    const applyPages = (state: ValueTypeOf<typeof Pages>, patch: unknown) => East.compile(
        East.function([Pages, PatchType(Pages)], Pages, (_$, held, change) => East.applyPatch(held, change)), [])(state, patch as never);
    /** The pages' record as a handle typed by hand, as a function that takes one declares it. */
    const PagesCommitHandle = StructType({
        read: FunctionType([], Pages),
        history: FunctionType([], OptionType(ArrayType(RecordCommitInfoType))),
        commit: StructType({ patch: AsyncFunctionType([StringType, PatchType(Pages)], RecordOutcomeType) }),
    });
    const options = {
        entry: "home",
        get: East.function([Page], ArrayType(Cell), (_$, page) => page.cells),
        set: East.function([Page, ArrayType(Cell)], Page, (_$, page, cells) => ({ title: page.title, cells })),
        idField: "key",
    } as const;
    const saveAt = East.compileAsync(East.asyncFunction(
        [PagesCommitHandle, FunctionType([], OptionType(Page)), CellBatch], Editing.Types.ApplyResult,
        ($, handle, current, batch) => {
            const apply = $.const(Record.onApply(handle, { ...options, current }));
            return apply(batch);
        }), []);

    const HOME: PageValue = { title: "Home", cells: [{ key: "a", span: 6n }, { key: "b", span: 6n }] };
    /** The cell `a` taken from 6 to 8, over the cells as the edit began. */
    const WIDER: ValueTypeOf<typeof CellBatch> = {
        requestId: "wider", base: variant("snapshot", [...HOME.cells]), label: "Resize",
        changes: [{ id: "a", patch: cellChange(some(HOME.cells[0]!), some({ key: "a", span: 8n })), place: none }],
    };
    /** A bound record whose read of the whole record fails, as e3's does beside a paged read, and whose patch door keeps what it is sent. */
    const recordOf = () => {
        const commits: unknown[] = [];
        return {
            commits,
            handle: {
                read: (): never => { throw new Error("the record was read whole"); },
                history: () => none,
                commit: {
                    patch: async (_requestId: string, patch: unknown) => {
                        commits.push(patch);
                        return variant("committed", { commitHash: `c${commits.length}`, stateHash: `s${commits.length}` });
                    },
                },
            },
        };
    };

    hostTest("the Save and its draft form take the collection's batch as without it; a `current` that answers no Option of the record's entry is refused where the Save is built, in its own name", () => {
        const read = East.function([], OptionType(Page), (_$) => none);
        const inside = typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.onApply(record, { ...options, current: read });
        });
        assert.ok(isSaveOver(inside, CellBatch));
        const draft = typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.toDraft(record, { ...options, current: read });
        });
        assert.ok(isTypeEqual(draft, FunctionType([CellBatch], RecordToDraftResultType)));
        // A bare TS lambda coerces against the expected `() -> Option(entry)` type in both onApply and toDraft.
        const bareOnApply = typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.onApply(record, { ...options, current: (_$) => none });
        });
        assert.ok(isSaveOver(bareOnApply, CellBatch));
        const bareToDraft = typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.toDraft(record, { ...options, current: (_$) => none });
        });
        assert.ok(isTypeEqual(bareToDraft, FunctionType([CellBatch], RecordToDraftResultType)));
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.onApply(record, { ...options, current: East.function([], Page, (_$) => ({ title: "", cells: [] })) as never });
        }), /Record\.onApply: `current` must be an East function of no inputs answering the entry as it was last read by key — an Option of the record's entry, /);
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.toDraft(record, { ...options, current: East.function([StringType], OptionType(Page), (_$, _key) => none) as never });
        }), /Record\.toDraft: `current` must be an East function of no inputs answering the entry as it was last read by key/);
    });

    hostTest("the batch is checked against the entry its surface read by key and committed as one patch of that entry's rows — the record is never read whole", async () => {
        const record = recordOf();
        const applied = await saveAt(record.handle, () => some(HOME), WIDER);
        assert.equal(applied.type, "applied");
        assert.equal(record.commits.length, 1);
        // The patch reaches the entry's rows alone: among other entries they stand, and so does the entry's title.
        const held = new SortedMap<string, PageValue>([["about", { title: "About", cells: [] }], ["home", HOME]], compareFor(StringType));
        const after = applyPages(held, record.commits[0]);
        assert.ok(equalFor(Pages)(after, new SortedMap<string, PageValue>([
            ["about", { title: "About", cells: [] }],
            ["home", { title: "Home", cells: [{ key: "a", span: 8n }, { key: "b", span: 6n }] }],
        ], compareFor(StringType))));
    });

    hostTest("an entry read as another write left it is a conflict before any write; one that holds this edit's rows already — a retry — is applied with nothing written; one no longer held is said removed", async () => {
        const moved = recordOf();
        const elsewhere: PageValue = { title: "Home", cells: [{ key: "a", span: 4n }, { key: "b", span: 6n }] };
        const conflict = await saveAt(moved.handle, () => some(elsewhere), WIDER);
        if (conflict.type !== "conflict") assert.fail(`expected a conflict, got ${conflict.type}`);
        assert.deepEqual(conflict.value.map((issue) => issue.message), ["The entry changed since this edit began"]);
        assert.equal(moved.commits.length, 0);

        const retried = recordOf();
        const landed: PageValue = { title: "Home", cells: [{ key: "a", span: 8n }, { key: "b", span: 6n }] };
        assert.equal((await saveAt(retried.handle, () => some(landed), WIDER)).type, "applied");

        const gone = recordOf();
        const removed = await saveAt(gone.handle, () => none, WIDER);
        if (removed.type !== "conflict") assert.fail(`expected a conflict, got ${removed.type}`);
        assert.deepEqual(removed.value.map((issue) => issue.message), ["The entry was removed since this edit began"]);
        assert.equal(gone.commits.length, 0);
    });

    hostTest("a write the record refuses — another write landed between the read and the commit — is a conflict naming the entry, and the record is still not read", async () => {
        const lost = {
            read: (): never => { throw new Error("the record was read whole"); },
            history: () => none,
            commit: { patch: async (_requestId: string, _patch: unknown) => variant("conflict", { attempts: 1n, detail: none }) },
        };
        const refused = await saveAt(lost, () => some(HOME), WIDER);
        if (refused.type !== "conflict") assert.fail(`expected a conflict, got ${refused.type}`);
        assert.deepEqual(refused.value.map((issue) => issue.message), ["The entry changed since this edit began"]);
    });

    type Outcome = ValueTypeOf<typeof RecordOutcomeType>;
    type Result = ValueTypeOf<typeof Editing.Types.ApplyResult>;
    /** What the Save answers of a write that ended so. */
    const answerTo = (end: Outcome): Promise<Result> => saveAt({ ...recordOf().handle, commit: { patch: async (): Promise<Outcome> => end } }, () => some(HOME), WIDER);
    const assertAnswer = async (end: Outcome, expected: Result, what: string): Promise<void> => {
        const answer = await answerTo(end);
        assert.ok(equalFor(Editing.Types.ApplyResult)(answer, expected), `${what}: ${printFor(Editing.Types.ApplyResult)(answer)}`);
    };

    hostTest("a write that nobody refused is handed on as it ended: not in, for each reason there is, and not known", async () => {
        // East UI says for itself why a source did not take a Save: the reasons are e3's, each one, and one more in the source's own words
        assert.ok(isTypeEqual(Editing.Types.ApplyResult.cases.not_saved, VariantType({ ...NotSavedType.cases, other: StringType })));
        const ends: Outcome[] = [...Object.keys(NotSavedType.cases).map((why) => variant("not_saved", variant(why as "others_first", null))), variant("unknown", null)];
        for (const end of ends) await assertAnswer(end, end as Result, end.type);
    });

    hostTest("a write is refused for what it changes only where its program ended of itself, and failed: then it has to be changed first. Whatever else kept it out — no access, its deadline, a limit of the machine — says nothing of the change, which may be saved as it is", async () => {
        // The one exit that a runner gives a program that failed
        const own = BigInt(unitExitCode(variant("failed", { message: "a cell spans twelve at most", locations: [] })));
        await assertAnswer(variant("failed", { exitCode: own, stderr: "a cell spans twelve at most" }),
            variant("rejected", [{ entry: "", row: none, field: none, message: "The write failed: a cell spans twelve at most" }]), "its program's own end");
        // No exit code of its own, as a signal or e3's memory guard ends a runner, or none was there to start. 128 and the
        // signal's number, where a shell or a container's first process ran it. A result that could not be recorded
        for (const exitCode of [-1n, 137n, 134n, 143n, BigInt(UNIT_LOST_EXIT_CODE), 127n]) {
            await assertAnswer(variant("failed", { exitCode, stderr: "e3: runner killed by SIGKILL" }),
                variant("not_saved", variant("other", "The write failed: e3: runner killed by SIGKILL")), `exit code ${exitCode}`);
        }
        await assertAnswer(variant("invalid", { message: "You do not have access to this" }), variant("not_saved", variant("other", "You do not have access to this")), "no access");
        await assertAnswer(variant("timed_out", { ms: 60_000n, stderr: "" }), variant("not_saved", variant("other", "The write ran out of time after 60000 ms and wrote nothing")), "out of time");
    });

    hostTest("a row's function is checked as its other fields are (#2165): another is a change, one another write changed is a conflict, and one the entry holds already is no change", () => {
        const Rule = FunctionType([IntegerType], IntegerType);
        const Row = StructType({ key: StringType, rule: Rule });
        const Rows = ArrayType(Row);
        const Ruled = DictType(StringType, Rows);
        const RuledBatch = Editing.Types.ChangeSet(Row);
        const RuledHandle = StructType({
            read: FunctionType([], Ruled),
            history: FunctionType([], OptionType(ArrayType(RecordCommitInfoType))),
            draft: StructType({ patch: FunctionType([PatchType(Ruled)], FuncDraftType) }),
        });
        // The draft form, which answers what the plan it shares with the Save comes to.
        const draftOf = East.compile(East.function([RuledHandle, Rows, RuledBatch], RecordToDraftResultType, ($, handle, held, batch) => {
            const draft = $.const(Record.toDraft(handle, {
                entry: "home", idField: "key", current: (_$) => some(held),
                get: East.function([Rows], Rows, (_$, rows) => rows), set: East.function([Rows, Rows], Rows, (_$, _held, rows) => rows),
            }));
            return draft(batch);
        }), []);
        const adder = East.compile(East.function([IntegerType], Rule, ($, n) => $.const(East.function([IntegerType], IntegerType, (_$, x) => x.add(n)))), []);
        const row = (n: bigint) => ({ key: "a", rule: adder(n) });
        const handle = { ...recordOf().handle, draft: { patch: () => ({ record: "ruled", mutation: "patch", args: [] }) } };
        /** What a batch that takes the row's function from adding 1 to adding `to` comes to, over an entry whose function adds `held`. */
        const answer = (held: bigint, to: bigint) => draftOf(handle, [row(held)], {
            requestId: "", base: variant("snapshot", [row(1n)]), label: "",
            changes: [{ id: "a", patch: diffFor(OptionType(Row))(some(row(1n)), some(row(to))), place: none }],
        }).type;
        assert.deepEqual([answer(1n, 2n), answer(3n, 2n), answer(2n, 2n), answer(1n, 1n)], ["draft", "conflict", "unchanged", "unchanged"]);
    });
});

// The examples of `Record.toDraft` and of the draft form a Save carries run against the platform whose every read,
// write and call refuses: over a record's own entries a draft is built from the batch alone.
describeEast("Record.toDraft — its example, and the draft form a Save carries", (test) => {
    Assert.examples(test, {
        recordToDraft: draftEx.recordToDraft,
        recordSaveDraft: draftEx.recordSaveDraft,
        recordKeyField: draftEx.recordKeyField,
    });
}, { platformFns: [...TestImpl, ...refusingPlatform] });

// `Record.toDraft` (#1620): `Record.onApply`'s twin — the same options, the same batch, and the patch that Save
// commits answered as a draft. Over the record's own entries it reads nothing of the record, so it runs here; over one
// entry's rows it reads the record, and that — with the patch it shares with the Save, compared to the one e3 is sent —
// runs in e3-ui-components' record-apply spec, on e3.
describe("Record.toDraft", () => {
    const Jobs = ex.jobs.type;
    const KeyedBatch = Editing.Types.ChangeSet(ex.JobType, StringType);
    type Job = ValueTypeOf<typeof ex.JobType>;
    const jobKeys = compareFor(StringType);
    const change = diffFor(OptionType(ex.JobType));
    const CUT: Job = { task: "Cut", qty: 2n };
    const CUT_MORE: Job = { task: "Cut", qty: 3n };
    const GLUE: Job = { task: "Glue", qty: 1n };
    const SPRAY: Job = { task: "Spray", qty: 4n };
    /** The cut taken from 2 to 3, the glue job removed and a spray job added, drafted at a revision. */
    const EDIT: ValueTypeOf<typeof KeyedBatch> = {
        requestId: "", base: variant("revision", "r0"), label: "",
        changes: [
            { id: "a", patch: change(some(CUT), some(CUT_MORE)), place: none },
            { id: "b", patch: change(some(GLUE), none), place: none },
            { id: "c", patch: change(none, some(SPRAY)), place: some(variant("keyOrder", null)) },
        ],
    };
    const sameAnswer = equalFor(RecordToDraftResultType);

    hostTest("in each of Record.onApply's forms it takes the batch that Save takes and answers at once: the draft, no change, or the Save's refusal", () => {
        const sheet = typeOf($ => {
            const record = $.let(Record.bind(ex.jobs));
            return Record.toDraft(record);
        });
        assert.ok(isTypeEqual(sheet, FunctionType([Editing.Types.ChangeSet(ex.JobType)], RecordToDraftResultType)));
        const plan = typeOf($ => {
            const record = $.let(Record.bind(ex.jobs));
            return Record.toDraft(record, { keyed: true });
        });
        assert.ok(isTypeEqual(plan, FunctionType([KeyedBatch], RecordToDraftResultType)));
        const inside = typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.toDraft(record, {
                entry: "home",
                get: East.function([Page], ArrayType(Cell), (_$, page) => page.cells),
                set: East.function([Page, ArrayType(Cell)], Page, (_$, page, cells) => ({ title: page.title, cells })),
                idField: "key",
            });
        });
        assert.ok(isTypeEqual(inside, FunctionType([Editing.Types.ChangeSet(Cell)], RecordToDraftResultType)));
        // The draft is e3's, one type for every record; a refusal is a Save's.
        assert.deepEqual(Object.keys(RecordToDraftResultType.cases).sort(), ["conflict", "draft", "rejected", "unchanged"]);
        assert.ok(isTypeEqual(RecordToDraftResultType.cases.draft, FuncDraftType));
        assert.ok(isTypeEqual(RecordToDraftResultType.cases.conflict, Editing.Types.ApplyResult.cases.conflict));
        assert.ok(isTypeEqual(RecordToDraftResultType.cases.rejected, Editing.Types.ApplyResult.cases.rejected));
    });

    hostTest("refuses what Record.onApply refuses where it is built, in its own name: a record that is not keyed, a handle bound without the patch door, and a get that does not fit", () => {
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(counter, ["increment"]));
            return Record.toDraft(record as never);
        }), /Record\.toDraft: an Apply writes a record's entries by key, so the record must be a Dict — this one holds \.Integer/);
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(ex.jobs, []));
            return Record.toDraft(record);
        }), /Record\.toDraft: "patch" is not bound as this record's patch door/);
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(ex.jobs));
            return Record.toDraft(record, { mutation: "save" });
        }), /Record\.toDraft: "save" is not bound as this record's patch door — bind the record with save: mutation.patch\(\) among the mutations it declares/);
        assert.throws(() => typeOf($ => {
            const record = $.let(Record.bind(pages));
            return Record.toDraft(record, {
                entry: "home",
                get: East.function([Page], StringType, (_$, page) => page.title) as never,
                set: East.function([Page, ArrayType(Cell)], Page, (_$, page, cells) => ({ title: page.title, cells })),
                idField: "key",
            });
        }), /Record\.toDraft: `get` must be an East function from the record's entry to an Array of rows — row structs, or entries of groups and loose rows/);
    });

    hostTest("over the record's own entries the draft is the batch's patch — each change its entry's insert, update or delete, carrying what the entry was — built from the batch alone, nothing of the record read or written; a batch of no change is no draft", () => {
        // Compiled against a platform whose every read, write and call refuses: the draft reaches none of them.
        const toDraft = East.compile(East.function([KeyedBatch], RecordToDraftResultType, ($, batch) => {
            const board = $.let(Record.bind(ex.jobs));
            const draft = $.const(Record.toDraft(board, { keyed: true }));
            return draft(batch);
        }), refusingPlatform);
        const answer = toDraft(EDIT);
        if (answer.type !== "draft") assert.fail(`expected a draft, got ${answer.type}`);
        assert.deepEqual([answer.value.record, answer.value.mutation, answer.value.args.length], ["jobs", "patch", 1]);
        // The patch the jobs' own diff is, before the edit to after it: what the record checks as it lays the draft.
        const before = new SortedMap([["a", CUT], ["b", GLUE]], jobKeys);
        const after = new SortedMap([["a", CUT_MORE], ["c", SPRAY]], jobKeys);
        assert.ok(equalFor(PatchType(Jobs))(decodeBeast2For(PatchType(Jobs))(answer.value.args[0]!), diffFor(Jobs)(before, after)), "the patch, at the patch door's type");
        assert.ok(sameAnswer(toDraft({ ...EDIT, changes: [] }), variant("unchanged", null)));
        // An entry whose patch changes nothing of it is no change either.
        assert.ok(sameAnswer(toDraft({ ...EDIT, changes: [{ id: "a", patch: change(some(CUT), some(CUT)), place: none }] }), variant("unchanged", null)));
    });

    hostTest("the draft form the Save carries answers what Record.toDraft answers of the same batch, through a copy bound in a block too, and reaches nothing of the record", () => {
        // Compiled against a platform whose every read, write and call refuses: neither reaches any of them.
        const direct = East.compile(East.function([KeyedBatch], RecordToDraftResultType, ($, batch) => {
            const board = $.let(Record.bind(ex.jobs));
            const draft = $.const(Record.toDraft(board, { keyed: true }));
            return draft(batch);
        }), refusingPlatform);
        const carried = East.compile(East.function([KeyedBatch], RecordToDraftResultType, ($, batch) => {
            const board = $.let(Record.bind(ex.jobs));
            // The Save as a builder's author may hold it: a copy, bound in a block.
            const save = $.const(Record.onApply(board, { keyed: true }));
            return save.toDraft(batch);
        }), refusingPlatform);
        assert.ok(sameAnswer(carried(EDIT), direct(EDIT)));
        assert.equal(carried(EDIT).type, "draft");
        assert.ok(sameAnswer(carried({ ...EDIT, changes: [] }), variant("unchanged", null)));
    });
});

/** `keyField`'s type checks: never called — `tsc` checks what each line says. */
function keyFieldTypeChecks($: BlockBuilder<NullType>): void {
    const members = $.let(Record.bind(draftEx.crew));
    $.const(Record.onApply(members, { keyed: true, keyField: "staff" }));
    $.const(Record.toDraft(members, { keyField: "staff" }));
    // @ts-expect-error — `badge` is no field of a member
    $.const(Record.onApply(members, { keyed: true, keyField: "badge" }));
    const numbered = $.let(Record.bind(numberedCrew));
    $.const(Record.toDraft(numbered, { keyed: true, keyField: "no" }));
    // @ts-expect-error — `name` is a String, and the crew is keyed by an Integer
    $.const(Record.toDraft(numbered, { keyed: true, keyField: "name" }));
}

// A crew keyed by a number its rows hold too: a key that is no String.
const NumberedMember = StructType({ no: IntegerType, name: StringType });
const numberedCrew = e3.record("numbered_crew", DictType(IntegerType, NumberedMember), {
    initial: new Map(),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

// `keyField` (east-workspace#1705): a record whose rows hold their own key in a field. The Save writes a new row's key
// into it, for every builder, since each makes its Save here; over the record's own entries the write is built from
// the batch alone, so its patch is read here, against a platform whose every read, write and call refuses.
describe("Record.onApply and Record.toDraft with keyField", () => {
    const Crew = draftEx.crew.type;
    const Member = draftEx.CrewMemberType;
    type MemberValue = ValueTypeOf<typeof Member>;
    const Batch = Editing.Types.ChangeSet(Member, StringType);
    const change = diffFor(OptionType(Member));
    const byStaff = compareFor(StringType);
    const samePatch = equalFor(PatchType(Crew));
    /** The patch a draft of the batch holds: what its Save commits. */
    const patchOf = (batch: ValueTypeOf<typeof Batch>, keyField?: "staff") => {
        const toDraft = East.compile(East.function([Batch], RecordToDraftResultType, ($, pending) => {
            const members = $.let(Record.bind(draftEx.crew));
            const draft = $.const(Record.toDraft(members, keyField === undefined ? { keyed: true } : { keyed: true, keyField }));
            return draft(pending);
        }), refusingPlatform);
        const answer = toDraft(batch);
        if (answer.type !== "draft") assert.fail(`expected a draft, got ${answer.type}`);
        return decodeBeast2For(PatchType(Crew))(answer.value.args[0]!);
    };
    const crewOf = (members: [string, MemberValue][]) => new SortedMap(members, byStaff);

    hostTest("a row the batch adds is saved with its key in the field, whatever the batch drafted there — left empty, or the key the row had before its session made it another; without keyField it is saved as drafted", () => {
        const added: ValueTypeOf<typeof Batch> = {
            requestId: "", base: variant("revision", "r0"), label: "",
            changes: [
                { id: "S-1", patch: change(none, some({ staff: "", name: "Ada" })), place: some(variant("keyOrder", null)) },
                // Drafted under S-2 and given S-3 since: the field still says S-2.
                { id: "S-3", patch: change(none, some({ staff: "S-2", name: "Grace" })), place: some(variant("keyOrder", null)) },
            ],
        };
        assert.ok(samePatch(patchOf(added, "staff"), diffFor(Crew)(crewOf([]), crewOf([["S-1", { staff: "S-1", name: "Ada" }], ["S-3", { staff: "S-3", name: "Grace" }]]))));
        assert.ok(samePatch(patchOf(added), diffFor(Crew)(crewOf([]), crewOf([["S-1", { staff: "", name: "Ada" }], ["S-3", { staff: "S-2", name: "Grace" }]]))));
    });

    hostTest("a row the record holds already is written as the batch has it: one whose field does not hold its key keeps what it holds through a change of another field, and a row removed is removed as it was", () => {
        const stored = crewOf([["S-1", { staff: "", name: "Ada" }], ["S-2", { staff: "elsewhere", name: "Grace" }]]);
        const edited: ValueTypeOf<typeof Batch> = {
            requestId: "", base: variant("revision", "r0"), label: "",
            changes: [
                { id: "S-1", patch: change(some({ staff: "", name: "Ada" }), some({ staff: "", name: "Ada L." })), place: none },
                { id: "S-2", patch: change(some({ staff: "elsewhere", name: "Grace" }), none), place: none },
            ],
        };
        assert.ok(samePatch(patchOf(edited, "staff"), diffFor(Crew)(stored, crewOf([["S-1", { staff: "", name: "Ada L." }]]))));
    });

    hostTest("a key that is no String is written as the key it is: an Integer key read from its row's id", () => {
        const Numbered = numberedCrew.type;
        const NumberedBatch = Editing.Types.ChangeSet(NumberedMember, IntegerType);
        const toDraft = East.compile(East.function([NumberedBatch], RecordToDraftResultType, ($, pending) => {
            const members = $.let(Record.bind(numberedCrew));
            const draft = $.const(Record.toDraft(members, { keyed: true, keyField: "no" }));
            return draft(pending);
        }), refusingPlatform);
        const answer = toDraft({
            requestId: "", base: variant("revision", "r0"), label: "",
            changes: [{ id: "7", patch: diffFor(OptionType(NumberedMember))(none, some({ no: 0n, name: "Ada" })), place: some(variant("keyOrder", null)) }],
        });
        if (answer.type !== "draft") assert.fail(`expected a draft, got ${answer.type}`);
        const byNumber = compareFor(IntegerType);
        assert.ok(equalFor(PatchType(Numbered))(decodeBeast2For(PatchType(Numbered))(answer.value.args[0]!),
            diffFor(Numbered)(new SortedMap([], byNumber), new SortedMap([[7n, { no: 7n, name: "Ada" }]], byNumber))));
    });

    hostTest("the Save and its draft form are the same with keyField; a field the entries do not have, and one of another type than the key, are refused where the Save is built, in its own name", () => {
        assert.equal(typeof keyFieldTypeChecks, "function");
        const save = typeOf($ => {
            const members = $.let(Record.bind(draftEx.crew));
            return Record.onApply(members, { keyed: true, keyField: "staff" });
        });
        assert.ok(isSaveOver(save, Batch));
        assert.throws(() => typeOf($ => {
            const members = $.let(Record.bind(draftEx.crew));
            return Record.onApply(members, { keyed: true, keyField: "badge" as never });
        }), /Record\.onApply: `keyField` names the field of an entry that holds its key, a \.String as the key is — "badge" is not a field of \.Struct/);
        assert.throws(() => typeOf($ => {
            const members = $.let(Record.bind(numberedCrew));
            return Record.toDraft(members, { keyed: true, keyField: "name" as never });
        }), /Record\.toDraft: `keyField` names the field of an entry that holds its key, a \.Integer as the key is — "name" is a \.String field of \.Struct/);
    });
});

describeEast("Record — manifest derivation", (test) => {
    test("deriveManifest collects the bound record name and its dataset path", _ => {
        const fn = East.function([], UIComponentType, _$ =>
            Reactive.Root(East.function([], UIComponentType, $ => {
                const r = $.let(Record.bind(counter, ["increment"]));
                return Stat.Root({ label: "C", value: East.print(r.read()) });
            })));
        const manifest = deriveManifest(fn);
        assert.deepEqual(manifest.records, ["counter"]);
        // The record path is recorded too, so its value is preloaded + polled.
        assert.equal(manifest.paths.length, 1);
        assert.deepEqual(manifest.paths[0]!.map(s => s.value), ["records", "counter"]);
    });

    test("deriveManifest dedupes repeated record binds and collects Data + Record together", _ => {
        const x = e3.input("x", IntegerType, variant("value", 0n));
        const fn = East.function([], UIComponentType, _$ =>
            Reactive.Root(East.function([], UIComponentType, $ => {
                const a = $.let(Record.bind(counter, ["increment"]));
                const b = $.let(Record.bind(counter, ["reset"]));
                const d = $.let(Data.bind(x));
                void a; void b;
                return Stat.Root({ label: "X", value: East.print(d.read()) });
            })));
        const manifest = deriveManifest(fn);
        assert.deepEqual(manifest.records, ["counter"]);
        // The input path (.inputs.x) + the deduped record path (.records.counter).
        assert.equal(manifest.paths.length, 2);
    });

    test("ui() records bound record names in the task manifest", _ => {
        const dashboard = ui("dashboard", [], East.function([], UIComponentType, _$ =>
            Reactive.Root(East.function([], UIComponentType, $ => {
                const r = $.let(Record.bind(counter, ["increment"]));
                return Stat.Root({ label: "C", value: East.print(r.read()) });
            }))));
        assert.equal(dashboard.role.type, "ui");
        assert.deepEqual(dashboard.role.value!.records, ["counter"]);
    });
}, { platformFns: TestImpl });

describe("Record.bind & Record.onApply/toDraft — composite records", () => {
    const Order = StructType({ code: StringType, title: StringType });
    const Delivery = StructType({ id: StringType, title: StringType });
    const compositeOrders = e3.recordComposite("composite_orders_bind", Order, {
        sources: (source) => ({
            erp: source.load(StringType, ArrayType(Delivery), ($, rows, _cur, emit) => {
                $.for(rows, ($, r) => { $(emit.set(r.id, { code: r.id, title: r.title })); });
            }),
            own: source.mutations(StringType),
        }),
        mutations: (mutation) => ({
            patch: mutation.patch(),
        }),
    });

    const CompositeKey = compositeOrders.type.key;
    const CompositeBatch = Editing.Types.ChangeSet(Order, CompositeKey);

    hostTest("exposes canonical composite sources on binding and accepts solution-source keyField K_s", () => {
        const saveType = typeOf(($) => {
            const h = $.let(Record.bind(compositeOrders));
            return Record.onApply(h, { keyed: true, keyField: "code" });
        });
        assert.ok(isSaveOver(saveType, CompositeBatch));
        const draftType = typeOf(($) => {
            const h = $.let(Record.bind(compositeOrders));
            return Record.toDraft(h, { keyed: true, keyField: "code" });
        });
        assert.ok(isTypeEqual(draftType, FunctionType([CompositeBatch], RecordToDraftResultType)));
    });

    hostTest("early-refuses patches targeting external composite sources in Record.toDraft without touching network, and unwraps keyField K_s on solution inserts", () => {
        const fn = East.function([CompositeBatch], RecordToDraftResultType, ($, batch) => {
            const h = $.let(Record.bind(compositeOrders));
            const toDraft = $.const(Record.toDraft(h, { keyed: true, keyField: "code" }));
            return toDraft(batch);
        });
        const run = East.compile(fn, refusingPlatform);
        const change = diffFor(OptionType(Order));

        const erpRes = run({
            requestId: "",
            base: variant("revision", "r0"),
            label: "Edit ERP",
            changes: [{
                id: '.erp "ORD-1"',
                patch: change(some({ code: "ORD-1", title: "Before" }), some({ code: "ORD-1", title: "After" })),
                place: none,
            }],
        });
        assert.equal(erpRes.type, "rejected");
        if (erpRes.type === "rejected") {
            assert.equal(erpRes.value.length, 1);
            assert.match(erpRes.value[0]!.message, /Cannot edit external source 'erp'/);
        }

        const ownRes = run({
            requestId: "",
            base: variant("revision", "r0"),
            label: "Add own",
            changes: [{
                id: '.own "PLAN-1"',
                patch: change(none, some({ code: "", title: "New" })),
                place: some(variant("keyOrder", null)),
            }],
        });
        assert.equal(ownRes.type, "draft");
        if (ownRes.type === "draft") {
            const decodedPatch = decodeBeast2For(PatchType(compositeOrders.type))(ownRes.value.args[0]!);
            const expected = diffFor(compositeOrders.type)(
                new SortedMap([], compareFor(CompositeKey)),
                new SortedMap([[variant("own", "PLAN-1"), { code: "PLAN-1", title: "New" }]], compareFor(CompositeKey)),
            );
            assert.ok(equalFor(PatchType(compositeOrders.type))(decodedPatch, expected), "keyField receives unwrapped K_s ('PLAN-1'), not outer Variant");
        }
    });

    /** The one call a binding makes of the runtime: the platform function's name, and how many arguments it is given. */
    const callOf = (bind: () => unknown): { name: string; args: IR[] } => {
        const calls: { name: string; args: IR[] }[] = [];
        walkIR(East.function([], NullType, ($) => { $.let(bind() as ExprType<EastType>); }).toIR().ir, (node: IR) => {
            if (node.type === "Platform" && node.value.name.startsWith("record_bind")) calls.push({ name: node.value.name, args: node.value.arguments as IR[] });
        });
        assert.equal(calls.length, 1);
        return calls[0]!;
    };
    /** The tags a binding hands the runtime: the third argument of the call a tagged one makes, a literal of the program. */
    const tagsOf = (bind: () => unknown): RecordSourceTags => constValueOf(callOf(bind).args[2]!) as RecordSourceTags;
    const tagsEqual = equalFor(RecordSourceTagsType);

    hostTest("carries each source's tag as the binding gives it, an icon as the shorthand every icon slot takes", () => {
        assert.ok(tagsEqual(tagsOf(() => Record.bind(compositeOrders, { sources: { erp: variant("label", "ERP") } })), new Map([["erp", variant("label", "ERP")]])));
        assert.ok(tagsEqual(
            tagsOf(() => Record.bind(compositeOrders, { sources: { erp: variant("icon", { prefix: "fas", name: "warehouse" }) } })),
            new Map([["erp", variant("icon", { name: "warehouse", prefix: "fas", label: none, style: none })]]),
        ));
        assert.equal(callOf(() => Record.bind(compositeOrders, { sources: { erp: variant("label", "ERP") } })).name, "record_bind_tagged");
    });

    hostTest("with no tag makes the call every UI exported before tags makes, so a runtime of either release takes either", () => {
        for (const bound of [() => Record.bind(compositeOrders), () => Record.bind(compositeOrders, {}), () => Record.bind(compositeOrders, ["patch"]),
            () => Record.bind(compositeOrders, { sources: {} }), () => Record.bind(counter)]) {
            const { name, args } = callOf(bound);
            assert.deepEqual([name, args.length], ["record_bind", 2]);
        }
    });

    hostTest("binds the mutations its options name, as the list of names does", () => {
        const doors = (bind: () => unknown): string[] => {
            const handle = Expr.type(bind() as unknown as Expr) as StructType;
            return Object.keys((handle.fields["commit"] as StructType).fields);
        };
        assert.deepEqual(doors(() => Record.bind(counter, { mutations: ["reset"] })), ["reset"]);
        assert.deepEqual(doors(() => Record.bind(counter, { mutations: [] })), []);
        assert.deepEqual(doors(() => Record.bind(counter, {})), ["increment", "reset"]);
        // @ts-expect-error 'wrong' is not one of the counter's mutations
        assert.throws(() => Record.bind(counter, { mutations: ["wrong"] }), /record 'counter' declares no mutation 'wrong'/);
    });

    hostTest("refuses a tag for what is no source a load writes, and one that says nothing", () => {
        // @ts-expect-error a source the record does not declare
        assert.throws(() => Record.bind(compositeOrders, { sources: { erpp: variant("label", "ERP") } }),
            /Record\.bind: record 'composite_orders_bind' has no source 'erpp' a load writes — loads write 'erp'/);
        // @ts-expect-error a source its mutations write: its rows are edited here, and take no tag
        assert.throws(() => Record.bind(compositeOrders, { sources: { own: variant("label", "Ours") } }), /has no source 'own' a load writes/);
        // @ts-expect-error a record of one source declares none
        assert.throws(() => Record.bind(counter, { sources: { erp: variant("label", "ERP") } }), /record 'counter' has no source 'erp' a load writes — loads write none/);
        // @ts-expect-error neither a label nor an icon
        assert.throws(() => Record.bind(compositeOrders, { sources: { erp: variant("colour", "red") } }), /the tag of source 'erp' is a label or an icon/);
        assert.throws(() => Record.bind(compositeOrders, { sources: { erp: variant("label", " ") } }), /the tag of source 'erp' is a label with no text/);
        // @ts-expect-error East UI draws the solid set alone
        assert.throws(() => Record.bind(compositeOrders, { sources: { erp: variant("icon", { prefix: "far", name: "warehouse" }) } }), /solid/);
        // @ts-expect-error an option the binding does not take
        assert.throws(() => Record.bind(compositeOrders, { source: {} }), /Record\.bind: 'source' is not an option/);
    });

    hostTest("leaves what a UI task is held to as it was: its manifest names the record and its sources, and no tag", () => {
        const plain = East.function([], NullType, ($) => { $.let(Record.bind(compositeOrders)); });
        const tagged = East.function([], NullType, ($) => { $.let(Record.bind(compositeOrders, { sources: { erp: variant("label", "ERP") } })); });
        assert.deepEqual(deriveManifest(tagged), deriveManifest(plain));
        assert.deepEqual(deriveUiAccess(tagged.toIR().ir), deriveUiAccess(plain.toIR().ir));
    });
});

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock (`lock.ts`, east-workspace#2063), exhaustively: each way a page
 * learns loads write a source, by itself and with every other, against every
 * key a row may have and everything the app's rule may say of it; a collection
 * inside one entry; the version a redeploy moves; and each reason read back
 * from its canonical text and said in a table's words.
 */

import { afterEach, describe, expect, test } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DictType, IntegerType, NullType, StringType, StructType, VariantType, none, printFor, some, toEastTypeValue, variant, type option } from "@elaraai/east";
import { RecordBindHandleType, externalLockMessage } from "@elaraai/e3-ui/internal";
import { defaultRecordRuntime, type RecordApi } from "../platform/record-runtime.js";
import { LOCK_TEXT, lockLeftText, lockRefusedText, lockText, lockWords, readLockReason, rowLock, sourceLock, useRecordLocks, type LockReason, type LockWords, type LockedRecord } from "./lock.js";

const KeyType = VariantType({ erp: StringType, mes: StructType({ line: StringType, no: IntegerType }), own: StringType, root: NullType });
const KEY = toEastTypeValue(KeyType);
const printKey = printFor(KeyType);

/** A source as a record declares it, or is deployed with it. */
const source = (name: string, external: boolean) => ({ name, external });
const sources = (external: readonly string[]) => ["erp", "mes", "own", "root"].map((name) => source(name, external.includes(name)));

/** The handle a page binds the record by. */
const HANDLE = toEastTypeValue(RecordBindHandleType(DictType(KeyType, StringType), {}));

/**
 * A page that binds the record `orders`, declaring these sources written by loads, over a workspace it is deployed in
 * with those `live` written by loads — `undefined` while it is not described yet.
 *
 * @returns Deploys the record again, with other sources written by loads
 */
async function page(declared: readonly string[], live: readonly string[] | undefined): Promise<(live: readonly string[]) => Promise<void>> {
    let now = live;
    const described = async () => (now === undefined ? new Promise<never>(() => undefined) : { mutations: [], sources: sources(now) });
    defaultRecordRuntime.initialize({ describe: described } as unknown as RecordApi, {} as never, "ws");
    defaultRecordRuntime.buildHandle(HANDLE, "orders", sources(declared));
    if (now !== undefined) await defaultRecordRuntime.refreshSignatures();
    return async (next) => { now = next; await defaultRecordRuntime.refreshSignatures(); };
}

afterEach(() => { defaultRecordRuntime.clear(); });

/** Each kind of key a row may have, by the source it names. */
const KEYS: readonly { what: string; id: string; names: string | undefined }[] = [
    { what: "a String source's", id: printKey(variant("erp", "ERP-1")), names: "erp" },
    { what: "a struct source's", id: printKey(variant("mes", { line: "a", no: 1n })), names: "mes" },
    { what: "one's own", id: printKey(variant("own", "PLAN-1")), names: "own" },
    { what: "a source of one row", id: printKey(variant("root", null)), names: "root" },
    { what: "one still to be typed", id: "new·1", names: undefined },
    { what: "a source's no key prints as", id: '.erp "ERP-1', names: undefined },
    { what: "none", id: "", names: undefined },
];
/** What the app's rule may say. */
const SAID: readonly option<string>[] = [none, some("Booked centrally"), some(LOCK_TEXT.rule)];
/** The sources loads write, as one of the three may say. */
const LOADS: readonly (readonly string[])[] = [[], ["erp"], ["mes"], ["erp", "root"]];

describe("the rule: a row's source, then the app's own", () => {
    for (const compiled of LOADS) for (const declared of LOADS) for (const live of [undefined, ...LOADS]) {
        test(`built with [${compiled}], declared [${declared}], deployed ${live === undefined ? "not described yet" : `[${live}]`}`, async () => {
            await page(declared, live);
            // Every name an editing gives the record, one rule.
            for (const sourceId of ["orders", ".records.orders", "records.orders", ".records.orders@by_status"]) {
                const record: LockedRecord = { sourceId, keyType: some(KEY), externalSources: compiled };
                const written = new Set([...compiled, ...declared, ...(live ?? [])]);
                for (const key of KEYS) for (const said of SAID) {
                    const bySource = key.names !== undefined && written.has(key.names) ? externalLockMessage(key.names) : undefined;
                    expect([key.what, sourceLock(record, key.id)]).toEqual([key.what, bySource]);
                    expect([key.what, rowLock(record, key.id, said)]).toEqual([key.what, bySource ?? (said.type === "some" ? said.value : undefined)]);
                }
            }
        });
    }

    test("a record keyed by one type has no sources: only the app's rule locks its rows, whatever is declared", async () => {
        await page(["erp"], ["erp"]);
        const record: LockedRecord = { sourceId: "orders", keyType: some(toEastTypeValue(StringType)), externalSources: ["erp"] };
        for (const id of ['.erp "ERP-1"', "erp", "J-1"]) {
            expect(rowLock(record, id, none)).toBeUndefined();
            expect(rowLock(record, id, some("Booked"))).toBe("Booked");
        }
    });

    test("a collection inside one entry is locked whole where loads write that entry, whatever its own rows' keys", async () => {
        const inside = (entry: string, external: readonly string[]): LockedRecord => ({ sourceId: `orders#${entry}`, keyType: none, externalSources: external });
        for (const live of [undefined, ["erp"], ["root"]]) {
            defaultRecordRuntime.clear();
            await page([], live);
            // An entry is named by its key as it prints, or by nothing.
            for (const key of KEYS.filter((each) => each.names !== undefined || each.id === "")) for (const compiled of LOADS) {
                const locked = key.names !== undefined && (compiled.includes(key.names) || live?.includes(key.names) === true);
                expect([key.what, sourceLock(inside(key.id, compiled), "line-1")]).toEqual([key.what, locked ? externalLockMessage(key.names!) : undefined]);
            }
        }
        // A collection that names no record, and one of a whole record, are inside no entry.
        expect(sourceLock({ sourceId: "orders", keyType: none, externalSources: ["erp"] }, '.erp "ERP-1"')).toBeUndefined();
    });

    test("a redeploy moves the version of the records it is of, and of no other", async () => {
        const redeploy = await page([], []);
        const { result, rerender } = renderHook(({ ids }) => useRecordLocks(ids), { initialProps: { ids: ["orders", ".records.orders"] as readonly string[] } });
        const before = result.current;
        await act(async () => { await redeploy(["erp"]); });
        expect(result.current).not.toBe(before);
        rerender({ ids: ["other"] });
        const other = result.current;
        await act(async () => { await redeploy(["mes"]); });
        expect(result.current).toBe(other);
        rerender({ ids: [] });
        expect(result.current).toBe(0);
    });
});

describe("its reason, in words", () => {
    /** Every reason, by its canonical text. */
    const REASONS: readonly [string, LockReason][] = [
        [externalLockMessage("erp"), { by: "source", source: "erp" }],
        [LOCK_TEXT.rule, { by: "rule" }],
        [LOCK_TEXT.check, { by: "failed", what: "check" }],
        [LOCK_TEXT.key, { by: "failed", what: "key" }],
        [LOCK_TEXT.unread, { by: "unread" }],
        ["Booked centrally", { by: "app", words: "Booked centrally" }],
        ["Locked by the planner", { by: "app", words: "Locked by the planner" }],
    ];

    test("each is read back from its text, and the English says it as it was", () => {
        for (const [text, reason] of REASONS) {
            expect(readLockReason(text)).toEqual(reason);
            expect(lockText(text, lockWords)).toBe(text);
        }
        // A rule that says "" says no reason, as one that says true does.
        expect(readLockReason("")).toEqual({ by: "rule" });
    });

    test("a table's own words say it, the app's as written", () => {
        const german: LockWords = {
            ...lockWords,
            lockReason: (why) => (why.by === "source" ? `Von „${why.source}“ geführt` : why.by === "app" ? why.words : "Gesperrt"),
        };
        expect(REASONS.map(([text]) => lockText(text, german))).toEqual([
            "Von „erp“ geführt", "Gesperrt", "Gesperrt", "Gesperrt", "Gesperrt", "Booked centrally", "Locked by the planner",
        ]);
        expect([lockWords.lockLeft({ n: 1, count: "1" }), lockWords.lockLeft({ n: 2, count: "2" })]).toEqual(["1 locked: left as they are", "2 locked: left as they are"]);
    });

    test("a gesture on several rows says how many it left for their locks and why, each reason once — and of one row alone, why", () => {
        const erp = externalLockMessage("erp");
        const mes = externalLockMessage("mes");
        const count = (n: number) => `${n}`;
        // Of one source, of two, and under the app's rule beside a source's.
        expect(lockLeftText([erp], lockWords, count)).toBe(`1 locked: left as they are — ${erp}`);
        expect(lockLeftText([erp, mes, erp], lockWords, count)).toBe(`3 locked: left as they are — ${erp}, ${mes}`);
        expect(lockLeftText([erp, "Booked centrally"], lockWords, count)).toBe(`2 locked: left as they are — ${erp}, Booked centrally`);
        // Every row locked: of one, why; of several, how many too; of none, nothing.
        expect(lockRefusedText([erp], lockWords, count)).toBe(erp);
        expect(lockRefusedText([erp, erp], lockWords, count)).toBe(`2 locked: left as they are — ${erp}`);
        expect(lockRefusedText([], lockWords, count)).toBeUndefined();
        // In a table's own words, which place the reason themselves.
        const german: LockWords = { ...lockWords, lockReason: () => "gesperrt", lockLeft: ({ n, why }) => `${n} bleiben (${why ?? ""})` };
        expect(lockLeftText([erp, mes], german, count)).toBe("2 bleiben (gesperrt)");
    });
});

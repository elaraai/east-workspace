/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The page's lines (`record-lines.ts`), over a server that is played at the fetch: one line a record for every view, what
 * it takes of a status, over every order of statuses, silence and presses, and what the tab keeps of it as the page is
 * left and loaded again. What a line does with its Saves is `record-saves.spec.ts`' in e3-api-client.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeBeast2For, encodeBeast2For, none, variant, type ValueTypeOf } from "@elaraai/east";
import { BEAST2_CONTENT_TYPE, MutationsRequestType, MutationsResultType, ResponseType, type TreePath } from "@elaraai/e3-types";
import { LATE_MS, keptName, resetKept } from "@elaraai/east-ui-components/internal";
import { endBefore, forgetLines, hasLine, linesAway, linesHear, pageLine } from "./record-lines.js";

/**
 * The page's editing sessions: what an automatic Save still has to send as the page is left, the Saves that have no answer,
 * and those that a page before this one handed in.
 */
const sessions = vi.hoisted(() => ({ send: (): void => undefined, open: [] as string[], before: [] as string[] }));
vi.mock("@elaraai/east-ui-components/internal", async (original) => ({
    ...await original<object>(),
    flushAutosaves: () => { sessions.send(); }, requestsWithoutAnswer: () => sessions.open, requestHandedInBefore: (id: string) => sessions.before.includes(id),
}));

const decodeRequest = decodeBeast2For(MutationsRequestType), encodeAnswer = encodeBeast2For(ResponseType(MutationsResultType));
type Request = ValueTypeOf<typeof MutationsRequestType>;

/** The server: it takes every Save, and says so once it is let (`holds`). */
let requests: { readonly url: string; readonly token: string | null; readonly leaving: boolean; readonly request: Request }[] = [];
let count = 0n, holds: (() => void)[] | undefined;
const answered = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = decodeRequest(new Uint8Array(await new Response(init?.body).arrayBuffer()));
    requests.push({ url: `${input as string}`, token: new Headers(init?.headers).get("authorization"), leaving: init?.keepalive === true, request });
    if (holds !== undefined) await new Promise<void>((go) => { holds!.push(go); });
    count += BigInt(request.saves.length);
    const body = encodeAnswer(variant("success", {
        heard: { begun: "b", count }, requestBytes: 1_000_000n, asks: request.asks.map(() => []), error: none,
        saves: request.saves.map(() => variant("committed", { commitHash: "c", stateHash: "s" })),
    }));
    return new Response(body as BodyInit, { headers: { "Content-Type": BEAST2_CONTENT_TYPE } });
};

const AT = ["http://e3", "repo", "ws"] as const;
const options = (token: string | null = null) => () => ({ token, fetch: answered });
const at = (record: string): TreePath => [variant("field", "records"), variant("field", record)];
const where = (record: string, n = count) => new Map([[`.records.${record}`, { begun: "b", count: n }]]);
/** Lets every request that is not held run to its end. */
const settled = async (): Promise<void> => { for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0); };
const press = { mutation: "add", args: [] };
const loadedAgain = (): void => { forgetLines(); resetKept(); };

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    requests = [];
    count = 0n;
    holds = undefined;
    sessionStorage.clear();
    loadedAgain();
});
afterEach(() => { loadedAgain(); Object.assign(sessions, { send: () => undefined, open: [], before: [] }); vi.useRealTimers(); });

describe("a page's lines", () => {
    it("are one a record, whoever asks for it: its requests go with the last caller's options, and the last caller hears its word", async () => {
        const heard: string[] = [];
        const first = pageLine(...AT, "crew", options("one"), (word) => { heard.push(`first ${word.pending}`); });
        const second = pageLine(...AT, "crew", options("two"), (word) => { heard.push(`second ${word.pending}`); });
        expect(second).toBe(first);
        expect(pageLine(...AT, "stock", options(), () => undefined)).not.toBe(first);
        expect(pageLine("http://e3", "repo", "other", "crew", options(), () => undefined)).not.toBe(first);
        await settled(); heard.length = 0; requests = [];
        await first.save(press);
        expect(requests.map(({ token, url, request }) => [token, new URL(url).pathname, request.saves.length])).toEqual([["Bearer two", "/api/repos/repo/workspaces/ws/records/crew/mutations", 1]]);
        expect(heard).toEqual(["second true", "second false"]);
    });

    const STATUSES = {
        "a status says where it is": () => linesHear(...AT, [at("crew")], where("crew")),
        "a status says that nothing changed": () => linesHear(...AT, [at("crew")]),
        "a status of another record": () => linesHear(...AT, [at("stock")], where("stock")),
        "nothing changed for another record": () => linesHear(...AT, [at("stock")]),
        "a status of another workspace": () => linesHear("http://e3", "repo", "other", [at("crew")], where("crew")),
        "a status fails": () => linesAway(...AT),
        "another workspace's status fails": () => linesAway("http://e3", "repo", "other"),
    } as const;
    it("go by a status only where it covers their record, and trust nothing once one fails or none came for ten seconds: every order", async () => {
        const moves = [...Object.keys(STATUSES) as (keyof typeof STATUSES)[], "four tenths of the ten seconds pass"] as const;
        let orders = 0;
        const walk = async (made: readonly (typeof moves)[number][]): Promise<void> => {
            loadedAgain(); requests = []; count = 0n;
            const line = pageLine(...AT, "crew", options(), () => undefined);
            await settled();
            // As it is made it asks where the record is, and that is heard
            let heardAt: number | undefined = performance.now();
            for (const move of made) {
                if (move === "four tenths of the ten seconds pass") { await vi.advanceTimersByTimeAsync(LATE_MS * 0.4); continue; }
                STATUSES[move]();
                if (move === "a status says where it is" || move === "a status says that nothing changed") heardAt = performance.now();
                if (move === "a status fails") heardAt = undefined;
            }
            requests = [];
            await line.save(press);
            const trusted = heardAt !== undefined && performance.now() - heardAt < LATE_MS;
            expect(requests.map(({ request }) => request.saves.length), made.join(", ")).toEqual(trusted ? [1] : [0, 1]);
            orders++;
            if (made.length < 4) for (const move of moves) await walk([...made, move]);
        };
        await walk([]);
        expect(orders).toBe(1 + 8 + 64 + 512 + 4096);
    });

    it("are left with the page: what has no outcome goes in one last request, and the page loaded next has the line, and asks", async () => {
        const line = pageLine(...AT, "crew", options(), () => undefined);
        pageLine(...AT, "stock", options(), () => undefined);
        await settled(); requests = []; holds = [];
        void line.save(press, { id: "a" }); await settled(); void line.save(press); await settled();
        window.dispatchEvent(new Event("pagehide")); await settled();
        expect(requests.map(({ leaving, request }) => [leaving, request.saves.length])).toEqual([[false, 1], [true, 2]]);
        loadedAgain(); requests = []; holds = undefined;
        expect([hasLine(...AT, "crew"), hasLine(...AT, "stock"), hasLine("http://e3", "repo", "other", "crew")]).toEqual([true, false, false]);
        pageLine(...AT, "crew", options(), () => undefined); await settled();
        expect(requests[0]!.request.asks.map(({ first, last }) => [first, last])).toEqual([[1n, 2n]]);
    });

    // That what an automatic Save does next to the promises it waits for comes before the end too is a browser's to show: an
    // event of a test's own runs none of them between two listeners
    it("are left once what is due is sent: an automatic Save's last one goes in the last request, also where it is the page's first, over where the last status had the record", async () => {
        linesHear(...AT, [at("crew"), at("stock")], new Map([...where("crew", 7n), ...where("stock", 2n)]));
        linesHear(...AT, [at("crew")], where("crew", 9n));
        linesHear(...AT, [at("crew")]); linesAway(...AT);
        holds = [];
        sessions.open = ["a"];
        sessions.send = () => { void pageLine(...AT, "crew", options(), () => undefined).save(press, { id: "a" }); };
        window.dispatchEvent(new Event("pagehide")); await settled();
        expect(requests.filter(({ request }) => request.saves.length > 0).map(({ leaving, request }) => [leaving, request.from.value])).toEqual([[true, { page: expect.any(String) as string, since: { begun: "b", count: 9n }, first: 1n }]]);
        loadedAgain(); requests = []; sessions.before = ["a"];
        expect(endBefore("a")).toEqual(variant("unknown", null));
        void pageLine(...AT, "crew", options(), () => undefined).save(press, { id: "a", before: endBefore("a") }); await settled();
        expect(requests.map(({ request }) => [request.asks.length, request.saves.length])).toEqual([[1, 0]]);
    });

    const LEFT = variant("not_saved", variant("page_left", null)), UNKNOWN = variant("unknown", null);
    it("tell a page that is loaded of a Save that never came to one: it is not in, however often the page is loaded. Of one that did, and that the tab has lost, they don't know", async () => {
        const line = pageLine(...AT, "crew", options(), () => undefined);
        await settled();
        // One that is in and whose caller still waits for something else, one on its way, and one that is still prepared
        await line.save(press, { id: "in" }); holds = []; void line.save(press, { id: "sent" }); await settled();
        sessions.open = ["in", "sent", "prepared"];
        window.dispatchEvent(new Event("pagehide"));
        // What takes a few steps more comes to a page that is over
        void line.save(press, { id: "prepared" }); await settled();
        expect(requests.flatMap(({ request }) => request.saves).length).toBe(3);
        sessionStorage.removeItem(keptName(`record-line/${JSON.stringify(AT)}/crew`, { where: "tab" }));
        for (const load of ["loaded again", "and once more"]) {
            loadedAgain(); requests = []; holds = undefined; Object.assign(sessions, { open: [], before: ["in", "sent", "prepared"] });
            const next = pageLine(...AT, "crew", options(), () => undefined), told = [];
            for (const id of ["in", "sent", "prepared"]) told.push(await next.save(press, { id, before: endBefore(id) }));
            expect([told, endBefore("new"), requests.flatMap(({ request }) => request.saves)], load).toEqual([[UNKNOWN, UNKNOWN, LEFT], undefined, []]);
            window.dispatchEvent(new Event("pagehide")); await settled();
        }
    });

    it("tell so too where pages were left one after the other, each with such a Save: of one that a page between had no answer of yet, or had nobody to ask about. One that it had an answer of is kept no more", async () => {
        /** A page with sessions that keep these Saves of the pages before it, and have no answer to those: it is left. */
        const left = (before: string[], open: string[]): void => {
            loadedAgain(); Object.assign(sessions, { before, open });
            window.dispatchEvent(new Event("pagehide"));
        };
        const told = (...ids: string[]) => { loadedAgain(); Object.assign(sessions, { before: ids, open: ids }); return ids.map(endBefore); };
        left([], ["first"]);
        left(["first"], ["first", "second"]);
        expect(told("first", "second")).toEqual([LEFT, LEFT]);
        left([], ["third"]);
        expect(told("first", "second", "third")).toEqual([LEFT, LEFT, LEFT]);
        left(["first", "third"], ["third", "fourth"]);
        expect(told("first", "second", "third", "fourth")).toEqual([UNKNOWN, LEFT, LEFT, LEFT]);
    });

    it("are left before the record has said where it is: what was pressed is not sent, and the page loaded next says so", async () => {
        holds = [];
        void pageLine(...AT, "crew", options(), () => undefined).save(press);
        await settled(); window.dispatchEvent(new Event("pagehide")); await settled();
        expect(requests.flatMap(({ request }) => request.saves)).toEqual([]);
        loadedAgain();
        expect(pageLine(...AT, "crew", options(), () => undefined).word.notIn).toEqual({ mutation: "add", end: variant("not_saved", variant("page_left", null)), someIn: false });
    });

    it("of a page that was left are over: whatever comes, they send, keep and tell nothing more, and where Back shows the page again it takes no press and is loaded again", async () => {
        const reload = vi.fn(), told = vi.fn(), name = keptName(`record-line/${JSON.stringify(AT)}/crew`, { where: "tab" });
        vi.stubGlobal("location", { ...window.location, reload });
        const shown = (persisted: boolean): void => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted })); };
        const hide = async (): Promise<void> => { window.dispatchEvent(new Event("pagehide")); await settled(); };
        try {
            const line = pageLine(...AT, "crew", options(), told);
            await settled(); holds = [];
            void line.save(press).then(told); await settled();
            await hide();
            expect(sessionStorage.getItem(name)).not.toBe(null);
            // The page between keeps something of its own
            sessionStorage.setItem(name, "another page's");
            requests = []; told.mockClear();
            shown(false);
            expect([reload.mock.calls.length, document.documentElement.inert === true]).toEqual([0, false]);
            shown(true);
            expect([reload.mock.calls.length, document.documentElement.inert]).toEqual([1, true]);
            // Until it is loaded, its answers come, a status, a press that something in it makes, and it is left once more
            const held = holds; holds = undefined; for (const go of held) go();
            await settled(); linesHear(...AT, [at("crew")], where("crew")); void line.save(press).then(told);
            await vi.advanceTimersByTimeAsync(120_000); await hide();
            expect([requests, told.mock.calls, sessionStorage.getItem(name)]).toEqual([[], [], "another page's"]);
            // And one that is made only now is over too
            void pageLine(...AT, "stock", options(), () => undefined).save(press).then(told);
            await vi.advanceTimersByTimeAsync(120_000);
            expect([requests.flatMap(({ request }) => request.saves), told.mock.calls, hasLine(...AT, "stock"), sessionStorage.length]).toEqual([[], [], true, 1]);
        } finally { vi.unstubAllGlobals(); document.documentElement.inert = false; }
    });

    it("of a page that is gone write nothing more in the tab", async () => {
        const line = pageLine(...AT, "crew", options(), () => undefined);
        await settled(); holds = [];
        void line.save(press); await settled();
        expect(hasLine(...AT, "crew")).toBe(true);
        loadedAgain();
        expect(hasLine(...AT, "crew")).toBe(true);
        // Its answer comes to a page that is there no more: what the tab keeps is the next page's to settle
        const held = holds; holds = undefined; for (const go of held) go(); await settled();
        expect(hasLine(...AT, "crew")).toBe(true);
    });
});

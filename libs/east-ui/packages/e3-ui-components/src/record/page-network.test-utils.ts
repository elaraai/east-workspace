/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The network between a mounted page and its e3, as a test sets it: what becomes of each request, and the page loaded
 * again, after which nothing of the page before it is answered. It lies over the harness's fetch, so e3 itself is reached
 * by every request that a test lets through (east-workspace#2176).
 */

import { decodeBeast2For, none, some, type ValueTypeOf } from "@elaraai/east";
import { MutationsRequestType } from "@elaraai/e3-types";
import { workspaceRecordMutations, type RecordHeard } from "@elaraai/e3-api-client";
import type { E3Harness } from "../e3-web-mount.test-utils.js";
import { reloadPage } from "../e3-web-mount.test-utils.js";
import { forgetLines } from "../platform/record-lines.js";

/** A request of the page: of its Saves, which says what it carries, a status, what a record takes, or any other. */
export interface Going { readonly kind: "saves" | "status" | "describe" | "other"; readonly saves: number; readonly asks: number; readonly close: boolean; readonly nth: number }
/** What a test says becomes of a request: `go` sends it on to e3, and is its answer. */
export type Fate = (going: Going, go: () => Promise<Response>) => Promise<Response>;

const decodeRequest = decodeBeast2For(MutationsRequestType);
const gone = (): Promise<Response> => new Promise(() => undefined);

/** The network of one test. */
export interface PageNetwork {
    /** What becomes of each request from now on. */
    fate: Fate;
    /** The requests of the page's Saves, in order. */
    readonly sent: Going[];
    /** Loads the page again: nothing that the one before sent is answered to it any more, and what it drew is gone. */
    reload(): void;
}

/** No connection. */
export const lost = (): never => { throw new TypeError("fetch failed"); };

/**
 * The next request that carries Saves gets through, and its answer does not; nor does anything after it.
 *
 * @param also - What is lost after it: every request, or those of the page's Saves alone, its statuses answered still
 * @returns The fate
 */
export function lostFromTheSave(also: "all" | "saves"): Fate {
    let from = false;
    return async (going, go) => {
        if (from && (also === "all" || going.kind === "saves")) return lost();
        if (going.saves === 0) return go();
        from = true;
        await go();
        return lost();
    };
}

/**
 * Lays a network over the harness's e3, for the page that is mounted next.
 *
 * @param h - The harness
 * @returns The network: every request gets through until the test says otherwise
 */
export function pageNetwork(h: E3Harness): PageNetwork {
    const e3 = h.e3 as { fetch: typeof globalThis.fetch }, under = (e3.fetch as { under?: typeof globalThis.fetch }).under ?? e3.fetch;
    let page = 0;
    const net: PageNetwork = {
        fate: (_going, go) => go(), sent: [],
        reload: () => { page++; forgetLines(); reloadPage(); lay(); },
    };
    const lay = (): void => {
        const mine = page;
        const over: typeof globalThis.fetch = async (input, init) => {
            if (mine !== page) return gone();
            const { pathname } = new URL(input instanceof Request ? input.url : String(input));
            const kind = pathname.endsWith("/status") ? "status" : /\/workspaces\/[^/]+\/records\/[^/]+$/.test(pathname) ? "describe" : "other";
            let going: Going = { kind, saves: 0, asks: 0, close: false, nth: 0 };
            if (pathname.endsWith("/mutations")) {
                const { saves, asks, close } = decodeRequest(new Uint8Array(await new Response(init?.body).arrayBuffer())) as ValueTypeOf<typeof MutationsRequestType>;
                going = { kind: "saves", saves: saves.length, asks: asks.length, close, nth: net.sent.length + 1 };
                net.sent.push(going);
            }
            try {
                const answer = await net.fate(going, () => under(input, init));
                return mine === page ? answer : await gone();
            } catch (error) { if (mine !== page) return gone(); throw error; }
        };
        e3.fetch = Object.assign(over, { under });
    };
    forgetLines();
    lay();
    return net;
}

/**
 * Saves of other pages, each of a page of its own: as many as push an earlier page out of what the record remembers.
 *
 * @param h - The harness
 * @param record - The record
 * @param mutation - A mutation of it that takes no arguments
 * @param n - How many
 */
export async function otherPagesSave(h: E3Harness, record: string, mutation: string, n: number): Promise<void> {
    const send = (from: Parameters<typeof workspaceRecordMutations>[4]["from"], saves: { mutation: string; args: Uint8Array[] }[]) =>
        workspaceRecordMutations(h.e3.apiUrl, h.e3.repo, h.workspace, record, { asks: [], close: false, from, saves, actor: none, limits: none }, { token: null, fetch: (h.e3.fetch as { under?: typeof globalThis.fetch }).under ?? h.e3.fetch });
    let since: RecordHeard = (await send(none, [])).heard;
    for (let i = 0; i < n; i++) since = (await send(some({ page: (i + 1).toString(16).padStart(16, "0"), since, first: 1n }), [{ mutation, args: [] }])).heard;
}

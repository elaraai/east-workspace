/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The session's banners (#1184): everything an editing session has to say
 * beyond its history bar's buttons — the bar repeats none of it, and every
 * host that draws the bar draws these. Each is driven from a real
 * session put in its state — a Save's conflicts and its refusal, a write
 * with no answer, a confirmation read that failed, drafts the source moved
 * under — and each leaves when its state does, without the host rendering
 * again. A session one of several in a history (#1194) titles each banner
 * with its source's name.
 */

import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { IntegerType, StringType, StructType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import { system } from "../theme/index.js";
import { formatters } from "../format/index.js";
import { liftDraft } from "./draft.js";
import { SessionBanners } from "./banners.js";
import type { HistoryAction } from "./HistoryBar.js";
import { editingMessages, SESSION_TEXT, type EditingMessages, type EditingWords } from "./messages.js";
import { EditSession, type EditIssue, type EditSessionBinding, type EntryVersion } from "./session.js";
import { keepDrafts, keptDraftsKey } from "./keep.js";
import { keptName, resetKept } from "../platform/kept.js";

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

const Run = StructType({ id: StringType, end: IntegerType });
const Draft = Editing.Types.Draft(Run);
type RunValue = ValueTypeOf<typeof Run>;
const WORDS: EditingWords = { ...formatters("en-US"), m: editingMessages };
const a: RunValue = { id: "a", end: 1n };
const place = some(variant("ordered", variant("start", null)));
const version = (run: RunValue): EntryVersion<string> => ({ draft: liftDraft(Draft, run), wire: run.id, place });
const issue = (entry: string, message: string): EditIssue => ({ entry, row: none, field: none, message });

/** A session over one run, its first gesture drafted, its Save answering as given. */
function drafted(overrides: Partial<EditSessionBinding<string>> = {}): EditSession<string> {
    const session = new EditSession<string>({
        sourceId: "runs", entryType: Run, draftType: Draft, idField: "id",
        apply: () => variant("applied", { revision: none }), patch: undefined, refresh: () => null, ...overrides,
    });
    session.observeBase(variant("snapshot", [a]));
    session.record([{ id: "a", before: version(a), after: version({ ...a, end: 2n }) }], "typed", "Edit a");
    return session;
}

function mount(session: EditSession<string>, props: { where?: (issue: EditIssue) => string; issueText?: (message: string) => string; name?: string } = {}) {
    const actions: HistoryAction[] = [];
    const view = render(
        <ChakraProvider value={system}>
            <SessionBanners session={session} words={WORDS} onAction={(action) => actions.push(action)} {...props} />
        </ChakraProvider>,
    );
    return { ...view, actions };
}

const kinds = (container: HTMLElement) => [...container.querySelectorAll("[data-session-banner]")].map((el) => el.getAttribute("data-session-banner"));
const banner = (container: HTMLElement, kind: string) => container.querySelector<HTMLElement>(`[data-session-banner="${kind}"]`);

test("a session with nothing to report shows no banner", () => {
    const { container } = mount(drafted());
    expect(kinds(container)).toEqual([]);
});

test("a Save's conflict names each issue's place, the first three of them and a count of the rest, in the collection's words", async () => {
    const issues = ["a", "b", "c", "d", "e"].map((id) => issue(id, `Changed since this edit began — last changed by ops`));
    const session = drafted({ apply: () => variant("conflict", issues) });
    await act(() => session.apply());
    const { container } = mount(session, { where: (i) => `Run ${i.entry}`, issueText: (message) => message.toUpperCase() });
    expect(kinds(container)).toEqual(["conflict"]);
    const conflict = banner(container, "conflict")!;
    expect(conflict.textContent).toContain(editingMessages.bannerConflict({ n: 5, count: "5" }));
    expect([...conflict.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
        "Run a: CHANGED SINCE THIS EDIT BEGAN — LAST CHANGED BY OPS",
        "Run b: CHANGED SINCE THIS EDIT BEGAN — LAST CHANGED BY OPS",
        "Run c: CHANGED SINCE THIS EDIT BEGAN — LAST CHANGED BY OPS",
        "and 2 more issues",
    ]);
});

test("a refusal gives its reasons; an issue about the source as a whole names no place", async () => {
    const session = drafted({ apply: () => variant("rejected", [issue("", "The write failed: a run may be ten hours at most")]) });
    await act(() => session.apply());
    const { container } = mount(session);
    expect(kinds(container)).toEqual(["rejected"]);
    expect(banner(container, "rejected")!.textContent).toContain(editingMessages.bannerRejected());
    expect([...banner(container, "rejected")!.querySelectorAll("li")].map((li) => li.textContent))
        .toEqual(["The write failed: a run may be ten hours at most"]);
});

test("a Save that could not be prepared says why, and its Retry sends it again: the session's own reason in the collection's words, a host's as it wrote it", () => {
    // Every message marked `⟦`: a word without the mark did not come from the words handed in.
    const marked: EditingWords = { ...WORDS, m: Object.fromEntries(Object.entries(editingMessages).map(([k, f]) =>
        [k, (p: never) => `⟦${(f as (p: never) => string)(p)}`])) as unknown as EditingMessages };
    for (const [error, said] of [[SESSION_TEXT.noRevision, `⟦${SESSION_TEXT.noRevision}`], ["Refused by the host", "Refused by the host"]] as const) {
        const session = drafted();
        session.error = error;
        const actions: HistoryAction[] = [];
        const { container, unmount } = render(<ChakraProvider value={system}>
            <SessionBanners session={session} words={marked} onAction={(action) => actions.push(action)} />
        </ChakraProvider>);
        expect(kinds(container), error).toEqual(["prepare"]);
        expect(banner(container, "prepare")!.querySelector("[data-banner-title]")!.textContent, error).toContain(`⟦${editingMessages.bannerRejected()}`);
        expect(banner(container, "prepare")!.textContent, error).toContain(said);
        fireEvent.click(banner(container, "prepare")!.querySelector("[data-banner-action]")!);
        expect(actions, error).toEqual(["apply"]);
        unmount();
    }
});

test("a write with no answer says so with its error, and its Retry sends the same request", async () => {
    const session = drafted({ apply: () => { throw new Error("The write got no answer"); } });
    await act(() => session.apply());
    const { container, actions } = mount(session);
    expect(kinds(container)).toEqual(["unknown"]);
    expect(banner(container, "unknown")!.textContent).toContain(editingMessages.bannerUnknown());
    expect(banner(container, "unknown")!.textContent).toContain("The write got no answer");
    fireEvent.click(banner(container, "unknown")!.querySelector("[data-banner-action]")!);
    expect(actions).toEqual(["apply"]);
});

test("a Save that is not in says why, in words of its own or in its source's, and to press Save wherever no automatic Save sends it again: none is on, or it waits for its person after such a reason", async () => {
    const reasons = {
        no_connection: ["No connection.", true], no_reason: ["", true], signed_out: ["You are signed out.", true],
        others_first: ["Others saved first at every try.", false], page_left: ["The page was left before this was sent.", false],
        server_failed: ["The server could not save this.", false],
    } as const;
    const ends = [
        ...(Object.keys(reasons) as (keyof typeof reasons)[]).map((why) => [variant(why, null), ...reasons[why]] as const),
        // A source's words, closed as a sentence whether or not they are one
        ...["You do not have access to this", "You do not have access to this."].map((words) => [variant("other", words), "You do not have access to this.", false] as const),
    ];
    for (const [why, reason, again] of ends) {
        const session = drafted({ apply: () => variant("not_saved", why) });
        await act(() => session.apply());
        const { container, unmount } = mount(session);
        const title = () => banner(container, "notSaved")!.querySelector("[data-banner-title]")!.textContent;
        const press = `${reason} Your changes are still here: press Save.`.trim();
        expect([kinds(container), title()], why.type).toEqual([["notSaved"], press]);
        expect(session.canApply, why.type).toBe(true);
        // Autosave turned on, and off again
        act(() => session.autosaves(true));
        expect(title(), why.type).toBe(again ? `${reason} Your changes are still here.`.trim() : press);
        act(() => session.autosaves(false));
        expect(title(), why.type).toBe(press);
        unmount();
    }
});

test("a change has one banner: where somebody has changed its row since a Save that is refused, not in, or not known, its conflict stands; chosen, a Save not known is said again, and one still out is said beside it", async () => {
    // Another's change of the same field, read since the Save's answer
    const theirs = variant("snapshot", [{ ...a, end: 9n }]);
    const met = async (apply: EditSessionBinding<string>["apply"]) => {
        const session = drafted({ apply });
        await act(() => session.apply());
        act(() => { session.reconcile(theirs, () => undefined); session.observeBase(theirs); });
        return { session, container: mount(session).container };
    };
    const unknown = await met(() => variant("unknown", null));
    expect(kinds(unknown.container)).toEqual(["conflicts"]);
    act(() => { unknown.session.settleAll("draft"); });
    expect(kinds(unknown.container)).toEqual(["unknown"]);
    // Theirs taken instead, nothing is left to save, and nothing to say; that taken back, the conflict waits again
    act(() => { unknown.session.undo(); unknown.session.settleAll("source"); });
    expect(kinds(unknown.container)).toEqual([]);
    act(() => { unknown.session.undo(); });
    expect(kinds(unknown.container)).toEqual(["conflicts"]);
    for (const answer of [variant("not_saved", variant("others_first", null)), variant("rejected", [issue("a", "At most 1")])]) {
        const notIn = await met(() => answer);
        expect(kinds(notIn.container), answer.type).toEqual(["conflicts"]);
        act(() => { notIn.session.settleAll("draft"); });
        expect(kinds(notIn.container), answer.type).toEqual([]);
    }
    // Chosen, sent with no answer, and the choice undone: the request is out still, and its Retry asks again
    const out = drafted({ apply: () => { throw new Error("The write got no answer"); } });
    out.observeBase(theirs);
    out.settleAll("draft");
    await act(() => out.apply());
    out.undo();
    expect(kinds(mount(out).container)).toEqual(["conflicts", "unknown"]);
});

test("a Save whose result could not be read back says why, and its Retry reads it again", async () => {
    const session = drafted();
    await act(() => session.apply());
    expect(session.status).toBe("reconciling");
    const { container, actions } = mount(session);
    // Confirming, nothing has gone wrong: no banner.
    expect(kinds(container)).toEqual([]);
    act(() => session.confirmFailed("The record could not be read"));
    expect(kinds(container)).toEqual(["confirm"]);
    expect(banner(container, "confirm")!.textContent).toContain("Saved — the result could not be read back");
    expect(banner(container, "confirm")!.textContent).toContain("The record could not be read");
    fireEvent.click(banner(container, "confirm")!.querySelector("[data-banner-action]")!);
    expect(actions).toEqual(["refresh"]);
    // The read gets through: the banner leaves.
    act(() => session.confirmFailed(undefined));
    expect(kinds(container)).toEqual([]);
});

test("drafts the source moved under, in a session that does not carry them over, are out of date, with Discard; after a conflict's banner, in that order", async () => {
    const session = drafted({ apply: () => variant("conflict", [issue("a", "Changed since this edit began")]), carryOver: false });
    await act(() => session.apply());
    act(() => session.observeBase(variant("snapshot", [{ ...a, end: 9n }])));
    const { container, actions } = mount(session);
    expect(kinds(container)).toEqual(["conflict", "stale"]);
    expect(banner(container, "stale")!.textContent).toContain(editingMessages.bannerStale());
    fireEvent.click(banner(container, "stale")!.querySelector("[data-banner-action]")!);
    expect(actions).toEqual(["discard"]);
});

test("a banner's action that takes the banners away leaves the focus on the frame's main — its first control — never on the page", async () => {
    const session = drafted({ apply: () => variant("conflict", [issue("a", "Changed since this edit began")]), carryOver: false });
    await act(() => session.apply());
    act(() => session.observeBase(variant("snapshot", [{ ...a, end: 9n }])));
    const { container } = render(
        <ChakraProvider value={system}>
            <div data-builder-frame="">
                <div data-frame-slot="toolbar"><button type="button">Filters</button></div>
                <div data-frame-slot="banners">
                    <SessionBanners session={session} words={WORDS} onAction={(action) => { if (action === "discard") session.discard(); }} />
                </div>
                <div data-frame-slot="main"><button type="button">Rows</button></div>
            </div>
        </ChakraProvider>,
    );
    const discard = banner(container, "stale")!.querySelector<HTMLElement>("[data-banner-action]")!;
    act(() => { discard.focus(); });
    await act(async () => {
        fireEvent.click(discard);
        await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });
    });
    expect(kinds(container)).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Rows");
});

test("a session one of several in a history titles each banner with its source's name, in the collection's words; with none, the titles name nothing", async () => {
    const session = drafted({ apply: () => variant("conflict", [issue("a", "Changed since this edit began")]), carryOver: false });
    await act(() => session.apply());
    act(() => session.observeBase(variant("snapshot", [{ ...a, end: 9n }])));
    const conflict = editingMessages.bannerConflict({ n: 1, count: WORDS.number(1) });
    const stale = editingMessages.bannerStale();
    const named = mount(session, { name: "Runs" });
    expect(kinds(named.container)).toEqual(["conflict", "stale"]);
    // Each banner's message, after its word: the title, named.
    const title = (container: HTMLElement, kind: string) => banner(container, kind)!.querySelector("[data-banner-title]")!.textContent!;
    expect(title(named.container, "conflict").startsWith(editingMessages.bannerSource({ source: "Runs", title: conflict }))).toBe(true);
    expect(title(named.container, "stale").startsWith(editingMessages.bannerSource({ source: "Runs", title: stale }))).toBe(true);
    expect(banner(named.container, "stale")!.querySelector("[data-banner-word]")!.textContent).toBe(editingMessages.bannerWord({ kind: "stale" }));
    named.unmount();
    const bare = mount(session);
    expect([title(bare.container, "conflict").startsWith(conflict), title(bare.container, "stale").startsWith(stale)]).toEqual([true, true]);
});

test("a banner leaves when what it reports does, following the session itself", async () => {
    const session = drafted({ apply: () => variant("conflict", [issue("a", "Changed since this edit began")]), carryOver: false });
    await act(() => session.apply());
    const { container } = mount(session);
    expect(kinds(container)).toEqual(["conflict"]);
    // The next gesture clears the conflict: the banners follow the session, with no render of their host.
    act(() => { session.record([{ id: "a", before: version({ ...a, end: 2n }), after: version({ ...a, end: 3n }) }], "typed", "Edit a"); });
    expect(kinds(container)).toEqual([]);
    act(() => session.observeBase(variant("snapshot", [{ ...a, end: 9n }])));
    expect(kinds(container)).toEqual(["stale"]);
    act(() => session.discard());
    expect(kinds(container)).toEqual([]);
});

test("drafts a reload would lose say so, and why; drafts a reload kept but could not restore say so too", () => {
    resetKept();
    window.sessionStorage.clear();
    const key = keptDraftsKey("", "runs", "runs.view");
    const kept = (): EditSession<string> => {
        const session = new EditSession<string>({
            sourceId: "runs", entryType: Run, draftType: Draft, idField: "id",
            apply: () => variant("applied", { revision: none }), patch: undefined, refresh: undefined,
        });
        keepDrafts(session, key, StringType);
        return session;
    };
    // The tab's storage refuses the draft: a reload would lose it.
    const refused = kept();
    refused.observeBase(variant("snapshot", [a]));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    refused.record([{ id: "a", before: version(a), after: version({ ...a, end: 2n }) }], "typed", "Edit a");
    const full = mount(refused);
    expect(kinds(full.container)).toEqual(["unkept"]);
    expect(banner(full.container, "unkept")!.textContent).toContain(editingMessages.bannerUnkept({ reason: "full" }));
    full.unmount();
    vi.restoreAllMocks();
    // Bytes this version does not read, kept from before a reload: not restored, and said so.
    resetKept();
    window.sessionStorage.setItem(keptName(key, { where: "tab" }), "AAECAwQF");
    const lost = mount(kept());
    expect(kinds(lost.container)).toEqual(["lost"]);
    expect(banner(lost.container, "lost")!.textContent).toContain(editingMessages.bannerLost({ reason: "unreadable" }));
});

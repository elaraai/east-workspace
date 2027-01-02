/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The page's lines ({@link RecordLine}): one for each record that it saves to, for as long as the page is open. Every view
 * that saves to a record goes through the same one, and a view or a provider that goes leaves it there. What a line has
 * sent and has no outcome of is kept in the tab, for the page that is loaded in it next.
 *
 * @packageDocumentation
 */

import { variant } from "@elaraai/east";
import { pathToString, type TreePath } from "@elaraai/e3-types";
import { workspaceRecordLine, type LineWord, type NotInEnd, type RecordHeard, type RecordLine, type RequestOptions } from "@elaraai/e3-api-client";
import { LATE_MS, endKept, flushAutosaves, kept, keptBytes, keptJson, keptRead, requestHandedInBefore, requestsWithoutAnswer, type Kept } from "@elaraai/east-ui-components/internal";

/** A line, with what its last caller gave: the options its requests are made with, and who hears its word. `gone`: a test has loaded the page again. */
interface PageLine { readonly line: RecordLine; readonly by: { options: () => RequestOptions; changed: (word: LineWord) => void; gone: boolean } }

/** The lines of each workspace, by the record. */
const lines = new Map<string, Map<string, PageLine>>();
/** Where the last statuses of each workspace had its records, by their paths. */
const stood = new Map<string, Map<string, RecordHeard>>();
let isOver = false;
// What is due is sent before the page is over. In a listener of its own: a browser finishes every step of a promise between
// two listeners, and an automatic Save takes a few to come to its line
globalThis.addEventListener?.("pagehide", () => { flushAutosaves(); });
// A page that was left is over: it sends and keeps what it has to, and nothing after that. Another page of the tab may have
// saved since. So where Back shows it again it takes no press, and is loaded again
globalThis.addEventListener?.("pagehide", () => {
    const all = [...lines.values()].flatMap((of) => [...of.values()]);
    for (const { line } of all) line.leave();
    isOver = true;
    const open = requestsWithoutAnswer(), never = open.filter((id) => !requestHandedInBefore(id) && !all.some(({ line }) => line.has(id)));
    // Beside those of the pages before it, which it may have had no time to ask about: but for the ones it has an answer of
    if (never.length > 0) keptNever().write([...(keptNever().read() ?? []).filter((id) => open.includes(id) || !requestHandedInBefore(id)), ...never]);
    endKept();
});
globalThis.addEventListener?.("pageshow", ({ persisted }) => {
    if (!persisted) return;
    document.documentElement.inert = true;
    window.location.reload();
});

const workspaceKey = (apiUrl: string, repo: string, workspace: string): string => JSON.stringify([apiUrl, repo, workspace]);
const keptLine = (workspace: string, record: string): Kept<Uint8Array> => kept(`record-line/${workspace}/${record}`, keptBytes, { where: "tab" });
/**
 * The Saves that a page was left with before they came to any line: one still being prepared, or an automatic one where a
 * script took the page away. They are not in, and never will be, as no page makes them again under their id.
 */
const keptNever = (): Kept<string[]> => kept("record-lines/never", keptJson(keptRead.texts), { where: "tab" });
const pathOf = (record: string): string => pathToString([variant("field", "records"), variant("field", record)]);

/**
 * What a Save comes to that a page before this one handed in, where its record's line doesn't know it.
 *
 * @param id - The Save's id
 * @returns Not saved, where it never came to a line, else not known; `undefined` for one that this page makes
 */
export function endBefore(id: string): NotInEnd | undefined {
    if (!requestHandedInBefore(id)) return undefined;
    return keptNever().read()?.includes(id) === true ? variant("not_saved", variant("page_left", null)) : variant("unknown", null);
}

/**
 * The page's line for a record.
 *
 * @param options - Read at each request, so a token that was renewed is used
 * @param changed - Told the line's word as it changes
 * @returns The line: the same one for every caller in the page
 */
export function pageLine(apiUrl: string, repo: string, workspace: string, record: string, options: () => RequestOptions, changed: (word: LineWord) => void): RecordLine {
    const at = workspaceKey(apiUrl, repo, workspace);
    let held = lines.get(at);
    if (held === undefined) lines.set(at, held = new Map<string, PageLine>());
    const was = held.get(record);
    if (was !== undefined) { was.by.options = options; was.by.changed = changed; return was.line; }
    const own = keptLine(at, record), by: PageLine["by"] = { options, changed: () => undefined, gone: false };
    const line = workspaceRecordLine(apiUrl, repo, workspace, record, () => by.options(), {
        kept: { read: own.read, write: (bytes) => { if (!by.gone) own.write(bytes); }, remove: () => { if (!by.gone) own.remove(); } },
        changed: (word) => { by.changed(word); }, late: LATE_MS,
    });
    // It asks where the record is before it sends. But a page that is left right after its first press sends over this
    const last = stood.get(at)?.get(pathOf(record));
    if (last !== undefined) line.hear(last);
    if (isOver) line.leave();
    // From here: as it is made it asks where the record is, which its caller reads for itself
    by.changed = changed;
    held.set(record, { line, by });
    return line;
}

/** Whether the page has a line for a record, or the page before it in this tab left Saves of it that have no outcome. */
export const hasLine = (apiUrl: string, repo: string, workspace: string, record: string): boolean => {
    const at = workspaceKey(apiUrl, repo, workspace);
    return lines.get(at)?.has(record) === true || keptLine(at, record).read() !== undefined;
};

/**
 * A workspace's status was answered.
 *
 * @param paths - The datasets it was asked for by name. Of a record that isn't among them it says nothing
 * @param records - Where each record of them is, by its path; omitted where nothing has changed since the last answer for the same paths
 */
export function linesHear(apiUrl: string, repo: string, workspace: string, paths: readonly TreePath[] = [], records?: ReadonlyMap<string, RecordHeard>): void {
    const asked = new Set(paths.map(pathToString)), at = workspaceKey(apiUrl, repo, workspace);
    if (records !== undefined) stood.set(at, new Map([...stood.get(at) ?? [], ...records]));
    for (const [record, { line }] of lines.get(at) ?? []) {
        const path = pathOf(record);
        if (records === undefined ? asked.has(path) : records.has(path)) line.hear(records?.get(path));
    }
}

/** A workspace's status was not, whatever stood in its way: what the lines heard of it isn't trusted. */
export function linesAway(apiUrl: string, repo: string, workspace: string): void {
    for (const { line } of lines.get(workspaceKey(apiUrl, repo, workspace))?.values() ?? []) line.away();
}

/** Lets every line go, as a page that is loaded again does: for a test. */
export function forgetLines(): void {
    for (const all of lines.values()) {
        for (const { by } of all.values()) by.gone = true;
    }
    lines.clear();
    stood.clear();
    isOver = false;
}

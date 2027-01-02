/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Plan's link kinds on the canvas (#1541, U10) — pure: each kind's links,
 * rows of the app's record, as the links the canvas draws.
 *
 * - **A link kind's link is a link of the canvas's list.** Its ends are its
 *   two events, each named as `Plan.eventRef` names one — its kind's slot at
 *   no path, its key the run — so the canvas finds each where it draws, the
 *   links focus gathers its rows, and a far end the cells do not hold is read
 *   by its key, all as for a link built in code (`root/events.ts`). Its
 *   quantity is its kind's.
 * - **Its key names its kind and its row**, as East prints a reference
 *   (`(kind="feed", key="F-1")`): no two kinds' links share one, an event's
 *   element none either — a link kind's slot is no event kind's — and what
 *   selects an event's element selects a link, and removes it, by the same
 *   text.
 * - **With its drafts in place**, by the one rule of a kind held whole
 *   (`draftsInPlace`): a stored link as drafted, one its draft deletes
 *   nowhere, one its draft adds after them — a link the Connect tool drew —
 *   and, through a carry-over, one the canvas last drew.
 * - **Saved beside the event kinds**: an editable kind — bound with its patch
 *   door — is a record of the shared editing, its session named by its slot,
 *   and its links are selected, drawn by Connect and removed. A kind read only
 *   draws its links as a link built in code is drawn: none is selected.
 * - **An event that moves under another key takes its links with it**
 *   (east-workspace#1709, `linkFollowing`): each link naming it is written to
 *   name its new key, in the gesture that moves it. A kind read only, or
 *   holding more links than are read, cannot follow: an event it may name
 *   stays under its key, the gesture refused, naming the kind.
 * - **Past the cap, none drawn**: a kind holding more links than an event
 *   kind's events are drawn under draws none of them, is named with how many
 *   it holds (`linksOver`), which the frame says in a notice, and Connect
 *   draws none of it. Its binding still reads its record whole: the cap
 *   bounds what is decoded and drawn, not what is read.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import type { PlanLinkKindType } from "@elaraai/e3-ui/internal";
import { parseEventRef, printEventRef } from "../../shared/schedule/event-ref.js";
import { draftedOf, draftsInPlace, type DraftedRowsByKind, type DraftedStanding } from "../../shared/schedule/drafted-rows.js";
import type { ScheduleChange, ScheduleEditingRecord, ScheduleFollowing, ScheduleRenumbered } from "../../shared/schedule/editing.js";
import { lowerWord } from "../../shared/schedule/words.js";
import type { PlanEventEditing } from "../edit/events.js";
import type { PlanLinkValue } from "../model.js";

const stringEqual = equalFor(StringType);

/** Whether a list of slots holds one, as East compares the two. */
const holdsSlot = (slots: readonly string[], slot: string): boolean => slots.some((one) => stringEqual(one, slot));

/** A link kind, as the payload carries it. */
export type PlanLinkKindValue = ValueTypeOf<PlanLinkKindType>;

/** A link's roles, as its kind reads them from its row: its two events and its quantity. */
export type PlanLinkRolesValue = ReturnType<PlanLinkKindValue["read"]>;

/** One kind's stored links, by their keys' text: each one's roles beside its row's bytes. */
export type PlanLinkStoredRows = ReadonlyMap<string, { readonly roles: PlanLinkRolesValue; readonly row: Uint8Array }>;

/** What a read of the link kinds holds: each kind's stored links, by its slot, and the kinds whose links are too many to read. */
export interface PlanLinkKindsRead {
    /** Each kind's stored links, by its slot: none of a kind past the cap. */
    readonly stored: ReadonlyMap<string, PlanLinkStoredRows>;
    /** The kinds holding more links than are read, by their slots, each with how many it holds. */
    readonly over: ReadonlyMap<string, bigint>;
}

/** No link kind. */
export const NO_LINK_KINDS: readonly PlanLinkKindValue[] = [];

/** Nothing read of the link kinds. */
export const NO_LINK_KINDS_READ: PlanLinkKindsRead = { stored: new Map(), over: new Map() };

/** No link of a link kind. */
export const NO_KIND_LINKS: readonly PlanLinkValue[] = [];

/** A link kind holding more links than are read: its slot, its name, and how many it holds. */
export interface PlanLinksOver {
    /** The kind's slot. */
    readonly kind: string;
    /** Its name. */
    readonly name: string;
    /** How many links its record holds. */
    readonly links: number;
}

/** No link kind holds more links than are read. */
export const NO_LINKS_OVER: readonly PlanLinksOver[] = [];

/**
 * A link kind's link's key on the canvas: its kind's slot and its row's key, as East prints a reference.
 *
 * @param slot - The link kind's slot
 * @param id - The link's key's text
 * @returns The key
 */
export function kindLinkKey(slot: string, id: string): string {
    return printEventRef({ kind: slot, key: id });
}

/** An event, as a link's end names it: its kind's slot and its key's text. */
export interface PlanLinkEnd {
    /** Its kind's slot. */
    readonly kind: string;
    /** Its key's text. */
    readonly key: string;
}

/**
 * Why a kind makes no link between two events: its `start` or its `end` holds no event of that kind — or, at its
 * `end`, no key that event's prints as; no `key` can be made for it, or its `rowKey` failed as it was built; the record
 * `held`s a link under the key its row builds; or its new row `failed` as it was made.
 */
export type PlanConnectRefusal = "start" | "end" | "key" | "held" | "failed";

/** The link a Connect makes: its key on the canvas, and the change that records its row. */
export interface PlanConnectMade {
    /** Its key on the canvas ({@link kindLinkKey}). */
    readonly key: string;
    /** Its row, whole, as one change of its kind's session. */
    readonly change: ScheduleChange;
}

/**
 * The link a Connect would draw between two events (#1541, U10): a new row of the kind's record, its ends their keys
 * and every other field its type's default, under a key its row builds (`rowKey`) or its session makes — by the app's
 * own rule where the kind gives one (`newKey`).
 *
 * @param kind - The link kind Connect draws
 * @param ends - The event it runs from, and the one it runs to
 * @param mint - Makes a new key's text for the kind's record; `undefined` where it can make none
 * @param holds - Whether the kind's record, its drafts in place, holds a row under a key's text
 * @param values - The values of the template the library holds for the kind, as its bytes; `undefined` for none held,
 *   each field but the ends then its type's default
 * @returns The link, or why the kind makes none
 */
export function connectLink(
    kind: PlanLinkKindValue, ends: { readonly from: PlanLinkEnd; readonly to: PlanLinkEnd },
    mint: (slot: string) => string | undefined, holds: (slot: string, id: string) => boolean, values?: Uint8Array | undefined,
): PlanConnectMade | { readonly refused: PlanConnectRefusal } {
    if (!holdsSlot(kind.ends.from, ends.from.kind)) return { refused: "start" };
    if (!holdsSlot(kind.ends.to, ends.to.kind)) return { refused: "end" };
    // The kind's own functions, run as a drag rests: its row, and the author's `rowKey` over it. One that throws makes no
    // link, and says so, where it would otherwise throw out of the drag.
    let made: ReturnType<PlanLinkKindValue["create"]>;
    try {
        made = kind.create(ends, values === undefined ? none : some(values));
    } catch (err) {
        console.error(`[Plan] ${kind.name}'s row for a new link failed:`, err);
        return { refused: "failed" };
    }
    if (made.type !== "some") return { refused: "end" };
    let id: string | undefined;
    try {
        id = kind.rowKey.type === "some" ? kind.rowKey.value(made.value) : mint(kind.key);
    } catch (err) {
        console.error(`[Plan] ${kind.name}'s key for a new link failed:`, err);
        return { refused: "key" };
    }
    if (id === undefined) return { refused: "key" };
    if (holds(kind.key, id)) return { refused: "held" };
    return { key: kindLinkKey(kind.key, id), change: { kind: kind.key, id, row: made.value, created: true } };
}

/**
 * The link kind and the row a canvas key names ({@link kindLinkKey}).
 *
 * @param kinds - The link kinds
 * @param key - A link's key on the canvas
 * @returns The kind and the link's key's text; `undefined` for a key that names no link kind's link — a link built in
 *   code, an event's element
 */
export function kindLinkOf(kinds: readonly PlanLinkKindValue[], key: string): { readonly kind: PlanLinkKindValue; readonly id: string } | undefined {
    if (kinds.length === 0) return undefined;
    const ref = parseEventRef(key);
    if (!ref.success) return undefined;
    const kind = kinds.find((one) => stringEqual(one.key, ref.value.kind));
    return kind === undefined ? undefined : { kind, id: ref.value.key };
}

/**
 * An event a link names, as the Plan names it to a viewer — the inspector's facts, Connect to…'s choices and Connect's
 * ghost: its title as its kind reads it, its drafts in place; its key as its kind's rows draw it
 * (`ScheduleEditing.drawnKey`) where the page holds no such event, or its read
 * fails.
 *
 * @param editing - What reads an event: the Plan's event editing
 * @param ref - The event, by its kind's slot and its key's text
 * @returns Its name
 */
export function linkEndTitle(editing: Pick<PlanEventEditing, "read" | "drawnKey">, ref: PlanLinkEnd): string {
    try {
        return editing.read(ref.kind, ref.key)?.item.title ?? editing.drawnKey(ref.kind, ref.key);
    } catch (err) {
        console.error(`[Plan] ${ref.kind}'s read of ${ref.key} failed; a link names it by its key:`, err);
        return editing.drawnKey(ref.kind, ref.key);
    }
}

/**
 * A gesture's label in the history over link kinds' links — canonical English, as every history's labels are: one link
 * by its kind's name (`Delete flow`), several by their count (`Delete 3 links`), and links with events by how many
 * there are of both (`Delete 4 selected`).
 *
 * @param verb - What the gesture does (`Delete`, `Edit`)
 * @param kinds - The kind of each link it reaches
 * @param events - How many events it reaches with them; none unless given
 * @returns The label
 */
export function linkStepLabel(verb: string, kinds: readonly PlanLinkKindValue[], events = 0): string {
    if (events > 0) return `${verb} ${kinds.length + events} selected`;
    return kinds.length === 1 ? `${verb} ${lowerWord(kinds[0]!.name)}` : `${verb} ${kinds.length} links`;
}

/**
 * Whether a link kind's links are made, changed and removed here: it is bound with its patch door, its session one of
 * the shared editing's. A kind read only (`Data.bind`) draws its links as links built in code are drawn: none is
 * selected, drawn by Connect or removed.
 *
 * @param kind - The link kind
 * @returns Whether it is edited here
 */
export function linkKindEdits(kind: PlanLinkKindValue): boolean {
    return kind.editable && kind.editing.type === "some";
}

/**
 * The link kinds edited here ({@link linkKindEdits}), in the payload's order.
 *
 * @param kinds - The link kinds
 * @returns Those edited here: the list given, where every one is
 */
export function editableLinkKinds(kinds: readonly PlanLinkKindValue[]): readonly PlanLinkKindValue[] {
    const edited = kinds.filter(linkKindEdits);
    return edited.length === kinds.length ? kinds : edited;
}

/**
 * The link kinds edited here, as records of the shared editing: a session each, named by its slot, with the app's rule
 * for a new link's key where its kind gives one.
 *
 * @param kinds - The link kinds
 * @returns The records
 */
export function linkKindRecords(kinds: readonly PlanLinkKindValue[]): ScheduleEditingRecord[] {
    return editableLinkKinds(kinds).flatMap((kind) => (kind.editing.type === "some"
        ? [{
            key: kind.key, name: kind.name, editing: kind.editing.value, entries: kind.entries, newKey: kind.newKey,
            rowKey: kind.rowKey, ready: kind.ready, locked: kind.locked, externalSources: kind.externalSources,
            solutionSource: kind.solutionSource, fields: kind.fields, together: kind.together,
        }]
        : []));
}

/**
 * How a Plan's links follow the events a gesture moves under the key their fields build (east-workspace#1709): each
 * link naming a moved event is written to name its new key — a stored link, or a drafted one — through its kind's own
 * `write`, in the same step. A link that cannot follow refuses the gesture, naming its kind: one of a kind read only
 * that names the event; and, of a kind holding more links than are read, whichever might.
 *
 * @param kinds - The link kinds
 * @param read - Each kind's stored links
 * @param drafted - Every kind's drafted rows (`useDraftedRows`)
 * @returns What the shared editing asks as a gesture moves a row
 */
export function linkFollowing(kinds: readonly PlanLinkKindValue[], read: PlanLinkKindsRead, drafted: DraftedRowsByKind): ScheduleFollowing {
    return (moved: ScheduleRenumbered) => {
        /** The key an event went on under, where the gesture moved it. */
        const under = (end: PlanLinkEnd): string | undefined => moved.get(end.kind)?.get(end.key);
        const changes: ScheduleChange[] = [];
        for (const kind of kinds) {
            // Only a kind whose ends may name a moved event's kind is asked.
            const names = [...moved.keys()].filter((slot) => holdsSlot(kind.ends.from, slot) || holdsSlot(kind.ends.to, slot));
            if (names.length === 0) continue;
            const stored = read.stored.get(kind.key);
            if (stored === undefined) {
                const slot = names[0]!;
                return { refused: kind.name, kind: slot, id: moved.get(slot)!.keys().next().value ?? "" };
            }
            // Each link as the Plan holds it: a stored one its drafts leave alone, then each they hold — none they delete.
            const drafts = draftedOf<PlanLinkRolesValue>(drafted, kind) ?? NO_DRAFTS;
            const held = [
                ...[...stored].flatMap(([id, link]) => (drafts.has(id) ? [] : [[id, link.roles] as const])),
                ...[...drafts].flatMap(([id, link]) => (link === undefined ? [] : [[id, link.roles] as const])),
            ];
            const edits = linkKindEdits(kind);
            for (const [id, roles] of held) {
                const from = under(roles.from);
                const to = under(roles.to);
                if (from === undefined && to === undefined) continue;
                if (!edits || roles.locked.type === "some") {
                    const named = from === undefined ? roles.to : roles.from;
                    return { refused: kind.name, kind: named.kind, id: named.key };
                }
                const ends = { from: from === undefined ? roles.from : { kind: roles.from.kind, key: from }, to: to === undefined ? roles.to : { kind: roles.to.kind, key: to } };
                changes.push({ kind: kind.key, id, rewrite: (row) => {
                    const written = kind.write(row, ends);
                    return written.type === "some" ? written.value : undefined;
                } });
            }
        }
        return { changes };
    };
}

/**
 * The event kinds the end of a link kind edited here may name, by their slots: an event of one may be named by a
 * drafted link, so its key is never re-made beneath it. A kind read only drafts no link, and holds no event's key.
 *
 * @param kinds - The link kinds
 * @returns The slots
 */
export function linkedEventKinds(kinds: readonly PlanLinkKindValue[]): ReadonlySet<string> {
    return new Set(editableLinkKinds(kinds).flatMap((kind) => [...kind.ends.from, ...kind.ends.to]));
}

/**
 * Reads each link kind's stored links — each kind's record read whole by its binding, its links decoded only within
 * the cap. Tracked where it is called: it reads each kind's record.
 *
 * @param kinds - The link kinds
 * @returns Each kind's stored links, and the kinds with more than are read
 */
export function readLinkKinds(kinds: readonly PlanLinkKindValue[]): PlanLinkKindsRead {
    if (kinds.length === 0) return NO_LINK_KINDS_READ;
    const stored = new Map<string, PlanLinkStoredRows>();
    const over = new Map<string, bigint>();
    for (const kind of kinds) {
        const rows = kind.rows();
        if (rows.type === "some") stored.set(kind.key, rows.value);
        else over.set(kind.key, kind.count());
    }
    return { stored, over };
}

/**
 * The link kinds holding more links than are read, in the payload's order: none of such a kind's links is drawn, and
 * the frame says how many it holds.
 *
 * @param kinds - The link kinds
 * @param read - What was read of them
 * @returns Each such kind — one empty list while there is none
 */
export function linksOver(kinds: readonly PlanLinkKindValue[], read: PlanLinkKindsRead): readonly PlanLinksOver[] {
    if (read.over.size === 0) return NO_LINKS_OVER;
    return kinds.flatMap((kind) => {
        const held = read.over.get(kind.key);
        return held === undefined ? [] : [{ kind: kind.key, name: kind.name, links: Number(held) }];
    });
}

/** An event, as a link's end names it: its kind's slot at no path, its key the run. */
function endOf(ref: PlanLinkRolesValue["from"]): PlanLinkValue["from"] {
    return { row: variant("entry", { series: ref.kind, path: [] }), run: ref.key };
}

/**
 * The link kinds' links as the canvas draws them, their drafts in place (see the module docs).
 *
 * @param kinds - The link kinds, in the payload's order
 * @param read - Each kind's stored links
 * @param drafted - Every kind's drafted rows (`useDraftedRows`)
 * @param standing - Which drafted rows stand, and what the canvas last drew, which these links replace
 * @returns The links, each kind's stored ones in their record's order, then those its drafts add
 */
export function kindLinks(kinds: readonly PlanLinkKindValue[], read: PlanLinkKindsRead, drafted: DraftedRowsByKind, standing: DraftedStanding): readonly PlanLinkValue[] {
    if (kinds.length === 0) return NO_KIND_LINKS;
    const out: PlanLinkValue[] = [];
    const drew = new Map<string, ReadonlySet<string>>();
    for (const kind of kinds) {
        const stored = read.stored.get(kind.key);
        if (stored === undefined) continue;
        const drafts = draftedOf<PlanLinkRolesValue>(drafted, kind) ?? NO_DRAFTS;
        for (const { key, roles } of draftsInPlace(kind.key, stored, drafts, standing, drew)) {
            out.push({ key: kindLinkKey(kind.key, key), from: endOf(roles.from), to: endOf(roles.to), quantity: roles.quantity });
        }
    }
    standing.drew(drew);
    return out.length === 0 ? NO_KIND_LINKS : out;
}

/** No draft of a kind. */
const NO_DRAFTS: ReadonlyMap<string, never> = new Map<string, never>();

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The toolbar says one thing at a time through a Save: while a Save is out, and
 * while the session reads back the batch e3 has written, the history bar says
 * so — its words, and Save busy with the live dot (#1573) — and the status line
 * waits; once it is read back, Save rests and the status line says what the
 * Save sent (AD4). It says so of a Save that landed and of no other: not of one
 * that met another session's change, though the session stands idle after it.
 * Over the Record's examples deployed to e3 itself.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East, SetType, StringType, variant, type ValueTypeOf } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/record/record";
import { conflictCards } from "../e3-web-mount.test-utils.js";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record": ex }, frame: 2000 });

/** The piece Add drafts: a bookshelf for the study, whole. */
const BOOKSHELF: ValueTypeOf<typeof ex.Piece> = { name: "Bookshelf", room: "Study", bench: 1n, finish: variant("bare", null) };

/** The joinery's pieces, a new one keyed after the record's own and drafted whole: the bookshelf. */
const pieces = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const record = $.let(Record.bind(ex.recordPieces));
    const newKey = $.const(East.function([SetType(StringType)], StringType, (_$2, taken) => East.str`J-${taken.size().add(101n)}`));
    const newRow = $.const(East.function([Record.Types.NewRow], Record.Types.Patch(ex.Piece), () => Record.patch(ex.Piece, BOOKSHELF)));
    return Record({
        record,
        title: "Joinery",
        noun: { singular: "piece", plural: "pieces" },
        columns: {
            name: Record.column.title(ex.Piece, { header: "Piece" }),
            room: Record.column.text(ex.Piece, { header: "Room" }),
        },
        newKey,
        newRow,
        name: "piecesSaved",
    });
})));

/** The toolbar's region. */
const toolbar = (container: HTMLElement) => slot(container, "toolbar")!;
/** The status line's words. */
const status = (container: HTMLElement) => toolbar(container).querySelector('[data-slot="status"]')?.textContent;
/** What the history bar says a Save is doing; `undefined` while it says nothing. */
const saying = (container: HTMLElement) => toolbar(container).querySelector('[data-slot="history"] [role="status"]')?.textContent;
/** A button of the history bar, by its name. */
const history = (container: HTMLElement, name: string) => within(toolbar(container)).getByRole("button", { name }) as HTMLButtonElement;
/** Whether Save shows a Save at work: busy, the live dot in its place. */
const busy = (container: HTMLElement) => {
    const save = history(container, editingMessages.apply());
    return save.getAttribute("aria-busy") === "true" && save.querySelector("[data-history-live]") !== null;
};

describe("the toolbar through a Save", () => {
    test("while the Save is out and the batch e3 wrote is read back, the history bar says so and Save is busy, and the status line waits; read back, Save rests and the status line says what the Save sent (AD4)", async () => {
        const { container } = await h.mount({ fn: pieces }, { storageKey: "record-saved" });
        const add = toolbar(container).querySelector<HTMLButtonElement>('[data-record-action="add"]')!;
        fireEvent.mouseDown(add, { button: 0 });
        fireEvent.click(add);
        await settle();
        expect(status(container)).toBe("Added a piece");
        // Save: e3 writes the batch, its answer held on the way back; then what reads the record after it, held.
        const answer = h.e3.holdAnswers((request) => request.kind === "mutate" && request.record === ex.recordPieces.name);
        await act(async () => { fireEvent.click(history(container, editingMessages.apply())); });
        await answer.holding;
        expect([saying(container), busy(container), status(container)]).toEqual([editingMessages.historyStatus({ status: "applying" }), true, ""]);
        const reading = h.e3.hold((request) => request.kind === "status" || (request.kind !== "mutate" && request.dataset === `records.${ex.recordPieces.name}`));
        await act(async () => { answer.release(); });
        await reading.holding;
        // Written, and read back: the history bar alone says so.
        await waitFor(() => expect(saying(container)).toBe(editingMessages.historyStatus({ status: "reconciling" })));
        expect([busy(container), status(container)]).toEqual([true, ""]);
        await act(async () => { reading.release(); });
        await settle();
        await waitFor(() => expect(status(container)).toBe("Applied 1 new piece"));
        expect([saying(container), busy(container)]).toEqual([undefined, false]);
        expect([...(await h.read(ex.recordPieces)).keys()]).toEqual(["J-101", "J-102", "J-103", "J-104"]);
    });

    /** The crew of the conflicts example, mounted. */
    const crew = async (storageKey: string) => {
        const { container } = await h.mount(ex.recordConflicts, { storageKey });
        await waitFor(() => expect(level(container, "C-003")).not.toBeNull());
        return container;
    };
    /** A member's forklift level, a press of which is the next one. */
    const level = (container: HTMLElement, id: string) => container.querySelector(`[data-record] [data-row-id="${id}"] [data-slot="cell"][data-key="forklift"]`);
    const step = async (container: HTMLElement, id: string) => {
        const at = level(container, id)!.querySelector("[data-step-value]")!;
        fireEvent.mouseDown(at, { button: 0 }); fireEvent.mouseUp(at, { button: 0 }); fireEvent.click(at);
        await settle();
    };
    const save = (container: HTMLElement) => fireEvent.click(history(container, editingMessages.apply()));
    const levels = async () => [...(await h.read(ex.recordConflictCrew)).values()].map((member) => member.forklift);
    /** Another session sets B. Ellis's level. */
    const theirs = (now: ValueTypeOf<typeof ex.recordConflictCrew.type>) => { const next = new Map(now); next.set("C-002", { ...next.get("C-002")!, forklift: "2" }); return next as typeof now; };
    const conflicts = (container: HTMLElement) => waitFor(() => expect(container.querySelector("[data-conflicts]")).not.toBeNull());

    test("a Save of two members' levels, of which another session has changed one by then, is not in: the banner says that it conflicts, and the status line says nothing of a Save. With the choice made and Save pressed again it is in, and the status line says so", async () => {
        const c = await crew("record-met-conflict");
        await step(c, "C-002"); await step(c, "C-003");
        await h.race(ex.recordConflictCrew, () => { save(c); }, theirs);
        await conflicts(c);
        expect([await levels(), status(c)]).toEqual([["2", "2", "1"], ""]);
        const [card] = await conflictCards(c);
        await act(async () => { fireEvent.click(card!.radio("draft")); });
        await settle();
        await act(async () => { save(c); });
        await waitFor(() => expect(status(c)).toBe("Applied 2 changes to 2 crew members"));
        expect(await levels()).toEqual(["2", "1", "2"]);
    });

    test("a Save that lands is said to be, though another member's level, changed here while it was out, meets another session's as it does", async () => {
        const c = await crew("record-lands-beside-conflict");
        await step(c, "C-003");
        const answer = h.e3.holdAnswers((request) => request.kind === "mutate" && request.record === ex.recordConflictCrew.name);
        await act(async () => { save(c); });
        await answer.holding;
        await step(c, "C-002");
        await h.patch(ex.recordConflictCrew, theirs(await h.read(ex.recordConflictCrew)));
        await act(async () => { answer.release(); });
        await conflicts(c);
        await waitFor(() => expect(status(c)).toBe("Applied 1 change to 1 crew member"));
        expect(await levels()).toEqual(["2", "2", "2"]);
    });
});

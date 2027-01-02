/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Library of the board (#2094, #2095): a tab for each slot the app
 * lists — a kind's requests, in the kind's own nouns, groups and drags, or the
 * resources of the slot that holds, with their stock or their load. Its cards
 * are made over the board's kinds by `panel-library-cards.ts`, and drawn in
 * `library.tsx`'s pane.
 *
 * Each tab follows its slot's part of the rail. A card drags as the board's
 * own grips do (`panels-drag.ts`), its key its grip's. A press on a request
 * still to book picks it, and with a free place of its kind selected its foot
 * books it there; on one allocated, it selects its booking; on a resource, the
 * resource. While something asks which resources fit — a request picked, or a
 * link on its way to one — the resources tab lists those that do, best first,
 * each with the fit's reason; with a request picked a press on one books it
 * there, and the pick's chip lets it go.
 *
 * While Colour by is on (east-workspace#2172) a request's card has its colour
 * as its booking on the panels does, by the requests' own colourings; one
 * picked, one whose booking is selected and one taken off the plan keep their
 * own look, and their swatch alone shows it.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { Box } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import { usePersistedState, type BuilderFrameDock, type LibraryCardExtras, type LibraryGroupMark, type LibraryItemValue } from "@elaraai/east-ui-components";
import { SliceFieldChip, keptRead, narrowedCount } from "@elaraai/east-ui-components/internal";
import { sourceTab, type SourceTab } from "../shared/schedule/source-tab.js";
import { bookingCode, codeOf } from "./inspector-model.js";
import { LibraryPane, foundCards, libraryItem, reasonOf, requestCardExtras, type PaneAction, type ResourceCard, type ResourceFits } from "./library.js";
import { a, one, other, type Noun } from "./nouns.js";
import { panelRequestCards, panelResourceCards, requestOnto, resourceOnto, type PanelRequestCard } from "./panel-library-cards.js";
import { binNoun, colorTitle, quantityText, requestLook, requestsRun, whenText, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { holdsFor, panelGripKey, panelGripOf, panelLibraryId, panelTargetKey, type PanelCardGrip, type PanelTarget } from "./panels-drag.js";

const sameKey = equalFor(StringType);
/** The open tab, as storage keeps it. */
const readTab = keptRead.record<{ tab: string }>({ tab: keptRead.string });
/** No tab opened yet: the first. */
const NO_TAB = { tab: "" };

/** What the Library takes beside the board. */
export interface PanelsLibraryArgs { readonly narrow: boolean }

/** A tab of a kind's requests: of every kind that books from its slot, one after another. */
interface RequestsTab { readonly type: "requests"; readonly slot: string; readonly noun: Noun; readonly kinds: readonly KindBoard[]; readonly cards: readonly PanelRequestCard[]; readonly tab: SourceTab<PanelRequestCard> }
/** A tab of the resources of a slot that holds. */
interface ResourcesTab { readonly type: "resources"; readonly slot: string; readonly noun: Noun; readonly holder: HolderBoard; readonly cards: readonly ResourceCard[]; readonly tab: SourceTab<ResourceCard> }

/** What asks which resources of a slot fit: a request, or a booking's link on its way. */
interface Finding {
    /** The fits, once they are known; `undefined` while they are on their way. */
    readonly fits: ResourceFits | undefined;
    /** What is picked, as its chip says it: `D-12 · 24 pal`; `undefined` for a drag, which its drop ends. */
    readonly picked: string | undefined;
}

/** What is asking about a slot's resources now; `undefined` with nothing, or where no answer is coming. */
function findingOf(board: PanelsBoard, holder: HolderBoard): Finding | undefined {
    const { drag: { subject, grip, fits, pending }, pick } = board;
    // A booking dragged whole, or when it lands, goes to no other resource; a resource goes to a booking.
    if (subject === undefined || subject.type === "resource" || subject.type === "body" || subject.type === "land") return undefined;
    const kind = board.kindOf(subject.kind);
    // Across, what a resource takes is an amount in each of its bins: no fit is asked which it goes on.
    if (kind === undefined || kind.across || !sameKey(kind.holder, holder.slot) || kind.fit.error !== undefined) return undefined;
    return { fits: pending ? undefined : { resources: fits }, picked: grip !== undefined || pick === undefined ? undefined : pickedText(board, pick) };
}

/** A picked card in words: `D-12 · 24 pal`. */
function pickedText(board: Pick<PanelsBoard, "kindOf">, pick: PanelCardGrip): string | undefined {
    if (pick.type === "resource") return undefined;
    const kind = board.kindOf(pick.kind);
    if (kind === undefined) return undefined;
    const booking = pick.type === "removed" ? kind.held.bookings.get(pick.booking) : undefined;
    const code = pick.type === "request" ? codeOf(kind.context, pick.request) : booking === undefined ? pick.booking : bookingCode(kind.context, booking, kind.value.labels);
    const quantity = pick.type === "request" ? kind.context.requests.get(pick.request)?.quantity : booking?.quantity;
    return quantity === undefined ? code : `${code} · ${quantityText(quantity, kind.context.unit)}`;
}

/** What a picked request's foot does: where its button books it. */
interface PickAction extends PaneAction { readonly target?: PanelTarget | undefined }

/**
 * What the foot says of the request picked (§5.12, A53): with a free place of its kind selected, or a booking of its kept for
 * no request, a button that books it there; else how to book it.
 */
function pickActionOf(board: PanelsBoard): PickAction | undefined {
    const { pick, selection, drag, day } = board;
    // A resource picked is held in the free bin selected, for no request yet, where its kind's fit judges that.
    const holds = selection?.type === "slot" ? board.kindOf(selection.kind) : undefined;
    if (selection?.type === "slot" && holds !== undefined && holdsFor(holds, pick) && holds.commands.canEdit()) {
        const target: PanelTarget = { type: "lane", kind: holds.slot, lane: selection.lane, at: selection.at }, verdict = drag.verdict(pick, target);
        const lane = holds.value.lanes.find(({ key }) => sameKey(key, selection.lane))?.label ?? selection.lane;
        const label = `Reserve ${lane} ${whenText(selection.at, day)} on ${board.holderOf(pick.slot)?.byKey.get(pick.resource)?.label ?? pick.resource}`;
        return verdict.allowed ? { note: verdict.pending ? "checking fits…" : verdict.reason ?? "", button: { label, disabled: verdict.pending }, target }
            : { note: `Can’t: ${verdict.reason ?? verdict.caption}`, tone: "warning", button: { label, disabled: true } };
    }
    const kind = pick === undefined || pick.type === "resource" ? undefined : board.kindOf(pick.kind);
    if (pick === undefined || kind === undefined || !kind.commands.canEdit()) return undefined;
    const { labels, lanes } = kind.value, says = pickedText(board, pick)!;
    const into = (lane: string, at: Date) => `Book into ${lanes.find(({ key }) => sameKey(key, lane))?.label ?? lane} ${whenText(at, day)}`;
    if (selection?.type === "slot" && sameKey(selection.kind, kind.slot)) {
        const target: PanelTarget = { type: "lane", kind: kind.slot, lane: selection.lane, at: selection.at }, verdict = drag.verdict(pick, target), label = into(selection.lane, selection.at);
        return verdict.allowed ? { note: `${says} · then choose its ${one(labels.resource)}`, button: { label, disabled: verdict.pending }, target }
            : { note: `Can’t: ${verdict.reason ?? verdict.caption}`, tone: "warning", button: { label, disabled: true } };
    }
    const kept = selection?.type === "booking" && sameKey(selection.kind, kind.slot) ? kind.plan.bookings.get(selection.id) : undefined;
    if (selection?.type === "booking" && kept?.request.type === "none") {
        const target: PanelTarget = { type: "booking", kind: kind.slot, booking: selection.id }, verdict = drag.verdict(pick, target), label = into(kept.lane, kept.at);
        const [on] = kept.allocations.keys(), name = on === undefined ? undefined : board.holderOf(kind.holder)?.byKey.get(on)?.label ?? on;
        return verdict.allowed ? { note: name !== undefined && verdict.reason !== undefined ? `${labels.reserved} on ${name} · ${verdict.reason}` : `${says} · ${verdict.caption}`, button: { label, disabled: verdict.pending }, target }
            : { note: `Can’t: ${verdict.reason ?? verdict.caption}`, tone: "warning", button: { label, disabled: true } };
    }
    const table = board.window.view.layout === "table";
    if (kind.across && !table) return { note: `Click ${a(labels.lane)}’s bin to book ${says} from it.` };
    return { note: table ? `Click a free row to book ${says} there.` : `Click a free ${one(labels.lane)} ${one(binNoun(kind.bin))}, or a ranked ${one(labels.resource)}, to book ${says} there.` };
}

/** What every tab's pane is given. */
interface PaneProps { readonly board: PanelsBoard; readonly narrow: boolean; readonly action: PickAction | undefined }

/** The Library's shared pane over a tab of the board's: its list's id, its drags, its foot, and a press on a card, the same function while what it does moves. */
function usePane({ board, narrow, action }: PaneProps, slot: string, press: (key: string) => void) {
    const { drag, pick } = board, { arm } = drag;
    const latest = useRef(press);
    latest.current = press;
    const onClick = useCallback((key: string): null => { latest.current(key); return null; }, []);
    const onArm = useCallback((key: string) => { const grip = panelGripOf(key); if (grip !== undefined) arm(grip); }, [arm]);
    const draggable = drag.enabled && !narrow, target = action?.target, { askAt } = drag;
    // What the foot's button would do is asked as it is offered: a reservation's fill has a question of its own.
    const asks = target === undefined ? undefined : panelTargetKey(target);
    useEffect(() => {
        if (target !== undefined) askAt(target);
        // The key stands for where the card would go.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [asks, askAt]);
    return {
        draggable,
        pane: {
            styles: board.styles, name: slot, library: panelLibraryId(drag.surface, slot), onClick, onArm: draggable ? onArm : undefined, action,
            onAction: () => { if (pick !== undefined && target !== undefined) board.drop(pick, target); },
        },
    };
}

/** A tab of requests. */
function RequestsPane(props: PaneProps & { readonly of: RequestsTab }) {
    const { board, narrow, action, of: { slot, noun, kinds, cards, tab } } = props, { pick, selection, color: { look: lookOf } } = board;
    const picked = pick === undefined ? undefined : panelGripKey(pick), chosen = selection?.type === "booking" ? selection : undefined;
    /** Whether the booking selected is one of a card's. */
    const holds = (card: PanelRequestCard) => chosen !== undefined && sameKey(chosen.kind, card.slot) && card.bookings.some(id => sameKey(id, chosen.id));
    const { draggable, pane } = usePane(props, slot, key => {
        const card = cards.find(held => sameKey(held.key, key));
        if (card === undefined) return;
        if (card.grip === undefined) {
            // One allocated selects its booking, the first of several; pressed again, it lets it go.
            if (holds(card)) board.select(undefined); else board.inspect({ type: "booking", kind: card.slot, id: card.bookings[0]! });
            return;
        }
        // A free place of its kind, or a booking of its kept for no request, stays selected: its foot books the card there.
        const kept = selection?.type === "slot" ? sameKey(selection.kind, card.slot)
            : chosen !== undefined && sameKey(chosen.kind, card.slot) && board.kindOf(card.slot)?.plan.bookings.get(chosen.id)?.request.type === "none";
        if (!kept && selection !== undefined) board.select(undefined);
        board.setPick(picked !== undefined && sameKey(picked, card.key) ? undefined : card.grip);
    });
    const items = tab.cards.map((card): LibraryItemValue => libraryItem(card, {
        draggable: draggable && card.grip !== undefined,
        placed: card.grip !== undefined ? picked !== undefined && sameKey(picked, card.key) : holds(card),
    }));
    const extras = useMemo(() => {
        const byKey = new Map(cards.map(card => {
            const { commands, value } = kinds.find(kind => sameKey(kind.slot, card.slot))!;
            return [card.key, { card, value, plain: requestCardExtras(card, commands.canEdit() ? commands.unbook : undefined) }] as const;
        }));
        // What a card is drawn by is one object until its colour or its state moves, so no other card is drawn again with it.
        const colored = { rest: new Map<string, LibraryCardExtras>(), placed: new Map<string, LibraryCardExtras>() };
        return (item: LibraryItemValue): LibraryCardExtras | undefined => {
            const made = colored[item.placed ? "placed" : "rest"], of = byKey.get(item.key), known = made.get(item.key);
            if (of === undefined || known !== undefined) return known;
            const look = requestLook({ look: lookOf }, of.value, of.card.request, item.placed || of.card.kind === "removed");
            const extras = look === undefined ? of.plain : { ...of.plain, title: colorTitle(of.card.tip, look), color: { props: look.props, swatch: look.swatch, said: look.said } };
            made.set(item.key, extras);
            return extras;
        };
    }, [cards, kinds, lookOf]);
    const overdue = kinds.map(kind => kind.value.labels.groups.overdue).join("\u0000");
    const groupMark = useCallback((label: string): LibraryGroupMark | undefined => overdue.split("\u0000").includes(label) ? { icon: "triangle-exclamation", label, tone: "warning" } : undefined, [overdue]);
    const { layout } = board.window.view;
    const hint = narrow ? `Select ${a(noun)}, then Book` : layout === "table" ? `Drag onto a row’s ${one(noun)} cell` : `Drag onto ${requestOnto(kinds[0]!, layout)}`;
    // Another kind's request picked is no card of this tab's: its foot is under its own.
    const mine = pick !== undefined && pick.type !== "resource" && kinds.some(kind => sameKey(kind.slot, pick.kind));
    return <LibraryPane {...pane} noun={noun} items={items} tab={tab} extras={extras} groupMark={groupMark} search={`Find ${a(noun)}`} hint={hint} action={mine ? action : undefined} />;
}

/** The resources a tab lists: those the rail shows, or, while something asks, those of them that fit, best first. */
const listed = ({ tab }: ResourcesTab, finding: Finding | undefined): readonly ResourceCard[] => finding?.fits === undefined ? tab.cards : foundCards(tab.cards, finding.fits);

/** A tab of resources. */
function ResourcesPane(props: PaneProps & { readonly of: ResourcesTab; readonly finding: Finding | undefined }) {
    const { board, narrow, finding, of } = props, { slot, noun, holder, cards, tab } = of, { selection } = board, { layout } = board.window.view;
    const fits = finding?.fits, shown = listed(of, finding), chosen = selection?.type === "resource" && sameKey(selection.slot, slot) ? selection.key : undefined;
    const held = board.pick?.type === "resource" && sameKey(board.pick.slot, slot) ? board.pick.resource : undefined;
    const { draggable, pane } = usePane(props, slot, key => {
        const grip = panelGripOf(key);
        if (grip?.type !== "resource") return;
        // With a request picked, one of the resources it fits books it there, as its row on the panel does.
        if (board.pick !== undefined && finding?.picked !== undefined && fits?.resources.get(grip.resource)?.type === "fits" && board.editable) {
            board.drop(board.pick, { type: "resource", slot, resource: grip.resource });
            return;
        }
        // With a free bin selected that it may be held in, it is picked: the bin stays selected, and its foot holds it there.
        const free = selection?.type === "slot" ? board.kindOf(selection.kind) : undefined;
        if (free !== undefined && holdsFor(free, grip) && free.commands.canEdit()) { board.setPick(held !== undefined && sameKey(held, grip.resource) ? undefined : grip); return; }
        if (chosen !== undefined && sameKey(chosen, grip.resource)) board.select(undefined); else board.inspect({ type: "resource", slot, key: grip.resource });
    });
    const keyOf = useCallback((resource: string) => panelGripKey({ type: "resource", slot, resource }), [slot]);
    const items = shown.map((card): LibraryItemValue => libraryItem({ ...card, key: keyOf(card.key) }, { draggable, placed: [chosen, held].some(at => at !== undefined && sameKey(at, card.key)) }));
    // A card that fits says why; every other, what its resource has.
    const extras = useMemo(() => {
        const byKey = new Map(cards.map((card): [string, LibraryCardExtras] => [keyOf(card.key),
            (fits === undefined ? undefined : reasonOf(fits, card)) ?? { title: card.tip, figure: card.figure, ...(card.line.text === "" ? {} : { note: card.line }) }]));
        return (item: LibraryItemValue) => byKey.get(item.key);
    }, [cards, keyOf, fits]);
    // With none that fit, the tab says so — the pick's chip, not Clear filters, lets it go — unless the rail left it nothing.
    const narrowing = fits === undefined || tab.narrowing?.emptied === true ? tab.narrowing
        : { empty: { title: `No ${one(noun)} fits`, description: `Clear the pick to see the ${other(noun)} the rail shows.` }, emptied: shown.length === 0 };
    const busy = finding !== undefined && fits === undefined, picked = finding?.picked;
    const hint = narrow ? `Select ${a(holder.kinds[0]!.value.labels.request)}, then Book` : `Drag onto ${resourceOnto(holder, layout)}`;
    const clear = () => board.setPick(undefined);
    return <LibraryPane {...pane} noun={noun} items={items} tab={{ narrowing, empty: tab.empty, pane: busy ? { ...tab.pane, "aria-busy": true } : tab.pane }} extras={extras}
        search={`Find ${a(noun)}`} hint={hint} head={picked !== undefined && <Box css={board.styles.paneFoot} data-allocation-find="">
            <SliceFieldChip label={`Fits · ${picked}`} aria-label={`Clear pick · ${picked}`} active removeLabel="Clear pick" onRemove={clear} onClick={clear} />
        </Box>} />;
}

/**
 * The start pane of the board.
 *
 * @param board - The board
 * @param args - Whether the board is narrow
 * @returns The pane; `undefined` for a board with no Library tab
 */
export function usePanelsLibrary(board: PanelsBoard, { narrow }: PanelsLibraryArgs): BuilderFrameDock | undefined {
    const { payload, kinds, holders, slots, day, format, storageKey } = board, { layout } = board.window.view;
    const { state: { tab: opened }, setState: setOpened } = usePersistedState<{ tab: string }>(`${storageKey}.library.tab`, NO_TAB, readTab);
    const { library, stock } = payload;
    const tabs = useMemo(() => library.flatMap((entry): (RequestsTab | ResourcesTab)[] => {
        if (entry.type === "requests") {
            const slot = entry.value, { noun, source } = slots.get(slot)!, of = kinds.filter(kind => sameKey(kind.value.source, slot));
            const cards = of.flatMap(kind => panelRequestCards(kind, day, layout));
            return [{ type: "requests", slot, noun, kinds: of, cards, tab: sourceTab({ cards, keyOf: card => card.request, shown: source, noun: other(noun), words: format }) }];
        }
        return holders.map((holder): ResourcesTab => {
            const cards = panelResourceCards(holder, { day, layout, stock });
            return { type: "resources", slot: holder.slot, noun: holder.noun, holder, cards, tab: sourceTab({ cards, keyOf: card => card.key, shown: holder.source, noun: other(holder.noun), words: format }) };
        });
    }), [library, stock, slots, kinds, holders, day, layout, format]);
    if (tabs.length === 0) return undefined;
    const action = pickActionOf(board);
    const drawn = tabs.map(of => {
        // A run of the app's optimiser that booked a request of the tab's kinds, or returned one, flashes its count (#1409).
        if (of.type === "requests") return { of, badge: of.tab.cards.length, dock: {
            key: of.slot, label: of.noun.other, count: of.tab.count, flash: requestsRun(board, of.kinds), body: <RequestsPane board={board} narrow={narrow} action={action} of={of} />,
        } };
        const finding = findingOf(board, of.holder), badge = listed(of, finding).length;
        return { of, badge, dock: {
            key: of.slot, label: of.noun.other, count: finding?.fits === undefined ? of.tab.count : narrowedCount(format, badge, of.cards.length, true),
            body: <ResourcesPane board={board} narrow={narrow} action={finding?.picked !== undefined || (board.pick?.type === "resource" && sameKey(board.pick.slot, of.slot)) ? action : undefined} of={of} finding={finding} />,
        } };
    });
    const open = drawn.find(({ of }) => sameKey(of.slot, opened)) ?? drawn[0]!, late = open.of.type === "requests" && open.of.tab.cards.some(card => card.kind === "overdue") ? open.of : undefined;
    return {
        label: "Library", icon: "layer-group", size: "264px", tabs: drawn.map(({ dock }) => dock), tab: open.of.slot, onTabChange: tab => setOpened({ tab }), persist: "local", badge: open.badge,
        ...(late === undefined ? {} : { mark: { icon: "triangle-exclamation", label: `${late.kinds[0]!.value.labels.groups.overdue} ${one(late.noun)}`, tone: "warning" as const } }),
    };
}

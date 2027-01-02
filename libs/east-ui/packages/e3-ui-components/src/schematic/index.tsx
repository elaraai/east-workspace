/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `EastChakraSchematic` — the Schematic (#1384, #1386, #1387, `Schematic
 * Builder Spec.md` §6): the one Schematic, laid out in its `BuilderFrame`
 * wherever it is used, as the Flowchart is. There is no other Schematic: no
 * canvas without the frame, and no toolbar but its one.
 *
 * It registers itself against the `Schematic` extension
 * (`Schematic.Component`) as the module loads. It draws the app's own records
 * (#1386): its reader (`data.ts`), in a component of its own, reads each
 * kind's rows and hands the frame what the canvas draws (`canvas/drawn.ts`),
 * each entity named by its kind's slot and its key. The frame places its parts
 * in its regions over one shared state — what was read, the tool held, what
 * the layers do, and whether anything is selected:
 *
 * - **the toolbar** — the Schematic's items (`useSchematicToolbarItems`,
 *   `toolbar.tsx`) on the frame's one folding row, in §6.1's order: the rail
 *   over its `Slice.bindRecords` and its summary, the tools, Zoom − / + and
 *   Fit, Find over every item kind's record by key (`find.ts`, #1404) — a pick
 *   of an item the rail's filters leave out clearing the choices that do,
 *   flying to it and selecting it once the narrowing they leave draws it, as
 *   every builder's hidden pick does (`shared/schedule/hidden-pick.tsx`), and
 *   one on a hidden layer or with no position flown to where it stands, the
 *   footer saying why — and the steps through the items while something is
 *   selected.
 *   The tool held and the link kind Connect draws are the viewer's, kept under
 *   the Schematic's `id` (`tools.ts`). ⌘F, or Ctrl+F, anywhere in the frame
 *   focuses Find. The app's own items (`toolbarItems`, east-workspace#1844)
 *   stand among them — a start item leading the row, which has no title, an
 *   end item before the history — drawn and folded by the builders' shared
 *   part (`../shared/toolbar-items.tsx`);
 * - **main** — the canvas (`canvas/view.tsx`), filling main, the minimap and
 *   the scale bar on it and no control of its own; the toolbar drives its
 *   camera and its steps through its handle;
 * - **the footer** — only what is live (`footer.tsx`): a kind drawn as its
 *   density, how many rows it shades in the view; why a gesture was refused;
 *   each Save's notice; and where Find's last pick landed off the canvas, why.
 *   The drawing's counts and each record's last save are the inspector's
 *   (`counts.ts`), the changes waiting on Save the history's;
 * - **the banners** — each record's session's (`SessionBanners`), titled by
 *   its kind, and each source the library follows whose narrowing could not be
 *   read, with Retry. A kind's read that fails is said once where it happened
 *   (#1398, CL11): on the canvas, at the top-left in view of the area it failed
 *   reading — the canvas's own top-left for a kind read whole or the drawing's
 *   read — with Retry, and in the footer's line: a kind read through its
 *   source of the slice asks the source again, and one read whole is read
 *   again;
 * - **the library** — the start pane, when `library` lists a tab (#1389,
 *   `library.tsx`): every kind's templates, the item kinds' backlog, the
 *   zones' Index — the zone the viewport is in marked, a row's click flying
 *   to what it names — the Layers tab, whose choices the canvas obeys
 *   (`layers-view.ts`), and the author's tabs, each following the source of
 *   the rail it names (`FollowSources`), whose failed narrowing is a banner
 *   with Retry. Which card each tab has selected is the frame's: the
 *   template selected is what a Connect's new link or net takes its fields
 *   from (§4.3);
 * - **the drops** (#1390, `use-drop.ts`): the library's cards land on the
 *   canvas, the Schematic's drop target — an item template adding an item
 *   where it lands, a backlog row placed there, a link or net template
 *   writing its values over a link or a net of its kind, an author's card
 *   setting its fields on an entity of the kind its patch names — each one
 *   step of the history, an item it adds or places selected; ⏎ on a card,
 *   and on a touch screen a tap on the selected card, drops it on the
 *   selection or at the view's centre, and where that is refused the footer
 *   says why;
 * - **the inspector** (#1391, `inspector.tsx`): the end pane, given
 *   `inspector` — Details of what is selected (`inspect.ts`), its rows read in
 *   a component of their own (`inspector-rows.ts`), every edit one step of the
 *   history; and Issues (`issues.ts`), each selecting what it names — a kind
 *   read by area checked in the rows read around the view and every unsaved
 *   change, a line naming it and saying its other rows are checked only as the
 *   view reaches them. An unsaved change the drawing leaves out, waiting in its
 *   session (`drafted.ts`' `waitingDrafts`), is checked as its draft has it,
 *   never drawn: its issue says which of the rail's choices hide it (the shared
 *   hidden pick, each kind's read through its source in `SchematicFollows`), and
 *   Go to issue clears them, then flies to where its draft stands and selects
 *   it once it draws — the frame's one hidden pick, Find's too. Enter, or a
 *   double-click on an entity, opens Details, its open tab kept per viewer.
 *   An issue gone to, from the toolbar or from its line in Issues, asks its
 *   row's Details for the field it names, which takes the keyboard there, the
 *   inspector opened at Details where it is collapsed or at Issues.
 *   A selected row of a kind read by area its window no longer holds stays
 *   selected, and Details shows it as its stored row reads, by its key
 *   (`selected-rows.ts`, §4.5): a pan or a zoom lets go of nothing, and only a
 *   read proving it gone, its drafts, its layer or the narrowing let go of it;
 * - **the narrow layout** (#1394, §9, D15): below 480px of main — measured by
 *   the canvas's element, which fills it, as `useContainerBelow` measures the
 *   other builders' — the canvas pans, pinches and selects, and nothing drags:
 *   the tools hold no Move or Connect, no card drags and the canvas has no
 *   drop cell, and a selected link draws no handle. A tap on the selected card
 *   drops it, whatever the pointer, and Details gains the actions the canvas
 *   doesn't take — an item's Connect to…, and for the Backlog's card picked an
 *   item with no position, its Place — beside its Move (`x`, `y`), its ends,
 *   its sides and Delete. Resizing keeps the tool held, the selection and the
 *   drafts;
 * - **the narrowing** (#1392, `narrowing.ts`): each kind's source of the rail,
 *   its shown keys followed while the narrowing dims or looks at its matches,
 *   hiding what it leaves out or drawing it as context; every list — the
 *   Index, the Backlog, the Choosers, what an item is joined to — and every
 *   count shows what it leaves in, Find names the choices that leave an item
 *   out — hidden by them, or dimmed by them where it draws as context — and
 *   the canvas rings, frames and flies to its matches — `fit` keyed on the
 *   narrowing itself, each source's choices, and a kind read by area flown to
 *   by the box its area index finds its narrowing's rows in, never by what its
 *   window draws (§10.3). A drafted row of a kind
 *   read by area its window doesn't hold is the narrowing's or not as the row
 *   its session began from answers, read in a component of its own
 *   (`drafts-narrowing.ts`);
 * - **the skeleton** — `BuilderFrame.loading` covers the frame until every
 *   kind has been read once (or its read failed); later reads keep the canvas
 *   and what it draws until they land, main `aria-busy` meanwhile
 *   (`BuilderFrame.busy`, #1398 CL12), as it is while a narrowing resolves
 *   (§6.5, §10.4) — the canvas washing the area a window's read has not drawn
 *   yet, and a card whose details are read holding their places (CL2); the
 *   footer's line saying what is read (CL3); each placeholder and the line on
 *   the frame's one reveal clock (CL4), the inspector's reads among what it
 *   waits on. While a new narrowing is read, what the canvas draws under the
 *   last stands in, kept — its grid's rules dashed and its words in the third
 *   ink — and retained (CL8): readable, focusable and selectable, taking no
 *   edit by any route — a gesture, a drop, the inspector — until it lands.
 *
 * Every gesture is one step of one history over a session per record the
 * Schematic writes (`editing.ts`, #1388): the canvas records each gesture's
 * edits (`edits.ts`), and draws the stored rows with the drafts in place
 * (`drafted.ts`), and what a Save landed of a kind read by area as the Save
 * left it — on the canvas, in the Index and in Details — until the kind's
 * window and the Index's read of it are read since. A new row is keyed as its
 * kind makes one (#1549), and a row
 * whose kind builds its key from its fields follows the key a gesture's edit
 * of them builds, the links and nets naming it with it — every route's edits,
 * the canvas's, a drop's and the inspector's, recorded so — refused, the
 * footer naming the row that holds the key, or saying the filters hide, or no
 * read holds, rows of a link or net kind that may name it (#1580), or that its
 * details or the rows naming it take no edit now (#1584); a lone selected entity that moves
 * stays selected under its new key. The history item ends the toolbar while a record is edited —
 * Undo, Redo, Discard and Save — and ⌘Z, ⇧⌘Z and ⌘Y take it anywhere in the
 * frame but a field typed into.
 *
 * An item whose row, or its details row, holds a number outside its field's
 * bounds (#1585) wears the warn ring, stored or changed, as one holding a
 * conflict does — the rows read in a component of their own (`bounds.ts`) —
 * and Issues lists a stored row's as a warning; a changed row's holds Save.
 *
 * Where its app lists ways to colour its items, its toolbar has Colour by
 * (east-workspace#2172), straight after the filters, and its footer the
 * colours' legend over its rail — none on a phone, whose menu lists them
 * (`../shared/color/`). Each item takes the colour it answers on the canvas,
 * in the Index and in the Backlog, its alarm — warm or hot — kept as its
 * marker's edge; a template none. A kind drawn as its density is as with none
 * on, and once every kind the colouring is of is, the legend says what the
 * density is, and to zoom in.
 *
 * The layers hide, lock and dim the entities on them as their author defaults
 * say (`canvas/layers.ts`), and the viewer's choices in the Layers tab over
 * them, kept under the Schematic's `id`. The host hears the whole selection through
 * `onSelect`, and vets a connection through `canConnect` (#1401, D34). The
 * Schematic fills the box it is given and draws no border: a host gives it a
 * box of its own height.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Box, Button, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { ArrayType, StringType, compareFor, equalFor, equivalentFor, none, printFor, some, variant, type EastType, type PatchPath, type option } from "@elaraai/east";
import { RecordSliceWhereType, recordSliceChosen, recordSliceScoped } from "@elaraai/east-ui/internal";
import { Schematic, schematicAreaIndexes, schematicKeys } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, NARROW_FRAME, SessionBanners, editingMessages, focusKeySearch, getSomeorUndefined, historyShortcut, historyToolbarItem,
    implementUIComponent, takeKey, typedInto, useContainerBelow, useDataStable, useFormatters, usePersistedState, useSlicesReactivity,
    type BuilderFramePanes, type EditIssue, type EditingWords, type HistoryAction, type Origin,
} from "@elaraai/east-ui-components";
import { LoadingReveal, loadingLineText, schematicColorTokens, type LoadingLineText, type LoadingLineValue, keptRead } from "@elaraai/east-ui-components/internal";
import { useColorBy, type ColorBy } from "../shared/color/use-color-by.js";
import type { ColorLegendInstead } from "../shared/color/said.js";
import { DraftedStanding } from "../shared/schedule/drafted-rows.js";
import { FieldAskProvider, useFieldAsks } from "../shared/schedule/field-ask.js";
import { FollowSources, type FollowedSources } from "../shared/schedule/follow-sources.js";
import type { SourceHiding } from "../shared/schedule/hidden.js";
import { HideSources, useHiddenPick, type HiddenPicks, type HiddenSource } from "../shared/schedule/hidden-pick.js";
import { kindKeys as keysOfType } from "../shared/schedule/kind-keys.js";
import { rowCodec } from "../shared/schedule/records.js";
import { sourceUnheld } from "../shared/schedule/unheld.js";
import { sourcePart, type KeyVisibilityWords, type SourcesChrome } from "../shared/schedule/visibility.js";
import { rowOrigin, sourceLock, useRecordLocks, type LockedRecord, type RowOrigin } from "../shared/lock.js";
import { refuseRow } from "../shared/refuse-row.js";
import { keyRefusedText, kindPlural } from "../shared/schedule/words.js";
import { NARROW_WIDTH } from "../shared/schedule/window.js";
import type { ZoomRange } from "../shared/schedule/zoom.js";
import { useAppToolbar } from "../shared/toolbar-items.js";
import { createViewportStore, type SchematicViewportStore } from "./area.js";
import { backlogEntries } from "./backlog.js";
import { SchematicBacklogPages, type BacklogAreaKind, type BacklogPageCount } from "./backlog-pages.js";
import { NO_BREACHES, SchematicBoundsReader } from "./bounds.js";
import {
    SchematicCanvas, type SchematicCanvasColors, type SchematicCanvasEditing, type SchematicCanvasFailure, type SchematicCanvasFit, type SchematicCanvasHandle, type SchematicCanvasNarrowing,
} from "./canvas/view.js";
import { entityId, keyWordsOf, refOfId, type DrawnItem, type DrawnLink, type DrawnNet, type DrawnZone, type ItemRoles, type SchematicRef } from "./canvas/drawn.js";
import { layerState } from "./canvas/layers.js";
import { NO_LOADED_ROWS, NO_LOCKED_ROWS } from "./canvas/selection.js";
import type { SchematicStanding } from "./canvas/use-canvas-selection.js";
import { hostZones, zoneHolding, type WorldBox } from "./canvas/model.js";
import { INITIAL_SCHEMATIC_DATA, SchematicDataReader, areaSlots, type SchematicData, type SchematicValue } from "./data.js";
import { SchematicAreaCountsReader, NO_AREA_COUNTS } from "./area-counts.js";
import { draftedAreaCounts, savedRecords, schematicCounts, type SchematicDrawingCount } from "./counts.js";
import { draftedDrawing, landedDrafts, landedRead, landedWindows, waitingDrafts, waitingPoint, withWaiting, type DraftedCache } from "./drafted.js";
import { NO_DRAFTS_NARROWING, SchematicDraftsReader, draftHeld, type SchematicDraftsNarrowing } from "./drafts-narrowing.js";
import type { SchematicDropContext, SchematicDropKind } from "./drop.js";
import { connectVeto, editKinds, followBuiltKeys, type NetLeg, type SchematicEdit, type SchematicKeyRefusal, type SchematicUnheld } from "./edits.js";
import { detailsKey, recordSlot, useSchematicEditing, type SchematicKeyWords, type SchematicMove } from "./editing.js";
import { foundMark, useSchematicFind, type FindKind, type FoundItem } from "./find.js";
import { SchematicFooter, type SchematicNotice } from "./footer.js";
import { drawnEntities, entityNames, inspectedEqual, inspectedOf, nameOfEntity, type SchematicInspected, type SchematicUnplaced } from "./inspect.js";
import { schematicInspectorPane, type SchematicInspectorEditing } from "./inspector.js";
import { NO_INSPECTED_ROWS, SchematicInspectedReader, type SchematicInspectedRows } from "./inspector-rows.js";
import { boundsIssues, drawingIssues, sessionIssues, type SchematicBreaches } from "./issues.js";
import { SchematicIndexArea, type IndexAreaKind } from "./index-area.js";
import { KindRows } from "./kind-rows.js";
import { layersInForce, useSchematicLayerView } from "./layers-view.js";
import { SchematicBacklogCountReader, schematicLibraryId, useSchematicLibrary, type SchematicBacklogNarrowing } from "./library.js";
import { coordinate, schematicMessagesOf, type SchematicWords } from "./messages.js";
import { NO_SELECTED_ROWS, SchematicSelectedReader, type SchematicSelectedRows } from "./selected-rows.js";
import { looksAtMatches, narrowedDrawing, narrowedLook, schematicNarrowing, type SchematicNarrowedLook } from "./narrowing.js";
import { useSchematicToolbarItems, type SchematicLinkChoice } from "./toolbar.js";
import { offeredTools, toolsInForce, useSchematicTools, type SchematicToolsOffered } from "./tools.js";
import { useSchematicDrop } from "./use-drop.js";

type Styles = Record<string, SystemStyleObject>;

// The memo compares closures too (#809): a payload whose functions captured new
// data is a new payload, which the reader reads again; what it draws keeps its
// identity while nothing it shows moves, so an in-progress edit or the camera
// is never replaced by a closure-only change.
const schematicEqual = equivalentFor(Schematic.Types.Payload);
const layersEqual = equalFor(ArrayType(Schematic.Types.Layer));
const narrowedEqual = equalFor(Schematic.Types.Narrowed);
const vocabularyEqual = equalFor(Schematic.Types.Payload.fields.vocabulary);
const stringEqual = equalFor(StringType);
const compareString = compareFor(StringType);
const sameSlots = equalFor(ArrayType(StringType));
const printWhere = printFor(RecordSliceWhereType);

export type { SchematicValue } from "./data.js";

/** An item as the canvas draws it. */
export type SchematicItemValue = DrawnItem;

/** A zone as the canvas draws it. */
export type SchematicZoneValue = DrawnZone;

/** A link as the canvas draws it. */
export type SchematicLinkValue = DrawnLink;

/** A net (bus / trunk) as the canvas draws it. */
export type SchematicNetValue = DrawnNet;

/** The props `EastChakraSchematic` takes: the payload and its structural storage key. */
export interface EastChakraSchematicProps {
    /** The payload, decoded. */
    value: SchematicValue;
    /**
     * The structural storage key: the editing's sessions are kept under it and the Schematic's `id` (#1388), and the
     * frame keeps its panes under the `id` (`schematicKeys(id).frame`).
     */
    storageKey: string;
}

/**
 * Renders the Schematic (e3-ui's `<Schematic>`): its reader, which reads each
 * kind's rows (`data.ts`), and its frame, which lays the canvas and its chrome
 * out over what it read — see the module docs.
 *
 * @param props - The payload and its storage key
 * @returns The Schematic, in its frame
 */
export const EastChakraSchematic = memo(function EastChakraSchematic({ value, storageKey }: EastChakraSchematicProps) {
    const [data, setData] = useState<SchematicData>(INITIAL_SCHEMATIC_DATA);
    // A Retry of a kind read whole reads every kind again: the read's attempt moves.
    const [attempt, setAttempt] = useState(0);
    const readAgain = useCallback(() => setAttempt((n) => n + 1), []);
    // Where the canvas's viewport rests (#1393): the canvas writes it, the reader reads its windows around it.
    const [viewport] = useState(createViewportStore);
    return (
        <>
            <SchematicDataReader value={value} attempt={attempt} viewport={viewport} onData={setData} />
            <SchematicFollows value={value} data={data} readAgain={readAgain} storageKey={storageKey} viewport={viewport} />
        </>
    );
}, (prev, next) => schematicEqual(prev.value, next.value) && prev.storageKey === next.storageKey);

/** Props of {@link SchematicFrame}. */
interface SchematicFrameProps {
    /** The payload, decoded. */
    readonly value: SchematicValue;
    /** What the reader has read. */
    readonly data: SchematicData;
    /** Reads every kind again: a Retry of a kind read whole. */
    readonly readAgain: () => void;
    /** The structural storage key: the editing's sessions are kept under it and the Schematic's `id`. */
    readonly storageKey: string;
    /** Where the canvas's viewport rests, which the canvas writes as its camera comes to rest (#1393). */
    readonly viewport: SchematicViewportStore;
}

/**
 * The sources of the rail the Schematic follows (#1389, #1392): each kind's
 * templates record's, each an author's tab names, and — while the narrowing
 * draws its context or its matches — each kind's read through its source;
 * each once, in order, with what the rail counts each in: a kind's templates,
 * an author's tab's name, a kind's rows.
 *
 * @param value - The payload
 * @param words - The Schematic's words
 * @param chrome - The rail; `undefined` with no slice
 * @param look - How a narrowed-out row draws, and what the matches take
 * @returns The sources, and their nouns, by name
 */
function followedSources(value: SchematicValue, words: SchematicWords, chrome: SourcesChrome | undefined, look: SchematicNarrowedLook): {
    sources: string[]; nouns: Map<string, string>;
} {
    const nouns = new Map<string, string>();
    for (const kind of [...value.items, ...value.links, ...value.nets]) {
        const source = getSomeorUndefined(kind.templatesSource);
        if (source !== undefined && !nouns.has(source)) nouns.set(source, words.m.templatesNoun({ name: kind.name.toLocaleLowerCase(words.locale) }));
    }
    for (const tab of value.library) {
        const source = tab.type === "tab" ? getSomeorUndefined(tab.value.source) : undefined;
        if (tab.type === "tab" && source !== undefined && !nouns.has(source)) nouns.set(source, tab.value.name.toLocaleLowerCase(words.locale));
    }
    // A kind's own source: its shown keys say what is context, dimmed, and what matches — read only while either draws.
    // A kind read by area asks its window's rows of its narrowing instead, never the narrowing's keys whole (D28).
    if (look.dim || looksAtMatches(look)) {
        const areas = areaSlots(value);
        for (const kind of [...value.items, ...value.zones, ...value.links, ...value.nets]) {
            if (sourcePart(chrome, kind.key) !== undefined && !areas.has(kind.key) && !nouns.has(kind.key)) {
                nouns.set(kind.key, words.m.kindNoun({ name: kind.name.toLocaleLowerCase(words.locale), plural: true }));
            }
        }
    }
    return { sources: [...nouns.keys()], nouns };
}

/**
 * The frame, once each source it follows is read (#1389, #1392): what each
 * templates list and each author's tab shows of the source it names, and each
 * kind's matches — and each kind's hidden pick, every kind read through its
 * source of the rail (`HideSources`, the shared hidden pick): what Find's lines
 * and an issue's say of a row the rail's filters leave out, and what a pick of
 * one clears — one component a source, so a payload naming another set keeps
 * each one's hooks in order.
 */
function SchematicFollows(props: SchematicFrameProps) {
    const { value } = props;
    const formatters = useFormatters();
    const vocabulary = useDataStable(value.vocabulary, vocabularyEqual);
    const words = useMemo((): SchematicWords => ({ ...formatters, m: schematicMessagesOf(vocabulary) }), [formatters, vocabulary]);
    const chrome = useMemo(() => getSomeorUndefined(value.slice), [value.slice]);
    const narrowed = useDataStable(value.narrowed, narrowedEqual);
    const look = useMemo(() => narrowedLook(narrowed), [narrowed]);
    const { sources, nouns } = useMemo(() => followedSources(value, words, chrome, look), [value, words, chrome, look]);
    // What a source's failed narrowing says, in the Schematic's words.
    const said = useCallback((name: string): KeyVisibilityWords => ({ changed: words.m.sourceChanged({ name }), failed: words.m.sourceFailed({ name }) }), [words]);
    // Every kind read through its source of the rail, in the Schematic's order of its kinds: each one's hidden pick, which
    // asks e3 of a row at its kind's key type (#1549).
    const hidden = useMemo(() => [...value.items, ...value.zones, ...value.links, ...value.nets].flatMap((kind): HiddenSource[] => {
        const part = sourcePart(chrome, kind.key);
        return part === undefined ? [] : [{ key: kind.key, part, keyType: kind.keyType }];
    }), [value.items, value.zones, value.links, value.nets, chrome]);
    return (
        <FollowSources chrome={chrome} narrowed={value.shown} sources={sources} nouns={nouns} said={said}>
            {(followed) => (
                <HideSources name="Schematic" sources={hidden}>
                    {(picks) => <SchematicFrame {...props} followed={followed} look={look} picks={picks} />}
                </HideSources>
            )}
        </FollowSources>
    );
}

/** No entity selected. */
const NOTHING_SELECTED: ReadonlySet<string> = new Set();

/** No card of the library selected. */
const NO_PICKS: ReadonlyMap<string, string> = new Map();

/** No kind the Index reads by area. */
const NO_INDEX_REVISIONS: ReadonlyMap<string, string> = new Map();

/**
 * Whether two reports of the revision the Index read each kind at say the same.
 *
 * @param a - One, by slot
 * @param b - The other
 * @returns Whether they do
 */
function sameRevisions(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
    if (a.size !== b.size) return false;
    for (const [slot, revision] of a) {
        const other = b.get(slot);
        if (other === undefined || !stringEqual(other, revision)) return false;
    }
    return true;
}

/** The zoom as the canvas opens: at Fit. */
const AT_FIT: ZoomRange = { atFit: true, atLimit: false };

/** What the tools offer below 480px of main (#1394, D15): no Move and no Connect, the inspector's actions there. */
const VIEW_ONLY: SchematicToolsOffered = { links: [], movable: false };

/** No link kind Connect's menu draws: below 480px of main, where no Connect is offered. */
const NO_LINK_CHOICES: readonly SchematicLinkChoice[] = [];

/** The theme colour tokens a colour may name (D14): what the Issues tab holds each colour to (#1391). */
const THEME_COLOURS: ReadonlySet<string> = new Set(schematicColorTokens);

/** The frame, its regions holding the Schematic's parts over one shared state — see the module docs. */
function SchematicFrame({ value, data, readAgain, storageKey, viewport, followed, look, picks }: SchematicFrameProps & {
    readonly followed: FollowedSources;
    readonly look: SchematicNarrowedLook;
    readonly picks: HiddenPicks;
}) {
    // The recipe's styles, resolved once a recipe: the frame renders again as each window lands.
    const recipe = useSlotRecipe({ key: "schematic" });
    const styles = useMemo(() => recipe() as Styles, [recipe]);
    // The counts and the dates, in the app's locale (#850), and the Schematic's words.
    const formatters = useFormatters();
    const vocabulary = useDataStable(value.vocabulary, vocabularyEqual);
    const words = useMemo((): SchematicWords => ({ ...formatters, m: schematicMessagesOf(vocabulary) }), [formatters, vocabulary]);
    // Keyed on the id's text: each payload decodes its Option afresh, and the keys must hold while the id does.
    const id = getSomeorUndefined(value.id);
    const keys = useMemo(() => schematicKeys(id), [id]);
    const chrome = useMemo(() => getSomeorUndefined(value.slice), [value.slice]);

    // ── The editing (#1388, §7): one history over a session per record it writes ─────
    // Each kind read through its source: its Save's notice counts what leaves the source's narrowing.
    const recordSlices = useMemo(() => [...value.items, ...value.zones, ...value.links, ...value.nets].flatMap((kind) => {
        const part = kind.editable ? sourcePart(chrome, kind.key) : undefined;
        return part === undefined ? [] : [part];
    }), [value.items, value.zones, value.links, value.nets, chrome]);
    // The kinds read by area (#1393): never read whole, nor their narrowing complete.
    const areas = useMemo(() => areaSlots(value), [value]);
    // The rows of the kinds read by area that the paged Backlog and the Index read outside the window (#1393), as their
    // `rowsOf` makes them: what a gesture on one rewrites, asked as the gesture reads it, and keys a new row's key is made
    // past.
    const [kindRows] = useState(() => new KindRows<ItemRoles>());
    // ── What stands in while a new narrowing is read (#1398, CL5, CL8; the loading design's retained card) ──
    // Each kind read through its source of the rail.
    const sourced = useMemo(() => new Set([...value.items, ...value.zones, ...value.links, ...value.nets]
        .flatMap((kind) => (sourcePart(chrome, kind.key) === undefined ? [] : [kind.key]))), [value.items, value.zones, value.links, value.nets, chrome]);
    // Each kind whose source holds its page's scope (#1621): the page holds the scope's rows of it alone, dimmed or not.
    const scoped = useMemo(() => new Set([...sourced].filter((slot) => {
        const part = sourcePart(chrome, slot);
        return part !== undefined && recordSliceScoped(part);
    })), [sourced, chrome]);
    // Which drafted rows of the kinds read by area their narrowing holds, by the row each one's session began from (#1393).
    const [draftsNarrowing, setDraftsNarrowing] = useState<SchematicDraftsNarrowing>(NO_DRAFTS_NARROWING);
    // A kind's narrowing resolving — its shown keys, or its drafted rows' answers: the frame is busy, its last membership
    // drawn meanwhile.
    const narrowingBusy = draftsNarrowing.busy
        || [...sourced].some((slot) => { const one = followed.get(slot); return one !== undefined && one.shown.busy && one.error === undefined; });
    // What the canvas draws under the last narrowing stands in while a new one is read — a kind's rows, or the matches a
    // source the frame follows says — kept: its grid's rules dashed and its words in the third ink. While it stands in, or
    // a narrowing the frame follows could not be read, it is retained: readable, focusable and selectable, its selection
    // kept, and no record takes an edit by any route until the new one lands; the history stays live.
    const stale = data.ready && (data.filtering || narrowingBusy);
    const retained = stale || [...sourced].some((slot) => followed.get(slot)?.error !== undefined);
    // What the editing says of a new row's key (#1549): its kind's name as running text writes it.
    const keyWords = useMemo((): SchematicKeyWords => ({ placeholder: ({ name }) => words.m.keyPlaceholder({ name: name.toLocaleLowerCase(words.locale) }) }), [words]);
    const editing = useSchematicEditing(value, `${storageKey}.${id ?? "schematic"}`, recordSlices, data.held, areas, data.windows, keyWords, kindRows, retained);
    const editingWords = useMemo((): EditingWords => ({ ...formatters, m: editingMessages }), [formatters]);
    // What the canvas draws: the stored rows, the drafts in place, each drafted row drawn once.
    const draftedCache = useRef<DraftedCache>(new WeakMap());
    // Which drafted rows draw, and what the canvas last drew of them: what stands through a carry-over (`drafted.ts`).
    const [draftsStanding] = useState(() => new DraftedStanding());
    // A kind read by area holds only its window: a drafted row of it off the window draws where its draft places it while its
    // narrowing holds it — the hidden narrowing's leaving it waiting in its session (#1393).
    const dim = look.dim;
    const drafted = useCallback((ref: SchematicRef) => draftHeld(draftsNarrowing, ref), [draftsNarrowing]);
    const leftOut = useCallback((ref: SchematicRef) => !dim && drafted(ref) === false, [dim, drafted]);
    // A kind read by area draws from its window, which a Save's confirmation doesn't read again: what the Save landed draws
    // as the Save left it over a window read before the commit — at another revision than the one its record reads at now
    // — until the window is read again: drawn from the window alone, a moved rack showed where it was meanwhile. Details
    // reads the windows so; the drafts unsaved stay the drafts.
    const canvasDrafts = useMemo(() => landedDrafts(editing.drafts, editing.landed, data.windows, data.revisions),
        [editing.drafts, editing.landed, data.windows, data.revisions]);
    const inspectedWindows = useMemo(() => landedWindows(data.windows, editing.landed, data.revisions), [data.windows, editing.landed, data.revisions]);
    // And the drafted rows the drawing leaves out — each waiting in its session, the narrowing leaving out the row it
    // drafts — as their kinds draw them, never drawn: Issues checks and names every unsaved change, drawn or not (ruled
    // 27 Oct 2026, "Checked in view, said so"). Made with the drawing, and after it: the rule is asked of them once the
    // drawing has told it what it drew, so a row that stands through a carry-over waits nowhere.
    const { drawing, waiting } = useMemo(() => {
        const drawn = draftedDrawing(data.drawn, data.held, canvasDrafts, draftedCache.current, areas, leftOut, draftsStanding);
        return { drawing: drawn, waiting: waitingDrafts(data.held, editing.drafts, areas, leftOut, draftsStanding) };
    }, [data.drawn, data.held, canvasDrafts, editing.drafts, areas, leftOut, draftsStanding]);

    // ── The narrowing (#1392, §10.2, §10.3): what each kind's source of the rail leaves out, hidden or dimmed ──
    // Each kind read through its source: its shown keys once they have resolved — a pending one is not empty — `none`
    // while it narrows nothing, read while the narrowing dims or looks at its matches.
    const kindKeys = useCallback((slot: string): option<ReadonlySet<string>> | undefined => {
        // A kind read by area: which of its window's rows its narrowing holds, as `within` answered (D28).
        if (areas.has(slot)) {
            const matched = data.matched.get(slot);
            return matched === undefined ? none : some(matched);
        }
        const shown = sourced.has(slot) ? followed.get(slot)?.shown : undefined;
        return shown === undefined || (shown.keys.type === "some" && !shown.ready) ? undefined : shown.keys;
    }, [areas, data.matched, sourced, followed]);
    const narrowing = useMemo(() => schematicNarrowing({ drawn: drawing, held: data.held, sourced, scoped, area: areas, asked: data.asked, keys: kindKeys, dim, drafted }),
        [drawing, data.held, sourced, scoped, areas, data.asked, kindKeys, dim, drafted]);
    // The drawing as every list shows it — Find, the Index, the Choosers, what an item is joined to, the counts.
    const listed = useMemo(() => narrowedDrawing(drawing, narrowing.out), [drawing, narrowing.out]);
    // What `fit` flies the camera to (§10.3): keyed on the narrowing itself — each source's choices, never on which
    // entities match or where, which a zoom moves over a kind read by area — once what it flies to is read; a kind read by
    // area by the box its area index finds its narrowing's rows in (#1393).
    const sourcedParts = useMemo(() => [...sourced].flatMap((slot) => { const part = sourcePart(chrome, slot); return part === undefined ? [] : [part]; }),
        [sourced, chrome]);
    const sourcedVersion = useSlicesReactivity(sourcedParts.map((part) => part.key));
    const fitKey = useMemo(() => {
        if (!look.fit) return undefined;
        const wheres = sourcedParts.map((part) => part.read().where);
        if (wheres.every((where) => where.size === 0)) return undefined;
        return sourcedParts.map((part, i) => `${part.key}\u0000${printWhere(wheres[i]!)}`).join("\u0001");
        // `sourcedVersion` moves with each source's choices.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [look.fit, sourcedParts, sourcedVersion]);
    // Each kind read by area its narrowing narrows: its box, once read under the narrowing it holds now — one read under the
    // last waits, as the reader's report follows a choice a render behind.
    const fitAreas = useMemo((): { readonly box: WorldBox | undefined; readonly read: boolean } => {
        if (fitKey === undefined) return { box: undefined, read: true };
        let box: WorldBox | undefined;
        let read = true;
        for (const slot of areas) {
            const where = sourcePart(chrome, slot)?.read().where;
            if (where === undefined || where.size === 0) continue;
            const found = data.fits.get(slot);
            if (found === undefined || !stringEqual(found.under, printWhere(where))) { read = false; continue; }
            if (found.box === null) continue;
            box = box === undefined ? found.box : {
                minX: Math.min(box.minX, found.box.minX), minY: Math.min(box.minY, found.box.minY),
                maxX: Math.max(box.maxX, found.box.maxX), maxY: Math.max(box.maxY, found.box.maxY),
            };
        }
        return { box, read };
    }, [fitKey, areas, chrome, data.fits]);
    const fitReading = data.loading || narrowingBusy || data.fitting || !fitAreas.read;
    const canvasFit = useMemo((): SchematicCanvasFit => ({ key: fitKey, reading: fitReading, box: fitAreas.box }), [fitKey, fitReading, fitAreas.box]);
    const canvasNarrowing = useMemo((): SchematicCanvasNarrowing => ({ context: narrowing.context, out: narrowing.out, matches: narrowing.matches, look }),
        [narrowing, look]);
    // Why the last gesture was refused, until one is recorded, Esc, or the viewer's next action: a press on the canvas, a
    // move of its camera — a pan, a zoom, Fit, a fly — or a Find pick; never a resize alone (hand retest, 27 Oct 2026).
    const [refusal, setRefusal] = useState<string | undefined>(undefined);
    const dropRefusal = useCallback(() => setRefusal(undefined), []);

    // ── The layers: what their author defaults and the viewer's choices hide, lock and dim (#1389) ──
    const layerValues = useDataStable(value.layers, layersEqual);
    const [layerView, setLayerView] = useSchematicLayerView(keys.layers);
    const layersNow = useMemo(() => layersInForce(layerValues, layerView), [layerValues, layerView]);
    const layers = useMemo(() => layerState(layersNow, drawing), [layersNow, drawing]);

    // ── The narrow layout (#1394, §9, D15): below 480px of main, measured by the canvas's element, which fills it ──
    // The canvas pans, pinches and selects there: no Move or Connect, no card dragged, no drop cell or link handle — the
    // inspector moves, connects, re-targets, places and deletes. Resizing keeps the tool held, the selection and the drafts.
    const mainRef = useRef<HTMLDivElement | null>(null);
    const onCanvasElement = useCallback((element: HTMLDivElement | null) => { mainRef.current = element; }, []);
    const narrow = useContainerBelow(mainRef, NARROW_WIDTH);

    // ── The tools (§6.1): the viewer's, as the Schematic offers them ─────
    // Connect over a link kind bound with its patch door, Move over such an item kind; `readOnly` offers neither, nor
    // does a narrow main, where each is the inspector's (#1394) — the tool the viewer holds kept for a wider one.
    const readOnly = value.readOnly;
    const linkChoices = useMemo(() => (readOnly ? [] : value.links.filter((kind) => kind.editable).map((kind) => ({ key: kind.key, name: kind.name }))),
        [readOnly, value.links]);
    const movable = !readOnly && value.items.some((kind) => kind.editable);
    const linkSlots = useMemo(() => linkChoices.map((link) => link.key).join("\u0000"), [linkChoices]);
    const offered = useMemo(() => ({ links: linkSlots === "" ? [] : linkSlots.split("\u0000"), movable }), [linkSlots, movable]);
    const offeredNow = narrow ? VIEW_ONLY : offered;
    const [stored, pickTools] = useSchematicTools(keys.tools);
    const held = useMemo(() => toolsInForce(stored, offeredNow), [stored, offeredNow]);
    const tools = useMemo(() => offeredTools(offeredNow), [offeredNow]);
    // The link kind Connect draws, the toolbar's Connect menu's choice: on a narrow main, what Details' Connect to… records.
    const connectKind = useMemo(() => toolsInForce(stored, offered).link, [stored, offered]);
    const storedTool = stored.tool;
    const pickConnectKind = useCallback((link: string) => pickTools({ tool: storedTool, link }), [pickTools, storedTool]);

    // ── The canvas: the camera and the selection are its own ────────────
    const canvasRef = useRef<SchematicCanvasHandle>(null);
    // What the canvas has selected, by id: the toolbar's steps show while something is, the Index marks its rows, and
    // the inspector shows it — a net's leg with it (#1391).
    const [selection, setSelection] = useState<ReadonlySet<string>>(NOTHING_SELECTED);
    const [leg, setLeg] = useState<NetLeg | null>(null);
    // Why the item Find's last pick landed on doesn't show as itself, the filters hiding it cleared by the pick — its layer,
    // no position — while that pick stands: until the next pick, the search cleared or a new query asked in its place, or
    // a selection (#1404, the footer holding only what is live).
    const [found, setFound] = useState<string | undefined>(undefined);
    const pickLetGo = useCallback(() => setFound(undefined), []);
    // The Backlog's card picked below 480px of main (#1394, D15), by its id: an item with no position, which Details shows
    // with its Place until the canvas selects something, the card is let go, or it is placed.
    const [placingId, setPlacingId] = useState<string | undefined>(undefined);
    const onSelection = useCallback((ids: ReadonlySet<string>, next: NetLeg | null) => {
        setSelection(ids);
        setLeg(next);
        // A selection says no more where Find's last pick landed (#1404), and Details shows it, not the Backlog's card.
        if (ids.size > 0) {
            setFound(undefined);
            setPlacingId(undefined);
        }
    }, []);
    const selected = selection.size > 0;
    // The selection as a gesture records itself: a lone selected entity that moves follows its key (#1549).
    const selectionNow = useRef(selection);
    selectionNow.current = selection;
    // Where the zoom stands, as the canvas tells it: the toolbar's Zoom out and Zoom in take no press past either end (#1393).
    const [zoomRange, setZoomRange] = useState<ZoomRange>(AT_FIT);
    const zoomBy = useCallback((factor: number) => canvasRef.current?.zoomBy(factor), []);
    const fit = useCallback(() => canvasRef.current?.fit(), []);
    const step = useCallback((delta: 1 | -1) => canvasRef.current?.step(delta), []);

    // ── The hidden pick (the shared one, `shared/schedule/hidden-pick.tsx`) ──
    // Find's pick of an item the rail's filters leave out, and Go to issue's of an unsaved change they leave out: the
    // choices hiding it cleared — those e3 named, every choice of its source while it has not said — a clear that throws
    // said in the footer, as a refused gesture is; then flown to where it stands; then, once the narrowing they leave draws
    // it as itself — drawn, neither context nor out of the lists, and no longer standing in while a narrowing is read —
    // selected through the canvas. It hands the canvas no keyboard, as no Find's pick does.
    const drawnIds = useMemo(() => new Set([...drawing.items, ...drawing.zones, ...drawing.links, ...drawing.nets].map((entity) => entity.key)),
        [drawing]);
    const narrowedOut = narrowing.out;
    const pick = useHiddenPick<string>({
        onError: (said) => setRefusal(said),
        uncleared: words.m.hiddenUncleared(),
        landing: {
            drawn: (id) => !stale && drawnIds.has(id) && !narrowedOut.has(id),
            selects: (id) => canvasRef.current?.select(id),
        },
    });

    // ── The library's selected cards (#1389, #1390): each card tab's, by the tab's key ──
    // A click selects a card, and a click on the selected one lets it go. Below 480px of main a Backlog card selected is
    // what Details shows, an item with no position with its Place, and lets go of what the canvas selects (#1394).
    const [picked, setPicked] = useState<ReadonlyMap<string, string>>(NO_PICKS);
    const onPick = useCallback((tabKey: string, key: string) => {
        const chosen = picked.get(tabKey);
        const letGo = chosen !== undefined && stringEqual(chosen, key);
        const next = new Map(picked);
        if (letGo) next.delete(tabKey);
        else next.set(tabKey, key);
        setPicked(next);
        if (!stringEqual(tabKey, "backlog")) return;
        if (letGo) setPlacingId(undefined);
        else if (narrow) {
            setPlacingId(key);
            canvasRef.current?.reveal(undefined);
        }
    }, [picked, narrow]);
    // The template the Templates tab has selected, of a link or a net kind: what a Connect's new link or net of its kind
    // takes its other fields from (§4.3).
    const pickedTemplate = useMemo(() => {
        const id = picked.get("templates");
        const ref = id === undefined ? undefined : refOfId(id);
        if (ref === undefined) return undefined;
        const kind = [...value.links, ...value.nets].find((k) => stringEqual(k.key, ref.kind));
        const template = kind?.templates.find((t) => stringEqual(t.key, ref.key));
        return kind === undefined || template === undefined ? undefined : { slot: kind.key, values: template.values };
    }, [picked, value.links, value.nets]);
    const connectValues = useCallback((slot: string): option<Uint8Array> =>
        (pickedTemplate !== undefined && stringEqual(pickedTemplate.slot, slot) ? some(pickedTemplate.values) : none), [pickedTemplate]);

    // ── Find (§6.1, #1404): every item kind's record, by key — one read through its source sought through e3 ─────
    // Where the author leaves Find out of the toolbar (#1885) it seeks no kind, so nothing of it is read or asked of e3; the
    // picks Issues' Go to issue lands through stand.
    const searches = value.searchRecords;
    const findKinds = useMemo((): FindKind[] => (!searches ? [] : value.items.map((kind) => ({
        slot: kind.key, name: kind.name, part: sourcePart(chrome, kind.key), rows: kind.rows, read: kind.read, codec: rowCodec(kind.rowType),
        keys: keysOfType(kind.keyType),
    }))), [searches, value.items, chrome]);
    const reveal = useCallback((entity: string, avoid?: DOMRectReadOnly) => canvasRef.current?.reveal(entity, undefined, avoid), []);
    const hiddenLayers = useMemo(() => new Set(layersNow.flatMap((layer) => (getSomeorUndefined(layer.visible) === false ? [layer.key] : []))), [layersNow]);
    const drawnItems = useMemo(() => new Set(drawing.items.map((item) => item.key)), [drawing.items]);
    const onFound = useCallback((item: FoundItem) => {
        // A pick is the viewer's action: a refusal's words go with it, wherever the camera goes.
        setRefusal(undefined);
        const canvas = canvasRef.current;
        // What keeps it off the canvas but the rail's filters, which the pick clears: the footer says so while it stands.
        const mark = foundMark(item, hiddenLayers);
        setFound(mark === undefined ? undefined : words.m.foundOff({ item: item.label, mark }));
        pick.pick(item.hidden, item.id, () => {
            // No position: it is in the Backlog — listed there once the filters hiding it are cleared — and nothing flies.
            if (item.position === undefined) return false;
            const drawn = drawnItems.has(item.id);
            // Drawn, it is flown to — and selected, as itself; as context no path selects it — and else flown to where it
            // stands: the narrowing hides it, its window doesn't hold it (#1393), or its layer is hidden.
            if (drawn && mark === undefined) canvas?.reveal(item.id);
            else canvas?.look(item.position.x, item.position.y);
            // The filters hiding it cleared: selected once the narrowing they leave draws it — never on a hidden layer.
            if (item.hidden !== undefined) return mark === undefined;
            // The narrowing holds it, off its window: selected once it draws.
            if (!drawn && mark === undefined) canvas?.select(item.id);
            return false;
        });
    }, [hiddenLayers, drawnItems, words, pick]);
    // Its lines say the filters dim an item they leave out where the narrowing draws it as context, else hide it.
    const find = useSchematicFind({ kinds: findKinds, words, picks, hiddenLayers, dim, onPick: onFound, onCleared: pickLetGo });

    // ── The toolbar (§6.1) ──────────────────────────────────────────────
    // What the rail counts a source in: a templates list's, its kind's templates; a kind's own, its rows (#1392).
    const nouns = useMemo(() => {
        const named: Record<string, string> = {};
        for (const kind of [...value.items, ...value.links, ...value.nets]) {
            const source = getSomeorUndefined(kind.templatesSource);
            if (source !== undefined && named[source] === undefined) named[source] = words.m.templatesNoun({ name: kind.name.toLocaleLowerCase(words.locale) });
        }
        for (const kind of [...value.items, ...value.zones, ...value.links, ...value.nets]) {
            if (named[kind.key] === undefined && sourcePart(chrome, kind.key) !== undefined) {
                named[kind.key] = words.m.kindNoun({ name: kind.name.toLocaleLowerCase(words.locale), plural: true });
            }
        }
        return named;
    }, [value.items, value.zones, value.links, value.nets, chrome, words]);
    const toolbarRef = useRef<HTMLDivElement>(null);
    // The history's acts: a field typed into lets go first, committing what it holds — the history's buttons take no
    // focus from it. Anything else keeps the focus, the canvas or a control of the frame's, so the next key — a Redo
    // after an Undo — reaches the frame too, never the page.
    const history = editing.history;
    const onAction = useCallback((action: HistoryAction) => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && typedInto(active)) active.blur();
        history.act(action);
    }, [history]);
    // An issue a Save raised: the canvas flies to the item it names, and selects it — a conflict's Go to, beside the
    // conflicts popover open over the canvas, which stays open and says where it lies. The field it names, asked of its
    // row's Details as an issue's line in Issues asks it, takes the keyboard there, the inspector opened where it is
    // collapsed (`../shared/schedule/field-ask.tsx`) — a conflict's Go to, which names its path, asks none.
    const sessions = editing.schedule.sessions;
    // An entity's key in words: what one with no other name is called (east-workspace#2079).
    const keyOf = useMemo(() => keyWordsOf([...value.items, ...value.zones, ...value.links, ...value.nets]), [value.items, value.zones, value.links, value.nets]);
    const { asks: fieldAsks, request: askField } = useFieldAsks();
    const onIssue = useCallback((issue: EditIssue, at?: PatchPath, popover?: DOMRectReadOnly) => {
        const key = history.sourceOf(issue);
        const part = key === undefined ? undefined : sessions.find((held) => stringEqual(held.key, key));
        if (part === undefined) return;
        askField(part.kind, issue.entry, at === undefined ? issue.field : none);
        reveal(entityId({ kind: recordSlot(part.kind), key: issue.entry }), popover);
    }, [history, sessions, reveal, askField]);
    // A conflict's item in the history bar's popover, named as its session's banners name its issues — by the names this
    // render draws, read as the popover draws.
    const namesNow = useRef<ReadonlyMap<string, string>>(new Map());
    const where = useCallback((issue: EditIssue) => {
        const key = history.sourceOf(issue);
        const part = key === undefined ? undefined : sessions.find((held) => stringEqual(held.key, key));
        return part === undefined ? issue.entry : nameOfEntity(namesNow.current, entityId({ kind: recordSlot(part.kind), key: issue.entry }), keyOf);
    }, [history, sessions, keyOf]);
    // A conflict's value as Details writes it: an item's box — its x, its y, its width or its height — to the centimetre,
    // in the drawing's unit; and a link's end by its item's name, the item its kind reads off the link's row with that end
    // in it, which tells two kinds' items of one key apart. An item the drawing doesn't hold is named by its key.
    const unit = getSomeorUndefined(value.scaleUnit);
    const heldRow = editing.schedule.held;
    const conflictValue = useCallback((issue: EditIssue, path: PatchPath, held: unknown, type: EastType | undefined) => {
        const key = history.sourceOf(issue);
        const part = key === undefined ? undefined : sessions.find((s) => stringEqual(s.key, key));
        const link = part === undefined ? undefined : value.links.find((k) => stringEqual(k.key, part.kind));
        if (link !== undefined) {
            const at = path.findIndex((step) => step.kind === "field"), end = path[at], row = heldRow(link.key, issue.entry) as Record<string, unknown> | undefined;
            const side = end?.kind !== "field" ? undefined : link.together[0]?.findIndex((name) => stringEqual(name, end.name));
            if (row === undefined || end?.kind !== "field" || side === undefined || side < 0) return undefined;
            // The end whole: the cases the path goes down in it, put back around the value.
            const whole = path.slice(at + 1).reduceRight((inner, step) => (step.kind === "variant" ? variant(step.tag, inner) : inner), held);
            const ends = link.read(rowCodec(link.rowType).encode({ ...row, [end.name]: whole }), issue.entry);
            return namesNow.current.get(entityId(side === 0 ? ends.from : ends.to));
        }
        const kind = part === undefined ? undefined : value.items.find((k) => stringEqual(k.key, recordSlot(part.kind)));
        if (kind === undefined || type?.type !== "Float") return undefined;
        let field: string | undefined;
        for (const step of path) {
            if (step.kind !== "field") continue;
            if (field !== undefined) return undefined;
            field = step.name;
        }
        const box = [kind.box.x, kind.box.y, getSomeorUndefined(kind.box.width), getSomeorUndefined(kind.box.height)];
        if (field === undefined || !box.some((name) => name !== undefined && stringEqual(name, field))) return undefined;
        const text = coordinate(held as number, words);
        return unit === undefined ? text : `${text} ${unit}`;
    }, [history, sessions, value.items, value.links, heldRow, unit, words]);
    // ── Colour by (east-workspace#2172): what the app lists of the items, on the toolbar, over the footer, on each item ──
    const color = useColorBy({ kinds: value.items, initialColor: value.initialColor, readOnly: value.colorReadOnly, chrome, storageKey: keys.frame });
    // A kind drawn as its density has no item drawn one by one: each of its, in the Index and the Backlog too, is as with
    // none on, and with every kind the colouring is of drawn so, the legend says what the density is, and to zoom in.
    const denseSlots = useDataStable([...data.density.keys()].sort(compareString), sameSlots);
    const dense = useMemo(() => new Set(denseSlots), [denseSlots]);
    const { look: lookOf, colored, highlight, on: coloring } = color;
    const colorLook = useMemo((): ColorBy["look"] => (dense.size === 0 ? lookOf : (kind, colors, options) => (dense.has(kind) ? undefined : lookOf(kind, colors, options))),
        [dense, lookOf]);
    const canvasColors = useMemo((): SchematicCanvasColors | undefined => (value.items.every((kind) => kind.colorings.length === 0) ? undefined
        : { look: colorLook, colored, swatched: colored && coloring?.by.type === "category", highlight }),
    [value.items, colorLook, colored, coloring, highlight]);
    const shaded = coloring !== undefined && [...coloring.at.keys()].every((kind) => dense.has(kind)) ? coloring.label : undefined;
    const densityLegend = useMemo((): ColorLegendInstead | undefined => (shaded === undefined ? undefined : {
        title: words.m.densityLegend({ label: shaded }),
        entries: ([1, 2, 3, 4, 5] as const).map((step) => ({ key: String(step), words: words.m.densityShare({ step }), token: `heat.${step}` })),
    }), [shaded, words]);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const phone = useContainerBelow(rootRef, NARROW_FRAME + 1);
    const historyItem = editing.edits
        ? historyToolbarItem({ session: history, words: editingWords, editing: false, onIssue, onConflict: onIssue, where, conflictValue, onAction })
        : undefined;
    const items = useSchematicToolbarItems({
        styles, words, chrome, nouns, colorBy: color.item, tools, held, links: narrow ? NO_LINK_CHOICES : linkChoices, onTools: pickTools, find,
        onZoom: zoomBy, zoom: zoomRange, onFit: fit, selected, onStep: step, history: historyItem,
    });
    // The app's own items in their places (east-workspace#1844): a start item leads the row, which has no title, and an
    // end item stands before the history, or ends a row that has none. The Schematic's own items themselves while the
    // app gives none.
    const row = useAppToolbar(items, value.toolbarItems, keys.frame);
    // ⌘F, or Ctrl+F, anywhere in the frame: Find, in whichever form the row holds it; ⌘Z, ⇧⌘Z and ⌘Y the history's,
    // but in a field typed into, whose own they are; and the canvas's keys while the pointer is over it — Space, Ctrl,
    // Del and Esc (invariant 16). Each key acted on goes no further than the Schematic (#1398).
    const edits = editing.edits;
    const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (event.defaultPrevented) return;
        if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
            if (focusKeySearch(toolbarRef.current)) takeKey(event);
            return;
        }
        const action = historyShortcut(event);
        if (action !== undefined && edits && !typedInto(event.target)) {
            takeKey(event);
            onAction(action);
            return;
        }
        canvasRef.current?.key(event);
    }, [edits, onAction]);

    // ── The library (#1389, §8): the start pane, when `library` lists a tab ──
    // Every item kind's rows with no position, the drafts in place: the Backlog's — dimmed, its context left out (#1392).
    // A kind read by area's drafted rows with no position are listed wherever its window is, each told by the row its session
    // began from (#1393).
    const backlogArea = useMemo(() => ({ kinds: areas, held: drafted }), [areas, drafted]);
    const backlog = useMemo(() => backlogEntries(value.items, data.unplaced, data.held, editing.drafts.items, backlogArea)
        .filter((entry) => !narrowing.isContext(entry.ref)), [value.items, data.unplaced, data.held, editing.drafts.items, backlogArea, narrowing]);
    // An item kind with a backlog read through its source: while a choice on the rail narrows one, the Backlog says so, with
    // Clear filters. A page's scope (#1621) is no choice, and no Clear clears it.
    const backlogParts = useMemo(() => value.items.flatMap((kind) => {
        const part = kind.backlog ? sourcePart(chrome, kind.key) : undefined;
        return part === undefined ? [] : [part];
    }), [value.items, chrome]);
    const backlogVersion = useSlicesReactivity(backlogParts.map((part) => part.key));
    const backlogNarrowing = useMemo((): SchematicBacklogNarrowing => {
        const narrowing = backlogParts.filter((part) => recordSliceChosen(part));
        return { narrows: narrowing.length > 0, clear: narrowing.length === 0 ? undefined : () => { for (const part of narrowing) part.clearAll(); } };
        // `backlogVersion` moves with each source's choices.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [backlogParts, backlogVersion]);
    // The item kinds read by area (#1393): what the Backlog pages and the Index reads of them outside their window. A kind
    // whose area indexes are refused the reader says so of, with Retry, and reads no further: neither reads it.
    const areaItemKinds = useMemo(() => value.items.flatMap((kind): IndexAreaKind[] => {
        const part = areas.has(kind.key) ? sourcePart(chrome, kind.key) : undefined;
        if (part === undefined) return [];
        try {
            const indexes = schematicAreaIndexes(part.config.indexes, kind.box, "items", `Schematic.items: "${kind.name}"`);
            return indexes === undefined ? [] : [{ kind, part, areas: indexes }];
        } catch {
            return [];
        }
    }), [value.items, areas, chrome]);
    // Those with a backlog (D51): their rows with no position paged through their area index's unplaced clause, the
    // Backlog one paged list.
    const backlogAreaKinds = useMemo((): BacklogAreaKind[] => areaItemKinds.filter(({ kind }) => kind.backlog), [areaItemKinds]);
    const pagesBacklog = backlogAreaKinds.length > 0 && value.library.some((tab) => tab.type === "backlog");
    const backlogPages = useMemo(() => (!pagesBacklog ? undefined
        : new SchematicBacklogPages(schematicLibraryId(keys, "backlog"), backlog, backlogAreaKinds, editing.drafts.items, kindRows)),
    [pagesBacklog, keys, backlog, backlogAreaKinds, editing.drafts.items, kindRows]);
    const backlogPartKeys = useMemo(() => backlogAreaKinds.map(({ part }) => part.key), [backlogAreaKinds]);
    // Its count, read in a component of its own; and what a card of it drops.
    const [backlogCount, setBacklogCount] = useState<BacklogPageCount | undefined>(undefined);
    const backlogPaged = useMemo(() => (backlogPages === undefined ? undefined : { source: backlogPages, count: backlogCount }), [backlogPages, backlogCount]);
    const pagedBacklog = useMemo(() => (backlogPages === undefined ? undefined : (id: string) => backlogPages.card(id)), [backlogPages]);
    // The Index's zones and items: what the canvas draws, a hidden layer's and what the narrowing leaves out left out.
    const shownZones = useMemo(() => (layers.hidden.size === 0 ? listed.zones : listed.zones.filter((zone) => !layers.hidden.has(zone.key))), [listed.zones, layers.hidden]);
    const shownItems = useMemo(() => (layers.hidden.size === 0 ? listed.items : listed.items.filter((item) => !layers.hidden.has(item.key))), [listed.items, layers.hidden]);
    // How many entities each layer holds: every one on it, shown or hidden.
    const layerCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const entity of [...drawing.items, ...drawing.zones, ...drawing.links, ...drawing.nets]) {
            const on = getSomeorUndefined(entity.layer);
            if (on !== undefined) counts.set(on, (counts.get(on) ?? 0) + 1);
        }
        return counts;
    }, [drawing]);
    // The zone the viewport is in, which the Index marks: the canvas tells it only while the library lists the Index.
    const [inView, setInView] = useState<string | undefined>(undefined);
    const listsIndex = value.library.some((tab) => tab.type === "index");
    // The Index's reads of the item kinds read by area (D52): an open zone's items by its box, and the search's — the rows a
    // draft holds listed as the canvas draws them, never as their records store them.
    const [indexReader] = useState(() => new SchematicIndexArea(kindRows));
    const areaDrafts = useMemo(() => {
        const drafted = new Set<string>(), created = new Set<string>();
        for (const [slot, rows] of editing.drafts.items) {
            if (!areas.has(slot)) continue;
            for (const [key, row] of rows) {
                const id = entityId({ kind: slot, key });
                drafted.add(id);
                if (row?.created === true) created.add(id);
            }
        }
        // What a Save landed is listed as the canvas draws it, whatever its window holds: the Index's read may be older.
        for (const [slot, rows] of editing.landed.items) {
            for (const [key, row] of rows) {
                const id = entityId({ kind: slot, key });
                drafted.add(id);
                if (row.drawn?.created === true) created.add(id);
            }
        }
        return { drafted, created };
    }, [editing.drafts.items, editing.landed.items, areas]);
    // The revision the Index read each kind by area at: what a Save landed of a kind is listed so until it has read it since.
    const [indexRevisions, setIndexRevisions] = useState<ReadonlyMap<string, string>>(NO_INDEX_REVISIONS);
    const onIndexRead = useCallback((revisions: ReadonlyMap<string, string>) => {
        setIndexRevisions((was) => (sameRevisions(was, revisions) ? was : revisions));
    }, []);
    const indexArea = useMemo(() => (!listsIndex || areaItemKinds.length === 0 ? undefined
        : { kinds: areaItemKinds, reader: indexReader, hiddenLayers, drafted: areaDrafts.drafted, created: areaDrafts.created, onRead: onIndexRead }),
    [listsIndex, areaItemKinds, indexReader, hiddenLayers, areaDrafts, onIndexRead]);
    // What a Save landed is let go once its kind's window, and the Index's read of it, are read at the revision its record
    // reads at now: before paint, so the frame never draws both.
    const landed = editing.landed, shownLanded = editing.shown;
    useLayoutEffect(() => {
        for (const [slot, keys] of landedRead(landed, data.windows, indexRevisions, data.revisions)) shownLanded(slot, keys);
    }, [landed, data.windows, indexRevisions, data.revisions, shownLanded]);

    // ── What a selection keeps of a row of a kind read by area its window no longer holds (#1393, §4.5) ──
    // Each selected entity of such a kind, read by its key once its window lets it go: it stays selected and Details shows
    // it; a read proving it gone, its drafts — a drafted row draws, or is gone — its layer or the narrowing let go of it.
    const selectedArea = useMemo(() => [...selection].filter((id) => { const ref = refOfId(id); return ref !== undefined && areas.has(ref.kind); })
        .sort(compareString), [selection, areas]);
    const [selectedRows, setSelectedRows] = useState<SchematicSelectedRows>(NO_SELECTED_ROWS);
    const draftedArea = useMemo(() => {
        const out = new Set<string>();
        for (const sort of [canvasDrafts.items, canvasDrafts.zones]) {
            for (const [slot, rows] of sort) if (areas.has(slot)) for (const key of rows.keys()) out.add(entityId({ kind: slot, key }));
        }
        return out;
    }, [canvasDrafts.items, canvasDrafts.zones, areas]);
    const standing = useMemo((): SchematicStanding => {
        if (selectedArea.length === 0) return { items: new Map(), zones: new Map() };
        const drawnIds = new Set([...drawing.items.map((item) => item.key), ...drawing.zones.map((zone) => zone.key)]);
        const itemKinds = new Set(value.items.map((kind) => kind.key));
        const items = new Map<string, DrawnItem | undefined>();
        const zones = new Map<string, DrawnZone | undefined>();
        for (const id of selectedArea) {
            if (drawnIds.has(id) || draftedArea.has(id)) continue;
            const ref = refOfId(id)!;
            if (itemKinds.has(ref.kind)) {
                const item = selectedRows.items.get(id);
                if (item !== null) items.set(id, item);
            } else {
                const zone = selectedRows.zones.get(id);
                if (zone !== null) zones.set(id, zone);
            }
        }
        // A hidden layer's entities never draw, and a locked one's never select (SC27).
        const onLayers = layerState(layersNow, {
            items: [...items.values()].flatMap((item) => (item === undefined ? [] : [item])),
            zones: [...zones.values()].flatMap((zone) => (zone === undefined ? [] : [zone])), links: [], nets: [],
        });
        for (const id of [...onLayers.hidden, ...onLayers.locked]) { items.delete(id); zones.delete(id); }
        return { items, zones };
    }, [selectedArea, drawing, value.items, draftedArea, selectedRows, layersNow]);
    // What Details shows of the drawing: its entities, and the selected rows standing off their windows.
    const inspectorDrawn = useMemo(() => {
        const items = [...standing.items.values()].flatMap((item) => (item === undefined ? [] : [item]));
        const zones = [...standing.zones.values()].flatMap((zone) => (zone === undefined ? [] : [zone]));
        return items.length === 0 && zones.length === 0 ? drawing : { ...drawing, items: [...drawing.items, ...items], zones: [...drawing.zones, ...zones] };
    }, [drawing, standing]);

    // ── The drops (#1390, §7, §8): the library's cards, onto the canvas ──
    // Each kind, as a drop reads it: its name, and whether it writes — bound with its patch door, the Schematic not read only.
    const dropKinds = useMemo(() => new Map<string, SchematicDropKind>([...value.items, ...value.zones, ...value.links, ...value.nets]
        .map((kind) => [kind.key, { name: kind.name, writes: kind.editable && !value.readOnly }] as const)),
    [value.items, value.zones, value.links, value.nets, value.readOnly]);
    // Each entity's one name, wherever the Schematic says it — a drop's words, the inspector's head and rail, an issue's row
    // and a session's banners: an item's or a zone's label, a link's ends, a net's label or its ends; never a minted key. An
    // unsaved change the drawing leaves out is named so too, as its draft has it.
    const names = useMemo(() => entityNames(withWaiting(inspectorDrawn, waiting), words, keyOf), [inspectorDrawn, waiting, words, keyOf]);
    namesNow.current = names;
    // Each kind's name, by its slot: what a refusal, a banner and the footer's line name it by.
    const kindName = useMemo(() => new Map([...value.items, ...value.zones, ...value.links, ...value.nets].map((kind) => [kind.key, kind.name] as const)),
        [value.items, value.zones, value.links, value.nets]);

    // ── A key built from a row's fields follows the row (#1549) ──────────
    // What names an item a gesture moves: the links and nets drawn and waiting, the drafts in place.
    const editsKinds = useMemo(() => editKinds(value), [value]);
    const heldDrawing = useMemo(() => withWaiting(drawing, waiting), [drawing, waiting]);
    // Why a gesture records nothing, its new row's key refused: in the footer, the row holding the key by its name — the
    // words handed back, which Details says under the field an edit of it was made in too.
    const keyRefused = useCallback((refusal: SchematicKeyRefusal): string => {
        const named = (slot: string) => (kindName.get(slot) ?? slot).toLocaleLowerCase(words.locale);
        const nameOf = (ref: SchematicRef) => nameOfEntity(namesNow.current, entityId(ref), keyOf);
        const said = ((): string => {
            switch (refusal.refusal) {
                case "untyped": return words.m.keyRefused({ refusal: "untyped", kind: named(refusal.kind), type: refusal.type });
                case "unkeyed": return words.m.keyRefused({ refusal: "unkeyed", kind: named(refusal.kind) });
                case "taken": return words.m.keyRefused({ refusal: "taken", kind: named(refusal.ref.kind), name: nameOf(refusal.ref) });
                case "unheld": return words.m.keyRefused({ refusal: "unheld", kind: named(refusal.kind), name: nameOf(refusal.ref), why: refusal.why });
                case "details": return words.m.keyRefused({ refusal: "details", kind: named(refusal.ref.kind), name: nameOf(refusal.ref) });
            }
        })();
        setRefusal(said);
        return said;
    }, [kindName, words, keyOf]);
    // Why the Schematic may not hold every row of a link or net kind (#1580): its source holds only some (`sourceUnheld`:
    // its page's scope, #1621, or the rail's filters, which under `narrowed="dim"` leave none out), or its read hasn't
    // landed, or failed.
    const ready = data.ready, failures = data.failures;
    const unheld = useCallback((slot: string): SchematicUnheld | undefined =>
        sourceUnheld(sourcePart(chrome, slot), dim) ?? (!ready || failures.has(slot) ? "unread" : undefined),
    [dim, chrome, ready, failures]);
    // Every route's edits recorded with each row whose key its fields build following them: refused where a row holds a
    // key one builds, a link or net kind that may name a moving item isn't held whole, or what follows a moving row — its
    // details, the rows naming it — takes no edit now (#1584), the footer saying why, and the words handed back; recorded,
    // a lone selected entity that moves selected under its new key, and the rows moved handed back — a Shift session's net
    // among them (#1584).
    const recordEdits = editing.record;
    const moves = editing.moves, stands = editing.stands, edited = editing.edited, takes = editing.available;
    const recordFollowing = useCallback((edits: readonly SchematicEdit[], origin: Origin, label: string):
        { readonly moved: readonly SchematicMove[] } | { readonly refused: string } | undefined => {
        const followed = followBuiltKeys({ kinds: editsKinds, moves, stands, edited, drawn: heldDrawing, unheld, takes }, edits);
        if ("refused" in followed) return { refused: keyRefused(followed.refused) };
        const recorded = recordEdits(followed.edits, origin, label);
        if (recorded === false) return undefined;
        if (recorded !== true) {
            // A row the gesture changes is locked — one that names the row it moves, say — or its key refused it.
            const said = keyRefusedText(recorded.name, recorded.why);
            setRefusal(said);
            return { refused: said };
        }
        const now = selectionNow.current;
        const lone = now.size === 1 ? [...now][0]! : undefined;
        const moved = lone === undefined ? undefined : followed.moved.find((move) => stringEqual(entityId(move.ref), lone));
        if (moved !== undefined) canvasRef.current?.select(entityId({ kind: moved.ref.kind, key: moved.to }));
        return { moved: followed.moved };
    }, [editsKinds, moves, stands, edited, heldDrawing, unheld, takes, keyRefused, recordEdits]);
    // The canvas's and a drop's: the rows moved, or nothing recorded.
    const recordMoves = useCallback((edits: readonly SchematicEdit[], origin: Origin, label: string): readonly SchematicMove[] | undefined => {
        const done = recordFollowing(edits, origin, label);
        return done === undefined || "refused" in done ? undefined : done.moved;
    }, [recordFollowing]);
    const newKey = editing.newKey;
    const canvasEditing = useMemo((): SchematicCanvasEditing | undefined => (editing.edits ? { record: recordMoves, newKey, keyRefused } : undefined),
        [editing.edits, recordMoves, newKey, keyRefused]);
    // The inspector's edits are recorded so too: one refused for its key hands Details why, which it says under the field.
    const inspectorEditing = useMemo((): SchematicInspectorEditing => ({
        ...editing,
        record: (edits, origin, label) => {
            const done = recordFollowing(edits, origin, label);
            return done === undefined ? false : "refused" in done ? done.refused : true;
        },
    }), [editing, recordFollowing]);
    // The zones a point lands in, smallest first, as the Index files an item: what a drop's words name.
    const hosts = useMemo(() => hostZones(shownZones), [shownZones]);
    // A kind takes a drop while its session takes an edit and nothing the canvas draws is retained (#1398, CL8).
    const takesEdit = editing.available;
    const untyped = editing.untyped;
    // The inspected entity's stored rows (declared here so `lockedOf` can also use them synchronously).
    const [inspectedRows, setInspectedRows] = useState<SchematicInspectedRows>(NO_INSPECTED_ROWS);
    // The record each kind's rows, and its details', are of, by its key in the history, as its binding names it — read only
    // too, where the editing holds none of them (east-workspace#2079): what tells the source a load wrote a row from. A kind
    // bound with `Data.bind` names none.
    const lockedRecords = useMemo(() => {
        const out = new Map<string, LockedRecord>();
        for (const kind of [...value.items, ...value.zones, ...value.links, ...value.nets]) {
            for (const [record, side] of [[kind.key, kind], [detailsKey(kind.key), getSomeorUndefined(kind.details)]] as const) {
                if (side === undefined || side.editing.type === "none") continue;
                const { sourceId, keyType } = side.editing.value;
                out.set(record, { sourceId, keyType, externalSources: side.externalSources });
            }
        }
        return out;
    }, [value.items, value.zones, value.links, value.nets]);
    const locksVersion = useRecordLocks([...lockedRecords.values()].map((record) => record.sourceId));
    const sourceLocked = useCallback((record: string, key: string): string | undefined => {
        const its = lockedRecords.get(record);
        return its === undefined ? undefined : sourceLock(its, key);
        // `locksVersion` moves as a redeploy moves the sources loads write.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lockedRecords, locksVersion]);
    // Whether a row is locked against writes (composite external source or author `locked` predicate).
    // Resolves encoded row bytes across window, whole-read held rows, paged backlog/index, off-window selection, and inspected rows.
    const lockedOf = useCallback((ref: SchematicRef, bytes?: Uint8Array): string | undefined => {
        const resolved = bytes
            ?? data.windows.get(ref.kind)?.rows.get(ref.key)?.row
            ?? data.held.get(ref.kind)?.get(ref.key)?.row
            ?? kindRows.rowOf(ref.kind, ref.key)?.row
            ?? selectedRows.bytes.get(entityId(ref))
            ?? (inspectedRows.ref !== undefined && stringEqual(inspectedRows.ref.kind, ref.kind) && stringEqual(inspectedRows.ref.key, ref.key) && inspectedRows.row.state === "held" ? inspectedRows.row.row : undefined);
        return editing.schedule.locked(ref.kind, ref.key, resolved);
    }, [editing.schedule, data.windows, data.held, kindRows, selectedRows.bytes, inspectedRows]);
    // And where each one a load wrote came from (east-workspace#2079): what its card's tag says.
    const { lockedRows, loadedRows } = useMemo((): { readonly lockedRows: ReadonlyMap<string, string>; readonly loadedRows: ReadonlyMap<string, RowOrigin> } => {
        const reasons = new Map<string, string>();
        const origins = new Map<string, RowOrigin>();
        for (const entity of [...inspectorDrawn.items, ...inspectorDrawn.zones, ...inspectorDrawn.links, ...inspectorDrawn.nets]) {
            // Read only, no session holds the row: its source says why still.
            const reason = lockedOf(entity.ref) ?? sourceLocked(entity.ref.kind, entity.ref.key);
            if (reason === undefined) continue;
            reasons.set(entity.key, reason);
            const record = lockedRecords.get(entity.ref.kind);
            const origin = record === undefined ? undefined : rowOrigin(record, entity.ref.key);
            if (origin !== undefined) origins.set(entity.key, origin);
        }
        return { lockedRows: reasons.size === 0 ? NO_LOCKED_ROWS : reasons, loadedRows: origins.size === 0 ? NO_LOADED_ROWS : origins };
        // `editing.version` and `data.revisions` move when stored rows or drafts change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [inspectorDrawn, lockedOf, sourceLocked, lockedRecords, editing.version, data.revisions]);
    const dropContext = useCallback((): SchematicDropContext => ({
        extent: value.extent,
        kinds: dropKinds,
        available: (slot) => takesEdit(slot),
        untyped,
        nameOf: (ref) => names.get(entityId(ref)),
        zoneAt: (point) => zoneHolding(hosts, point.x, point.y)?.label,
        locked: lockedOf,
    }), [value.extent, dropKinds, takesEdit, untyped, names, hosts, lockedOf]);
    const recordDrop = useCallback((edits: readonly SchematicEdit[], label: string) => recordMoves(edits, "drop", label) !== undefined, [recordMoves]);
    // What the canvas has selected, each entity by its reference: what a card's ⏎ drops on.
    const selectedRefs = useCallback((): SchematicRef[] => [...selection].flatMap((id) => { const ref = refOfId(id); return ref === undefined ? [] : [ref]; }), [selection]);
    const viewCentre = useCallback(() => canvasRef.current?.centre(), []);
    // The item a drop added or placed, selected once it draws; a Backlog card placed leaves the Backlog, its pick with it.
    const selectDropped = useCallback((id: string) => {
        canvasRef.current?.select(id);
        setPicked((was) => { const chosen = was.get("backlog"); return chosen !== undefined && stringEqual(chosen, id) ? new Map([...was].filter(([tab]) => !stringEqual(tab, "backlog"))) : was; });
        setPlacingId((was) => (was !== undefined && stringEqual(was, id) ? undefined : was));
    }, []);
    const drop = useSchematicDrop({
        value, backlog, pagedBacklog, keys, context: dropContext, record: recordDrop, newKey, keyRefused, selection: selectedRefs, centre: viewCentre,
        select: selectDropped, notice: setRefusal, words, unit: getSomeorUndefined(value.scaleUnit), drags: !narrow,
    });
    // Each item kind that writes and adds no item, its keys of a type the form can't type (#1549): why, on its templates' cards.
    const offKinds = useMemo(() => new Map(value.items.flatMap((kind): [string, string][] => {
        const type = kind.editable && !value.readOnly ? untyped(kind.key) : undefined;
        return type === undefined ? [] : [[kind.key, words.m.keysUntyped({ name: kind.name.toLocaleLowerCase(words.locale), type })]];
    })), [value.items, value.readOnly, untyped, words]);

    const library = useSchematicLibrary({
        value, zones: shownZones, items: shownItems, backlog, backlogNarrowing, backlogPages: backlogPaged, indexArea, layers: layerValues, layerCounts, layerView,
        onLayerView: setLayerView,
        inView, selected: selection, onReveal: reveal, keys, words, followed, picked, onPick, enter: drop.enter, narrow, off: offKinds, locked: lockedOf,
        colorLook: colored ? colorLook : undefined,
    });

    // ── The drawing's counts and saves: the inspector's Details, with nothing selected (#1391) ──
    // A kind read by area is counted by its source, its drafts laid over its stored rows' count, never by what its window
    // draws; and a link or a net that may join one of its items is not counted (#1393).
    const counted = useMemo(() => ({
        items: value.items.map((kind) => ({ key: kind.key, name: kind.name })),
        zones: value.zones.length > 0, links: value.links.length > 0, nets: value.nets.length > 0,
        areas,
        linksByArea: value.links.some((kind) => [...kind.ends.from, ...kind.ends.to].some((slot) => areas.has(slot))),
        netsByArea: value.nets.some((kind) => areas.has(kind.sides.sources) || areas.has(kind.sides.destinations)),
    }), [value.items, value.zones, value.links, value.nets, areas]);
    const [areaCounts, setAreaCounts] = useState<ReadonlyMap<string, SchematicDrawingCount>>(NO_AREA_COUNTS);
    const areaKinds = useMemo(() => [
        ...value.items.flatMap((kind) => (areas.has(kind.key) ? [{ key: kind.key, sort: "items" as const }] : [])),
        ...value.zones.flatMap((kind) => (areas.has(kind.key) ? [{ key: kind.key, sort: "zones" as const }] : [])),
    ], [value.items, value.zones, areas]);
    const layerHidden = useMemo(() => layersNow.some((layer) => getSomeorUndefined(layer.visible) === false), [layersNow]);
    // Whether the row a deleted draft's session began from had a position: an item kind's, as its kind reads it; a zone's, always.
    const deletedPlaced = useCallback((ref: SchematicRef): boolean | undefined => {
        const row = heldRow(ref.kind, ref.key);
        if (row === undefined) return undefined;
        const kind = value.items.find((item) => stringEqual(item.key, ref.kind));
        return kind === undefined || kind.read(rowCodec(kind.rowType).encode(row), ref.key).position.type === "some";
    }, [heldRow, value.items]);
    const areaCounted = useMemo(() => draftedAreaCounts(areaKinds, areaCounts, editing.drafts, drafted, deletedPlaced, layerHidden),
        [areaKinds, areaCounts, editing.drafts, drafted, deletedPlaced, layerHidden]);
    // What the narrowing leaves out counts nowhere: dimmed context is no match.
    const counts = useMemo(() => schematicCounts(counted, listed, layers, areaCounted), [counted, listed, layers, areaCounted]);
    const records = useMemo(() => savedRecords(value), [value]);

    // ── The footer (§6.3): only what is live ────────────────────────────
    // Each kind read through its source that writes: a Save's notice counts the rows it took out of the source's narrowing.
    const notices = useMemo((): SchematicNotice[] => [...value.items, ...value.zones, ...value.links, ...value.nets].flatMap((kind) => {
        const part = kind.editable && !value.readOnly ? sourcePart(chrome, kind.key) : undefined;
        const name = kind.name.toLocaleLowerCase(words.locale);
        return part === undefined ? [] : [{ slot: kind.key, slice: part, singular: words.m.kindNoun({ name, plural: false }), plural: words.m.kindNoun({ name, plural: true }) }];
    }), [value.items, value.zones, value.links, value.nets, value.readOnly, chrome, words]);

    // ── A read that failed, said once where it happened (#1398, CL11) ──
    // A kind read through its source asks its source again; one read whole is read again.
    const retry = useCallback((slot: string | undefined) => {
        const part = slot === undefined ? undefined : sourcePart(chrome, slot);
        if (part !== undefined) part.retry();
        else readAgain();
    }, [chrome, readAgain]);
    // A kind's rows, as the line names them — `racks`, one `rack`.
    const nounOf = useCallback((slot: string, plural = true) => words.m.kindNoun({ name: (kindName.get(slot) ?? slot).toLocaleLowerCase(words.locale), plural }),
        [kindName, words]);
    // On the canvas, at the top-left in view of the area it failed reading — the canvas's own for a kind read whole and
    // the drawing's read — with Retry: the drawing's first, then the first kind's in the Schematic's order.
    const canvasFailure = useMemo((): SchematicCanvasFailure | undefined => {
        if (data.error !== undefined) {
            return { message: loadingLineText(words.m.lineFailed({ noun: words.m.drawingNoun(), from: undefined, to: undefined })), retry: () => retry(undefined), area: undefined };
        }
        const [failure] = data.failures;
        if (failure === undefined) return undefined;
        const [slot] = failure;
        const area = data.failedAreas.get(slot);
        const message = area !== undefined ? words.m.areaFailed() : loadingLineText(words.m.lineFailed({ noun: nounOf(slot), from: undefined, to: undefined }));
        return { message, retry: () => retry(slot), area };
    }, [data.error, data.failures, data.failedAreas, words, nounOf, retry]);
    // ── The footer's loading line (#1398, CL3): a read that failed first — the drawing's, a kind's, then a narrowing's the
    // frame follows — then what is read, then a narrowing resolving ──
    // A kind's source the frame follows whose narrowing resolves, its last standing in: `Filtering racks…`.
    const resolving = [...sourced].find((slot) => { const one = followed.get(slot); return one !== undefined && one.shown.busy && one.error === undefined; });
    const reading = data.reading;
    const line = useMemo((): LoadingLineValue | undefined => {
        const m = words.m;
        const failed = (text: LoadingLineText, reason: string, again: () => void): LoadingLineValue =>
            ({ kind: "failed", text, short: m.lineShort({ kind: "failed" }), reason, onRetry: again, retry: m.retry() });
        const loading = (text: LoadingLineText, filtering: boolean): LoadingLineValue =>
            ({ kind: "loading", text, short: m.lineShort({ kind: filtering ? "filtering" : "loading" }) });
        if (data.error !== undefined) return failed(m.lineFailed({ noun: m.drawingNoun(), from: undefined, to: undefined }), data.error, () => retry(undefined));
        const [failure] = data.failures;
        if (failure !== undefined) {
            const [slot, reason] = failure;
            const noun = nounOf(slot);
            return failed(data.failedAreas.has(slot) ? m.lineFailedInView({ noun }) : m.lineFailed({ noun, from: undefined, to: undefined }), reason, () => retry(slot));
        }
        // A source the frame follows whose narrowing could not be read: in its own noun, its Retry its own.
        const unread = [...followed.values()].find((source) => source.error !== undefined);
        if (unread?.error !== undefined) return failed(m.lineFailed({ noun: unread.name, from: undefined, to: undefined }), unread.error, unread.retry);
        if (reading !== undefined) {
            const noun = nounOf(reading.slot);
            if (reading.filtering) return loading(m.lineFiltering({ noun }), true);
            switch (reading.what) {
                case "area": return loading(m.lineInView({ noun }), false);
                case "counts": return loading(m.lineCounts(), false);
                case "details": {
                    const n = reading.waiting;
                    return loading(m.lineDetails({ n, count: words.number(n), noun: nounOf(reading.slot, n !== 1) }), false);
                }
                case "rows": return loading(m.lineLoading({ noun, from: undefined, to: undefined }), false);
            }
        }
        return resolving === undefined ? undefined : loading(m.lineFiltering({ noun: nounOf(resolving) }), true);
    }, [data.error, data.failures, data.failedAreas, followed, reading, resolving, nounOf, words, retry]);
    // Each source the library follows whose narrowing could not be read, with Retry (#1389).
    const followedFailures = [...followed.values()].filter((source) => source.error !== undefined);
    // Each record's session's banners, titled by its kind, an issue placed by the entity it names, by its name.
    const sessionName = (key: string) => {
        const slot = recordSlot(key);
        const name = kindName.get(slot) ?? slot;
        return stringEqual(slot, key) ? name : words.m.detailsName({ name });
    };
    const banners = sessions.length === 0 && followedFailures.length === 0 ? undefined : (
        <>
            {sessions.map((part) => (
                <SessionBanners key={part.key} session={part.session} words={editingWords} name={sessionName(part.kind)}
                    where={(issue) => nameOfEntity(names, entityId({ kind: recordSlot(part.kind), key: issue.entry }), keyOf)}
                    onAction={(action) => history.actOn(part.key, action)} />
            ))}
            {followedFailures.map((source) => (
                <Box key={source.name} data-schematic-banner="source">
                    <BannerView status="error" title={words.m.sourceUnavailable({ name: source.name })} description={source.error}
                        actions={<Button size="xs" variant="outline" onClick={source.retry}>{words.m.retry()}</Button>} />
                </Box>
            ))}
        </>
    );

    // ── The inspector (#1391, §9): the end pane, given `inspector` ──────
    // What Details shows: the selection as the drawing draws it, a net's leg with it — or, below 480px of main, the
    // Backlog's card picked, an item with no position (#1394); and its rows, read on their own.
    const entities = useMemo(() => drawnEntities(inspectorDrawn), [inspectorDrawn]);
    const placing = useMemo((): SchematicUnplaced | undefined => {
        if (!narrow || placingId === undefined) return undefined;
        const entry = backlog.find((row) => stringEqual(row.id, placingId));
        if (entry !== undefined) return { id: entry.id, ref: entry.ref, label: entry.roles.label, icon: getSomeorUndefined(entry.roles.icon) };
        // A row of the paged Backlog, as its page read it.
        const card = backlogPages?.card(placingId);
        return card?.does === "place" ? { id: placingId, ref: card.ref, label: card.label, icon: undefined } : undefined;
    }, [narrow, placingId, backlog, backlogPages]);
    const inspectedNow = useMemo((): SchematicInspected => (placing !== undefined ? { view: "unplaced", ...placing } : inspectedOf(selection, leg, entities)),
        [placing, selection, leg, entities]);
    const inspected = useDataStable(inspectedNow, inspectedEqual);
    const inspectedRef = inspected.view === "entity" || inspected.view === "leg" ? inspected.ref : undefined;
    // Its rows in flight: what the frame's reveal waits on too, so its placeholders show by the same clock (#1398, CL4).
    const inspectorReading = inspectedRows.ref !== undefined && (inspectedRows.row.state === "reading" || inspectedRows.details?.state === "reading");
    // Its open tab, kept per viewer; Enter, or a double-click on an entity, opens Details — the pane too, collapsed.
    const { state: inspectorTab, setState: setInspectorTab } = usePersistedState<{ tab: string }>(`${keys.frame}.inspector.tab`, { tab: "details" }, keptRead.record({ tab: keptRead.string }));
    const onInspectorTab = useCallback((tab: string) => setInspectorTab({ tab }), [setInspectorTab]);
    // The frame's panes, as the Schematic's own code opens them: Enter's Details.
    const panes = useRef<BuilderFramePanes>(null);
    const openDetails = useCallback(() => {
        setInspectorTab({ tab: "details" });
        panes.current?.open("end");
    }, [setInspectorTab]);
    // What Details and Issues name, selected through the canvas — and flown to.
    const revealEntity = useCallback((id: string | undefined, at?: NetLeg) => canvasRef.current?.reveal(id, at), []);
    const zoneAt = useCallback((x: number, y: number) => zoneHolding(hosts, x, y)?.label, [hosts]);
    // The issues: each record's session's first — they block — then the stored rows' numbers outside their bounds, then the
    // drawing's, every unsaved change the drawing leaves out checked beside it as its draft has it. Whether an item is held
    // is known for an item kind read whole: its drawn rows and its backlog, the drafts in place.
    const itemSlots = useMemo(() => new Set(value.items.map((kind) => kind.key)), [value.items]);
    const wholeItems = useMemo(() => new Set(value.items.filter((kind) => kind.entries.type === "none").map((kind) => kind.key)), [value.items]);
    const heldItems = useMemo(() => new Set([...drawing.items.map((item) => item.key), ...backlog.map((entry) => entry.id)]), [drawing.items, backlog]);
    const historyVersion = editing.version;
    // The items holding a conflict not yet chosen, by their ids: each wears the conflicts' warn ring. Read again as the
    // history moves (its version), which every choice and every carry-over moves.
    const conflicted = useMemo(() => {
        const out = new Set<string>();
        for (const part of sessions) for (const id of part.session.conflicts.keys()) out.add(entityId({ kind: recordSlot(part.kind), key: id }));
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the sessions are mutable: the history's version says they moved
    }, [sessions, historyVersion]);
    // The rows drawn whose numbers their fields' bounds don't hold (#1585), by entity, read in a component of their own:
    // each wears the conflicts' warn ring, stored or changed, and a stored one's breach warns in Issues, after what blocks.
    const [breaches, setBreaches] = useState<SchematicBreaches>(NO_BREACHES);
    const bounded = useMemo(() => new Set(breaches.keys()), [breaches]);
    const nameOf = useCallback((id: string) => nameOfEntity(names, id, keyOf), [names, keyOf]);
    const issues = useMemo(() => [
        ...sessionIssues(sessions, kindName, nameOf),
        ...boundsIssues(breaches, kindName, nameOf),
        ...drawingIssues({
            drawn: withWaiting(drawing, waiting), extent: value.extent, names: kindName, nameOf, keyOf, layers: layerValues,
            colours: THEME_COLOURS, holds: (ref) => (!itemSlots.has(ref.kind) ? false : wholeItems.has(ref.kind) ? heldItems.has(entityId(ref)) : undefined),
        }),
        // A session's readiness and its Save's issues move with the history's version.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    ], [sessions, historyVersion, kindName, nameOf, keyOf, breaches, drawing, waiting, value.extent, layerValues, itemSlots, wholeItems, heldItems]);
    // Each unsaved change the drawing leaves out, its reference by its id: an issue of one says which of the rail's choices
    // hide it. Go to issue on one is the frame's hidden pick, as Find's is: those choices cleared, it flies to where its
    // draft stands, and selects it once the narrowing they leave draws it.
    const waitingRefs = useMemo((): ReadonlyMap<string, SchematicRef> => new Map([...waiting.items, ...waiting.zones, ...waiting.links, ...waiting.nets]
        .map((entity) => [entity.key, entity.ref] as const)), [waiting]);
    const goToWaiting = useCallback((id: string, hidden: readonly SourceHiding[] | undefined) => {
        pick.pick(hidden, id, () => {
            const at = waitingPoint(id, waiting, drawing);
            if (at !== undefined) canvasRef.current?.look(at.x, at.y);
            return true;
        });
    }, [pick, waiting, drawing]);
    // A kind read by area is checked in the rows read around the view, never by a read of its others: Issues names each, its
    // rows out of view checked only as the view reaches them (ruled 27 Oct 2026, "Checked in view, said so").
    const unchecked = useMemo(() => [...value.items, ...value.zones].filter((kind) => areas.has(kind.key))
        .map((kind) => kindPlural(kind.name.toLocaleLowerCase(words.locale))), [value.items, value.zones, areas, words]);
    // The host's veto, as Details' Connect to…, a link's ends and a net's sides ask it — as the canvas's gestures do (#1394).
    const canConnectFn = useMemo(() => getSomeorUndefined(value.canConnect), [value.canConnect]);
    const veto = useMemo(() => connectVeto(canConnectFn, refOfId), [canConnectFn]);
    // Details' Place: the Backlog's card, dropped as its ⏎ drops it — at the canvas's centre, selected (#1394).
    const enterCard = drop.enter;
    const place = useCallback((id: string) => enterCard(schematicLibraryId(keys, "backlog"), id), [enterCard, keys]);
    const selectEntity = useCallback((entity: string) => canvasRef.current?.select(entity), []);
    const refuseAt = useCallback((entity: string, said: string) => refuseRow(mainRef.current, ["data-card-key"], entity, said), []);
    const end = schematicInspectorPane({
        value, inspected, rows: inspectedRows, drawn: inspectorDrawn, names, keyOf, listed, editing: inspectorEditing, counts, records, issues, unchecked,
        waiting: waitingRefs, picks, goToWaiting, ask: askField, zoneAt, reveal: revealEntity, refuse: setRefusal, refuseAt, keyRefused, select: selectEntity,
        tab: inspectorTab.tab, onTab: onInspectorTab, storageKey: keys.frame, words,
        narrow, veto, linkKind: connectKind, onLinkKind: pickConnectKind, connectValues, place, locked: lockedOf, sourceLocked,
    });

    return (
        <FieldAskProvider value={fieldAsks}><Box ref={rootRef} css={styles.root} data-schematic="" data-schematic-layout={narrow ? "narrow" : "wide"}>
            {value.inspector && <SchematicInspectedReader value={value} inspected={inspectedRef} areas={areas} windows={inspectedWindows} onRows={setInspectedRows} />}
            {areas.size > 0 && editing.edits && (
                <SchematicDraftsReader value={value} areas={areas} drafts={canvasDrafts} original={editing.schedule.held} onRead={setDraftsNarrowing} />
            )}
            {areas.size > 0 && <SchematicSelectedReader value={value} areas={areas} selected={selectedArea} windows={data.windows} onRead={setSelectedRows} />}
            {value.inspector && areas.size > 0 && <SchematicAreaCountsReader value={value} areas={areas} onRead={setAreaCounts} />}
            {backlogPages !== undefined && <SchematicBacklogCountReader source={backlogPages} parts={backlogPartKeys} onCount={setBacklogCount} />}
            <SchematicBoundsReader value={value} areas={areas} windows={data.windows} drawing={drawing} schedule={editing.schedule} version={historyVersion}
                onBreaches={setBreaches} />
            {/* The frame's one reveal clock (CL4): the footer's line, the canvas's wash and placeholders and the inspector's show a
                read in flight after 150 ms, held 300 ms once shown. */}
            <LoadingReveal waiting={line?.kind === "loading" || inspectorReading}>
                <BuilderFrame
                    panesRef={panes}
                    storageKey={keys.frame}
                    label={words.m.frameLabel()}
                    loading={!data.ready && data.error === undefined}
                    busy={data.loading || narrowingBusy}
                    toolbar={row}
                    toolbarRef={toolbarRef}
                    banners={banners}
                    start={library}
                    end={end}
                    footer={<>
                        {color.legend({ phone, zoomIn: densityLegend })}
                        <SchematicFooter words={words} density={data.density} names={kindName} viewport={viewport} extent={value.extent}
                            refusal={refusal} notices={notices} found={found} line={line} />
                    </>}
                    liveFooter
                    onKeyDown={onKeyDown}
                >
                    <SchematicCanvas ref={canvasRef} value={value} data={drawing} colors={canvasColors} layers={layers} narrowing={canvasNarrowing} conflicted={conflicted} bounded={bounded} lockedRows={lockedRows} loadedRows={loadedRows} tool={held.tool} linkKind={held.link}
                        words={words} editing={canvasEditing} onRefused={setRefusal} onAction={refusal === undefined ? undefined : dropRefusal}
                        onSelection={onSelection} onOpen={value.inspector ? openDetails : undefined}
                        onZoneInView={listsIndex ? setInView : undefined} drop={drop.canvas} connectValues={connectValues}
                        viewport={areas.size > 0 ? viewport : undefined} density={data.density} overview={data.overview} reading={areas.size > 0 && data.loading}
                        unread={data.unread} failure={canvasFailure} stale={stale} retained={retained} onZoomRange={setZoomRange} narrow={narrow}
                        standing={standing} fit={canvasFit} onElement={onCanvasElement} />
                </BuilderFrame>
            </LoadingReveal>
        </Box></FieldAskProvider>
    );
}

// =============================================================================
// Side-effect — register the renderer for the Schematic extension on module load.
// =============================================================================

implementUIComponent(Schematic.Component, EastChakraSchematic);

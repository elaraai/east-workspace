/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `StudioPublishPreview` — the builder's publish preview (#998), in the
 * canvas's place while it shows.
 *
 * - **The bar**, headerless, on the inverse ground: "● Preview"; Desktop ·
 *   Tablet · Mobile, which lay the page out 1440, 1024 or 390 px wide; the Env
 *   pill; and Exit, back to the canvas.
 * - **The page**: its project, its title, and the page as it will publish —
 *   which the builder draws — together at the device's width, the preview's
 *   whole width its own. Where the preview is narrower than the device, the
 *   page is laid out at the device's width and scaled down to fit (ruled 23
 *   November 2026): what a reader on that device sees, its tiles at the spans
 *   that width gives them, as the canvas draws them. Laid out at the narrower
 *   width, the grid's tiers had stacked a desktop's tiles (the manual test of
 *   22 November, 5.10).
 * - **The rail**, along the preview's foot, across its width (ruled 20
 *   November 2026). Its row: where the page stands, the version it replaces
 *   and the one it becomes; how many changes — a toggle that shows the change
 *   list over the row and shuts it, while there are changes to list; who sees
 *   it, and when; and its actions: Save as draft asks the canvas for an
 *   Apply, and Publish asks for one when the canvas has drafts, waits for the
 *   canvas's answer, then commits the publish. What refused a write stands
 *   over the row, and the change list over that, in columns as the rail's
 *   width allows. Opened by Preview the list is shut — the page all the
 *   preview but its bar and the row — and opened by Publish it shows.
 *
 * The canvas answers an Apply under the id asked, so the answer to another
 * ask is never taken for this one's. Every word is the Studio's message
 * table's; numbers print in the locale. The preview draws no border around
 * itself.
 *
 * Its layout and its bar are the `studioPublish` recipe's, and its buttons the
 * `button` recipe's. Every mark is Font Awesome's, never a text glyph (#1263):
 * a change's sign its plus, minus or plus-minus.
 *
 * In a phone's frame (`Studio Mobile Spec.md` ST30–ST33) it takes the builder's
 * place: a head with ← and the versions; Page · Changes, which Preview and
 * Publish open; Mobile · Tablet · Desktop over the page, the page itself on
 * Mobile and on the others the layout at that device's proportions, each tile by
 * name, a name that would not fit whole left out; and the foot sticky under them.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Button as ChakraButton, chakra, useSlotRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowLeft, faChevronDown, faChevronUp, faDesktop, faMinus, faMobileScreen, faPlus, faPlusMinus, faTabletScreenButton,
} from "@fortawesome/free-solid-svg-icons";
import { type ValueTypeOf } from "@elaraai/east";
import { StudioPublishPayloadType } from "@elaraai/e3-ui/internal";
import { useContainerWidth, useFormatters } from "@elaraai/east-ui-components";
import { layoutRows, useSlotStyles } from "@elaraai/east-ui-components/internal";

import { useStudioMessages, type StudioMessages } from "./messages.js";

type Styles = Record<string, SystemStyleObject>;

/** The publish preview, as the builder draws it. */
type StudioPublishValue = ValueTypeOf<typeof StudioPublishPayloadType>;
/** One row of the change list. */
type ChangeRow = StudioPublishValue["summary"]["changes"][number];

/** A row of the change list's own key: its placement's, or the page's starting filters' (#1673). */
function changeKey(row: ChangeRow, i: number): string {
    return `${row.change.type === "filters" ? "filters" : row.change.value.cell}-${row.change.type}-${i}`;
}

/** What a row of the change list names: its placement — or, for the page's starting filters, the preview names them (#1673). */
function changeName(row: ChangeRow, m: StudioMessages): string {
    return row.change.type === "filters" ? m.startingFilters() : row.name;
}

/** The devices the bar offers, and the width each lays the page out at, in px. */
const DEVICES = [
    { device: "desktop", icon: faDesktop, width: 1440 },
    { device: "tablet", icon: faTabletScreenButton, width: 1024 },
    { device: "mobile", icon: faMobileScreen, width: 390 },
] as const;

/** A device the bar offers. */
type Device = (typeof DEVICES)[number]["device"];

/**
 * Where the footer's writes stand: at rest; an Apply asked of the canvas,
 * under its id, and whether a publish follows it; a publish committing; or a
 * write refused, and why.
 */
type Phase =
    | { kind: "idle" }
    | { kind: "applying"; id: string; publish: boolean }
    | { kind: "publishing" }
    | { kind: "refused"; reason: string };

/** Props of {@link StudioPublishPreview}. */
export interface StudioPublishPreviewProps {
    /** Where the page stands, what changed, the words the rail shows, and the actions. */
    value: StudioPublishValue;
    /** The page as it will publish. */
    page: ReactNode;
    /**
     * What it shows with the page: the page alone, or what changed — on a wide
     * frame the rail's change list shut or shown over its row, in a phone's its
     * Page and Changes tabs. Preview opens it on the page, Publish on what changed.
     */
    tab: "page" | "changes";
    /** Shows the page alone, or what changed: the rail's toggle, a phone's tabs. */
    onTab: (tab: "page" | "changes") => void;
    /** In a phone's frame: its tiles for the wireframes, and its width. */
    phone?: StudioPublishPhone | undefined;
}

/** What a phone's preview needs beyond the wide one's. */
export interface StudioPublishPhone {
    /** The page's tiles in order, each by name. */
    readonly tiles: readonly { readonly key: string; readonly row: string; readonly through?: string | undefined; readonly name: string; readonly span: number }[];
    /** The builder's width, px. */
    readonly width: number;
}

/** The narrowest frame whose foot's buttons sit side by side (ST33). */
const FOOT_SIDE_BY_SIDE_FROM = 372;

/** The layout at a device's proportions, each tile by name (ST31): a name that would not fit whole is left out, its span kept. */
function PhoneWire({ tiles, width }: { tiles: StudioPublishPhone["tiles"]; width: number }) {
    const styles = useSlotStyles("studioPhone");
    const words = useFormatters();
    const ref = useRef<HTMLDivElement | null>(null);
    const rows = useMemo(() => {
        const out: { key: string; tiles: StudioPublishPhone["tiles"][number][] }[] = [];
        for (const tile of tiles) {
            const last = out[out.length - 1];
            if (last?.key === tile.row) last.tiles.push(tile);
            else out.push({ key: tile.row, tiles: [tile] });
        }
        return out;
    }, [tiles]);
    const layout = useMemo(() => layoutRows(tiles.map((tile) => ({
        key: tile.key, row: tile.row, span: tile.span, through: tile.through,
    }))), [tiles]);
    useLayoutEffect(() => {
        for (const name of ref.current?.querySelectorAll<HTMLElement>("[data-wire-name]") ?? []) {
            name.removeAttribute("data-unfit");
            if (name.scrollWidth > name.clientWidth) name.setAttribute("data-unfit", "");
        }
    }, [rows, width]);
    const blocks: ReactNode[] = [];
    for (let r = 0; r < rows.length;) {
        const runIndex = layout.runOf[r];
        if (runIndex === undefined) {
            const row = rows[r]!;
            const free = 12 - row.tiles.reduce((sum, t) => sum + t.span, 0);
            blocks.push(
                <Box key={row.key} css={styles.wireRow}>
                    {row.tiles.map((tile) => (
                        <Box key={tile.key} css={styles.wireTile} style={{ gridColumn: `span ${tile.span}` }}>
                            <Box as="span" css={styles.wireName} data-wire-name="">{tile.name}</Box>
                            <Box as="span" css={styles.wireSpan}>{words.number(tile.span)}</Box>
                        </Box>
                    ))}
                    {free > 0 && <Box css={styles.wireFree} style={{ gridColumn: `span ${free}` }} data-wire-free="" />}
                </Box>,
            );
            r += 1;
            continue;
        }
        const run = layout.runs[runIndex]!;
        const end = r + run.rows.length;
        const runTiles = rows.slice(r, end).flatMap((row) => row.tiles);
        blocks.push(
            <Box key={rows[r]!.key} css={styles.wireRow} data-wire-run="">
                {runTiles.map((tile) => {
                    const place = run.places.get(tile.key);
                    const style = place === undefined
                        ? { gridColumn: `span ${tile.span}` }
                        : { gridColumn: `${place.column} / span ${place.columns}`, gridRow: `${place.line} / span ${place.lines}` };
                    return (
                        <Box key={tile.key} css={styles.wireTile} style={style}>
                            <Box as="span" css={styles.wireName} data-wire-name="">{tile.name}</Box>
                            <Box as="span" css={styles.wireSpan}>{words.number(tile.span)}</Box>
                        </Box>
                    );
                })}
            </Box>,
        );
        r = end;
    }
    return (
        <Box ref={ref} css={styles.wire} data-publish-wire="">
            {blocks}
        </Box>
    );
}

/**
 * Renders the publish preview — see the module docs.
 *
 * @param props - What the preview shows and does, and the page as it will publish
 * @returns The publish preview
 */
export const StudioPublishPreview = memo(function StudioPublishPreview({ value, page, tab, onTab, phone }: StudioPublishPreviewProps) {
    const styles = useSlotRecipe({ key: "studioPublish" })() as Styles;
    const ps = useSlotStyles("studioPhone");
    // A phone's device: Mobile first, the phone's own (D3).
    const [phoneDevice, setPhoneDevice] = useState<Device>("mobile");
    const m = useStudioMessages();
    const words = useFormatters();
    const [device, setDevice] = useState<Device>("desktop");
    const [phase, setPhase] = useState<Phase>({ kind: "idle" });
    // The rail's change list: shown while what changed is asked for.
    const open = tab === "changes";
    const listId = useId();
    // What the writes read when they run — this render's payload.
    const latest = useRef(value);
    latest.current = value;

    const summary = value.summary;
    const standing = summary.standing.type;
    const live = summary.live.type === "some" ? summary.live.value : undefined;
    const liveVersion = live === undefined ? "" : m.version({ version: words.number(live) });
    const nextVersion = m.version({ version: words.number(live === undefined ? 1n : live + 1n) });
    const env = value.env.type === "some" ? value.env.value : undefined;
    const exit = value.onExit.type === "some" ? value.onExit.value : undefined;
    const busy = phase.kind === "applying" || phase.kind === "publishing";
    const width = DEVICES.find((d) => d.device === device)!.width;
    // The room the page has: where it is narrower than the device, the page is laid out at the device's width and
    // scaled down to it. Until it is measured — and with no layout to measure, in a test's DOM — it is not scaled.
    const roomRef = useRef<HTMLDivElement | null>(null);
    const room = useContainerWidth(roomRef);
    const scale = room > 0 && room < width ? room / width : 1;

    // The publish, from the payload as it stands when it runs.
    const publish = useCallback(async () => {
        setPhase({ kind: "publishing" });
        let reason: string | undefined;
        try {
            const refused = await latest.current.onPublish();
            reason = refused.type === "some" ? refused.value : undefined;
        } catch (err) {
            reason = err instanceof Error ? err.message : String(err);
        }
        setPhase(reason === undefined ? { kind: "idle" } : { kind: "refused", reason });
    }, []);
    // An Apply asked of the canvas, under an id of its own.
    const ask = (then: "save" | "publish") => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
        setPhase({ kind: "applying", id, publish: then === "publish" });
        const onApply = value.onApply;
        queueMicrotask(() => {
            try {
                onApply(id);
            } catch (err) {
                setPhase({ kind: "refused", reason: err instanceof Error ? err.message : String(err) });
            }
        });
    };
    // The canvas's answer, under the id asked: the drafts landed — publish if
    // asked to — or what refused them.
    const answer = value.apply;
    useEffect(() => {
        if (phase.kind !== "applying") return;
        if (answer.type === "applied" && answer.value === phase.id) {
            if (phase.publish) void publish();
            else setPhase({ kind: "idle" });
        } else if (answer.type === "refused" && answer.value.id === phase.id) {
            setPhase({ kind: "refused", reason: answer.value.reason });
        }
    }, [answer, phase, publish]);

    const changes = summary.changes;
    const count = changes.length;
    const head = standing === "ready" ? m.readyToPublish() : standing === "current" ? m.upToDate() : m.templateNotPublished();
    const listHead = live === undefined ? m.changesFirst({ n: count, count: words.number(count) })
        : count === 0 ? m.noChangesSince({ version: liveVersion })
            : m.changesSince({ n: count, count: words.number(count), version: liveVersion });
    const audience = value.audience.type === "some" ? value.audience.value : undefined;
    const rollout = value.rollout.type === "some" ? value.rollout.value : undefined;
    // A page's changes, listed: a template's none, nor a page's with none since its live version.
    const listed = standing !== "template" && count > 0;

    if (phone !== undefined) {
        const versions = standing === "template" ? `${value.title} · ${m.templateKind()}`
            : standing === "current" ? `${value.title} · ${liveVersion} ${m.liveVersion()}`
                : live === undefined ? `${value.title} · ${nextVersion}` : `${value.title} · ${liveVersion} → ${nextVersion}`;
        const target = [standing === "template" ? undefined : env === undefined ? nextVersion : `${nextVersion} to ${env}`, audience, rollout].filter((part) => part !== undefined).join(" · ");
        const facts = [
            ...(env !== undefined ? [{ label: m.env(), text: env }] : []),
            ...(audience !== undefined ? [{ label: m.audience(), text: audience }] : []),
            ...(rollout !== undefined ? [{ label: m.rollout(), text: rollout }] : []),
        ];
        const pixels = DEVICES.find((d) => d.device === phoneDevice)!.width;
        return (
            <Box css={ps.preview} data-studio-publish="" data-publish-phone="">
                <Box css={ps.previewHead}>
                    <chakra.button type="button" css={ps.previewBack} aria-label={m.phoneBack()} disabled={exit === undefined} data-publish-exit=""
                        onClick={() => { if (exit !== undefined) queueMicrotask(() => exit()); }}><FontAwesomeIcon icon={faArrowLeft} /></chakra.button>
                    <Box as="span" css={ps.previewTitle}>{m.preview()}</Box>
                    <Box as="span" css={ps.previewSub} data-publish-versions="">{versions}</Box>
                </Box>
                <Box css={ps.previewTabs} role="tablist">
                    {(["page", "changes"] as const).map((t) => (
                        <chakra.button key={t} type="button" role="tab" css={ps.previewTab} aria-selected={tab === t} data-publish-tab={t} onClick={() => onTab(t)}>
                            {t === "page" ? m.phonePage() : `${m.phoneChanges()} ${words.number(count)}`}
                        </chakra.button>
                    ))}
                </Box>
                <Box css={ps.previewBody} data-tab={tab}>
                    {tab === "page" ? (
                        <>
                            <Box css={ps.devices} role="group" aria-label={m.devices()} data-publish-devices="">
                                {(["mobile", "tablet", "desktop"] as const).map((d) => (
                                    <chakra.button key={d} type="button" css={ps.device} data-state={phoneDevice === d ? "on" : "off"} aria-pressed={phoneDevice === d} data-publish-device={d} onClick={() => setPhoneDevice(d)}>{m.device({ device: d })}</chakra.button>
                                ))}
                            </Box>
                            <Box css={ps.pageHead}>
                                <Box as="span" css={ps.pageEyebrow}>{value.project}</Box>
                                <Box as="h2" css={ps.pageTitle}>{value.title}</Box>
                            </Box>
                            <Box css={ps.pageBody} data-publish-frame={phoneDevice}>
                                {phoneDevice === "mobile" ? page : <>
                                    <Box css={ps.wireCaption}>{m.phoneWireCaption({ device: m.device({ device: phoneDevice }), px: words.number(pixels) })}</Box>
                                    <PhoneWire tiles={phone.tiles} width={phone.width} />
                                </>}
                            </Box>
                        </>
                    ) : (
                        <>
                            {standing !== "template" && <Box css={ps.changesHead} data-publish-count="">{listHead}</Box>}
                            {listed && (
                                <Box as="ul" css={ps.changes} aria-label={listHead} data-publish-changes="">
                                    {changes.map((row, i) => {
                                        const kind = row.change.type;
                                        return (
                                            <Box as="li" key={changeKey(row, i)} css={ps.change} data-publish-change={kind}>
                                                <Box as="span" css={ps.changeSign} aria-hidden><FontAwesomeIcon icon={kind === "added" ? faPlus : kind === "removed" ? faMinus : faPlusMinus} /></Box>
                                                <Box css={ps.changeText}>
                                                    <Box as="span" css={ps.changeLine}>{m.changeVerb({ change: kind })} <strong>{changeName(row, m)}</strong></Box>
                                                    <Box as="span" css={ps.changeDetail}>{row.change.value.detail}</Box>
                                                </Box>
                                            </Box>
                                        );
                                    })}
                                </Box>
                            )}
                            <Box css={ps.facts} data-publish-facts="">
                                {facts.map((fact) => (
                                    <Box key={fact.label} css={ps.fact}>
                                        <Box as="span" css={ps.factLabel}>{fact.label}</Box>
                                        <Box as="span" css={ps.factValue}>{fact.text}</Box>
                                    </Box>
                                ))}
                            </Box>
                        </>
                    )}
                    {phase.kind === "refused" && <Box as="p" role="alert" css={ps.refusal} data-publish-refused="">{phase.reason}</Box>}
                </Box>
                <Box css={ps.foot} data-publish-foot="">
                    {target !== "" && <Box css={ps.footLine} data-publish-target="">{target}</Box>}
                    <Box css={ps.footButtons} data-stacked={phone.width < FOOT_SIDE_BY_SIDE_FROM ? "" : undefined}>
                        <ChakraButton type="button" variant="outline" size="md" css={ps.footButton} data-publish-save=""
                            disabled={!summary.unsaved || busy} loading={phase.kind === "applying" && !phase.publish} onClick={() => ask("save")}>{m.saveAsDraft()}</ChakraButton>
                        <ChakraButton type="button" size="md" colorPalette="brand" css={ps.footButton} data-publish-publish=""
                            disabled={standing !== "ready" || busy} loading={(phase.kind === "applying" && phase.publish) || phase.kind === "publishing"}
                            onClick={() => { if (summary.unsaved) ask("publish"); else void publish(); }}>{m.publishTo({ version: standing === "template" ? undefined : nextVersion, env })}</ChakraButton>
                    </Box>
                </Box>
            </Box>
        );
    }

    return (
        <Box css={styles.root} data-studio-publish="">
            <Box css={styles.bar} data-publish-bar="">
                <Box as="span" css={styles.barLabel}>
                    <Box as="span" css={styles.barDot} aria-hidden />
                    {m.preview()}
                </Box>
                <Box css={styles.devices} role="group" aria-label={m.devices()} data-publish-devices="">
                    {DEVICES.map(({ device: d, icon }) => (
                        <chakra.button key={d} type="button" css={styles.device} data-state={device === d ? "on" : "off"}
                            aria-pressed={device === d} data-publish-device={d} onClick={() => setDevice(d)}>
                            <Box as="span" css={styles.deviceIcon} aria-hidden><FontAwesomeIcon icon={icon} /></Box>
                            {m.device({ device: d })}
                        </chakra.button>
                    ))}
                </Box>
                {env !== undefined && (
                    <Box as="span" css={styles.env} data-publish-env="">
                        {m.env()} ·
                        <Box as="span" css={styles.envName}>{env}</Box>
                        <Box as="span" css={styles.envCaret} aria-hidden><FontAwesomeIcon icon={faChevronDown} /></Box>
                    </Box>
                )}
                <chakra.button type="button" css={styles.exit} disabled={exit === undefined} data-publish-exit=""
                    onClick={() => { if (exit !== undefined) queueMicrotask(() => exit()); }}>
                    {m.exit()}
                </chakra.button>
            </Box>
            <Box css={styles.main} data-publish-main="">
                <Box ref={roomRef} css={styles.room} data-publish-room="">
                    <Box css={styles.frame} style={{ width: `${width}px`, ...(scale === 1 ? {} : { zoom: scale }) }} data-publish-frame={device}>
                        <Box css={styles.head}>
                            <Box as="span" css={styles.eyebrow}>{value.project}</Box>
                            <Box as="h2" css={styles.title}>{value.title}</Box>
                        </Box>
                        {page}
                    </Box>
                </Box>
            </Box>
            <Box as="aside" css={styles.rail} aria-label={head} data-publish-rail="">
                {listed && (
                    <Box as="ul" id={listId} css={styles.list} hidden={!open} aria-label={listHead} data-publish-changes="">
                        {changes.map((row, i) => {
                            const kind = row.change.type;
                            return (
                                <Box as="li" key={changeKey(row, i)} css={styles.change} data-publish-change={kind}>
                                    <Box as="span" css={styles.sign} data-sign={kind} aria-hidden>
                                        <FontAwesomeIcon icon={kind === "added" ? faPlus : kind === "removed" ? faMinus : faPlusMinus} />
                                    </Box>
                                    <Box css={styles.changeText}>
                                        <Box as="span" css={styles.changeLine}>
                                            {m.changeVerb({ change: kind })}{" "}
                                            <Box as="strong" css={styles.changeName}>{changeName(row, m)}</Box>
                                        </Box>
                                        <Box as="span" css={styles.changeDetail}>{row.change.value.detail}</Box>
                                    </Box>
                                </Box>
                            );
                        })}
                    </Box>
                )}
                {phase.kind === "refused" && (
                    <Box as="span" role="alert" css={styles.refusal} data-publish-refused="">{phase.reason}</Box>
                )}
                <Box css={styles.row} data-publish-rail-row="">
                    <Box css={styles.state}>
                        <Box as="span" css={styles.stateTitle} data-publish-head="">{head}</Box>
                        <Box as="span" css={styles.stateSub} data-publish-versions="">
                            {value.title} ·{" "}
                            {standing === "template" ? m.templateKind()
                                : standing === "current" ? `${liveVersion} ${m.liveVersion()}`
                                    : live === undefined ? <Box as="span" css={styles.stateVersion}>{nextVersion}</Box>
                                        : <>{liveVersion} → <Box as="span" css={styles.stateVersion}>{nextVersion}</Box></>}
                        </Box>
                    </Box>
                    {/* How many changes: the toggle of their list, while there are any to list. */}
                    {standing !== "template" && (listed ? (
                        <ChakraButton type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls={listId} data-publish-toggle=""
                            onClick={() => onTab(open ? "page" : "changes")}>
                            <span data-publish-count="">{listHead}</span>
                            <FontAwesomeIcon icon={open ? faChevronDown : faChevronUp} />
                        </ChakraButton>
                    ) : <Box as="span" css={styles.count} data-publish-count="">{listHead}</Box>)}
                    <Box css={styles.end}>
                        {(audience !== undefined || rollout !== undefined) && (
                            <Box css={styles.facts} data-publish-facts="">
                                {audience !== undefined && (
                                    <Box css={styles.fact}>
                                        <Box as="span" css={styles.factLabel}>{m.audience()}</Box>
                                        <Box as="span" css={styles.factValue}>{audience}</Box>
                                    </Box>
                                )}
                                {rollout !== undefined && (
                                    <Box css={styles.fact}>
                                        <Box as="span" css={styles.factLabel}>{m.rollout()}</Box>
                                        <Box as="span" css={styles.factValue}>{rollout}</Box>
                                    </Box>
                                )}
                            </Box>
                        )}
                        <Box css={styles.foot} data-publish-foot="">
                            <ChakraButton type="button" variant="outline" size="sm" data-publish-save=""
                                disabled={!summary.unsaved || busy} loading={phase.kind === "applying" && !phase.publish}
                                onClick={() => ask("save")}>
                                {m.saveAsDraft()}
                            </ChakraButton>
                            <ChakraButton type="button" size="sm" colorPalette="brand" data-publish-publish=""
                                disabled={standing !== "ready" || busy}
                                loading={(phase.kind === "applying" && phase.publish) || phase.kind === "publishing"}
                                onClick={() => { if (summary.unsaved) ask("publish"); else void publish(); }}>
                                {m.publishTo({ version: standing === "template" ? undefined : nextVersion, env })}
                            </ChakraButton>
                        </Box>
                    </Box>
                </Box>
            </Box>
        </Box>
    );
});

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The shared links layer (#1321): what a host adds over Plan's drawing — a
 * selected link's caption ×, which unlinks and is never a drag (A68), and a
 * link drag's preview, the moved link's `was` line and the new line (A69) —
 * read from Plan's recipe, which merges the theme's shared `linkRibbons` part.
 */

import { describe, test, expect, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { ChakraProvider, useSlotRecipe, Box } from "@chakra-ui/react";
import { system } from "@elaraai/east-ui-components";
import { LinksLayer, type LinkGripProps, type LinkRibbon } from "./layer.js";
import { RIBBON_RISER, routeRibbon, type RibbonEnd } from "./geometry.js";
import { routeTrunks } from "./route.js";

type Styles = Record<string, Record<string, unknown>>;

afterEach(() => cleanup());

/** A bin card's rect, in the layer's px. */
const card = (top: number): RibbonEnd => ({ leftX: 52, rightX: 140, top, bottom: top + 28 });
/** A resource row's leading edge, in the layer's px. */
const row = (top: number): RibbonEnd => ({ leftX: 440, rightX: 600, top: top + 8, bottom: top + 28 });
const ribbon = (id: number, from: RibbonEnd, to: RibbonEnd, label: string | undefined): LinkRibbon =>
    ({ ...routeRibbon(from, to, label === undefined ? 1.5 : 4), id, from, to, label });

const LINKS: LinkRibbon[] = [ribbon(0, card(4), row(108), "32 m³"), ribbon(1, card(40), row(180), "11 m³"), ribbon(2, card(76), row(36), undefined)];

function Layer(props: Partial<Parameters<typeof LinksLayer>[0]>) {
    const recipe = useSlotRecipe({ key: "plan" });
    const styles = recipe() as unknown as Styles;
    return (
        <Box css={styles.ribbons} data-plan-ribbons>
            <LinksLayer ribbons={LINKS} width={640} height={240} clip={{ left: 0, width: 640 }} hit={() => ({})} {...props} />
        </Box>
    );
}
const mount = (props: Partial<Parameters<typeof LinksLayer>[0]> = {}) => render(<ChakraProvider value={system}><Layer {...props} /></ChakraProvider>);

describe("the shared links layer", () => {
    test("draws Plan's links: every link's casing under its ink, a hit area per link, a caption per quantity", () => {
        const { container } = mount();
        expect(container.querySelectorAll("[data-plan-link]")).toHaveLength(3);
        expect(container.querySelectorAll("[data-plan-ribbon-casing]")).toHaveLength(3);
        expect(container.querySelectorAll("[data-link]")).toHaveLength(3);
        expect(container.querySelectorAll("[data-plan-ribbon-caption]")).toHaveLength(2);
        // Nothing to draw, no SVG.
        cleanup();
        const empty = render(<ChakraProvider value={system}><Layer ribbons={[]} /></ChakraProvider>);
        expect(empty.container.querySelector("svg")).toBeNull();
    });

    test("the links stand back from the boxes a host gives: every link's casing and ink is masked, each box cut in the layer's coordinates, the captions whole (#1680's review)", () => {
        const boxes = [{ x: 60, y: 10, width: 40, height: 20 }, { x: 450, y: 112, width: 30, height: 20 }];
        const view = mount({ standBack: boxes });
        const cuts = () => [...view.container.querySelectorAll("mask[data-plan-standback-mask] [data-plan-standback] > rect")]
            .map((r) => ["x", "y", "width", "height"].map((a) => Number(r.getAttribute(a))));
        // Each box is cut where it is, in the layer's coordinates.
        expect(cuts()).toEqual([[60, 10, 40, 20], [450, 112, 30, 20]]);
        const masked = `url(#${view.container.querySelector("mask")!.id})`;
        const parts = [...view.container.querySelectorAll("[data-plan-link], [data-plan-ribbon-casing]")];
        expect(parts).toHaveLength(6);
        expect(parts.every((g) => g.getAttribute("mask") === masked)).toBe(true);
        expect([...view.container.querySelectorAll("[data-plan-ribbon-label]")].some((g) => g.hasAttribute("mask"))).toBe(false);
        // Fewer boxes on the next render: their cuts go with them.
        view.rerender(<ChakraProvider value={system}><Layer standBack={[boxes[1]!]} /></ChakraProvider>);
        expect(cuts()).toEqual([[450, 112, 30, 20]]);
        // A host that gives no boxes draws no mask.
        cleanup();
        const plain = mount();
        expect(plain.container.querySelector("mask")).toBeNull();
        expect(plain.container.querySelector("[data-plan-link][mask]")).toBeNull();
    });

    test("A68 — only the selected link's caption is outlined and carries a × in its own 16px target; its pointer-down is stopped and its click unlinks", () => {
        const onUnlink = vi.fn();
        const outer = vi.fn();
        const { container } = render(
            <ChakraProvider value={system}>
                <div onPointerDown={outer}>
                    <Layer selected={1} onUnlink={onUnlink} unlinkLabel={(r) => `Unlink ${r.label} · Delete`} />
                </div>
            </ChakraProvider>,
        );
        const selected = container.querySelectorAll("[data-plan-ribbon-label][data-selected]");
        expect(selected).toHaveLength(1);
        expect(selected[0]!.getAttribute("data-plan-ribbon-label")).toBe("1");
        const targets = container.querySelectorAll("[data-plan-ribbon-unlink]");
        expect(targets).toHaveLength(1);
        expect([targets[0]!.getAttribute("width"), targets[0]!.getAttribute("height")]).toEqual(["16", "16"]);
        const button = targets[0]!.querySelector("button")!;
        expect(button.getAttribute("aria-label")).toBe("Unlink 11 m³ · Delete");
        expect(button.querySelector("svg[data-icon='xmark']")).not.toBeNull();
        fireEvent.pointerDown(button);
        expect(outer).not.toHaveBeenCalled();
        fireEvent.click(button);
        expect(onUnlink).toHaveBeenCalledWith(1);
        // The selected link's group is marked for its outline.
        expect(container.querySelector("[data-plan-link='1']")!.hasAttribute("data-selected")).toBe(true);
        expect(container.querySelector("[data-plan-link='0']")!.hasAttribute("data-selected")).toBe(false);
    });

    test("A68 — with no host to unlink, a selected link has no ×", () => {
        const { container } = mount({ selected: 0 });
        expect(container.querySelector("[data-plan-ribbon-unlink]")).toBeNull();
    });

    test("several links selected at once are each marked, their captions too, and none has a × — one alone, given as a list, keeps its own", () => {
        const onUnlink = vi.fn();
        const several = mount({ selected: [0, 1], onUnlink });
        expect([...several.container.querySelectorAll("[data-plan-link][data-selected]")].map((g) => g.getAttribute("data-plan-link"))).toEqual(["0", "1"]);
        expect([...several.container.querySelectorAll("[data-plan-ribbon-label][data-selected]")].map((g) => g.getAttribute("data-plan-ribbon-label"))).toEqual(["0", "1"]);
        expect(several.container.querySelector("[data-plan-ribbon-unlink]")).toBeNull();
        several.unmount();
        const one = mount({ selected: [1], onUnlink });
        expect([...one.container.querySelectorAll("[data-plan-ribbon-unlink]")].map((x) => x.getAttribute("data-plan-ribbon-unlink"))).toEqual(["1"]);
    });

    test("A69 — a link drag fades the moved link to its was line, and draws the new line to the pointer", () => {
        const line = routeRibbon(card(4), { leftX: 300, rightX: 300, top: 150, bottom: 150 }, 3);
        const { container } = mount({ preview: { was: 0, line: { stroke: line.stroke, head: line.head } } });
        expect(container.querySelector("[data-plan-link='0']")!.hasAttribute("data-was")).toBe(true);
        expect(container.querySelector("[data-plan-link='1']")!.hasAttribute("data-was")).toBe(false);
        const preview = container.querySelector("[data-plan-link-preview]")!;
        expect(preview.querySelector("[data-plan-ribbon-band]")!.getAttribute("d")).toBe(line.stroke);
        expect(preview.querySelector("[data-plan-ribbon-head]")!.getAttribute("d")).toBe(line.head);
    });

    test("A67 — a host's captions take the pointer as their line does: one lights its link, carries its tooltip, and the host hears the lit link", () => {
        const onLit = vi.fn();
        const choose = vi.fn();
        const { container } = mount({ onLit, halo: false, caption: (r) => ({ role: "button", title: `Caption ${r.id}`, onClick: () => choose(r.id) }) });
        const caption = container.querySelector<SVGGElement>("[data-plan-ribbon-label='1']")!;
        expect(caption.getAttribute("role")).toBe("button");
        expect(caption.querySelector("title")!.textContent).toBe("Caption 1");
        fireEvent.pointerEnter(caption);
        expect(container.querySelector("[data-plan-link='1']")!.hasAttribute("data-lit")).toBe(true);
        expect(caption.hasAttribute("data-lit")).toBe(true);
        expect(onLit).toHaveBeenLastCalledWith(1);
        // A host that rings the ends itself: the layer draws no halo.
        expect(container.querySelector("[data-plan-linkend]")).toBeNull();
        fireEvent.click(caption);
        expect(choose).toHaveBeenCalledWith(1);
        fireEvent.pointerLeave(caption);
        expect(onLit).toHaveBeenLastCalledWith(null);
    });

    test("without a host's captions they only label: no role, no lit mark — Plan's captions", () => {
        const { container } = mount();
        const caption = container.querySelector("[data-plan-ribbon-label='0']")!;
        expect(caption.hasAttribute("role")).toBe(false);
        fireEvent.pointerEnter(container.querySelector("[data-link='0']")!);
        expect(caption.hasAttribute("data-lit")).toBe(false);
        expect(container.querySelectorAll("[data-plan-linkend]")).toHaveLength(2);
    });

    test("A69 — a host's grip holds each link's line and each caption that takes the pointer: the layer draws the part with the grip's handle on it", () => {
        const pressed: string[] = [];
        function Held({ ribbon, part, render }: LinkGripProps) {
            return <>{render({ "data-held": `${part}:${ribbon.id}`, tabIndex: part === "caption" ? 0 : -1, onPointerDown: () => pressed.push(`${part}:${ribbon.id}`) })}</>;
        }
        const { container } = mount({ grip: Held, caption: () => ({ role: "button" }) });
        expect(container.querySelector("[data-link='1']")!.getAttribute("data-held")).toBe("line:1");
        expect(container.querySelector("[data-plan-ribbon-label='0']")!.getAttribute("data-held")).toBe("caption:0");
        expect(container.querySelector("[data-plan-ribbon-label='0']")!.getAttribute("tabindex")).toBe("0");
        // The reservation's link has no caption: its line alone is held.
        expect(container.querySelector("[data-link='2']")!.getAttribute("data-held")).toBe("line:2");
        fireEvent.pointerDown(container.querySelector("[data-link='1']")!);
        fireEvent.pointerDown(container.querySelector("[data-plan-ribbon-label='0']")!);
        expect(pressed).toEqual(["line:1", "caption:0"]);
        // Captions that only label, Plan's, are never held.
        cleanup();
        const plan = mount({ grip: Held });
        expect(plan.container.querySelector("[data-plan-ribbon-label][data-held]")).toBeNull();
        expect(plan.container.querySelectorAll("[data-link][data-held]")).toHaveLength(3);
    });

    test("A69 — the new line follows the pointer past the bounds: drawn outside the clip, over the captions", () => {
        const line = { stroke: "M 140 18 L 700 18", head: "M 691 12 L 700 18 L 691 24 Z" };
        const { container } = mount({ clip: { left: 52, width: 388 }, preview: { was: 0, line } });
        const svg = container.querySelector("svg")!;
        const preview = svg.querySelector("[data-plan-link-preview]")!;
        expect(preview.closest("[data-plan-clip]")).toBeNull();
        // After the clipped links and their captions.
        expect([...svg.children].map(el => el.hasAttribute("data-plan-clip") ? "clip"
            : el.hasAttribute("data-plan-link-preview") ? "preview" : el.tagName.toLowerCase())).toEqual(["defs", "clip", "preview"]);
        expect(preview.querySelector("[data-plan-ribbon-band]")!.getAttribute("d")).toBe(line.stroke);
    });

    test("A65 — while a drag is under way the layer lights nothing: the lit link goes out, the host hears it, and the pointer lights no other", () => {
        const onLit = vi.fn();
        const { container, rerender } = render(<ChakraProvider value={system}><Layer onLit={onLit} /></ChakraProvider>);
        fireEvent.pointerEnter(container.querySelector("[data-link='1']")!);
        expect(container.querySelector("[data-plan-link='1']")!.hasAttribute("data-lit")).toBe(true);
        rerender(<ChakraProvider value={system}><Layer onLit={onLit} lights={false} /></ChakraProvider>);
        expect(container.querySelector("[data-plan-link][data-lit]")).toBeNull();
        expect(onLit).toHaveBeenLastCalledWith(null);
        fireEvent.pointerEnter(container.querySelector("[data-link='0']")!);
        expect(container.querySelector("[data-plan-link][data-lit]")).toBeNull();
    });

    test("a link's tone marks its group for the host's recipe", () => {
        const { container } = mount({ ribbons: [{ ...LINKS[0]!, tone: "draft" }, LINKS[1]!] });
        expect(container.querySelector("[data-plan-link='0']")!.getAttribute("data-tone")).toBe("draft");
        expect(container.querySelector("[data-plan-link='1']")!.hasAttribute("data-tone")).toBe(false);
    });

    describe("links that split (#2092)", () => {
        // One card, two rows: a level run, and an arm of the riser each way.
        const split = (tones: readonly (string | undefined)[] = [undefined, undefined]) => {
            const routed = routeTrunks([row(108), row(4)].map((to, i) => ({ from: card(56), to, fromAt: "card", toAt: `row${i}`, weight: 2, label: `${i + 1}0` })),
                { left: 0, right: 440 }, { riser: 440 - RIBBON_RISER, left: 392, right: 432, weigh: (members) => 2 * members.length });
            return { ribbons: routed.links.map((l, id): LinkRibbon => ({ ...l, id, tone: tones[id] })), trunks: routed.trunks };
        };
        const bands = (el: Element | null) => [...el!.querySelectorAll(":scope > [data-plan-ribbon-band]")].map((p) => p.getAttribute("d"));

        test("draws each shared stretch once, under the links; a link draws its own line past them, and is hit on its whole one", () => {
            const { ribbons, trunks } = split();
            const { container } = mount({ ribbons, trunks });
            const drawn = [...container.querySelectorAll("[data-plan-link-trunk]")];
            expect(drawn.map((g) => bands(g))).toEqual(trunks.map((s) => [s.stroke]));
            expect(container.querySelectorAll("[data-plan-trunk-casing]")).toHaveLength(trunks.length);
            const first = container.querySelector("[data-plan-link='0']")!;
            expect(bands(first)).toEqual([ribbons[0]!.own]);
            expect(first.querySelector("[data-link]")!.getAttribute("d")).toBe(ribbons[0]!.stroke);
            expect(drawn.every((g) => (g.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
        });

        test("a lit link, or a selected one, is drawn with the stretches it runs on, and no other's; lit, it is last", () => {
            const { ribbons, trunks } = split();
            const { container } = mount({ ribbons, trunks, selected: 0 });
            const mine = (id: number) => trunks.filter((s) => s.members.includes(id)).map((s) => s.stroke);
            expect(mine(0)).toHaveLength(2);
            expect(bands(container.querySelector("[data-plan-link='0']"))).toEqual([...mine(0), ribbons[0]!.own]);
            expect(bands(container.querySelector("[data-plan-link='1']"))).toEqual([ribbons[1]!.own]);
            fireEvent.pointerEnter(container.querySelector("[data-link='1']")!);
            expect(bands(container.querySelector("[data-plan-link='1']"))).toEqual([...mine(1), ribbons[1]!.own]);
            expect([...container.querySelectorAll("[data-plan-link]")].map((g) => g.getAttribute("data-plan-link"))).toEqual(["0", "1"]);
        });

        test("a stretch has a tone only where every link on it has that one", () => {
            const { ribbons, trunks } = split(["draft", undefined]);
            const { container } = mount({ ribbons, trunks });
            expect([...container.querySelectorAll("[data-plan-link-trunk]")].map((g) => g.getAttribute("data-tone")))
                .toEqual(trunks.map((s) => (s.members.length === 1 && s.members[0] === 0 ? "draft" : null)));
        });

        test("a caption beside its riser has no knockout until its link is selected, and its × is past it on the riser's far side", () => {
            const { ribbons, trunks } = split();
            expect(ribbons.map((r) => r.beside)).toEqual(["left", "left"]);
            const { container } = mount({ ribbons, trunks, selected: 0, onUnlink: vi.fn() });
            expect(container.querySelector("[data-plan-ribbon-label='1'] [data-plan-ribbon-knockout]")).toBeNull();
            const knockout = container.querySelector("[data-plan-ribbon-label='0'] [data-plan-ribbon-knockout]")!;
            const unlink = container.querySelector("[data-plan-ribbon-unlink]")!;
            expect(Number(unlink.getAttribute("x")) + Number(unlink.getAttribute("width"))).toBeLessThan(Number(knockout.getAttribute("x")));
        });

        test("a joined line is drawn whole, over the lines before it: one that crosses another passes over it, and does not open into it", () => {
            // Two cards, each to two rows: two joined lines, whose risers cross each other's runs.
            const routed = routeTrunks([[4, 108], [4, 180], [40, 4], [40, 144]].map(([from, to]) => ({ from: card(from!), to: row(to!), fromAt: `card${from}`, toAt: `row${to}`, weight: 2, label: undefined })),
                { left: 0, right: 440 }, { riser: 440 - RIBBON_RISER, left: 392, right: 432, weigh: () => 2 });
            const ribbons = routed.links.map((l, id): LinkRibbon => ({ ...l, id })), view = mount({ ribbons, trunks: routed.trunks });
            const drawn = () => [...view.container.querySelectorAll("[data-plan-ribbon-casing], [data-plan-trunk-casing], [data-plan-link-trunk], [data-plan-link]")].map((g) => {
                const id = g.getAttribute("data-plan-link") ?? g.getAttribute("data-plan-ribbon-casing");
                const at = g.querySelector("path")!.getAttribute("d"), line = id === null ? routed.trunks.find((t) => t.stroke === at)!.line : ribbons[Number(id)]!.line;
                return `${line}${g.closest("[data-plan-casings]") !== null ? " casing" : " ink"}`;
            });
            const runs = (of: readonly string[]) => of.filter((x, i) => x !== of[i - 1]);
            expect(runs(drawn())).toEqual(["0 casing", "0 ink", "1 casing", "1 ink"]);
            // Under the pointer a link of the lower line comes to the top, moved there: the pointer holds the same element.
            const held = view.container.querySelector("[data-link='0']")!;
            fireEvent.pointerEnter(held);
            expect([...view.container.querySelectorAll("[data-plan-link]")].at(-1)!.getAttribute("data-plan-link")).toBe("0");
            expect(view.container.querySelector("[data-link='0']")).toBe(held);
        });

        test("a line's casings are one group, which has their tone where they have one: a host's glow is round the line, not round each piece of it", () => {
            const toned = (tones: readonly (string | undefined)[]) => { const { ribbons, trunks } = split(tones); return mount({ ribbons, trunks }).container.querySelector("[data-plan-casings]")!; };
            const all = toned(["elara", "elara"]);
            expect([all.getAttribute("data-tone"), all.querySelectorAll("[data-plan-ribbon-casing], [data-plan-trunk-casing]").length]).toEqual(["elara", 5]);
            cleanup();
            expect(toned(["elara", undefined]).hasAttribute("data-tone")).toBe(false);
        });

        test("on a bus an element the selected link is over the other lines, though it shares no stretch of any: its ink is whole", () => {
            const routed = routeTrunks([[4, 108], [40, 180], [76, 144]].map(([from, to]) => ({ from: card(from!), to: row(to!), fromAt: `card${from}`, toAt: `row${to}`, weight: 2, label: undefined, bus: true })),
                { left: 0, right: 440 }, { riser: 440 - RIBBON_RISER, left: 392, right: 432, weigh: () => 2 });
            const { container } = mount({ ribbons: routed.links.map((l, id): LinkRibbon => ({ ...l, id })), trunks: routed.trunks, selected: 0 });
            expect([...container.querySelectorAll("[data-plan-link]")].map((g) => g.getAttribute("data-plan-link"))).toEqual(["1", "2", "0"]);
            expect(bands(container.querySelector("[data-plan-link='0']"))).toEqual([routed.links[0]!.stroke]);
        });

        test("clipped to several windows, nothing is drawn between them", () => {
            const { container } = mount({ clip: [{ left: 0, width: 440 }, { left: 592, width: 48 }] });
            expect([...container.querySelectorAll("defs > :first-child > rect")].map((r) => [r.getAttribute("x"), r.getAttribute("width")])).toEqual([["0", "440"], ["592", "48"]]);
        });
    });

    test("Plan's recipe merges the shared look, with the selected caption's outline and the preview's brand line", () => {
        let styles: Styles = {};
        function Read() { styles = useSlotRecipe({ key: "plan" })() as unknown as Styles; return null; }
        render(<ChakraProvider value={system}><Read /></ChakraProvider>);
        // A resolved slot holds its styles in the recipes' cascade layer.
        const look = styles.ribbons!["@layer recipes"] as Record<string, unknown>;
        expect(look["& [data-plan-ribbon-band]"]).toEqual({ fill: "none", stroke: "var(--chakra-colors-fg-muted)" });
        expect(look["& [data-selected] [data-plan-ribbon-knockout]"]).toEqual({ stroke: "var(--chakra-colors-fg)", strokeWidth: "1px" });
        expect(look["& [data-was] [data-plan-ribbon-band]"]).toEqual({ stroke: "var(--chakra-colors-fg-subtle)", strokeWidth: "1.5px" });
        // The new line: brand-d, 3, its corners joined round, as the mock's (A69).
        expect(look["& [data-plan-link-preview] [data-plan-ribbon-band]"]).toEqual({ stroke: "var(--chakra-colors-brand-solid)", strokeWidth: "3px", strokeLinejoin: "round" });
        expect(look["position"]).toBe("absolute");
    });
});

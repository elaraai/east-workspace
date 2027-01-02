/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * What a screen reader says of an item in its colour (`describe.tsx`), worked
 * out as a browser does, for an item picked up by a handle and one that is
 * not, with and without a title, its colour's words in it or not.
 */

import { ChakraProvider } from "@chakra-ui/react";
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { system } from "@elaraai/east-ui-components";
import { descriptionOf } from "./color-by.test-utils.js";
import { useItemDescription } from "./describe.js";

interface ItemProps { readonly said?: string | undefined; readonly draggable?: boolean; readonly title?: string | undefined }

/** An item that is no button, as a board draws one nobody may move: its text is all a screen reader reads of it. */
function Plain({ said, draggable = false, title }: ItemProps) {
    const handle = draggable ? { "aria-describedby": "help", role: "button" } : undefined, described = useItemDescription(said, handle, title, true);
    return <div {...handle} data-plain="" title={title} aria-describedby={described.describedBy}>Season guide{described.words}</div>;
}

/** An item as a builder draws one, beside the words every item that is picked up is described by. */
function Item({ said, draggable = false, title }: ItemProps) {
    const handle = draggable ? { "aria-describedby": "help" } : undefined, described = useItemDescription(said, handle, title);
    return <div {...handle} role="button" aria-label="Season guide" title={title} aria-describedby={described.describedBy}>Season guide{described.words}</div>;
}
/** An item drawn: itself, and what a screen reader says after its name. */
function draw(props: ItemProps) {
    render(<><span id="help" hidden>Press Space to pick it up.</span><Item {...props} /></>);
    const item = screen.getByRole("button", { name: "Season guide" });
    return { item, says: descriptionOf(item) };
}
const SAID = "Customer · Awl Arts";

afterEach(cleanup);

describe("an item that is picked up", () => {
    test("says how, then its colour, whatever its title says", () => {
        for (const title of [undefined, "Season guide, Friday", `Season guide, Friday\n${SAID}`]) {
            expect(draw({ said: SAID, draggable: true, title }).says, title).toBe(`Press Space to pick it up. ${SAID}`);
            cleanup();
        }
    });
    test("with no colour to say, is as its handle has it", () => {
        const { item, says } = draw({ draggable: true, title: "Season guide, Friday" });
        expect([says, item.getAttribute("aria-describedby"), item.childElementCount]).toEqual(["Press Space to pick it up.", "help", 0]);
    });
});

describe("an item that is no button", () => {
    const plain = (props: ItemProps) => {
        const { container } = render(<ChakraProvider value={system}><span id="help" hidden>Press Space to pick it up.</span><Plain {...props} /></ChakraProvider>);
        return container.querySelector<HTMLElement>("[data-plain]")!;
    };
    test("has its colour's words last in its text, whatever its title says: no screen reader reads a title of it", () => {
        for (const title of [undefined, `Season guide, Friday\n${SAID}`]) {
            const item = plain({ said: SAID, title });
            expect([descriptionOf(item), item.hasAttribute("aria-describedby")], title).toEqual([`Season guide${SAID}`, false]);
            cleanup();
        }
    });
    test("with no colour to say is as it was; and picked up, is described as any other", () => {
        const item = plain({ title: "Season guide, Friday" });
        expect([descriptionOf(item), item.childElementCount]).toEqual(["Season guide", 0]);
        cleanup();
        expect(descriptionOf(plain({ said: SAID, draggable: true }))).toBe(`Press Space to pick it up. ${SAID}`);
    });
});

describe("an item that is not", () => {
    test("whose title says its colour keeps its title alone", () => {
        const title = `Season guide, Friday\n${SAID}`, { item, says } = draw({ said: SAID, title });
        expect([says, item.hasAttribute("aria-describedby"), item.childElementCount]).toEqual([title, false, 0]);
    });
    test("whose title says something else says that, then its colour", () => {
        expect(draw({ said: SAID, title: "Added by Elara · run #1" }).says).toBe(`Added by Elara · run #1\n${SAID}`);
    });
    test("with no title says its colour", () => {
        expect(draw({ said: SAID }).says).toBe(SAID);
    });
    test("with no colour to say is as it was", () => {
        const { item, says } = draw({ title: "Season guide, Friday" });
        expect([says, item.hasAttribute("aria-describedby"), item.childElementCount]).toEqual(["Season guide, Friday", false, 0]);
    });
});

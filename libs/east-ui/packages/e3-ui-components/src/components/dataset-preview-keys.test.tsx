/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * DatasetPreview & PagedDatasetPreview key-search listing (#1903):
 * non-String keys display human-readable `label` in the dropdown while keeping
 * canonical `printFor` text in `text` so picking a DateTime / Struct / Variant
 * key keeps the input box and `onSearchChange` round-trippably parsable.
 */

import { describe, test, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    DateTimeType, DictType, IntegerType, OptionType, SortedMap, StringType, StructType, VariantType,
    compareFor, printFor, some, toEastTypeValue, variant, type EastType, type ValueTypeOf,
} from "@elaraai/east";
import { datasetGetPage } from "@elaraai/e3-api-client";
import type { DatasetKeySearchProps } from "@elaraai/east-ui-components";
import e3 from "@elaraai/e3";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { E3Provider } from "../platform/e3-config.js";

const mocks = vi.hoisted(() => ({
    listRange: undefined as DatasetKeySearchProps["onListRange"] | undefined,
}));

vi.mock("@elaraai/east-ui-components", async (importOriginal) => {
    const mod = await importOriginal<typeof import("@elaraai/east-ui-components")>();
    return {
        ...mod,
        EastChakraValueTree: () => null,
        DatasetKeySearch: (props: DatasetKeySearchProps) => {
            mocks.listRange = props.onListRange;
            const Original = mod.DatasetKeySearch;
            return <Original {...props} />;
        },
    };
});

import { DatasetPreview } from "./DatasetPreview.js";
import { PagedDatasetPreview } from "./PagedDatasetPreview.js";

const DatedKey = DateTimeType;
const DatedDict = DictType(DatedKey, IntegerType);
const HallKey = VariantType({ hall: OptionType(StringType), finishing: StructType({}) });
const HallDict = DictType(HallKey, IntegerType);

const D0 = new Date("2026-10-01T00:00:00.000Z");
const D1 = new Date("2026-10-01T14:30:00.000Z");

const datedInput = e3.input("preview_dated", DatedDict, variant("value", new SortedMap([[D0, 1n], [D1, 2n]], compareFor(DatedKey))));
const hallInput = e3.input("preview_halls", HallDict, variant("value", new SortedMap<ValueTypeOf<typeof HallKey>, bigint>([
    [variant("finishing", {}), 1n],
    [variant("hall", some("H100")), 2n],
], compareFor(HallKey))));

const h = e3Harness({ "preview/keys": { datedInput, hallInput } }, { measure: false });

beforeEach(() => {
    mocks.listRange = undefined;
});

async function renderPaged(path: string, datasetPath: readonly unknown[], type: EastType) {
    const { hash, totalBytes } = await datasetGetPage(h.e3.apiUrl, h.e3.repo, h.workspace, datasetPath as never, { offset: 0, limit: 1 }, h.e3.direct);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <ChakraProvider value={defaultSystem}>
                <PagedDatasetPreview
                    apiUrl={h.e3.apiUrl} repo={h.e3.repo} workspace={h.workspace} path={path}
                    type={toEastTypeValue(type)} hash={hash} sizeBytes={totalBytes}
                    requestOptions={{ token: null, fetch: h.e3.fetch }}
                    onDownload={() => {}}
                />
            </ChakraProvider>
        </QueryClientProvider>,
    );
}

describe("DatasetPreview and PagedDatasetPreview key-search labels vs canonical text (#1903)", () => {
    test("inline editable DatasetPreview returns human labels with canonical DateTime text", async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const changes: string[] = [];
        const { container } = render(
            <ChakraProvider value={defaultSystem}>
                <E3Provider config={{ apiUrl: h.e3.apiUrl, repo: h.e3.repo, workspace: h.workspace, fetch: h.e3.fetch }} queryClient={client}>
                    <DatasetPreview
                        apiUrl={h.e3.apiUrl} repo={h.e3.repo} workspace={h.workspace}
                        path="inputs.preview_dated" editable pollInterval={60_000}
                        requestOptions={{ token: null, fetch: h.e3.fetch }}
                        onSearchChange={(s) => changes.push(s)}
                    />
                </E3Provider>
            </ChakraProvider>,
        );
        await waitFor(() => expect(mocks.listRange).toBeDefined());
        const d0Text = printFor(DatedKey)(D0);
        const d1Text = printFor(DatedKey)(D1);
        expect(await mocks.listRange!(0, 10)).toEqual([
            { row: 0, label: "2026-10-01", text: d0Text },
            { row: 1, label: "2026-10-01 14:30", text: d1Text },
        ]);
        // Picking an entry in the dropdown puts canonical parsable text in the input box & onSearchChange.
        const input = container.querySelector<HTMLInputElement>("[data-part='dataset-key-search'] input")!;
        const afterD1 = printFor(DatedKey)(new Date("2026-10-02T00:00:00.000Z"));
        await act(async () => { input.focus(); fireEvent.input(input, { target: { value: `${d0Text}..${afterD1}` } }); });
        await settle();
        const list = () => document.getElementById(input.getAttribute("aria-controls") ?? "");
        await waitFor(() => expect(list()?.querySelector('[role="option"]')).not.toBeNull(), { timeout: 8_000 });
        expect([...list()!.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["2026-10-01", "2026-10-01 14:30"]);
        await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
        await settle();
        expect(input.value).toBe(d0Text);
        expect(changes.at(-1)).toBe(d0Text);
    });

    test("PagedDatasetPreview returns human labels with canonical text for DateTime and Variant keys", async () => {
        await renderPaged("inputs.preview_halls", hallInput.path, HallDict);
        await waitFor(() => expect(mocks.listRange).toBeDefined());
        expect(await mocks.listRange!(0, 10)).toEqual([
            { row: 0, label: "Finishing", text: ".finishing ()" },
            { row: 1, label: "Hall: H100", text: '.hall .some "H100"' },
        ]);

        // Verify DateTime paged preview too:
        mocks.listRange = undefined;
        await renderPaged("inputs.preview_dated", datedInput.path, DatedDict);
        await waitFor(() => expect(mocks.listRange).toBeDefined());
        expect(await mocks.listRange!(0, 10)).toEqual([
            { row: 0, label: "2026-10-01", text: printFor(DatedKey)(D0) },
            { row: 1, label: "2026-10-01 14:30", text: printFor(DatedKey)(D1) },
        ]);
    });
});

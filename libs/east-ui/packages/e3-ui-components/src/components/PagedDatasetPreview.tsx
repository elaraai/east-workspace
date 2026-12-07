/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `<PagedDatasetPreview>` — virtual-scroll preview of a large collection
 * dataset.
 *
 * Rides the ValueTree renderer's remote-paging contract: the tree's
 * scrollbar spans the WHOLE collection, unloaded rows render as
 * placeholders, and scrolling requests the element windows that come into
 * view (fetched through the paged dataset API, one page per window, deduped
 * and cached by content hash, and held as the page cache the query builder's
 * paged result shares holds them, `page-reads.ts`). Used by `<DatasetPreview>` when a dataset's
 * type is pageable (Array/Set/Dict) and its value exceeds the inline display
 * limit — pageable datasets always load, they never dead-end on size.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Flex, Text } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, DatasetHashMismatchError, datasetFindKey, datasetGetPage } from '@elaraai/e3-api-client';
import type { DatasetPage, RequestOptions } from '@elaraai/e3-api-client';
import { none, some, variant, decodeBeast2For, printFor, type EastTypeValue } from '@elaraai/east';
import { ValueTree } from '@elaraai/east-ui';
import { expandKeyQueries, formatKeyLabel, pruneRetainedPages } from '@elaraai/east-ui/internal';
import {
    EastChakraValueTree,
    useFormatters,
    type ValueTreeValue,
    type ValueTreePagedRow,
    type ValueTreePaging,
} from '@elaraai/east-ui-components';
import { StatusDisplay } from './StatusDisplay.js';
import { DatasetKeySearch, type DatasetKeyMatchRange, type DatasetKeyQuery } from '@elaraai/east-ui-components';
import { DownloadButton, formatSize } from './DatasetPreview.js';
import { SEARCH_DEBOUNCE_MS, useControlledKeySearch } from './controlled-search.js';
import { usePageReads } from './page-reads.js';
import { treeControlsOf, type PreviewControls } from './preview-controls.js';
import { pagingDebug } from '../debug.js';

/** Elements REQUESTED per page — one remote window per scroll-ahead page.
 *  The server may serve fewer (it trims pages of wide rows to a byte
 *  budget); the preview then addresses pages by what it serves — see
 *  {@link servedPageSize}. */
const PAGE_SIZE = 500;

/**
 * The page size to address pages by, given one landed page (#829).
 *
 * The server trims every page of a dataset to the same byte budget, so a page
 * that came back SHORT while the dataset has more beyond it tells the size
 * every later page will be served at. Addressing pages by the requested size
 * instead would start page `p + 1` past the trimmed page's end and skip the
 * rows between for good. A short FINAL page is only the data ending.
 *
 * @param requested - Elements the page asked for
 * @param page - The landed page's placement
 * @returns The size to address pages by from here on
 */
export function servedPageSize(
    requested: number,
    page: Pick<DatasetPage, 'offset' | 'count' | 'totalElements'>,
): number {
    const trimmed = page.count < requested && page.offset + page.count < page.totalElements;
    return trimmed ? Math.max(1, page.count) : requested;
}

/** Loaded pages retained around the current window. Materialized rows are
 *  heavy (each row's whole value becomes ValueTree node IR — wide rows run
 *  to tens of KB apiece), so unbounded retention OOMs the webview on
 *  GB-scale datasets, and re-flattening every retained page on each page
 *  arrival is what made scrolling degrade over time. Evicted pages fall
 *  back to placeholders and reload on return (raw page bytes stay in the
 *  hash-pinned query cache, so a return pays decode + materialize only). */
const MAX_RETAINED_PAGES = 8;

/** Page retention — the row model's `pruneRetainedPages` (moved to
 *  `@elaraai/east-ui` in #719), re-exported here for its existing importers. */
export { pruneRetainedPages };

export interface PagedDatasetPreviewProps {
    apiUrl: string;
    repo: string;
    workspace: string;
    /** Dotted path string, e.g. "inputs.rows". */
    path: string;
    /** The dataset's East type (an Array/Set/Dict root). */
    type: EastTypeValue;
    /** Content hash of the current value — resets pages when it changes. */
    hash: string;
    /** Stored blob size, shown alongside the totals. */
    sizeBytes: number;
    requestOptions?: RequestOptions;
    /** Triggers a whole-value download (the existing download flow). */
    onDownload: () => void | Promise<void>;
    /** Called when the server refuses the blob as un-pageable
     *  (`dataset_not_indexed` — a legacy blob predating the stored-segmented
     *  contract). The parent falls back to the inline tree so pre-index
     *  values keep rendering instead of dead-ending here. */
    onNotIndexed?: () => void;
    /** `false` draws no band above the rows — no totals, key search or
     *  Download (#1120), nor the tree's Collapse all and Expand all (#1209).
     *  Default `true`. */
    toolbar?: boolean;
    /** The key search, controlled: found on the server as the search box
     *  finds a query, scrolled to its first match; the preview draws no
     *  search box of its own (#1120). */
    search?: string;
    /** Told the text of the preview's own search box as it is edited, unless
     *  `search` is given. */
    onSearchChange?: (search: string) => void;
    /** The handle a host's own Collapse all and Expand all act on the tree
     *  through (#1209). */
    controls?: PreviewControls;
}

/**
 * Materializes one decoded page into the ValueTree renderer's paged-row
 * contract: an Array's or a Set's elements by their place in the whole, a
 * Dict's values under their keys — String keys as steps, others labelled.
 *
 * @param type - The collection's type: an Array, a Set or a Dict
 * @param decoded - The page, a value of that type
 * @param offset - The page's first element's place in the whole collection
 * @returns The page's root rows
 *
 * @internal
 */
export function pageRows(type: EastTypeValue, decoded: unknown, offset: number): ValueTreePagedRow[] {
    if (type.type === 'Array') {
        const elemType = type.value as EastTypeValue;
        return (decoded as unknown[]).map((el, i) => ({
            node: ValueTree.materialize(elemType, el),
            step: variant('index', BigInt(offset + i)),
        }));
    }
    if (type.type === 'Dict') {
        const { key: keyType, value: valueType } = type.value as { key: EastTypeValue; value: EastTypeValue };
        const stringKeys = keyType.type === 'String';
        return Array.from((decoded as Map<unknown, unknown>).entries()).map(([k, v], i) => ({
            node: ValueTree.materialize(valueType, v),
            step: stringKeys ? variant('key', k as string) : variant('index', BigInt(offset + i)),
            label: stringKeys ? (k as string) : ValueTree.keyLabel(keyType, k),
        }));
    }
    const elemType = type.value as EastTypeValue;
    return Array.from((decoded as Set<unknown>).values()).map((el, i) => ({
        node: ValueTree.materialize(elemType, el),
        step: variant('index', BigInt(offset + i)),
    }));
}

/**
 * The empty collection value of a pageable root — the paged tree's root node
 * carries kind only; rows come from the pages.
 *
 * @param type - The collection's type: an Array, a Set or a Dict
 * @returns The empty value of it
 *
 * @internal
 */
export function emptyOf(type: EastTypeValue): unknown {
    return type.type === 'Array' ? [] : type.type === 'Dict' ? new Map() : new Set();
}

export const PagedDatasetPreview = memo(function PagedDatasetPreview({
    apiUrl,
    repo,
    workspace,
    path,
    type,
    hash,
    sizeBytes,
    requestOptions,
    onDownload,
    onNotIndexed,
    toolbar = true,
    search,
    onSearchChange,
    controls,
}: PagedDatasetPreviewProps) {
    // The totals line, in the app's locale (#850).
    const words = useFormatters();
    const queryClient = useQueryClient();
    const [totals, setTotals] = useState<{ elements: number; bytes: number } | null>(null);
    /** Key-search jump target — the tree's controlled scrollToRow (#520). */
    const [jumpRow, setJumpRow] = useState<number | undefined>(undefined);
    // The size pages are addressed by — requested at PAGE_SIZE, then whatever
    // the server actually serves (#829). The ref is what an in-flight load
    // checks when it lands: a page fetched at a size since abandoned covers
    // the wrong rows.
    const [pageSize, setPageSize] = useState(PAGE_SIZE);
    const pageSizeRef = useRef(PAGE_SIZE);
    // How a trimmed page starts the pages afresh: the reads' own, once made.
    const resetPages = useRef<(pages?: ReadonlyMap<number, readonly ValueTreePagedRow[]>) => void>(() => {});

    // A new value (content hash) invalidates every page: the reads start
    // afresh by it, and its totals, its jump and its page size here.
    useEffect(() => {
        pagingDebug(`reset (path=${path}, hash=${hash.slice(0, 8)})`);
        setTotals(null);
        setJumpRow(undefined);
        pageSizeRef.current = PAGE_SIZE;
        setPageSize(PAGE_SIZE);
    }, [path, hash]);

    // One page, read for the value the preview shows: a page that lands once
    // the value has moved belongs to the old value, and lands nothing.
    const readPage = useCallback(async (pageIdx: number, live: () => boolean): Promise<readonly ValueTreePagedRow[] | undefined> => {
        const size = pageSizeRef.current;
        pagingDebug(`fetch p${pageIdx} (offset=${pageIdx * size}, limit=${size}, hash=${hash.slice(0, 8)})`);
        const pathParts = path.split('.').filter(Boolean).map((v) => variant('field', v));
        const reqOpts = requestOptions ?? { token: null };
        let page: DatasetPage;
        try {
            page = await queryClient.fetchQuery({
                queryKey: ['datasetPage', apiUrl, repo, workspace, path, hash, `p${pageIdx}@${size}`],
                // Hash-pinned: the URL is a pure function of the bytes, so any
                // HTTP cache between here and the server can hold it immutably.
                queryFn: () => datasetGetPage(apiUrl, repo, workspace, pathParts, { offset: pageIdx * size, limit: size, hash }, reqOpts),
                staleTime: Infinity, // pages of one content hash are immutable
            });
        } catch (err) {
            pagingDebug(`p${pageIdx} FAILED:`, err);
            if (!live()) return undefined;
            if (err instanceof DatasetHashMismatchError) {
                // The dataset holds another value now, which is no failure:
                // its status, fetched again, names the new hash, and the new
                // hash re-keys this preview.
                void queryClient.invalidateQueries({ queryKey: ['datasetStatus', apiUrl, repo, workspace, path] });
                return undefined;
            }
            if (err instanceof ApiError && err.code === 'dataset_not_indexed') {
                // A legacy (pre-index) blob cannot page — hand back to the
                // parent, which falls back to the inline tree. The error
                // state below stays as the backstop UI if no parent handles.
                onNotIndexed?.();
            }
            throw err;
        }
        if (!live()) return undefined;
        if (size !== pageSizeRef.current) return undefined; // addressed at an abandoned size — the tree re-asks
        const decoded = decodeBeast2For(type)(page.data);
        const rows = pageRows(type, decoded, page.offset);
        pagingDebug(`p${pageIdx} ok: count=${page.count} rows=${rows.length} offset=${page.offset} total=${page.totalElements} segs=${page.segmentCount}`,
            rows.length > 0 ? `first=${JSON.stringify(rows[0]!.label ?? '(derived)')}` : '(empty)');
        setTotals({ elements: page.totalElements, bytes: page.totalBytes });
        const served = servedPageSize(size, page);
        if (served === size) return rows;
        // Trimmed: every later page is served at this size, so address
        // pages by it. Page 0 keeps its place — `[0, served)` is exactly
        // what it holds; a later page re-learning (a server that did not
        // trim uniformly) drops everything and the tree re-asks.
        pagingDebug(`p${pageIdx} SHORT page: served ${page.count} of ${size} — addressing pages by ${served}`);
        pageSizeRef.current = served;
        setPageSize(served);
        resetPages.current(pageIdx === 0 ? new Map([[0, rows]]) : new Map());
        return undefined;
    }, [queryClient, apiUrl, repo, workspace, path, hash, requestOptions, type, onNotIndexed]);
    // Each page read once while it is wanted, those far from the window let
    // go: materialized rows are heavy (see MAX_RETAINED_PAGES).
    const reads = usePageReads({ identity: `${path}\u0000${hash}`, read: readPage, retain: MAX_RETAINED_PAGES });
    resetPages.current = reads.reset;
    const { pages, need, keep } = reads;
    const error = reads.failure;

    // First page carries the totals that size the virtual scrollbar. A new
    // value's pages are read afresh, and `need` with them, so it asks again.
    useEffect(() => {
        if (totals === null && error === undefined) need(0, 0);
    }, [totals, error, need]);

    const onNeedRows = useCallback((startRow: number, endRow: number) => {
        const first = Math.max(0, Math.floor(startRow / pageSize));
        const last = Math.max(first, Math.ceil(endRow / pageSize) - 1);
        pagingDebug(`need rows [${startRow}, ${endRow}) → pages ${first}..${last}`);
        // Retention: drop pages far from this window (the same pages while
        // under the cap), so heap and per-arrival re-flatten stay bounded
        // however far the user roams.
        keep(first, last);
        need(first, last);
    }, [need, keep, pageSize]);

    // Key search (#520): queries resolve server-side against the segment
    // fences; results and popup windows are hash-pinned and immutable, so
    // repeated type-ahead queries are cache hits.
    const keyType = useMemo<EastTypeValue | null>(() => (
        type.type === 'Dict' ? (type.value as { key: EastTypeValue; value: EastTypeValue }).key
        : type.type === 'Set' ? type.value as EastTypeValue
        : null
    ), [type]);
    const pathParts = useMemo(() => path.split('.').filter(Boolean).map((v) => variant('field', v)), [path]);
    const matchedRunsRef = useRef<readonly { row: number; count: number }[] | null>(null);
    useEffect(() => { matchedRunsRef.current = null; }, [hash]);
    const resolveMatchedRow = useCallback((virtualRow: number | undefined): number | undefined => {
        if (virtualRow === undefined) return undefined;
        const runs = matchedRunsRef.current;
        if (runs === null) return virtualRow;
        let offset = virtualRow;
        for (const run of runs) {
            if (offset < run.count) return run.row + offset;
            offset -= run.count;
        }
        return runs[0]?.row;
    }, []);
    const handleJump = useCallback((row: number | undefined) => {
        setJumpRow(resolveMatchedRow(row));
    }, [resolveMatchedRow]);
    const onFindKey = useCallback(async (query: DatasetKeyQuery): Promise<DatasetKeyMatchRange> => {
        const reqOpts = requestOptions ?? { token: null };
        const parts = keyType !== null ? expandKeyQueries(keyType, query) : [query];
        if (parts.length === 0) {
            matchedRunsRef.current = null;
            return { found: false, row: 0, count: 0 };
        }
        const fetchPart = async (part: DatasetKeyQuery): Promise<DatasetKeyMatchRange> => {
            const queryTag = JSON.stringify(part);
            const result = await queryClient.fetchQuery({
                queryKey: ['datasetFind', apiUrl, repo, workspace, path, hash, queryTag],
                queryFn: () => datasetFindKey(apiUrl, repo, workspace, pathParts, { ...part, hash }, reqOpts),
                staleTime: Infinity, // hash-pinned: one content hash, one answer
            });
            pagingDebug(`find ${queryTag}: found=${result.found} row=${result.row} count=${result.count}`);
            return result;
        };
        if (parts.length === 1) {
            matchedRunsRef.current = null;
            return fetchPart(parts[0]!);
        }
        const results = await Promise.all(parts.map(fetchPart));
        const runs = results.filter((r) => r.found && r.count > 0).sort((a, b) => a.row - b.row);
        if (runs.length === 0) {
            matchedRunsRef.current = null;
            return { found: false, row: 0, count: 0 };
        }
        matchedRunsRef.current = runs;
        const total = runs.reduce((acc, r) => acc + r.count, 0);
        return { found: true, row: 0, count: total };
    }, [queryClient, apiUrl, repo, workspace, path, hash, pathParts, requestOptions, keyType]);
    const onListRange = useCallback(async (row: number, limit: number): Promise<Array<string | { row: number; label: string; text?: string }>> => {
        if (keyType === null) return [];
        const reqOpts = requestOptions ?? { token: null };
        const fetchSlice = async (start: number, count: number): Promise<unknown[]> => {
            const page = await queryClient.fetchQuery({
                queryKey: ['datasetPage', apiUrl, repo, workspace, path, hash, `w${start}:${count}`],
                queryFn: () => datasetGetPage(apiUrl, repo, workspace, pathParts, { offset: start, limit: count, hash }, reqOpts),
                staleTime: Infinity,
            });
            const decoded = decodeBeast2For(type)(page.data);
            return type.type === 'Dict'
                ? [...(decoded as Map<unknown, unknown>).keys()]
                : [...(decoded as Set<unknown>).values()];
        };
        const runs = matchedRunsRef.current;
        if (runs !== null) {
            const slices: { virtualStart: number; realStart: number; count: number }[] = [];
            let cursor = 0;
            let remaining = limit;
            for (const run of runs) {
                if (remaining <= 0) break;
                const runEnd = cursor + run.count;
                if (runEnd > row) {
                    const takeFrom = Math.max(0, row - cursor);
                    const takeCount = Math.min(remaining, run.count - takeFrom);
                    slices.push({ virtualStart: cursor + takeFrom, realStart: run.row + takeFrom, count: takeCount });
                    remaining -= takeCount;
                }
                cursor = runEnd;
            }
            const fetched = await Promise.all(slices.map((s) => fetchSlice(s.realStart, s.count)));
            const print = printFor(keyType);
            const items: { row: number; label: string; text?: string }[] = [];
            slices.forEach((s, idx) => {
                fetched[idx]!.forEach((k, i) => {
                    items.push({ row: s.virtualStart + i, label: formatKeyLabel(keyType, k), text: print(k) });
                });
            });
            return items;
        }
        const keys = await fetchSlice(row, limit);
        if (keyType.type === 'String') return keys as string[];
        const print = printFor(keyType);
        return keys.map((k, i) => ({ row: row + i, label: formatKeyLabel(keyType, k), text: print(k) }));
    }, [queryClient, apiUrl, repo, workspace, path, hash, pathParts, requestOptions, type, keyType]);
    // A search the host controls: each find a request, so the text must hold
    // a moment first, as in the search box (#1120).
    useControlledKeySearch(search, keyType, onFindKey, handleJump, SEARCH_DEBOUNCE_MS);

    const treeValue = useMemo<ValueTreeValue>(() => ({
        root: ValueTree.materialize(type, emptyOf(type)),
        onEdit: none,
        onInsert: none,
        onRemove: none,
        onTag: none,
        // The tree's Collapse all and Expand all are a band too (#1209).
        style: some({ height: some('100%'), maxHeight: none, openDepth: none, toolbar: some(toolbar) }),
    }) as unknown as ValueTreeValue, [type, toolbar]);

    const paging = useMemo<ValueTreePaging | null>(() => (
        totals === null ? null : {
            totalRows: totals.elements,
            pageSize,
            pages,
            onNeedRows,
            scrollToRow: jumpRow,
        }
    ), [totals, pageSize, pages, onNeedRows, jumpRow]);

    if (error !== undefined) {
        // The server refusing for its own safety (read cap) is not a
        // failure — show the remedy and the download escape hatch.
        if (error instanceof ApiError && error.code === 'dataset_too_large') {
            return (
                <Flex height="100%" direction="column" align="center" justify="center" gap={3} p={6}>
                    <Text fontSize="title.md" color="fg.warning" fontWeight="bold">Too large to page</Text>
                    <Text color="fg.muted" fontSize="body.lg" textAlign="center" maxW="32rem">
                        {typeof error.details === 'string' ? error.details : 'This dataset cannot be paged server-side.'}
                    </Text>
                    <DownloadButton onClick={onDownload} label="Download value" />
                </Flex>
            );
        }
        return <StatusDisplay variant="error" title="Paged load failed" message={error.message} />;
    }
    if (paging === null || totals === null) {
        return <StatusDisplay variant="loading" title="Loading..." />;
    }

    const itemNoun = type.type === 'Dict' ? 'entries' : 'items';
    return (
        <Flex direction="column" height="100%" overflow="hidden">
            {toolbar && (
                <Flex px={4} py={2} gap={2} align="center" flexShrink={0} borderBottom="1px solid" borderColor="border.subtle">
                    <Text fontSize="body.sm" color="fg.muted" whiteSpace="nowrap">
                        {words.number(totals.elements)} {itemNoun} · {formatSize(totals.bytes > 0 ? totals.bytes : sizeBytes, words)}
                    </Text>
                    {reads.loading > 0 && <Text fontSize="body.sm" color="fg.muted">Loading…</Text>}
                    {search === undefined && keyType !== null && (
                        <DatasetKeySearch keyType={keyType} onFind={onFindKey} onListRange={onListRange}
                            onJump={handleJump} onClear={() => { matchedRunsRef.current = null; setJumpRow(undefined); }} onInputChange={onSearchChange} />
                    )}
                    <Flex flex={1} justify="flex-end">
                        <DownloadButton onClick={onDownload} />
                    </Flex>
                </Flex>
            )}
            <Box flex={1} minHeight={0} overflow="hidden">
                <EastChakraValueTree value={treeValue} storageKey={`${path}:page`} paging={paging} controlsRef={treeControlsOf(controls)} />
            </Box>
        </Flex>
    );
}, (prev, next) => prev.apiUrl === next.apiUrl && prev.repo === next.repo && prev.workspace === next.workspace
    && prev.path === next.path && prev.hash === next.hash && prev.sizeBytes === next.sizeBytes
    // A rotated token, or another fetch, re-renders the preview, or its reads
    // keep the old one.
    && prev.requestOptions?.token === next.requestOptions?.token
    && Object.is(prev.requestOptions?.fetch, next.requestOptions?.fetch)
    // The host's controls (#1120, #1209).
    && prev.toolbar === next.toolbar && prev.search === next.search
    && Object.is(prev.onSearchChange, next.onSearchChange) && Object.is(prev.controls, next.controls));

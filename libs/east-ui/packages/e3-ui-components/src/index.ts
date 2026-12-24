/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

// =============================================================================
// Side-effect imports — register platform implementations + UI extension
// renderers at module load. Keeping these as explicit imports (rather than
// relying on the package.json `sideEffects` field) makes registration
// bulletproof under bundlers that ignore or partially honour that field.
// =============================================================================
import './platform/bind-runtime.js';      // → registerPlatformImplementation(BindPlatform)
import './platform/paged-runtime.js';     // → registerPlatformImplementation(PagedPlatform)
import './platform/func-runtime.js';      // → registerPlatformImplementation(FuncPlatform)
import './ontology/index.js';             // → implementUIComponent(Ontology.Component, EastChakraOntology)
import './decision/queue.js';             // → implementUIComponent(DecisionQueue.Component, EastChakraDecisionQueue)
import './decision/journal.js';           // → implementUIComponent(DecisionJournal.Component, EastChakraDecisionJournal)
import './studio/builder.js';             // → implementUIComponent(StudioBuilderComponent, EastChakraStudioBuilder)
import './studio/library.js';             // → implementUIComponent(StudioLibraryComponent, EastChakraStudioLibrary)
import './studio/page.js';                // → implementUIComponent(StudioPageComponent, EastChakraStudioPage)
import './studio/alert-bell.js';          // → implementUIComponent(StudioAlertBellComponent, EastChakraStudioAlertBell)
import './query/builder.js';              // → implementUIComponent(QueryBuilderComponent, EastChakraQueryBuilder)
import './query/library.js';              // → implementUIComponent(QueryLibraryComponent, EastChakraQueryLibrary)
import './calendar/index.js';
import './roster/index.js';
import './allocation/index.js';            // → implementUIComponent(AllocationComponent, EastChakraAllocation)
import './plan/index.js';                 // → implementUIComponent(PlanComponent, EastChakraPlanPayload)
import './sheet/frame/index.js';          // → implementUIComponent(SheetComponent, EastChakraSheet)
import './record/index.js';               // → implementUIComponent(RecordComponent, EastChakraRecord)
import './flowchart/index.js';            // → implementUIComponent(Flowchart.Component, EastChakraFlowchart)
import './schematic/index.js';            // → implementUIComponent(Schematic.Component, EastChakraSchematic)

// Platform — reactive dataset cache, runtime, and React hooks for Data.bind
export * from './platform/index.js';

// Utilities
export { formatApiError, formatError } from './errors.js';

// Hooks
export * from './hooks/index.js';

// Recovery: a failed read tried again by itself while its view is mounted, as
// the previews' stages recover theirs (#1062), for a host's own reads
export {
    useQueryRecovery,
    recoveryDelay,
    RECOVERY_FIRST_MS,
    RECOVERY_MAX_MS,
    type RecoveringQuery,
} from './platform/recovery.js';

// Ontology renderer — registers itself against the Ontology extension on import.
export { EastChakraOntology, type EastChakraOntologyProps } from './ontology/index.js';

// Decision queue renderer — registers itself against the DecisionQueue extension on import.
export { EastChakraDecisionQueue, type EastChakraDecisionQueueProps } from './decision/queue.js';
export { EastChakraDecisionJournal, type EastChakraDecisionJournalProps } from './decision/journal.js';
// `Decision.bind`'s implementation, for a host that renders UI functions
// outside `UITaskPreview` and lists the platforms it lists (#1222).
export {
    useDecisionHandle,
    DecisionBindPlatform,
    type UseDecisionHandleResult,
    type DecisionHandleValue,
} from './decision/handle-runtime.js';
// `schedule_cell_rows`, the rows a Plan's or a Calendar's reader holds of its event kinds as their seams read them
// (#1771), for a host that renders UI functions outside `UITaskPreview` and lists the platforms it lists.
export { ScheduleCellRowsImpl } from './shared/schedule/cell-rows.js';

// Studio renderers — each registers itself against its extension on import: the builder,
// the page library, one page and the bell for a host's bar (#1674) — and the Studio's words.
export { EastChakraStudioBuilder, type EastChakraStudioBuilderProps } from './studio/builder.js';
export { EastChakraStudioLibrary, type EastChakraStudioLibraryProps } from './studio/library.js';
export { EastChakraStudioPage, type EastChakraStudioPageProps } from './studio/page.js';
export { EastChakraStudioAlertBell, type EastChakraStudioAlertBellProps } from './studio/alert-bell.js';
export {
    useStudioMessages,
    StudioMessagesProvider,
    type StudioMessages,
    type StudioMessagesProviderProps,
} from './studio/messages.js';
export { studioMessages } from './studio/messages-en.js';

// The query builder and the query library (#875) — each renderer registers
// itself against its extension on import — their words, how the builder makes
// a one-shot call, a split call and its explain (#1132) and reads a data
// source's status, and the query's calls themselves — a one-shot call, a run's plan with its split
// call (#941), and each answered in memory where there is no server — which a
// host can make without it, Node included (`@elaraai/e3-ui-components/query`).
export { EastChakraQueryBuilder, type EastChakraQueryBuilderProps, type QueryFocus, type QueryTab } from './query/builder.js';
export { EastChakraQueryLibrary, type EastChakraQueryLibraryProps } from './query/library.js';
export {
    QueryMessagesProvider,
    useQueryMessages,
    useQueryWords,
    type QueryMessagesProviderProps,
} from './query/words.js';
export type { QueryMessages } from './query/model/messages.js';
export { queryMessages } from './query/model/messages-en.js';
export {
    QueryCallProvider,
    useQueryCall,
    type QueryCall,
    type QueryCallProviderProps,
    QuerySplitCallProvider,
    useQuerySplitCall,
    useQuerySplitExplain,
    type QuerySplitCall,
    type QuerySplitCallOptions,
    type QuerySplitCallProviderProps,
    type QuerySplitExplain,
    QuerySourceStatusProvider,
    useQuerySourceStatus,
    type QuerySourceStatus,
    type QuerySourceStatusProviderProps,
    type SourceStatus,
    QueryPlanOptionsProvider,
    useQueryPlanOptions,
    type QueryPlanOptionsProviderProps,
} from './query/hooks.js';
export * from './query/calls.js';

// The Plan (#1177, #1191, #1193) — its renderer registers itself against the
// Plan extension on import, and lays the canvas out in its frame — and its
// words (#820): the message table, and the provider that overrides it for a
// subtree (its locale is react-aria's `I18nProvider`).
export {
    EastChakraPlan,
    EastChakraPlanPayload,
    type EastChakraPlanProps,
    type EastChakraPlanPayloadProps,
    type PlanColumn,
    type PlanValue,
    type PlanRootValue,
    type PlanRowValue,
} from './plan/index.js';
export {
    PlanMessagesProvider,
    planMessages,
    type PlanMessages,
    type PlanMessagesProviderProps,
    type PlanAxisWord,
    type PlanChartLayerWord,
    type PlanGrainWord,
    type PlanHorizonUnit,
    type PlanMarkWord,
    type PlanPart,
    type PlanStateWord,
} from './plan/messages.js';

// The Sheet (#1179, #1216) — its renderer registers itself against the Sheet
// extension on import, and lays the sheet out in its frame — and its words
// (#861): the message table, and the provider that overrides it for a
// subtree (its locale is react-aria's `I18nProvider`).
export { EastChakraSheet, type EastChakraSheetProps, type SheetValue } from './sheet/frame/index.js';
export type { SheetRootValue, SheetRowValue, SheetCellValue } from './sheet/index.js';
export {
    SheetMessagesProvider,
    sheetMessages,
    type SheetMessages,
    type SheetMessagesProviderProps,
    type SheetArityWord,
    type SheetHalfWord,
    type SheetHistoryWord,
    type SheetInspectorTabWord,
    type SheetLevelWord,
    type SheetLibraryTabWord,
    type SheetScopeWord,
    type SheetToneWord,
} from './sheet/messages.js';

// The Record (#1536) — its renderer registers itself against the Record
// extension on import, and lays the record out in its frame over the Sheet's
// one shared state, its grid in the Table's anatomy.
export { EastChakraRecord, type EastChakraRecordProps, type RecordValue } from './record/index.js';

// The Flowchart (#1243) — its renderer registers itself against the Flowchart
// extension on import; its slot recipe is east-ui-components' theme's.
export { EastChakraFlowchart, type EastChakraFlowchartProps, type FlowchartValue } from './flowchart/index.js';

// The Schematic (#1384) — its renderer registers itself against the Schematic
// extension on import; its slot recipe is east-ui-components' theme's.
export { EastChakraSchematic, type EastChakraSchematicProps, type SchematicValue, type SchematicItemValue } from './schematic/index.js';

// Components
export { ErrorBoundary, type ErrorBoundaryProps } from './components/ErrorBoundary.js';
export { InputPreview, type InputPreviewProps } from './components/InputPreview.js';
export { TaskPreview, type TaskPreviewProps } from './components/TaskPreview.js';
export { UITaskPreview, type UITaskPreviewProps } from './components/UITaskPreview.js';
export { DataTaskPreview, type DataTaskPreviewProps } from './components/DataTaskPreview.js';
export { DatasetPreview, formatSize, type DatasetPreviewProps } from './components/DatasetPreview.js';
// Key search moved to east-ui-components in #574 (it has no e3 dependency);
// re-exported here so existing consumers of this package are untouched.
export {
    DatasetKeySearch,
    type DatasetKeySearchProps,
    type DatasetKeyMatchRange,
    type DatasetKeyQuery,
} from '@elaraai/east-ui-components';
export { StatusDisplay, type StatusDisplayProps } from './components/StatusDisplay.js';
export { EastValueViewer, type EastValueViewerProps } from './components/EastValueViewer.js';
export { VirtualizedLogViewer, type VirtualizedLogViewerProps, type LogMatches } from './components/VirtualizedLogViewer.js';
// A preview's controls, drawn in its host's header (#1209): the handle the
// host gives a preview as `controls`, and what a log view does for it.
export { usePreviewControls, type PreviewControls, type LogViewerControls } from './components/preview-controls.js';

// The e3 record Calendar registers its extension on import.
export { EastChakraCalendar, type EastChakraCalendarProps, type CalendarValue } from "./calendar/index.js";

// The record-backed staffing roster, with its internal shared builder frame.
export { EastChakraRoster, type EastChakraRosterProps, type RosterValue } from "./roster/index.js";

// The record-backed Allocation: a day's events in lane slots, each booking allocated to a resource.
export { EastChakraAllocation, type EastChakraAllocationProps, type AllocationValue } from "./allocation/index.js";

/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Internal exports — the component **factories** (`Button.Root(…)`,
 * `Stack.VStack([…])`, `Input.String(…)`) plus standalone style/data types.
 *
 * @remarks
 * The public `@elaraai/east-ui` entry exports JSX **tags**. This entry is for
 * internal consumers that build/inspect IR directly — the renderer
 * (`east-ui-components`) and the in-repo test specs — which call the factories
 * and reference the East type values (`Button.Types.Button`, …). Not part of
 * the public authoring API.
 *
 * @internal
 * @packageDocumentation
 */

// Re-export variant from East for convenience
export { variant } from "@elaraai/east";

// Style System
export { Style } from "./style.js";
export { DensityType, type DensityLiteral } from "./style/interaction.js";

// Drag & drop grammar contract
export {
    LibraryRefType,
    CellRefType,
    DragSinkType, type DragSinkLiteral,
    DragEdgeType, type DragEdgeLiteral,
    DragEventType,
    CanDropFnType,
} from "./contracts/drag.js";

// Review / approval grammar contract
export {
    ApprovalStateType, type ApprovalStateLiteral,
    RowRefType,
    reviewType, type ReviewStructType,
    RowReviewType,
    type ReviewConfig,
    buildReview,
    deriveApproval,
} from "./contracts/review.js";

// Editing contract (#879) — the shared transaction session's types, `Editing`,
// its closed wire and the inline adapter.
export * from "./contracts/editing.js";

// Fields contract (#1147) — `Fields`, its hints and the closed spec a form
// renderer reads.
export * from "./contracts/fields.js";

// Format helpers
export { Format } from "./format/index.js";
export type {
    NumberFormatOptions,
    CurrencyFormatOptions,
    PercentFormatOptions,
    CompactFormatOptions,
    UnitFormatOptions,
} from "./format/index.js";

// Component factories, by category
export {
    Text, Code, Heading, Link, Highlight, Mark, List, CodeBlock,
    Numeric, Note,
} from "./typography/index.js";
export {
    Box, Flex, Stack, Separator, Grid, Splitter,
    Configurator,
    Sticky, ScrollArea, Expandable, Dock,
    SnapGrid, SnapGridCellType, SnapGridRootType, SnapGridEditingType, SnapGridVariantType,
    SnapGridSizeType, SnapGridDirectionType, SnapGridSizeKindType,
    SnapGridUiStateType, SnapGridUiBindType, SnapGridViewStateType, SnapGridViewBindType, SnapGridWidthType, SnapGridSurfaceType,
    SnapGridPlaceType, SnapGridGroupPlaceType, SnapGridPatchEventTypeFor, SnapGridRequestType, SnapGridApplyStateType, SnapGridApplyBindType,
} from "./layout/index.js";
export type {
    SnapGridConfig, SnapGridCellFields, SnapGridGroupFields, SnapGridEditConfig, SnapGridEditingConfig, SnapGridFieldOf, SnapGridData, SnapGridRowOf,
    SnapGridBindHandle, SnapGridDirectionLiteral, SnapGridVariantLiteral, SnapGridSurfaceLiteral, SnapGridWidthInput,
} from "./layout/index.js";
export { Button, IconButton, CopyButton, CloseButton, Toggle, ButtonGroup } from "./buttons/index.js";
export type { ButtonLabelInput, ButtonOptions } from "./buttons/index.js";
export { Input, Checkbox, RadioGroup, RadioCardGroup, TimeRangeInput, DateRangeInput, Switch, Select, Combobox, Slider, Field, FileUpload, Textarea, TagsInput } from "./forms/index.js";
export { Progress, Banner, EmptyState, Skeleton, Status } from "./feedback/index.js";
export { Breadcrumb, NavList, NavListType, NavSectionType, NavItemType } from "./navigation/index.js";
export type { NavListStyle, NavSectionInput, NavItemInput } from "./navigation/index.js";
export { Badge, Tag, Avatar, Image, Stat, Icon, MetricChip, EditableChip, Kbd, Meter, SegmentedMeter, BarStrip, AvatarGroup, Trace, ChipRail, type IconName } from "./display/index.js";
// East UI draws Font Awesome's solid set only (#1263): the one prefix an icon
// takes, and the build-time refusal of another, which e3-ui's builders share.
export { SOLID_PREFIX, refuseNonSolid, type SolidIconPrefix } from "./display/icon/solid.js";
export { Card } from "./container/index.js";
export { DataList, Deck, ValueTree, Matrix, Pagination, Table, TreeView, Library, Map, Blend } from "./collections/index.js";
// The chart layer builders' TS faces and the spec vocabulary a composite
// consumes Chart layers through — e3-ui's Plan reads them as data (#1177).
export { Chart, type AxisOptions, type ChartLayer, type MarkStyle, type RefLineOptions, type RefBandOptions, type RefDotOptions } from "./charts/chart/index.js";
// A layer's curve — what a Plan chart row's layer keeps of its styling (#1753) — and a number scale's domain.
export { ChartXType, ChartDomainType, ChartTickValuesType, ChartCurveType, type ChartCurveLiteral, NumberDomainType, numberDomainOf, type NumberDomainInput } from "./charts/spec/index.js";
// Whether a domain draws (east-workspace#1726): the renderers' reading of one, and the factories' check of literal bounds.
export { drawsDomain } from "./charts/spec/number-domain.js";
export { MatrixFillType, type MatrixFillLiteral } from "./collections/matrix/types.js";
// A Tag's palette and variant — the look e3-ui's Flowchart gives each of a details row's tags (#1507).
export { ColorSchemeType, StyleVariantType, type ColorSchemeLiteral, type StyleVariantLiteral } from "./style/scheme.js";
export { ColorTokenType, ColorShadeType, COLOR_HUES, COLOR_SHADES, type ColorHueLiteral, type ColorShadeLiteral } from "./style/color.js";
export { ValueFormatType } from "./contracts/format.js";
export { Sparkline } from "./charts/index.js";
export { Accordion, Carousel, Collapsible, Disclosure, OptionList, SegmentGroup, Story, Tabs } from "./disclosure/index.js";
export { Tooltip, Menu, Dialog, dialog_open, Drawer, drawer_open, Popover, HoverCard, ActionBar, ToggleTip, CommandPalette } from "./overlays/index.js";
export { Hotkey, HotkeyType } from "./platform/hotkey/index.js";
export { Reactive } from "./reactive/index.js";
export { Match, type MatchCases, type MatchInput } from "./reactive/match.js";

// Component / extension / platform
export { UIComponentType } from "./component.js";
export {
    EastUI,
    component,
    type UIComponentDef,
    type UIComponentOptions,
} from "./extension.js";
export { State, StateBindPrimitives, SliceApplyImpl, sliceDimensions, sliceFields, sliceFieldText, sliceMatches, slicePredicateMatches, sliceBreakdown, sliceSeries, sliceGroupKey, readSliceGroupKey, type SliceGroupKeyValues, cohortGroupOf, SLICE_SERIES_PALETTE, Clipboard, Download, Share } from "./platform/index.js";
export { localSliceHandle, SliceConfigType, sliceConfigTypeFor, SliceChromeType, SliceStateType, SliceBindType, SliceBindPrimitives } from "./platform/slice/index.js";
// A row field's kind by its East type, and a field's display-format shorthand: what a Studio source declares its
// fields with, read from the tables a slice's config reads (#1669).
export { sliceFieldKind, toValueFormat, type SliceFieldFormat } from "./platform/slice/index.js";
export { SliceAffordanceType, type SliceAffordanceLiteral } from "./contracts/slice-affordances.js";
// Row-source contract (#567) — the contract's types, and the resolution every
// collection shares; and what an indexed binding's unfiltered view adds to its id (#1596).
export {
    Paged, PagedSourceType, PinnedSourceType, LiveSourceType, RowSourceType, type PagedSource, type PinnedSource, type LiveSource, type RowSource,
    CarriedEntryType, CarriedWindowType, CarriedRowSourceType, type CarriedRowSource,
    resolveRowSource, buildRowSource, buildCarriedRowSource, buildPagedWindow, type ResolvedRowSource, INDEXED_ROWS_SUFFIX,
} from "./contracts/source.js";
export * from "./platform/slice/record-types.js";
export * from "./platform/slice/record-chrome.js";
export { RecordSliceRailComponent } from "./slice/record/index.js";
export * from "./platform/slice/record-plan.js";
export * from "./platform/slice/record-area.js";
export * from "./platform/slice/record-series.js";
export * from "./platform/slice/record-interval.js";
export * from "./platform/slice/record-on.js";
export * from "./platform/slice/record.js";
export * from "./platform/slice/record-sources.js";
export * from "./runtime/record-slice-source.js";
export * from "./runtime/record-slice.js";
export { IndexedEntryType, IndexedSourceType, type IndexedSource } from "./contracts/indexed-source.js";
export { PickStateType, PickItemType, PickBindType, PickPanelType, pickActive, createPickBind, pickItems } from "./contracts/pick.js";
export { Pick } from "./pick/index.js";
export {
    Slice,
    SliceSummaryType, SliceRangePickerType, SliceFilterType,
    SliceLegendType, SliceBreakdownPickerType,
    SliceSearchType, SliceSearchMatchType,
} from "./slice/index.js";

// JSX combinators (custom-tag authoring) — also surfaced here for internal use.
export { optionsTag, content, leaf, container, hasKeys } from "./runtime/combinators.js";
export type { JsxTag, ContainerProps, ContentProps, ValueProps, OptionsProps } from "./runtime/combinators.js";

// Standalone style/data types (renderers reference these directly).
export * from "./layout/box/types.js";
export * from "./layout/stack/types.js";
export * from "./shared/plot-gutter.js";
// The mapper reification e3-ui's factories share with these (the Flowchart's
// table mappers, #1243, and the Schematic's, #1384).
export { reifyAccessor, mapRows } from "./shared/reify.js";
export { resolveTag } from "./shared/resolve-tag.js";
export * from "./layout/grid/types.js";
export * from "./layout/separator/types.js";
export * from "./layout/splitter/types.js";
export * from "./buttons/button/types.js";
export * from "./forms/input/types.js";
export * from "./forms/checkbox/types.js";
export * from "./forms/switch/types.js";
export * from "./forms/select/types.js";
export * from "./forms/slider/types.js";
export * from "./forms/field/types.js";
export * from "./forms/file-upload/types.js";
export * from "./forms/textarea/types.js";
export * from "./forms/tags-input/types.js";
export * from "./feedback/banner/status-type.js";
export * from "./feedback/banner/types.js";
export * from "./feedback/progress/types.js";
export * from "./display/avatar/types.js";
export * from "./display/image/types.js";
export * from "./display/badge/types.js";
export * from "./display/stat/types.js";
export * from "./display/tag/types.js";
export * from "./display/trace/types.js";
export * from "./container/card/types.js";
export * from "./collections/data-list/types.js";
export * from "./collections/value-tree/flatten.js";
export * from "./collections/value-tree/key-search.js";
export { dictKeyLabel, formatKeyLabel, isComplexKeyType, type FormatKeyLabelOptions } from "./collections/value-tree/materialize.js";
export * from "./collections/table/types.js";
// The row type a collection's `data` holds — e3-ui's Sheet types its tag with it (#1179).
export type { DataRowType } from "./collections/table/index.js";
export * from "./collections/tree-view/types.js";
export * from "./format/types.js";
export * from "./charts/sparkline/types.js";
export * from "./disclosure/accordion/types.js";
export * from "./disclosure/carousel/types.js";
export * from "./disclosure/story/types.js";
export * from "./overlays/tooltip/types.js";
export * from "./overlays/menu/types.js";

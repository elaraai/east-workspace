/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Cross-cutting contract types — the semantic-layer subset of `style.ts`
 * plus the `StateValueType` seven-state vocabulary.
 *
 * @remarks
 * Downstream components that encode §0 contracts (states, paired-icon status,
 * density cascade, hover intent, focus ring, elevation) import from here so
 * the dependency graph is explicit. The full `Style` namespace (with raw
 * layout tokens) remains the public surface; `contracts/` is an internal
 * sibling used by component IR factories and renderer helpers.
 *
 * @packageDocumentation
 */

export {
    StatusTokenType, type StatusTokenLiteral,
    HoverIntentType, type HoverIntentLiteral,
    DensityType, type DensityLiteral,
    VerbosityType, type VerbosityLiteral,
    ElevationType, type ElevationLiteral,
    FocusStyleType, type FocusStyleLiteral,
    TextStyleType, type TextStyleLiteral,
    MotionDurationType, type MotionDurationLiteral,
    MotionEasingType, type MotionEasingLiteral,
    TransitionType, type TransitionLiteral,
} from "../style.js";

export {
    StateValueType, type StateValueLiteral, StateValue,
    EventFlavourType, EventStateType, type EventStateLiteral,
    PlannerFlavourType, PlannerStateType,
} from "./states.js";

export {
    TimeResolutionType, type TimeResolutionLiteral,
    TimeStepType,
} from "./time.js";

export {
    SliceAffordanceType, type SliceAffordanceLiteral, SliceAffordance,
} from "./slice-affordances.js";

export {
    ValueFormatType,
} from "./format.js";

export {
    LibraryRefType,
    CellRefType,
    DragSinkType, type DragSinkLiteral,
    DragEdgeType, type DragEdgeLiteral,
    DragEventType,
    CanDropFnType,
} from "./drag.js";

export {
    ApprovalStateType, type ApprovalStateLiteral,
    RowRefType,
    reviewType, type ReviewStructType,
    RowReviewType,
    type ReviewConfig,
    buildReview,
    deriveApproval,
} from "./review.js";

export {
    EditingPositionType, EditingPlacementType, EditingFieldIssueType, EditingReadinessType,
    EditingIssueType, EditingBatchReadinessType, EditingOriginType, EditingNotSavedType, EditingApplyResultType,
    EditingDraftFieldType, type EditingDraftOf, EditingDraftTypeFor,
    type EditingChildrenField, type EditingChildOf, type EditingDraftGroupOf, EditingDraftGroupTypeFor,
    EditingEntryTypeFor, type EditingDraftEntryOf, EditingDraftEntryTypeFor,
    type EditingCollectionOf, EditingBaseTypeFor, EditingChangeTypeFor, EditingChangeSetTypeFor,
    EditingAppliedTypeFor, EditingPatchEventTypeFor, EditingDraftChangeTypeFor,
    applyEditing,
    EditingWireApplyType, EditingToDraftResultTypeFor, EditingWireToDraftType, buildWireApply, buildWireToDraft, buildWireObserver,
    EditingSessionFields, EditingType,
    EditingRequestStore, buildInlineApply,
    Editing, type EditingNamespace,
} from "./editing.js";

export {
    FieldOptionType, FieldEditorType, FieldSpecType, type FieldSpecValue, type FieldEditorValue,
    FIELD_HINT, type FieldHintOptions, type FieldHintOf, type FieldHint, type FieldHints,
    type TextFieldHint, type DateFieldHint, type NumberFieldHint, type SelectFieldHint, type TagsFieldHint,
    type ChecklistFieldHint, type ReferenceFieldHint, type ReadonlyFieldHint, type HiddenFieldHint,
    fieldText, fieldDate, fieldNumber, fieldSelect, fieldTags, fieldChecklist, fieldReference, fieldReadonly, fieldHidden,
    fieldSpecs, spellOut,
    Fields, type FieldsNamespace,
} from "./fields.js";

export {
    PickStateType, PickItemType, PickStateHandleType,
    PickBindType, PickPanelType, PickHandleType, type PickHandle,
    type PickOptions,
    createPickState, createPickBind, pickActive, pickVisible, pickItems,
} from "./pick.js";

export {
    SeekRangeType, SeekQueryType,
    PagedSourceType, type PagedSource,
    PinnedSourceType, type PinnedSource,
    LiveSourceType, type LiveSource,
    RowSourceType, type RowSource,
    type PagedSourceLike, type RowSourceInput, type ResolvedRowSource,
    resolveRowSource, buildRowSource,
    Paged,
} from "./source.js";

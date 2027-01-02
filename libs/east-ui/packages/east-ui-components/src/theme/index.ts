/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Canonical Elara Chakra v3 system.
 *
 * Consumers (east-ui-showcase, east-ui-patterns-showcase, future apps) wrap
 * their root in `<ChakraProvider value={system}>` and inherit:
 *  - tokens (raw colour scales + fonts + spacing + radii + shadows)
 *  - semantic tokens — the design system's colours, one each (`fg` … `fg.faint`,
 *    `bg.surface`/`bg.canvas`/`bg.subtle`, `border.subtle`/`border.strong`,
 *    `brandMark`/`brand.solid`/`brandPressed`/`brandTint`, `status.*`, the
 *    `fg.success` … text steps, `heat.1` … `heat.5`), and their aliases
 *  - text styles — the design system's (`h1` … `h6`, `body`, `lead`, `small`,
 *    `caption`, `eyebrow`, `mono`, `num`, `num-lg`, `absent`) and the older
 *    and IR names held to them (`display.*`, `body.*`, `mono.*`, …)
 *  - layer styles (`card`, `card.flat`, `card.elevated`, `surface.muted`, `pill`)
 *  - button + input recipe overrides (visual: solid|ink|outline|ghost · size: sm|md|lg)
 *  - global CSS (the design system's base element styles, focus-visible
 *    ring, prefers-reduced-motion)
 *
 * @example
 * ```tsx
 * import { ChakraProvider } from "@chakra-ui/react";
 * import { system } from "@elaraai/east-ui-components";
 *
 * <ChakraProvider value={system}>
 *     <App />
 * </ChakraProvider>
 * ```
 *
 * @packageDocumentation
 */

import { createSystem, defaultConfig, defineConfig, defineRecipe } from "@chakra-ui/react";

import { TOUCH_FONT_FLOOR } from "./field-chrome.js";

import { tokens } from "./tokens.js";
import { semanticTokens } from "./semantic-tokens.js";
import { textStyles } from "./text-styles.js";
import { layerStyles } from "./layer-styles.js";
import { globalCss } from "./global-css.js";
import { keyframes } from "./keyframes.js";
import { buttonRecipe } from "./recipes/button.js";
import { dropHintRecipe } from "./recipes/dropHint.js";
import { inputRecipe } from "./recipes/input.js";
import { badgeRecipe } from "./recipes/badge.js";
import { kbdRecipe } from "./recipes/kbd.js";
import { codeRecipe } from "./recipes/code.js";
import { linkRecipe } from "./recipes/link.js";
import { markRecipe } from "./recipes/mark.js";
import { headingRecipe } from "./recipes/heading.js";
import { noteRecipe } from "./recipes/note.js";
import { iconButtonRecipe } from "./recipes/icon-button.js";
import { separatorRecipe } from "./recipes/separator.js";
import { skeletonRecipe } from "./recipes/skeleton.js";
import { chipRecipe } from "./recipes/chip.js";
import { iconButtonMarkRecipe } from "./recipes/icon-button-mark.js";
import { ontologyMarkRecipe } from "./recipes/ontology-mark.js";

import { tagSlotRecipe } from "./slot-recipes/tag.js";
import { sourceTagSlotRecipe } from "./slot-recipes/sourceTag.js";
import { tabsSlotRecipe } from "./slot-recipes/tabs.js";
import { popoverSlotRecipe } from "./slot-recipes/popover.js";
import { tooltipSlotRecipe } from "./slot-recipes/tooltip.js";
import { menuSlotRecipe } from "./slot-recipes/menu.js";
import { librarySlotRecipe } from "./slot-recipes/library.js";
import { deckSlotRecipe } from "./slot-recipes/deck.js";
import { valueTreeSlotRecipe } from "./slot-recipes/valueTree.js";
import { timeNavigatorSlotRecipe } from "./slot-recipes/timeNavigator.js";
import { rosterBuilderSlotRecipe } from "./slot-recipes/rosterBuilder.js";
import { allocationBuilderSlotRecipe } from "./slot-recipes/allocationBuilder.js";
import { allocationInspectorSlotRecipe } from "./slot-recipes/allocationInspector.js";
import { calendarSlotRecipe } from "./slot-recipes/calendar.js";
import { schematicSlotRecipe } from "./slot-recipes/schematic.js";
import { flowchartSlotRecipe } from "./slot-recipes/flowchart.js";
import { mapSlotRecipe } from "./slot-recipes/map.js";
import { blendSlotRecipe } from "./slot-recipes/blend.js";
import { emptyStateSlotRecipe } from "./slot-recipes/emptyState.js";
import { statSlotRecipe } from "./slot-recipes/stat.js";
import { avatarSlotRecipe } from "./slot-recipes/avatar.js";
import { checkboxSlotRecipe } from "./slot-recipes/checkbox.js";
import { switchSlotRecipe } from "./slot-recipes/switch.js";
import { radioGroupSlotRecipe } from "./slot-recipes/radioGroup.js";
import { accordionSlotRecipe } from "./slot-recipes/accordion.js";
import { selectSlotRecipe } from "./slot-recipes/select.js";
import { iconButtonSlotRecipe } from "./slot-recipes/iconButton.js";
import { sliderSlotRecipe } from "./slot-recipes/slider.js";
import { segmentGroupSlotRecipe } from "./slot-recipes/segmentGroup.js";
import { navListSlotRecipe } from "./slot-recipes/navList.js";
import { drawerSlotRecipe } from "./slot-recipes/drawer.js";
import { hoverCardSlotRecipe } from "./slot-recipes/hoverCard.js";
import { progressSlotRecipe } from "./slot-recipes/progress.js";
import { toastSlotRecipe } from "./slot-recipes/toast.js";
import { breadcrumbSlotRecipe } from "./slot-recipes/breadcrumb.js";
import { fieldSlotRecipe } from "./slot-recipes/field.js";
import { comboboxSlotRecipe } from "./slot-recipes/combobox.js";
import { tagsInputSlotRecipe } from "./slot-recipes/tagsInput.js";
import { dateFieldSlotRecipe } from "./slot-recipes/dateField.js";
import { numberInputSlotRecipe } from "./slot-recipes/numberInput.js";
import { fileUploadSlotRecipe } from "./slot-recipes/fileUpload.js";
import { paginationSlotRecipe } from "./slot-recipes/pagination.js";
import { pageFootSlotRecipe } from "./slot-recipes/pageFoot.js";
import { paneFootSlotRecipe } from "./slot-recipes/paneFoot.js";
import { dataListSlotRecipe } from "./slot-recipes/dataList.js";
import { treeViewSlotRecipe } from "./slot-recipes/treeView.js";
import { tableSlotRecipe } from "./slot-recipes/table.js";
import { carouselSlotRecipe } from "./slot-recipes/carousel.js";
import { collapsibleSlotRecipe } from "./slot-recipes/collapsible.js";
import { expandableSlotRecipe } from "./slot-recipes/expandable.js";
import { dockSlotRecipe } from "./slot-recipes/dock.js";
import { iconBarSlotRecipe } from "./slot-recipes/iconBar.js";
import { cellFieldSlotRecipe } from "./slot-recipes/cellField.js";
import { pinnedBandSlotRecipe } from "./slot-recipes/pinnedBand.js";
import { wordsLineSlotRecipe } from "./slot-recipes/wordsLine.js";
import { snapGridSlotRecipe } from "./slot-recipes/snapGrid.js";
import { snapGridPhoneSlotRecipe } from "./slot-recipes/snapGridPhone.js";
import { studioPhoneSlotRecipe } from "./slot-recipes/studioPhone.js";
import { drawerStackRailSlotRecipe } from "./slot-recipes/drawerStack.js";
import { optionListSlotRecipe } from "./slot-recipes/optionList.js";
import { codeBlockSlotRecipe } from "./slot-recipes/codeBlock.js";
import { actionBarSlotRecipe } from "./slot-recipes/actionBar.js";
import { segmentedMeterSlotRecipe } from "./slot-recipes/segmentedMeter.js";
import { barStripSlotRecipe } from "./slot-recipes/barStrip.js";
import { stackedBarsSlotRecipe } from "./slot-recipes/stackedBars.js";
import { itemColorSlotRecipe } from "./slot-recipes/itemColor.js";
import { colorBySlotRecipe } from "./slot-recipes/colorBy.js";
import { colorSwatchesSlotRecipe } from "./slot-recipes/colorSwatches.js";
import { chartLegendSlotRecipe } from "./slot-recipes/chartLegend.js";
import { chartPieSlotRecipe } from "./slot-recipes/chartPie.js";
import { meterSlotRecipe } from "./slot-recipes/meter.js";
import { metricChipSlotRecipe } from "./slot-recipes/metricChip.js";
import { chipRailSlotRecipe } from "./slot-recipes/chipRail.js";
import { traceSlotRecipe } from "./slot-recipes/trace.js";
import { brushStripSlotRecipe } from "./slot-recipes/brushStrip.js";
import { segSlotRecipe } from "./slot-recipes/seg.js";
import { sliceFrameSlotRecipe } from "./slot-recipes/sliceFrame.js";
import { pickPanelSlotRecipe } from "./slot-recipes/pickPanel.js";
import { chooserSlotRecipe } from "./slot-recipes/chooser.js";
import { sliceEditSlotRecipe } from "./slot-recipes/sliceEdit.js";
import { clauseBuilderSlotRecipe } from "./slot-recipes/clauseBuilder.js";
import { facetTabsSlotRecipe } from "./slot-recipes/facetTabs.js";
import { editableChipSlotRecipe } from "./slot-recipes/editableChip.js";
import { planSlotRecipe } from "./slot-recipes/plan.js";
import { sheetSlotRecipe } from "./slot-recipes/sheet.js";
import { recordSlotRecipe } from "./slot-recipes/record.js";
import { gridSelectionSlotRecipe } from "./slot-recipes/gridSelection.js";
import { splitterSlotRecipe } from "./slot-recipes/splitter.js";
import { configuratorSlotRecipe } from "./slot-recipes/configurator.js";
import { matrixSlotRecipe } from "./slot-recipes/matrix.js";
import { showMoreSlotRecipe } from "./slot-recipes/showMore.js";
import { statusSlotRecipe } from "./slot-recipes/status.js";
import { eyebrowRowSlotRecipe } from "./slot-recipes/eyebrowRow.js";
import { commitBarSlotRecipe } from "./slot-recipes/commitBar.js";
import { editHistorySlotRecipe } from "./slot-recipes/editHistory.js";
import { editConflictsSlotRecipe } from "./slot-recipes/editConflicts.js";
import { bannerSlotRecipe } from "./slot-recipes/banner.js";
import { reviewChromeSlotRecipe } from "./slot-recipes/reviewChrome.js";
import { decisionQueueSlotRecipe } from "./slot-recipes/decisionQueue.js";
import { studioBuilderSlotRecipe } from "./slot-recipes/studioBuilder.js";
import { studioInspectorSlotRecipe } from "./slot-recipes/studioInspector.js";
import { sheetInspectorSlotRecipe } from "./slot-recipes/sheetInspector.js";
import { sheetActionSlotRecipe } from "./slot-recipes/sheetAction.js";
import { planInspectorSlotRecipe } from "./slot-recipes/planInspector.js";
import { flowchartInspectorSlotRecipe } from "./slot-recipes/flowchartInspector.js";
import { schematicInspectorSlotRecipe } from "./slot-recipes/schematicInspector.js";
import { studioPublishSlotRecipe } from "./slot-recipes/studioPublish.js";
import { studioFiltersSlotRecipe } from "./slot-recipes/studioFilters.js";
import { studioTextSlotRecipe } from "./slot-recipes/studioText.js";
import { studioVisualSlotRecipe } from "./slot-recipes/studioVisual.js";
import { queryBuilderSlotRecipe } from "./slot-recipes/queryBuilder.js";
import { queryResultsSlotRecipe } from "./slot-recipes/queryResults.js";
import { queryPhoneSlotRecipe } from "./slot-recipes/queryPhone.js";
import { queryLibrarySlotRecipe } from "./slot-recipes/queryLibrary.js";
import { libraryFrameSlotRecipe } from "./slot-recipes/libraryFrame.js";
import { jqEditorSlotRecipe } from "./slot-recipes/jqEditor.js";
import { stepperSlotRecipe } from "./slot-recipes/stepper.js";
import { fieldFormSlotRecipe } from "./slot-recipes/fieldForm.js";
import { toolbarSlotRecipe } from "./slot-recipes/toolbar.js";
import { toolbarPhoneSlotRecipe } from "./slot-recipes/toolbarPhone.js";
import { sliceFiltersViewSlotRecipe } from "./slot-recipes/sliceFiltersView.js";
import { keySearchPhoneSlotRecipe } from "./slot-recipes/keySearchPhone.js";
import { frameViewSlotRecipe } from "./slot-recipes/frameView.js";
import { builderFrameSlotRecipe } from "./slot-recipes/builderFrame.js";
import { builderFooterLineSlotRecipe, builderFooterSlotRecipe } from "./slot-recipes/builder-footer.js";
import { loadingSlotRecipe } from "./slot-recipes/loading.js";
import { queryAutocompleteSlotRecipe } from "./slot-recipes/queryAutocomplete.js";
import { logViewerSlotRecipe } from "./slot-recipes/logViewer.js";
import { nativeSelectSlotRecipe } from "./slot-recipes/nativeSelect.js";
import { alertSlotRecipe } from "./slot-recipes/alert.js";
import { optimiseSlotRecipe } from "./slot-recipes/optimise.js";

const config = defineConfig({
    globalCss,
    /* Adaptive conditions (#346) — pointer capability as first-class recipe
     * conditions. `_coarse` gates the touch hit-area inflation
     * (`style/hit-area.ts`) and touch-size bumps; `_hoverNone` gates
     * hover-parity fallbacks (always-visible affordances where desktop
     * reveals on hover). Mirrored in JS by `contracts/adaptive.ts`. */
    conditions: {
        coarse: "@media (pointer: coarse)",
        hoverNone: "@media (hover: none)",
    },
    theme: {
        tokens,
        semanticTokens,
        textStyles,
        layerStyles,
        keyframes,
        recipes: {
            button:     buttonRecipe,
            dropHint:   dropHintRecipe,
            input:      inputRecipe,
            badge:      badgeRecipe,
            kbd:        kbdRecipe,
            code:       codeRecipe,
            link:       linkRecipe,
            mark:       markRecipe,
            heading:    headingRecipe,
            note:       noteRecipe,
            iconButton: iconButtonRecipe,
            separator:  separatorRecipe,
            skeleton:   skeletonRecipe,
            chip:       chipRecipe,
            iconButtonMark: iconButtonMarkRecipe,
            ontologyMark: ontologyMarkRecipe,
            /* Touch floor (#348) merged onto Chakra's default textarea
             * recipe — sub-16px focused fields make iOS Safari zoom. */
            textarea:   defineRecipe({
                base: { _coarse: { fontSize: TOUCH_FONT_FLOOR, minHeight: "44px" } },
            }),
        },
        slotRecipes: {
            tag:             tagSlotRecipe,
            tabs:            tabsSlotRecipe,
            popover:         popoverSlotRecipe,
            tooltip:         tooltipSlotRecipe,
            menu:            menuSlotRecipe,
            library:         librarySlotRecipe,
            deck:            deckSlotRecipe,
            valueTree:       valueTreeSlotRecipe,
            calendar:        calendarSlotRecipe,
            rosterBuilder:   rosterBuilderSlotRecipe,
            allocationBuilder: allocationBuilderSlotRecipe,
            allocationInspector: allocationInspectorSlotRecipe,
            timeNavigator:   timeNavigatorSlotRecipe,
            schematic:       schematicSlotRecipe,
            flowchart:       flowchartSlotRecipe,
            map:             mapSlotRecipe,
            blend:           blendSlotRecipe,
            emptyState:      emptyStateSlotRecipe,
            stat:            statSlotRecipe,
            avatar:          avatarSlotRecipe,
            checkbox:        checkboxSlotRecipe,
            switch:          switchSlotRecipe,
            radioGroup:      radioGroupSlotRecipe,
            accordion:       accordionSlotRecipe,
            select:          selectSlotRecipe,
            iconButton:      iconButtonSlotRecipe,
            slider:          sliderSlotRecipe,
            segmentGroup:    segmentGroupSlotRecipe,
            navList:         navListSlotRecipe,
            drawer:          drawerSlotRecipe,
            hoverCard:       hoverCardSlotRecipe,
            progress:        progressSlotRecipe,
            toast:           toastSlotRecipe,
            breadcrumb:      breadcrumbSlotRecipe,
            field:           fieldSlotRecipe,
            combobox:        comboboxSlotRecipe,
            tagsInput:       tagsInputSlotRecipe,
            numberInput:     numberInputSlotRecipe,
            dateField:       dateFieldSlotRecipe,
            fileUpload:      fileUploadSlotRecipe,
            pagination:      paginationSlotRecipe,
            pageFoot:        pageFootSlotRecipe,
            paneFoot:        paneFootSlotRecipe,
            dataList:       dataListSlotRecipe,
            treeView:        treeViewSlotRecipe,
            table:           tableSlotRecipe,
            carousel:        carouselSlotRecipe,
            collapsible:     collapsibleSlotRecipe,
            expandable:      expandableSlotRecipe,
            dock:            dockSlotRecipe,
            iconBar:         iconBarSlotRecipe,
            cellField:       cellFieldSlotRecipe,
            pinnedBand:      pinnedBandSlotRecipe,
            wordsLine:       wordsLineSlotRecipe,
            snapGrid:        snapGridSlotRecipe,
            snapGridPhone:   snapGridPhoneSlotRecipe,
            studioPhone:     studioPhoneSlotRecipe,
            drawerStackRail: drawerStackRailSlotRecipe,
            optionList:      optionListSlotRecipe,
            codeBlock:       codeBlockSlotRecipe,
            actionBar:       actionBarSlotRecipe,
            segmentedMeter: segmentedMeterSlotRecipe,
            barStrip:        barStripSlotRecipe,
            stackedBars:     stackedBarsSlotRecipe,
            itemColor:       itemColorSlotRecipe,
            colorBy:         colorBySlotRecipe,
            colorSwatches:   colorSwatchesSlotRecipe,
            chartLegend:     chartLegendSlotRecipe,
            chartPie:        chartPieSlotRecipe,
            meter:           meterSlotRecipe,
            metricChip:      metricChipSlotRecipe,
            chipRail:        chipRailSlotRecipe,
            trace:           traceSlotRecipe,
            brushStrip:      brushStripSlotRecipe,
            seg:             segSlotRecipe,
            sliceFrame:      sliceFrameSlotRecipe,
            pickPanel:       pickPanelSlotRecipe,
            chooser:         chooserSlotRecipe,
            sliceEdit:       sliceEditSlotRecipe,
            clauseBuilder:   clauseBuilderSlotRecipe,
            facetTabs:       facetTabsSlotRecipe,
            editableChip:    editableChipSlotRecipe,
            splitter:        splitterSlotRecipe,
            configurator:    configuratorSlotRecipe,
            plan:            planSlotRecipe,
            sheet:           sheetSlotRecipe,
            record:          recordSlotRecipe,
            gridSelection:   gridSelectionSlotRecipe,
            matrix:          matrixSlotRecipe,
            showMore:        showMoreSlotRecipe,
            status:          statusSlotRecipe,
            eyebrowRow:      eyebrowRowSlotRecipe,
            commitBar:       commitBarSlotRecipe,
            editHistory:     editHistorySlotRecipe,
            editConflicts:   editConflictsSlotRecipe,
            banner:          bannerSlotRecipe,
            reviewChrome:    reviewChromeSlotRecipe,
            decisionQueue:   decisionQueueSlotRecipe,
            studioBuilder:   studioBuilderSlotRecipe,
            studioInspector: studioInspectorSlotRecipe,
            sheetInspector:  sheetInspectorSlotRecipe,
            sheetAction:     sheetActionSlotRecipe,
            planInspector:   planInspectorSlotRecipe,
            flowchartInspector: flowchartInspectorSlotRecipe,
            schematicInspector: schematicInspectorSlotRecipe,
            studioPublish:   studioPublishSlotRecipe,
            studioText:      studioTextSlotRecipe,
            studioFilters:   studioFiltersSlotRecipe,
            studioVisual:    studioVisualSlotRecipe,
            queryBuilder:    queryBuilderSlotRecipe,
            queryResults:    queryResultsSlotRecipe,
            queryPhone:      queryPhoneSlotRecipe,
            queryLibrary:    queryLibrarySlotRecipe,
            libraryFrame:    libraryFrameSlotRecipe,
            jqEditor:        jqEditorSlotRecipe,
            stepper:         stepperSlotRecipe,
            fieldForm:       fieldFormSlotRecipe,
            toolbar:         toolbarSlotRecipe,
            toolbarPhone:    toolbarPhoneSlotRecipe,
            sliceFiltersView: sliceFiltersViewSlotRecipe,
            keySearchPhone: keySearchPhoneSlotRecipe,
            frameView: frameViewSlotRecipe,
            builderFrame:    builderFrameSlotRecipe,
            builderFooter:   builderFooterSlotRecipe,
            builderFooterLine: builderFooterLineSlotRecipe,
            loading:         loadingSlotRecipe,
            sourceTag:       sourceTagSlotRecipe,
            queryAutocomplete: queryAutocompleteSlotRecipe,
            logViewer:       logViewerSlotRecipe,
            nativeSelect:    nativeSelectSlotRecipe,
            alert:           alertSlotRecipe,
            optimise:        optimiseSlotRecipe,
        },
    },
});

/**
 * The canonical Elara Chakra v3 system. Wrap your root in
 * `<ChakraProvider value={system}>` to consume.
 */
export const system = createSystem(defaultConfig, config);

/* Re-export the building blocks so apps can compose / extend them. */
export { tokens } from "./tokens.js";
export { semanticTokens } from "./semantic-tokens.js";
export { textStyles } from "./text-styles.js";
export { layerStyles } from "./layer-styles.js";
export { globalCss } from "./global-css.js";
export { buttonRecipe }  from "./recipes/button.js";
export { inputRecipe }   from "./recipes/input.js";
export { badgeRecipe }   from "./recipes/badge.js";
export { kbdRecipe }     from "./recipes/kbd.js";
export { codeRecipe }    from "./recipes/code.js";
export { linkRecipe }    from "./recipes/link.js";
export { markRecipe }    from "./recipes/mark.js";
export { headingRecipe } from "./recipes/heading.js";
export { noteRecipe }    from "./recipes/note.js";

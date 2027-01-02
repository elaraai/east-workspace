# Schematic renderer — architecture & invariants

Consolidated from the #57 P1–P11 comments, the #172 productionisation, and
the #176–#182/#189 feature era (#183 WS8). **Read before changing the
renderer** (`../index.tsx`, `view.tsx`) — every rule here shipped as (or
prevented) a real bug. The Schematic is e3's (#1384): its IR is e3-ui's
`src/schematic/`, and the renderer registers against its `Schematic` extension
as it loads. It draws the app's records (#1386): each kind's rows, read by
`../data.ts` and made what the canvas draws by `drawn.ts`. It renders in its
`BuilderFrame` wherever it is used (#1387): there is no canvas without the
frame, and no control on the canvas — its toolbar holds them. Every gesture
that writes is one step of one history over a session per record (#1388):
the canvas records what a gesture writes through the frame's editing, and
draws the stored rows with the drafts in place. The library's cards drop on it
(#1390): the canvas is the drop's one cell, and each drop is one step of the
same history. What is selected shows in the inspector (#1391): the canvas
reports the selection, a net's leg with it, and Enter or a double-click opens
it in Details. The rail's narrowing (#1392) draws what it leaves out as
context, never selected, and rings, frames and flies to its matches. Below
480px of main (#1394) it pans, pinches and selects: nothing drags on it, and
the inspector takes the gestures' place.

## Module map

| File | Role |
|---|---|
| `../index.tsx` | The frame over one shared state (`EastChakraSchematic`, #1387): the reader beside it — and the readers of what a kind read by area's window doesn't hold: its rows selected off it (`../selected-rows.ts`), which of its drafts its narrowing holds (`../drafts-narrowing.ts`) and its counts (`../area-counts.ts`) — the toolbar's items — the history item last while a record is edited — the canvas in main, the library as the start pane (#1389) over the sources its tabs follow (`FollowSources`), the footer and its loading line (#1398) — what is read, in a kind's noun: its rows, the area in view, the counts or the details of the rows drawn waiting on theirs, or a read that failed, with Retry — the banners over a followed source whose narrowing failed (Retry) and each record's session's (`SessionBanners`), a kind whose read failed said on the canvas instead (`SchematicCanvasFailure`), one reveal clock around the frame (`LoadingReveal`, waiting while the line loads or the inspected rows are read), and `BuilderFrame.loading` until the first read has settled, main `busy` while a read is in flight after it. It holds what the parts share — the editing, the drawing with its drafts in place, the tool held, the layers as their author and the viewer have them, what is selected, the zone in view, why the last gesture was refused, until the viewer's next action (the canvas's `onAction`, a Find pick) — drives the canvas's camera, steps, Find's pick and the Index's through its handle, and takes ⌘Z, ⇧⌘Z and ⌘Y anywhere in the frame but a field typed into. Its drops (`../use-drop.ts`, #1390) read that shared state as it stands: what a drop plans over, the selection a card's ⏎ drops on, the view's centre, and the item a drop adds or places, selected through the handle once the canvas draws it. Its inspector (#1391) is the end pane, given `inspector`: what is selected, its rows read in a component of their own beside the frame, and the drawing's issues, every unsaved change it leaves out checked beside it (`../drafted.ts`' `waitingDrafts`); its tab is kept per viewer, and Enter or a double-click on the canvas opens it on Details. Its narrowing (#1392): each kind's source followed (`FollowSources`) while the narrowing dims or looks at its matches, what it does worked out (`../narrowing.ts`), and every list and count given the drawing it leaves in. Each kind read through its source has its hidden pick, read in a component of its own (`HideSources`, the shared hidden pick, `../../shared/schedule/hidden-pick.tsx`), and the frame's one pick of a row the rail's filters leave out — Find's, and Go to issue's — clears the choices that do, flies to the row and selects it through the handle once the narrowing they leave draws it as itself (`useHiddenPick`, invariant 7b). Its narrow layout (#1394): main measured by the canvas's element (`useContainerBelow`, `NARROW_WIDTH`) — below 480px no Move or Connect offered, no card dragged, no drop target or cell, the canvas told `narrow`, and the Backlog's card picked what Details shows, an item with no position. |
| `../inspect.ts`, `../inspector.tsx`, `../inspector-rows.ts` | Pure: what Details shows (`inspectedOf`: the drawing, an entity, a net's leg, several; and the frame's item with no position, `SchematicUnplaced`, #1394), what an item is joined to (`joinsOf`), and each entity's one name (`entityNames`: an item's or a zone's label, a link's ends, a net's label else its ends, three a side and how many more — never a key the Schematic minted), which the head and the collapsed rail, what an item is joined to, a drop's words, an issue's row and a session's banners all say; the end pane (`schematicInspectorPane`): Details — through the shared `FieldForm` and inspector head, a kind's form or its own `inspector`, its details' beside it, an item's position, a link's ends as Choosers, a net's sides as tags, and below 480px of main an item's Connect to… and an item with no position's Place (#1394) — and Issues, each edit one step of the history: a field through its record's `set`, an own Details' row whole, a position, ends or sides through the kind's `write`, Connect to… a link as `connectStep` writes it, Place as the card's ⏎, Delete as Del — the ends, the sides and Connect to… held to the host's veto (`connectVeto`); and the inspected entity's stored rows, read in a component of their own (`SchematicInspectedReader`), its own and its details', by its key; a row it has not read yet drawn as its form's placeholders, no input among them (`Form`'s `pending`, #1398); a selected row of a kind read by area off its window shown by its key, read through the kind's source and read only where the kind has no `entries` (`../selected-rows.ts`). Details keeps the keyboard (`../../shared/focus-home.ts`): a control whose view goes with it — Delete, Unplace — leaves the focus on the heading of the view drawn in its place, never the page's body. Issues says, above its list, which kinds read by area it checks only as the view reaches their rows (`inspectorUnchecked`, ruled 27 Oct 2026); an issue of an unsaved change the drawing leaves out says, on a line of its own, which of the rail's choices hide it, asked through its kind's hidden pick (the frame's `picks`), and Go to issue — the frame's hidden pick — clears them, then looks where its draft stands and selects it through the handle once the narrowing they leave draws it as itself (invariant 7b). |
| `../issues.ts` | Pure: the drawing's issues (SC16) — an item outside the drawing, a shape past its box, a colour naming no theme colour, a link or a net naming an item no kind holds — and its sessions': the app's check refusing a drafted row, and a Save refused or in conflict. It checks what the drawing holds — a kind read by area's window and the drafts drawn — and every unsaved change the drawing leaves out, as its draft has it (`../drafted.ts`' `waitingDrafts`, handed beside the drawing): never a stored row no read holds (ruled 27 Oct 2026, "Checked in view, said so"). |
| `../record-keys.ts` | Pure: each record's key in the history — a kind's slot, or its details' (`detailsKey`, `recordSlot`). |
| `../narrowing.ts` | Pure: what the rail's narrowing does to the drawing (#1392) — the matches, each a row its kind's source's shown keys hold; under `dim` the context, a link touching it and a net all of whose members on a side are it among it; what it takes out of every list and of the selection, a link or a net whose ends it hides among it; the drawing the lists show; and the look `narrowed` gives. |
| `../editing.ts` | The editing (#1388): one history over a session per record the Schematic writes — each kind bound with its patch door, and each one's details so bound — through the shared Schedule editing (`useScheduleEditing`), each kind a record written a whole row at a time; a gesture's edits recorded as one step through its kinds' own `write` and `create` (an existing row rewritten from the row as its session finds it); a new row's key minted (`mintKey`); each draft decoded once; and, while what the canvas draws is retained (#1398, CL8), no record taking an edit — every route asks `available`, and `record` records nothing — the history live. |
| `../edits.ts` | Pure: what each gesture writes (#1388) — a Move's rigid, clamped delta; Connect's link and its Shift session's net, which absorbs the links it grew from; a Retarget's end; an Extend's destination; a Delete's rows, every link and net leg naming a deleted item among them, refused where a read-only one names one; and the refusals of an end no kind's field holds. A drop's too (#1390): a new item from a template's values at a point, a link or a net given a template's values over the row as its session finds it — its ends, sides and key kept — and an author's field writes through the kind's `set`. The host's veto as every route that connects asks it (`connectVeto`: its verdicts kept, a throw allowing), of every pair a gesture newly joins under the kind it writes (`vetoOfPairs`): a link's one, a Shift session's net's every pair — the runs it gathers among them (`connectCandidate`'s `pairs`) — and the pairs a change of a net's sides newly joins, an open net's new member's, an Extend's and the inspector's (`joinedPairs`, `extendPairs`, #1394). |
| `../drafted.ts` | Pure: the drawing with the drafts in place (#1388) — a drafted row the read holds drawn as drafted, or nowhere when deleted or unplaced; a new row drawn though no read holds it; a drafted row a narrowing hides waiting in its session — a kind read by area's off its window as `../drafts-narrowing.ts` answers it. And what waits, made as its kind draws it for Issues alone, never the canvas (`waitingDrafts`, `withWaiting`), and where each stands, for Go to issue's look (`waitingPoint`, ruled 27 Oct 2026). |
| `../drafts-narrowing.ts` | Which drafted rows of a kind read by area its narrowing holds (`SchematicDraftsReader`, in a component of its own, #1393): each drafted row a gesture did not create, told by the row its session began from (`DraftedRow.began`), asked of the kind's source's narrowing in one `within` a kind and kept at its revision and narrowing — hidden, one it leaves out waits in its session, drawn nowhere (`../drafted.ts`); dimmed, it draws as context, one it holds a match (`../narrowing.ts`) — a new narrowing's answers in flight leaving the last standing in, the frame busy and retained (`busy`, CL8). |
| `../selected-rows.ts` | The selected rows of the kinds read by area off their windows (`SchematicSelectedReader`, in a component of its own, #1393): a selected row the window leaves kept as the window held it, read again by its key — every such row of a kind in one request — only once the revision moves, and asked of its narrowing in one `within` once off the window; what stands is the canvas's `standing` (invariant 7c) and the row Details shows. |
| `../area-counts.ts` | What the drawing's Details counts of each kind read by area (`SchematicAreaCountsReader`, in a component of its own, #1393): its stored rows its narrowing holds that have a position, by its source's indexes — `countWhere` less its area index's unplaced clause — no row read; a choice no area index leads leaving it not counted (`filters`); its drafts laid over it by `../counts.ts`' `draftedAreaCounts`. |
| `../toolbar.tsx` | The toolbar's items (`useSchematicToolbarItems`): the rail, the tools, the zoom and Fit, Find and the steps, on one fold ladder ending in the View bundle. Colour by's item (#2172) comes straight after the rail, where the app lists colourings. |
| `../tools.ts` | The tool held and the link kind Connect draws, the viewer's, in the UI store under `schematicKeys(id).tools`; the tools the Schematic offers. |
| `../find.ts` | Find's source for the shared key search (#1404), on every builder's one Search Records engine (`../../shared/schedule/search-records.ts`, which seeks, lists and picks): every item kind's record sought by key, never what the drawing holds — a kind read through its source in its record's own order through e3, one read whole in its rows, the kinds' matches one list, which of a list's rows the rail's filters leave out asked of e3 through each kind's hidden pick, and a pick the latest alone, all the engine's. Here: what a found row reads as (`foundOf`), each match's mark (`foundMark`: no position, then a hidden layer) and line (`foundLine`), which ends with the rail's choices that leave it out (the shared hidden pick's `hiddenLine`) — hidden by them, or, under a dimmed narrowing, which draws it as context, dimmed by them (`dim`, the frame's `look.dim`; the message table's `dimmedBy`, `dimmedByFilters`) — the lines listed again as the layers hidden move and as the narrowing dims or hides. |
| `../counts.ts`, `../footer.tsx` | What the drawing's Details counts with nothing selected — a kind read by area by its source's count, its drafts laid over it (`draftedAreaCounts`), and what no read can count named on a line of its own, never a number — and the records whose commits say when each was last saved (pure); and the footer on the shared rail, holding only what is live (ruled 23 Oct 2026): each kind drawn as its density — how many rows it shades in the viewport (`../area.ts`' `densityInView`), and that zooming in draws them, the side of its cells named on it (`data-density-cell`) — why the last gesture was refused (until the viewer's next action: a press on the canvas, a move of its camera or a Find pick, never a resize alone), each Save's notice, and where Find's last pick landed on an item the canvas doesn't show as itself — why: its layer hidden, or no position, the filters hiding it cleared by the pick (#1404) — while that pick stands: the search cleared, or a new query asked in its place (`../find.ts`' `onCleared`), it goes, and a query asked again keeps it. |
| `../library.tsx` | The library pane (#1389): the start pane's tabs `library` lists, each with its count — Templates and the Backlog as Libraries, each card keyed by its entity's id, the templates following their records' sources (`sourcesTab`), the Index and the Layers, and an author's tabs (`sourceTab`); its sources read through `FollowSources` in `../index.tsx`. |
| `../backlog.ts` | Pure: the Backlog's rows — every item kind's rows with no position, the drafts in place, a drafted row the read does not hold waiting in its session; a kind read by area's drafted rows with no position listed wherever its window is, each told by the row its session began from (`DraftedRow.began`): one whose stored row had a position while its narrowing holds that row (`../drafts-narrowing.ts`), one whose stored row had none its page's, its draft in place. |
| `../index-tree.ts`, `../index-tab.tsx` | Pure: the Index's rows — the zones nested by containment (`buildNavTree`), each counting its items, the search keeping items under their zones, each row's place among its siblings; a kind read by area's rows the tab reads laid under the drafts as the canvas draws them — a moved row under the zone it now stands in, a made one in its zone, one deleted or unplaced nowhere, the search finding a drafted row as it finds a kind read whole's (`indexSearchHolds`) — the open zone's section, its row heading the rows listed under it (`indexSections`, #1570), and the zone the viewport is in (`zoneInView`, a score with hysteresis); and the tab: one focusable tree around the shared virtual rows, pointing at its active row, following the zone in view the camera tells as it rests — opened only once what it lists of a kind read by area is read (`../index-area.ts`: an open zone's rows by its box, their details by its cells), the tree as it was meanwhile, busy, so it never opens empty; brought to the tree's top in the commit that opens it, its row stuck there while its items scroll under it, every row anchoring the list; the zone the view opened closed at Fit (#1570). |
| `../layers-view.ts`, `../layers-tab.tsx` | The viewer's layer choices — shown, locked, isolated — an East value in the UI store under `schematicKeys(id).layers`, and what they do (pure: `layersInForce`, the toggles, Show all); and the Layers tab drawing them. |
| `../drop.ts`, `../use-drop.ts` | Pure: what a library card does where it lands (#1390) — the cards each tab drops (`dropHostOf`: an item template adds an item, a link or net template retypes one of its kind, a backlog row is placed, an author's card sets its `Schematic.patch`'s fields), where a drag rests (`SchematicDropAt`: a point at the screen's resolution, or an entity), the plan over the Schematic as it stands (`planDrop`, `planEnter`, each refusal's words: outside the drawing — a card's ⏎ and Details' Place, whose view's centre no pointer moves, saying what brings the drawing there (#1394) — no entity of the card's kind, a kind read only or busy), the edits it records and the item it selects, its caption, its name for a screen reader, its step's label and its mark; and the drop target, the canvas its one cell, taking every dropping tab's cards — each drop, and each card's ⏎, one step of the history. |
| `../messages.ts` | The Schematic's words. |
| `../data.ts` | The reads, in a component of their own (`SchematicDataReader`): each kind's rows through its `rows` — its record read whole, or its narrowing read complete through its source, or its window read by area (`../area.ts`): its rows while the view holds no more than a window draws, by its cells' counts (`cellsInView`) and past them its density's (`densityInView`), else its density, a window drawn so holding only at its zoom (`windowHolds`, D49) — and the details read whole beside them, or beside a kind read by area by the runs of its window's cells, at every zoom, so a dot draws its item's status (D45), each kind on its own: one whose read fails keeps what was drawn of it and says why. An entity whose roles read again as they were keeps what was drawn of it; while a read is in flight the canvas keeps the last complete drawing. It reads the stored rows alone, and says which each read holds (`held`), which the drafts are drawn over. A kind read by area's rows are made by its `rowsOf` each once, and a budget's worth a read, the rest a task later (`../made-rows.ts`, #1393); a kind whose read is in flight, or whose rows are still being made, keeps what was drawn of it; and the frame is handed what was read in a task of its own. What it hands the frame says what is read (#1398): what each read in flight is for (`SchematicReading`: the rows, the area in view, the counts or the details, and how many drawn rows wait on theirs), the area of the view a kind read by area has not drawn (`unread`: its window less the reach its drawing holds, `../area.ts`' `unreadArea`) and what a failed read could not read (`failedAreas`). Once the drawing has settled once, rows that land draw before their details, a row drawn before keeping the details it had and a new one carrying the card roles its details give (`pending`); and while what it hands the frame of a kind was read under a narrowing its source no longer holds, it says so (`filtering`, CL8) — never of a kind whose read of the new one failed. Under `fit`, it reads the box each kind read by area's narrowing's rows stand in from its area index's counts (`../area.ts`' `fitBox`, invariant 22), each box naming the narrowing it was read under. |
| `card.tsx` | An item's card (`SchematicCard`, #1393): a memoised component of its own, told how it stands in values — selected, locked, its layer's opacity, the narrowing's context, a match's emphasis, a Connect's refused end, a drop's target — so a frame the camera moves renders no card whose standing holds; its icon, label, source's tag where a load wrote its row and the card has room for it (`taggedCards`, invariant 26a) and status's dot, second line, bar and figure, and while its details are read a placeholder in each role's place (#1398). While Colour by is on it wears its item's look (#2172, invariant 35). |
| `view.tsx` | The canvas (`SchematicCanvas`): its props, its handle and its DOM/JSX, composing the parts below — each part's state made before the commit-phase snapshot (`use-paint.ts`) and its behaviour after it (invariant 1) — over what they share: the working set, a hidden layer's items left out and a Move's preview applied upstream of it (invariant 4), the culling, the tiers, and the links' lanes and R-tree a hover, a tap and a drop search (#1403); the narrowing's look (#1392) — its context, which selects by no path, and its matches' emphasis, frame and fit; the loading's (#1398) — the wash over the area unread (`data-schematic-unread`), a layer under the grid, the paint and the cards that follows the camera's variables (`boxCss`), the reveal clock heard through `RevealTell` for the painter, and a failed read's box (`LoadingFailedBox`) at the top-left of the area it could not read in view; the link lit under the pointer (`data-lit-link`) and a selected link's handles (`data-link-handles`, none below 480px of main, #1394); the zoom box and the marquee, the minimap and the scale bar; what is selected off the drawing and still stands (`standing`, invariant 7c); every move of its camera told to the frame while a refusal's words show (`onAction`, invariant 8); and, while what it draws stands in for a new narrowing, kept (`data-schematic-stale`) and retained (`aria-disabled`, invariant 30a). |
| `use-camera.ts` | The camera (#57, #1393): its live ref, a throttled snapshot of it for what the render derives, the canvas's size and its pixel ratio, Fit's camera — home — and the zoom's limit (`useCamera`, made before the snapshot); and what moves it (`useCameraMoves`, made after it): one coalesced frame (`requestRender`), a press's draw of a frame still waiting (`drawPending`), the mode machine's transitions, the fly (`flyTo`, invariants 8, 25), a zoom about a point — the toolbar's about the middle, the wheel's about the cursor — Fit, the minimap's jump, the fly to the narrowing's matches, keyed on the narrowing itself (invariant 22), and what the camera tells as it moves: as it comes to rest, never during a fly, the zone in view, for the Index (#1570), and where the viewport rests, for the reader; where the zoom stands, for the toolbar (invariant 24); and each transition of its mode but a gesture's or a fly's end, for the frame (`onAction`, invariant 8), the words a refused edit says at its card going with it (`clearRefusedEdit`, east-workspace#2079). The box a fly to a point or an item frames (`pointFrame`, `itemFrame`). |
| `use-gestures.ts` | The gestures (#57, #153, #159, #176, #179, #189, #353): their state (`useGestureState`, made before the snapshot) — the kinds as the edits read them, the tool in force, a Move's preview (`dragMoves`), Connect's draft and its flash, the box in flight and the marquee's preview, the link lit — and their handlers (`useGestures`, made after it): the pointer's over the camera's mode machine — a pan, a pinch, the zoom box and the marquee, Move, Connect and its Shift session, Retarget and Extend, each held to the veto (invariant 6) — the taps (`tapAt`) and the hit-tests a tap, a hover and a drop share (`itemKeyAt`, `zoneKeyAt`, `linkKeyAt`, invariant 9), Del, Enter and the arrows, and the keys the frame and the page hear for the canvas while the pointer is over it (`keyIsCanvas`, `hoverKey`, invariant 16; Space only from the canvas, the page or an element that acts on none, `keepsSpace`), each it acts on going no further (#1398). Which pointer a gesture is, the fingers held and each way a gesture ends are not the hook's: the canvas is a surface of the shared pointer core (`useSurfaceGestures`), and the hook says what its gestures do — a press, its drag, its release, and what letting go puts back in one place (`drop`): invariants 33 and 34. |
| east-ui-components' `src/pointer/` | The shared pointer core every part's own pointers go through (that package's CLAUDE.md › A part's own pointers). Pure: one gesture in flight and whose it is (`gestures.ts`, `makeGestures`) — a press, its pointer's drags, and one end, released or let go of — and the fingers a surface holds with the pinch between two of them (`touches.ts`, `makeTouches`): what one, two and three begin; each way a finger ends — lifted, taken back, lost — and the two ways one whose end is never heard is let go of, the page's next first finger landing and the window losing the page; and a pinch's step (`PinchStep`, `pinchMoves`): how much further apart the two held longest stand and where the point midway between them stood and stands, worked out from their points alone at each move. And the handlers a surface's element carries over them (`surface.ts`, `useSurfaceGestures`): every pointer it takes captured, the window heard only while it holds one, a surface inside another keeping its own (`contained`, the minimap). No canvas in any of it (invariants 33, 34). |
| `use-canvas-selection.ts` | The selection (#172, #177, #1391, #1401): the items and their anchor, the zones, and the link or the net with a net's leg, each through its funnel, and the one report to the host and the frame (`useCanvasSelection`, made before the snapshot, invariant 7), every author callback through `dispatchEast` (invariant 6); and what keeps it to the drawing — the hygiene effects (invariants 7a, 7b), a row standing off its window kept (invariant 7c) and what a drop, Find's pick or Go to issue asks to select, once it draws, of any sort (invariants 7b, 19) — and the steps (`itemOrder`, `flyToItem`, `stepSelection`, invariant 8) (`useSelectionSteps`, made after it). |
| `use-canvas-drop.ts` | The drop's cell (#1390): whether a library card is dragged and the mark of where its drop lands (`useCanvasDropMark`, made before the snapshot), and the cell — where a drag rests, a point or the entity of the card's kind under it, as a tap finds it (invariants 17, 18) — registered on the shared drag layer (`useCanvasDrop`, made after it). |
| `use-paint.ts` | The paint path (#57, #172, #1387): the commit-phase snapshot (`CanvasSnapshot`, `renderSnapRef`), written with the selection's report's context by ONE dep-less layout effect, the palette and each entity's colour read from the theme bridge's probe in it (invariant 1); the apply (`applyCamera`) — the live camera's custom properties on the card layer, the wash and the grid, then the painter behind the paint's identity short-circuit (`lastPaintRef`, invariant 2); the minimap's paint, from the same snapshot (#1393); the reveal clock heard through `RevealTell` into `placeholdersRef` (invariant 30); and a pulse's loop (invariant 22). Made after every part's state, and before every part's behaviour. While Colour by is on the snapshot carries each item's colour (`item-paints.ts`), and the legend's entry is read as it paints, its moves painted with no render (invariant 35). |
| `card-layer.tsx` | The card layer (`SchematicCardLayer`, #1387, #1393, #1403): the cards (`card.tsx`) of the items in view drawn as cards — each told how it stands, a card's `data-context` among it (#1392) — and a refused connection's caption under the item it would end at (invariant 6); the live camera's custom properties the apply writes on it, and the widest card, which the recipe reads; and each card's size as the page lays it out, heard by a ResizeObserver and written into one map in place — a card it stops observing, drawn as a pin or a dot now or out of view, leaving it — for a link's end to meet (invariant 9), the paint told through `applyCardSizes` (invariant 2). It hands each card its item's look by Colour by, one object for every item that shares it; one drained as context has none. |
| `drawn.ts` | Pure: what the canvas draws — an item, a zone, a link and a net from its kind's roles, typed from their East types. An entity's id is its reference printed (`entityId`); an item with no position draws nothing; an item drawn before its details carries the card roles they give (`pending`), and its status is unread while they are (`statusUnread`, #1398). |
| `minimap.ts` | Pure: the minimap (#1393) — its size (`minimapSize`: the drawing at its aspect, 150px wide at most, a quarter of the canvas's width and a third of its height at most) and its paint (`paintMinimap`): each zone's floor, each kind read by area's whole drawing's density (`../area.ts`' `overview`) in the heat steps, each item of a kind read whole as a dot, each zone's outline over them. `use-paint.ts` paints it from the commit-phase snapshot, again only as what it shows moves, and names what it draws (`data-minimap-cells`, `data-minimap-items`); the viewport's box over it is DOM. |
| `camera.ts` | Pure camera maths + the interaction-mode machine (`nextMode`, `cancelsFly`), rAF coalescer, projector, culling; Fit's camera — the extent inside the canvas less its margin, centred (`fitView`, #1393) — and where a fly stands a time into it (`flyStep`); a pinch's step — the zoom about where the fingers' midpoint stood, the drawing carried to where it stands, what the fingers ask past a limit of the zoom kept (`pinchAbout`, invariant 33); a world box as CSS geometry under the camera's variables (`boxCss`, #1398). |
| `paint.ts` | Pure Canvas2D painter — its markers where `markers.ts` places them — and geometry about its anchor (`placedVertices`, `zoneAnchor`); the links' and nets' drawing in the shared links look (#1403) — each one's runs, its heads, a link's handles and its caption's point as `routes.ts` routes them — painted through the shared painter (`shared/links/canvas.ts`), the lit and the selected ones last in the strong ink, their ends ringed; Connect's draft the shared drag preview, and a retarget's run its `was` line; and a drop's mark (#1390): a zone's tint in a dashed brand rule, a link's or a net's brand wash under its line, a ring round a marker or the point; and the narrowing's (#1392): context faded and greyed — an item, a zone, a link, a net, a net's leg to a context item — and the matches ringed and framed; and a kind's density at overview (#1393), each cell in one of the theme's five heat steps (`densityStep`), under the zones; the dots, every dot's paper under every dot's colour, their colours by the severity of the colour each is drawn in (`drawnSeverity`), and each zone's eyebrow over them (ruled 26 Oct 2026), the markers' order one plan the painter draws by and a tap reads (`planMarkers`, `topMarker`, invariant 9); and a marker or a footprint whose status is unread (#1398) in the placeholders' fill once the reveal clock says, nothing before, a selected marker's ring drawn either way; and, standing in for a new narrowing, its words — a pin's and a caption's — in the third ink (`stale`). It draws every colour and font from the palette and each entity's tint it is given — none of its own. While Colour by is on an item's dot, pin and footprint take its colour (`dots.ts`, invariant 35). |
| `dots.ts` | Pure: a dot's parts (#2172) — what it is filled, ringed and edged with, in what order, for a value, a number's step and none, filled or tentative, warm, hot or neither — and their batches: one path a look, so thousands of dots stay a few paths. |
| `item-paints.ts` | Pure: the items' colours by Colour by (#2172) — the colours the probe is asked for, one a colour (`itemLooks`), and each item's as the probe read them (`itemPaints`), one object for every item painted alike — and how strongly an item draws while the legend holds an entry up (`litAlpha`). |
| `routes.ts` | Pure: the links' and the nets' routes on the screen, and the hit geometry over them (#180, #189, #1403) — orthogonal routing (`orthogonalize`), the lanes of one pair (`parallelLanes`), a net's bus and the leg each stub draws (`netGeometry`), each end on its item's edge where it draws at the zoom (`endShape`: a card's side, a pin's edge, a dot's rim; `leaveShape`, `meetShape`), a run's weight (`edgeWeight`), a point's distance to a polyline (`distanceToPolyline`) and a polyline's middle (`polylineMidpoint`), and each link's and net's drawing — its runs, its heads where it arrives, a net's on each destination leg, a link's handles and its caption's point (`linkRoutes`, `netRoutes`, over `routeEnv`), and the box a net's bus spans (`netBox`), which the links' R-tree files it under and the painter culls it by: what the painter draws, and a tap, a hover, a drop and a selected link's handles meet (invariant 9). |
| `markers.ts` | Pure: the markers' geometry (#57, #1393) — a dot's circle, and a labelled pin's box and its words, a long label cut before an ellipsis (`markerHitbox`, `markerHit`, `MARKER_DOT_RADIUS`, `MARKER_DOT_HIT_RADIUS`): what the painter draws a marker by, what a tap meets it in, and the edge a link's end meets (invariant 27). |
| `selection.ts` | Pure marquee helpers (`marqueeHits`), and the link or the net under a point (#1403): the links' R-tree (`linkIndex`, a net filed under the box its bus spans) and the hit-test over it (`linkAt`), which asks the routes of only the links near the point. |
| `model.ts` | Pure derived model: the zones' containment tree the steps walk and the Index lists (`buildNavTree`), LOD (`tierSize`, `cardContentWidth`, `cardWhole`, `buildCenterTree`, `declutterTiers`), and the box the narrowing's matches span (`matchesExtent`, #1392). A card's width counts the swatch a category by Colour by puts before its label (`CARD_SWATCH_PX`). |
| `layers.ts` | Pure: what the layers hide, lock and dim — their author defaults, with the viewer's choices in the Layers tab over them (`../layers-view.ts`' `layersInForce`, #1389). |
| `tints.ts` | Pure: an entity's colour roles — its colour token, its tone, its status's, its pattern's; a link's or a net's its style's tone alone, one naming none drawing in the links look's ink (#1403) — and every colour a drawing names. |
| `theme.tsx` | The theme bridge: the probe in the recipe's `probe` slot — the palette's roles, the mono fonts, each colour the drawing names, and the shared links part's own elements (`linkRibbons`, #1403): the links' look the Plan's links draw with — read as the page computes it. Each colour Colour by gives the items is a span of it too (`data-item-paint`). |
| east-ui-components' `src/theme/slot-recipes/schematic.ts` | ALL styling, the colour chain an entity's colour resolves through among it. No inline styles beyond geometry: positions, sizes, the camera's and the grid's cells' CSS variables and a layer's opacity. |

Pure modules stay pure — no React imports. New geometry/derivation logic
goes in a pure module with unit tests, not in the component.

## Invariants

**State & commit phase**
1. **No render-phase ref writes.** Async closures (rAF `applyCamera`,
   pointer handlers, timers) read `renderSnapRef` / `commitCtxRef`, both
   written by ONE dep-less `useLayoutEffect` (commit phase). A discarded /
   StrictMode render must never be observable. New paint/geometry inputs:
   add a field to the snapshot, never a new render-phase mirror ref. The
   palette and each entity's colour are read from the probe in that same
   effect, when the colours the drawing names or the theme moved.
2. **`lastPaintRef` identity short-circuit.** Paint-relevant state must be
   FRESH OBJECT identities on change (fresh `Set`/`Map`/array per commit) —
   the paint gate compares identities, never deep-equals. Every new
   paint-relevant feature extends the short-circuit's field tuple. The one
   exception is the cards' sizes: one map the card layer writes in place, a
   card it stops observing leaving it, its version moved as a size moves
   (`applyCardSizes`) — the tuple compares the version.
3. **Interactive-state pattern** (package CLAUDE.md) everywhere: local
   state + replace-on-change keyed on what was READ — the reader hands the
   canvas a new drawing only when what it draws moves, so a payload built
   again with closures of its own (#809) never replaces an edit — +
   compute-next OUTSIDE updaters; PURE functional updaters only.

**Editing through the sessions (#1388)**
4. Every gesture that writes is one step of the editing's history: the
   canvas works out what it writes (`edits.ts`) and records it through
   `props.editing`, and draws what the frame hands it — the stored rows with
   the drafts in place (`drafted.ts`). It holds no edit of its own: the ONE
   overlay is a Move's preview (`dragMoves`), while its drag is under way —
   the release records the move and drops it, Esc or a lost pointer drops
   it recording nothing. The ONE seam into the painter is `paintValue`
   (`{...data, items: movedItems}`); never feed a preview to paint any other
   way. `movedItems` applies UPSTREAM of the working set so centers / r-tree
   / LOD / steps / link+net endpoints follow a drag for free. Which gestures
   exist follows the kinds' bindings (`editKinds`): Connect draws the link
   kind its menu picks of those bound with their patch door, a Shift session
   grows into the first such net kind whose sides hold its items, Move moves
   the items of the item kinds so bound, Retarget and Extend write a link or
   a net so bound, and Del deletes what is selected of them — refused, its
   words in the footer, where a read-only link or net names an item it would
   delete. `readOnly` makes every kind read only. A gesture onto an item of a
   slot the kind's end or side holds no keys of is refused before its draft
   snaps, in words, as the veto's are. Below 480px of main none of Move,
   Connect, Retarget or a drop is offered (invariant 31): the inspector's
   actions write what they wrote.
4a. **An edit an item's lock refuses says why at its card**
   (east-workspace#2079), beside the footer's words: a Move press on a locked
   item holds the view as it holds the item, so the reason stands by the
   card, and says it once past `DRAG_THRESHOLD_PX`; let go where it began it
   is a tap. A Del with nothing unlocked to delete says it at the first
   locked item (`refuseRow` by `data-card-key`). An item drawn as a pin or a
   dot is painted, with no element to say it at: the footer says it alone.
5. **Declare-before-use is load-bearing**: memos execute during render in
   source order, so an overlay memo must be declared ABOVE its first
   consumer (`paintValue`). The jsdom mount test
   (`../schematic.dom.test.tsx`) exists precisely to catch this class.

**Callbacks & selection**
6. Every author callback goes through `dispatchEast(name, run)` —
   queueMicrotask + try/catch + Promise `.catch`. Never call an East
   callback bare, never inside a state updater. The one exception is the
   connect veto (`connectRefusal`), asked in place as a drag moves: it hears
   a `Candidate` — the link or net kind the gesture writes and its two items
   — and answers `none` or the refusal's words, which the draft keeps
   (`connectDraft.reason`) and shows in the shared drag caption
   (`[data-drag-caption][data-refused]`) under the item it would end at,
   placed by the camera as a card is (#1388). Its verdicts cache per (kind,
   from, to), and a veto that throws allows the pair and logs it
   (`../edits.ts`' `connectVeto`, which the inspector's Connect to…, ends and
   sides ask too, #1394: one rule for every route that connects). A gesture
   is asked of every pair it newly joins under the kind it writes, never the
   pair dragged alone (`vetoOfPairs`): a Shift session growing links into a
   net, every pair of the net's sides, each run it gathers among them; an open
   net's new member and an Extend — whichever member the drag began at — each
   source with what joins it (`joinedPairs`, `extendPairs`). The first pair it
   refuses gives the draft its words.
7. ONE selection funnel per part — `commitSelection` the items,
   `commitZoneSelection` the zones, `commitLinkSelection` the link or net —
   for every mutation (tap / marquee / prev-next / hygiene prune / clear).
   Each writes its part to `selectedNowRef` and asks `reportSelection` for
   one report: `onSelect` hears the whole selection once, after a gesture's
   last funnel, and not again while it is what the host heard last
   (`equalFor`). The host hears each entity by its reference — its kind's
   slot and its key (`refById`, the drafted links and nets among them) —
   never by its canvas id. Nothing the canvas does writes a slice. The frame
   hears what is selected, by id, and the leg of a net a tap selected (its
   steps show while anything is, the Index marks its rows, and the inspector
   shows it). A plain tap selects what it lands on alone — an item, a zone,
   or a link or a net — clearing the other parts; Shift extends (D16). Every
   tap goes through `tapAt`. A press on a selected link's end handle is a tap
   until it moves past `DRAG_THRESHOLD_PX`, and only then a Retarget (SC10):
   let go where it began, it selects the item under it.
7a. **A locked layer's entities never select (SC27).** Every path that selects
   passes them by — a tap (`itemKeyAt`, `zoneKeyAt`, `linkKeyAt`), the marquee
   (`marqueeHits`) and the steps (`itemOrder`) — and `reveal` (Find's pick,
   the Index's) flies to one and selects nothing. Locking or hiding a layer
   lets go of what is selected on it, a row standing off its window among it
   (invariant 7c): the hygiene effects prune the items, the zones and the link
   through their funnels, so the host hears it. A pick by `reveal` — Find's,
   the Index's or the inspector's: an item, a zone, a link or a net — replaces
   the whole selection, flying to it (a link's or a net's box its members' and
   its bends'); `undefined` clears every part.
7b. **What the narrowing takes out never selects (#1392).** Its context, and a
   link or a net whose ends it hides, are inert as a locked layer's entities
   are — `inertKeys`, by every path above, a reveal flying to one and
   selecting nothing — and a net's leg to a context item takes no tap; the
   hygiene effects let go of what goes out, a leg to an item gone to context
   demoting to its net. Find lists them, each line naming the choices that
   leave it out (#1404, the shared hidden pick) — `dimmed by …`, as they draw
   it as context, never `hidden by …`: a pick of one — as Go to
   issue on an unsaved change the narrowing leaves out, drawn nowhere, its
   issue checked as its draft has it — clears just those choices, flies to it
   — a reveal of one drawn as context, the handle's `look` at one drawn
   nowhere — and selects it through the handle's `select` once the narrowing
   they leave draws it as itself: the frame waits for that, as `select` lets
   go of a pending selection drawn as context. `select` takes an item, a
   zone, a link or a net, each through its funnel, as a reveal selects it. A
   pick on one on a hidden layer flies to where it stands, selecting nothing,
   and the footer says why. A
   drafted row of a kind read by area its window doesn't hold is the
   narrowing's only as the row its session began from answers
   (`../drafts-narrowing.ts`): hidden, one it leaves out waits in its session,
   drawn nowhere; dimmed, it draws as context, and one it holds is a match.
7c. **A selected row of a kind read by area stays selected off its window
   (#1393).** A pan or a zoom takes such a row off the drawing while its
   record still holds it where it stands: the hygiene effects keep what the
   frame says still stands (`standing`, `../selected-rows.ts`) — kept as the
   window held it, read again by its key only once the revision moves, and
   asked of its narrowing once off the window. `onSelect` hears no camera's
   move; the host hears an entity the drawing doesn't draw by its reference
   printed in its id; Del deletes its items with the rest; and Details shows
   it, read by its key. It is let go of only as a read proves it gone — its
   record holds none of it, it has no position, its narrowing leaves it out —
   as its drafts delete or unplace it, or as a layer hides or locks it
   (invariant 7a).
8. **Fly BEFORE commit.** A fly that comes with a selection — Find's pick, the
   steps', the arrow keys' (`flyToItem`) — must be initiated before the
   selection commit — commit-first leaves the fly dead (the commit's paint
   cancels it). A tap and the marquee select in place, and fly nowhere
   (#1401). `flyTo` is the single fly entry (it re-aims per frame from the
   live viewport); gesture-vs-fly arbitration is the camera mode machine's job
   alone. Every transition of that machine but a gesture's or a fly's end
   (`pointerUp`, `flyEnd`) is the viewer's action, told to the frame while a
   refusal's words show (`onAction`), and the words go at it; a resize moves
   the camera through no transition, so they stand (hand retest, 27 Oct 2026).
   What a refused edit says at its card (invariant 4a) goes at it too, as the
   camera moves the card by its own transform; and a fly already under way
   takes it at its next frame.
9. Hit-test = drawing: link/net hit-testing takes the painter's own routes
   (`linkRoutes`, `netRoutes`: lanes, orthogonalization, trunk/branch
   composition, each end on its item's edge where it draws at the zoom, to
   each head's tip), within each run's weight and the shared hit reach — a
   tap, a hover, a drop and a selected link's handles alike (#1403) — and a
   footprint or a zone's geometry is hit about the anchor it is drawn about —
   an item's centre, a zone's box centre. If a paint path changes, its hit
   path changes with it. A card's side is its size as the page lays it out,
   heard by a ResizeObserver, else as the declutter reckons it (`tierSize`). A
   net is filed in the links' R-tree, and culled by the painter, by the box
   its bus spans (`routes.ts`' `netBox`: its members, its bends, its trunk,
   its bars and its stubs), never by its members' alone: a side's bar stands
   toward the trunk, past every member where the other side is level with its
   near edge, and its bar, its junction and every leg take a tap wherever they
   draw (hand retest, 27 Oct 2026). Where markers overlap, a tap picks the one
   drawn on top: the painter's order is one plan (`paint.ts`' `planMarkers`)
   that it draws by and a tap reads (`topMarker`) — on the drawn shapes of
   several markers the top one, in a marker's slop alone the nearest — made
   again only as a commit or the reveal moves it, never as the camera moves.

**Colour (#1387, D14, SC26)**
10. One colour per entity, canvas and card alike: an entity's colour roles
    (`tints.ts`) are data attributes the recipe's one chain of custom
    properties resolves — `--schematic-color`, else its tone, else its
    status's, else its pattern's, else its surface's ground — on the card's
    dot and on the probe's element for the canvas. A value naming no theme
    colour token sets nothing, so it draws its tone. Never resolve a colour
    in JS, and never name a palette step or a Chakra default.

**Sessions, nets, hover**
11. A Connect session keeps the links its drags drew — or the selected
    link it was seeded with — and the net they grew into, each by its
    minted key, and reads their ends and sides from the drawing when its
    next drag lands, so Undo, Redo or another gesture between two drags is
    the session's too; one whose links or net the drawing no longer holds
    is over. Its first Shift-drag grows it into a NET, deleting the links it
    absorbs, as one step (invariant 4).
12. No hover channel: nothing opens on dwell. What an entity is shows in the
    inspector, never a card under the pointer. The one thing the pointer's
    hover does (#1403): the link or the net under it lights — drawn last, in
    the strong ink, its ends ringed, named in `data-lit-link` — while no
    button is held and no gesture or card drag is under way, found as a tap
    finds it: an item over it, a card, a pin or a dot, keeps it unlit, as
    the minimap does. A press puts it out, and leaving the canvas.

**Perf (#183 WS6)**
13. Budget: ~2,000 items / 200 zones should pan at 60 fps with paint
    < 16 ms — pan/zoom is 3 CSS var writes + one coalesced canvas paint,
    never a per-card React re-layout (invariant 6 of #57). The canvas renders
    a frame at a time as its camera moves (its culling, its tiers), and each
    card is a memoised component of its own, told how it stands in values
    (`card.tsx`): a frame renders no card whose standing holds, so a pan where
    the items draw as cards works out no card's styles again (#1393). Never
    hand a card an object or a function made in the render.
14. Marquee HITS recompute at most once per animation frame (display-only;
    pointerup recomputes at commit). The frame rect and LOD tiers are
    memoised on their input identities. Anything per-pointermove must be
    O(visible), not O(items): the hover's link is searched through the links'
    R-tree (`linkIndex`), only those near the pointer routed (#1403).
15. No example carries the budget while each kind is read whole or complete
    through its source: the scale probe is the area index's example, whose
    rows are read by area. Until then a paint-path change is held by the
    pure tests and the responsive suite.
15a. **No stutter as a window lands** (#1393): wheeled from Fit to 40× and
    back over the floor of 20,000 racks, no frame takes over 50 ms and the
    browser reports no long animation frame (`east-ui-showcase`'s
    `schematic-perf.spec.ts`, `E3_UI_PERF=1`). A landing's work is bounded: a
    row is made once, a budget's worth a read (`../made-rows.ts`); the reader
    hands the frame what it read in a task of its own; and the canvas builds
    nothing a landing would build for no one — the steps' order is worked out
    as a step asks for it, the centre tree only past the dots' zoom, where the
    declutter reads it, and the recipe's styles once a recipe. Anything a new
    window's thousands of rows would cost the canvas must be of what it draws,
    never of what it might. The painter draws the dots in batches: every dot
    not selected in one path a look — its style, its line's width and its
    alpha — each colour's words made once a frame, so a frame of thousands of
    dots is a handful of draws, never a save, a fill and a stroke a dot. Every
    dot's paper — a filled dot's ring of it, an open dot's inside — draws
    under every dot's colour, a neighbour's among them (ruled 26 Oct 2026,
    "Legible dots"): dots packed closer than their paper reaches — a hall's
    racks at Fit, a metre or two apart — read as their colours, the paper
    showing only between them, never merging into a block over them, and a dot
    on its own draws as it ever did, its colour within its ring
    (`DOT_COLOUR_RADIUS`). The colours draw by the severity of the colour each
    dot is drawn in (`drawnSeverity`: its colour token's valence while the
    theme holds the token, else its tone's, else its status's; a colour of no
    valence, a heat step's or the brand's, stacking with the dots showing no
    status), a layer at a time from the bottom — what the narrowing leaves out
    as context, a status not read yet, a dot showing no status, then success,
    neutral, info, warning and danger (`DOT_STATUS_LAYER`) — never in the
    order the dots come in: packed dots overlap with the worst on top, so a
    danger rack is never hidden under a healthy neighbour, and a look's dots
    in a layer still draw as one path. Each zone's eyebrow draws over the
    dots, so a hall they pack keeps its name; a pin, what is selected and a
    drop's target draw on their own, after them. The eyebrow stands on its
    zone's outline: a zone its `geometry` draws has it at the outline's point
    nearest its box's top-left (`zoneEyebrowAnchor`, #1546), any other at
    that corner, its words running right from there; its room, the minimap's
    anchor and Fit's margin stay its box's. When the density takes over
    (5,000 rows in view) is unchanged.

**A11y (#183 WS7)**
16. The canvas is a focusable `role="application"` surface: arrows step the
    selection via `stepSelection` (fly + select, the steps' path), Enter — or
    a double-click on an entity — opens the selection in the inspector's
    Details (`onOpen`), the pane expanded if it was collapsed (#1391), ring on
    `:focus-visible` only. Pointer-only gestures must keep a toolbar / key /
    callback equivalent: the toolbar's controls are real `<button>`s and
    radios with names. Space, Ctrl, Del and Esc are the canvas's while the
    pointer is over it, never a key typed into a field nor one from a layer
    portaled out of the frame — a popover, a menu, a Chooser's list — which is
    that layer's (`keyIsCanvas`): Esc closing a Chooser keeps the selection.
    Space is the canvas's only from the canvas itself, the page, or an element
    that acts on none: a button, a link, a field, a summary, editable content
    and every widget role's element keep their own
    (`../../shared/frame-keys.ts`' `keepsSpace`), so Fit, Save or a tool's
    radio takes its Space while the pointer rests over the canvas. A key from
    inside the frame is heard as it leaves it (the handle's `key`, after the
    frame's own and every part's), and one from the page, nothing focused, at
    the window (`hoverKey`; where a key comes from,
    `../../shared/frame-keys.ts`, the Flowchart's canvas's rule too). Every
    key the canvas, its frame or its Index acts on goes no further than the
    Schematic (`takeKey`, #1398); Ctrl, a modifier held, goes on.

**Drops (#1390)**
17. **The canvas is the drop's one cell**, registered on the Schematic's
    target (`schematicKeys(id).surface`), which takes the cards of every tab
    that drops; a drop plans over the Schematic as it stands, never a
    render's copy (`../drop.ts`' `planDrop`). Where a drag rests is a point —
    the pointer's world point at the screen's resolution, its digits from the
    ppu, so the caption says what is written, after the zone holding it by
    the Index's host rule (`hostZones`, `zoneHolding`) — or the entity of the
    card's kind under it, found as a tap finds it (invariant 9): a locked
    layer's entities and a hatched zone take no drop, and an item's card
    covers the zones and links beneath it.
18. **A drop's marks are the canvas's own** — the zone tinted, a link's or a
    net's line washed, a ring round a marker or the point, painted from the
    snapshot (`dropMark`, invariants 1–2), and a card's `data-drop-target`,
    which the recipe draws in the brand. The canvas takes none of the shared
    stage's frame, wash or badge, keeping its ground; where a drop is refused
    it takes the not-allowed cursor, and the ghost's red caption says why.
19. **⏎ on a card** — and, on a touch screen, a tap on the selected card —
    drops it on the selection (an author's card on every selected entity of
    its kind, one step) or a template or a backlog row at the view's centre;
    refused, the footer says why — the view's centre off the drawing, what
    brings the drawing there: pan it into view, or Fit (#1394) — and one that
    lands clears it. A drop that
    changes nothing records nothing. An item a drop adds or places is
    selected once the drawing draws it, never before.

**The narrowing (#1392)**
20. **The matches are the sources' shown keys**, read through
    `FollowSources` (`useSourceVisibility`), never a predicate over the
    rows; a first membership still resolving is no narrowing, never an empty
    one. Hidden — a kind reading only its narrowing — the keys are read only
    for an emphasis, a frame or a fit. A row a gesture created is neither a
    match nor context.
21. **Context is the look's**, at its opacity, greyed while it says so, a
    bare dot with `dot`: a card through the recipe (`data-context`,
    `data-desaturate`, `--schematic-context-opacity`), the canvas through the
    painter's effect (`SchematicPaintEffect`, its identity in the paint
    short-circuit); a net's leg to a context item fades with it.
22. **Fit is keyed on the narrowing itself** — each source's choices — never
    on which entities match nor where they are, so neither a zoom that moves
    what a kind read by area's window draws nor a Move flies it. It flies once
    a narrowing, once what it flies to is read (`SchematicCanvasFit`'s
    `reading`): the matches of the kinds read whole or complete, and each kind
    read by area by the box its narrowing's rows stand in, as its area index's
    counts over the extent answer it (`../area.ts`' `fitBox`, through
    `recordSliceBounds`: one request, no row read, as fine as the cells the
    index files the rows in), each box naming the narrowing it was read under;
    a narrowing cleared leaves the camera where it is. Emphasis rings every
    match of every sort, the frame boxes two or more, and a pulse's phase
    moves on a loop of its own (`pulsePhaseRef`, the card layer's `--pulse`),
    with no render.

**The camera, Fit and the zoom (#1393, ruled 23 Oct 2026)**
23. **Fit frames the drawing** (`fitView`): its extent inside the canvas less
    `FIT_MARGIN_PX` each side — no more than an eighth of the canvas — centred
    on both axes, so the canvas's middle, which the toolbar's zoom zooms
    about, is the drawing's. That camera is home: the canvas takes it as it
    takes its size, and again as its size moves while it stands there; a
    zoom out to the least zoom snaps to it (`zoomAbout`'s `home`).
24. **The zoom's limit follows the drawing's smallest item** (`maxZoom`):
    40× Fit, or further — until every item held to its own width draws as a
    whole card — bounded by `MAX_PPU`. The toolbar hears where the zoom
    stands (`onZoomRange`): at Fit its Zoom out takes no press, at the limit
    its Zoom in. A fly to an item frames it so it lands on its card
    (`itemFrame`).
25. **A fly reads one clock** (`flyStep`): `performance.now()` as it began and
    as each frame runs, never the frame's own stamp — a page stamps its frames
    on its frame clock, which can stand before the gesture that began the fly
    or, off a browser, on another origin — and a time before its start stands
    where it began, never eased back past it. The pulse reads its clock so.

**What each item draws as (#1393, ruled 23 Oct 2026)**
26. **The declutter is order-free** (`declutterTiers`): each item's form is
    decided from where every item drawn stands — the centre tree is built
    over every item, never the viewport's — so neither the order items come
    in nor a pan changes what one draws as, and a uniformly dense row draws
    as one block. A card draws only where its band allows it, it draws whole
    (`cardWhole`: a card held to its item's own width once that width holds
    its words) and clear of every other item's dot and of every other card
    that could draw; else a pin, clear of every other item's mark — no pin
    covers another item's status — and of every other pin that could draw;
    else a dot. A selected item takes the richest whole form its band gives,
    whatever it covers, and draws over its neighbours: the painter draws it
    last, the recipe raises its card.
26a. **A source's tag takes only room its card has to spare**
    (`taggedCards`, east-workspace#2079). An item a load wrote draws its
    source's tag after its label, read only too — its record's binding names
    its source where no session holds it — `SCHEMATIC_TAG_MAX_PX` wide at most, and
    what it draws as is decided without it. A card at its item's own width
    draws the tag once that width holds it beside the whole label; any other
    grows by it, and draws it only where it then still stands clear of every
    other item's mark, by the declutter's own rule — so a pan never changes
    it, and an evenly close row draws its tags alike. A selected card
    draws it whatever it covers. With no room after the label, it stands with
    no edge at the end of the second line, where that has room for it as the
    card stands, which never grows for it there; else there is none. A pin, a dot, a zone, a link and a net have
    none: their Details say where they came from.
27. **A pin's dot stands on its item's point**, its words after it
    (`PIN_LEAD_PX`): its hitbox, its paint and a link's end at its edge
    (`endShape`) all take that box.
28. **The density draws in five heat steps** (`densityStep`, the theme's
    `heat.1`–`heat.5`): a cell's step by its share of the fullest cell on
    halving steps, so cells a row or two apart read alike — under the zones,
    whose outlines and eyebrows stand over it.

**What is read, drawn over (#1398)**
29. **A read in flight covers nothing it drew.** The canvas keeps the last
    complete drawing; once it has settled once, rows that land draw before
    their details, a row drawn before keeping the details it had, a new one
    a placeholder in each card role its details give (`pending`) — never a
    value it has not read. The wash lies only over what of the view a kind
    read by area wants and its drawing does not hold (`unreadArea`), under
    the grid, the paint and the cards, so what is drawn shows over it; a kind
    whose read failed takes none, its box saying so at the top-left of what
    it could not read.
30. **The reveal clock renders no canvas.** The cards' placeholders are the
    shared `PlaceholderShape`s, which read it themselves; the painter's read
    it through `RevealTell`, which writes `placeholdersRef` in a layout effect
    and asks `applyCamera()`, as the pulse's phase moves (invariant 22), and
    the paint short-circuit's tuple holds it (invariant 2).
30a. **What stands in for a new narrowing is kept, and retained** (CL8, the
    loading design's retained card). While what the canvas draws was read under
    a narrowing a kind's source no longer holds (`../data.ts`' `filtering`), or
    a source the frame follows resolves a new one, the canvas wears
    `data-schematic-stale` — the recipe dashes its grid's rules in the strong
    rule, each its share kept, a layer each way under a mask that follows the
    camera, and puts the cards' words in the third ink; the painter its pins'
    words and its captions' (`stale`, in the paint short-circuit's tuple); every
    item's edge, dot and bar as it was — and is retained: `aria-disabled`, but
    while a failure is said on it, its Retry in it. A press pans and a tap
    selects: no Move, Connect or re-target starts, a selected link draws no
    handle, the shared drag layer takes no drop on its cell, and the editing's
    `available` and `record` refuse every other route — Del, a card's ⏎,
    Details — until the new narrowing lands, the look lifting in the commit that
    lands it. The grid's cells and position are custom properties
    (`--schematic-grid-major`, `--schematic-grid-minor`, `--cam-tx`,
    `--cam-ty`), from which the recipe draws its rules, solid or dashed.

**The narrow layout (#1394, D15, SC25)**
31. **Below 480px of main nothing drags.** The frame measures main by the
    canvas's element, which fills it (`useContainerBelow` over `onElement`,
    as the other builders measure theirs), its answer committed before paint.
    The tools hold no Move or Connect — the one the viewer holds kept for a
    wider main — no library card drags, the frame's drop target and the
    canvas's drop cell register none, and a selected link draws no handle and
    takes no re-target's press (`data-link-handles` names the link while its
    handles draw). The canvas pans, pinches and selects; a tap on the selected
    card is its ⏎ whatever the pointer. Resizing keeps the tool held, the
    selection and the drafts.
32. **The inspector takes the gestures' place**, writing what they write:
    Connect to… a link of the kind Connect draws, from the item, as
    `connectStep` writes a plain drag's; the position's `x` and `y` a Move's
    centre; the ends a Retarget's; the sides an Extend's; Delete Del's; and the
    Backlog's card picked — an item with no position, which Details shows
    until the canvas selects something, the card is let go or it is placed —
    its Place, the card's ⏎ at the view's centre. Every route that connects is
    held to the host's veto (invariant 6), a change of a net's sides by each
    pair it newly joins (`joinedPairs`).

**Fingers, and the gesture in flight (12 Nov 2026)**
33. **A finger is held only while it is down.** The fingers the canvas holds
    are the shared pointer core's record (east-ui-components'
    `src/pointer/touches.ts`, through `useSurfaceGestures`), never the
    canvas's own, every one captured by the canvas as it lands — each finger
    of a pinch too — so its end is heard here whatever becomes of the element
    it landed on: a card a pinch zooms out of goes from under its finger. A finger is gone as it lifts, as
    the browser takes it back (`pointercancel`: a system gesture, an edge
    swipe, a palm) and as the canvas loses its capture. A phone does not
    always say a finger ended, so none is trusted to: the page's first finger
    — the browser's primary pointer, down while no other finger is on the page
    — lets go of every finger still held, and the window losing the page lets
    go of them all. One finger remembered past its end made every later one
    the second finger of a pinch that never ended: the canvas zoomed under one
    finger, about the point midway to where the lost one had been, until the
    page was loaded again. One finger is a press; two pinch; a third does
    nothing, and its lift taps nothing. A pinch keeps each finger on the point
    of the drawing it touched (`camera.ts`' `pinchAbout`): the fingers'
    distance zooms it and the point midway between them carries it, so two
    fingers carried together pan. What they ask for past a limit of the zoom
    is kept (`over`), so a limit is no ratchet: two fingers carried together
    arrive a move at a time, and at the least zoom the first's would be
    dropped and the second's zoom in. And a pinch never jumps to Fit's camera
    under its fingers: one in from a closer zoom that ends at the least zoom
    lands on it as it ends (invariant 23), and one begun at Fit leaves the
    drawing where its fingers carried it, as a one-finger pan there does.
34. **One gesture in flight, its pointer's.** A press begins a gesture — a
    pan, a box, a Move, a Connect, a handle's press — and its pointer owns it:
    its moves drive it and its release ends it, no other pointer's. A second
    finger, a new press while one is in flight, its pointer taken back or its
    capture lost, a mouse moved with its button no longer held — let go where
    the canvas could not hear it — and the window losing the page each let go
    of it, recording nothing (invariant 4): no marquee selects, no zoom box
    flies, no Move keeps its preview. Whose the gesture is and each way it
    ends are the shared pointer core's (east-ui-components'
    `src/pointer/gestures.ts`, through `useSurfaceGestures`), which tells the
    canvas a press, its drags, and then exactly one of its release and its
    being let go of; the canvas keeps no owner and hears no pointer event
    itself. What it holds is what each of those does, and letting go puts
    every state a press begins back in one place (`use-gestures.ts`' `drop`).
    The minimap is a surface of its own inside the canvas (`view.tsx`'
    `minimapSurface`): its drag is its pointer's the same way, over as that
    pointer lifts, is taken back or loses its capture, and the canvas hears
    nothing of a pointer the minimap holds (`contained`). A new state a press
    begins goes in `drop`; a new way a pointer ends goes in the core, with its
    tests, never in the canvas.

35. **Colour by never hides an alarm** (east-workspace#2172). While a
    colouring is on, an item's dot, pin and footprint take its colour, and
    warm or hot — by its own colour, its tone, else its status, the severity
    dots are stacked by — becomes the edge of its dot, its ring and its
    pin's dot; its card's dot says it as ever, and its Index row's dot is
    drawn as the canvas draws it. A dot's parts are `dots.ts`' alone: what
    the canvas paints, how far it reaches to a tap (`dotDrawnRadius`) and the
    tests all read the one list. Its colours come from the probe
    (invariant 10), asked for one a colour and never one an item; each
    item's resolved one is an object shared by every item painted alike, and
    the whole map is fresh as it moves (invariant 2's tuple holds it, and
    the entry the legend holds up, read as it paints). An item drained as
    context, one of a kind drawn as its density, and every item with nothing
    on draw as they did before there were colours: no path, no stroke, no
    attribute moves. A solid step's footprint is painted under the links and
    over the box a narrowing draws, which goes first then; any other stays
    where it was. The minimap, zones, links and nets never take a colour.
    A card with a swatch is `CARD_SWATCH_PX` wider, which the declutter, the
    zoom's limit, a fly and a tag's room all count.

## Testing layers

| Layer | File(s) | Catches |
|---|---|---|
| Pure unit | `camera.test.ts`, `paint.test.ts`, `item-colors.test.ts`, `item-paints.test.ts`, `selection.test.ts`, `model.test.ts`, `drawn.test.ts`, `layers.test.ts`, `tints.test.ts`, `minimap.test.ts`, `../../shared/links/canvas.test.ts`; `../find.test.ts`, `../tools.test.ts`, `../counts.test.ts`, `../density.test.ts`, `../edits.test.ts`, `../drafted.test.ts`, `../backlog.test.ts`, `../index-tree.test.ts`, `../layers-view.test.ts`, `../drop.test.ts`, `../inspect.test.ts`, `../issues.test.ts`, `../narrowing.test.ts`, `../made-rows.test.ts`, `../unread.test.ts` | Geometry, the leg each net stub draws, a drop's marks, what a card does where it lands and its words, mode machine, LOD, the containment tree, the marquee, what an entity draws from its roles, what the layers do, an entity's colour roles and a layer's swatch, Find's marks and its lines — the rail's choices hiding an item or, under a dimmed narrowing, dimming it, before e3 has said which and, asked of e3 itself, once it has (what a query finds, and the kinds' matches as one list, are every builder's Search Records', `../../shared/schedule/search-records.test.ts`), the tools offered and held, the drawing's counts, a density's rows in view and its words, a window's cells' count of the view and when a window holds as it was drawn (D49), the minimap's size and what it paints, in order, what each gesture writes, the drawing with its drafts in place — and the drafted rows it leaves out, made for Issues, and where each stands — the Backlog's rows, the Index's rows and the zone in view, the viewer's layer choices, what Details shows and what an item is joined to, the drawing's issues and its sessions', what the narrowing does — its matches, its context and what is out — its paint, and the box its matches span; the links' look (#1403) — each end on its item's edge, a card's side, a pin's edge, a dot's rim, as the page lays the card out or as reckoned; a feed's heads on its destination legs; every casing under every ink, a tone's ink, the lit and the selected runs last in the strong ink, their ends ringed, a caption on its knockout, a selected run's handles at its ends' edges, Connect's draft and a retarget's `was` line; and the link under a point through the links' R-tree, only those near it routed; Fit's margin and centring, a zoom out snapping home, a fly never before its start (#1393); the declutter free of the items' order and the viewport, no pin over another item's mark, a boxed card only once whole, a pin's dot on its item, the density's heat steps under the zones, and the selected marker drawn last; the dots drawn in batches — a look a draw, whatever their number, every dot's paper under every dot's colour, their colours by severity whatever order they come in, the selected one after them on its own — and a zone's eyebrow over them (ruled 26 Oct 2026, "Legible dots"); a shaped zone's eyebrow on the outline it draws, at the outline's point nearest its box's top-left, at three zooms — a polygon turned either way, one whose closing edge is bulged, a circle, a polyline and one open toward its corner — and a zone of no shape's, or a rect's, exactly where it stood (#1546); a kind read by area's rows each made once — the very row, or one East holds equal — a budget's worth a read, the rest left to the next, and past the most kept those a read does not ask for going (#1393); the area a kind's reads in flight have not drawn — what of one box another leaves, laid once where two kinds' meet — and a marker or a footprint whose status is unread, in the placeholders' fill once revealed, nothing before, a selected marker's ring either way, and the words of what stands in for a new narrowing — a pin's and a caption's — in the third ink, every line and edge as it was (#1398); the host's veto as every route asks it — its words, its verdicts kept, a throwing veto and an item it can't name allowed — of every pair a gesture newly joins under its kind: a session's net's, the run it gathers onto the core among them, an open net's new member's and an Extend's, never the pair dragged alone (#1394); a net filed in the links' R-tree and culled by the painter by the box its bus spans, a bar standing off its members found and painted (hand retest, 27 Oct 2026); the dots stacked by the severity of the colour each is drawn in, and the plan a tap reads |
| On e3 (jsdom) | `../schematic.dom.test.tsx` | Each example mounted as the showcase mounts it, its kinds' records read through e3-web: the cards drawn, a record another session changes redrawn, a kind read through its source never read whole, a footprint from its row's own fields; hook-graph ordering (TDZ) |
| The frame (jsdom) | `../schematic-frame.dom.test.tsx`, `../schematic-toolbar.dom.test.tsx` | The toolbar's items and their order and fold ladder, the tools kept under the `id`, Connect's menu, the keys, Find, the footer holding only what is live, the skeleton on the first read and main busy after it, a failed read said on the canvas — its box at the top-left, its Retry asking again, no banner — the probe and the cards' dots, inline styles; a fly on frames stamped behind `performance`, never thrown back and landed as its time is up, and Zoom out and Zoom in taking no press at Fit and at the limit, and the minimap drawing every item of kinds read whole at its size (#1393); the minimap's drag following its own pointer alone, and over as the browser takes that pointer back (invariant 34) |
| Find (jsdom, on e3) | `../schematic-find.dom.test.tsx` | The racks' record sought through its source — a find of it, never a whole read — and a frame read whole found in its rows; a rack the rail hides listed with the choice that hides it, and one a dimmed narrowing draws as context with the choice that dims it, its pick clearing just that choice, flying to it and selecting it once the narrowing it leaves draws it, the footer saying nothing of it; a rack with no position in the Backlog |
| A loaded item (jsdom, on e3) | `../lock.dom.test.tsx` | Its card's source's tag, none for one the app's own rule locks; no edit, Move or Del of it, each saying why, the last two at its card, a Move holding the view, a Del leaving the keyboard where it was and a zoom taking the reason away; read only, the tag and the reason still, and nothing refused; a Del of several leaving it and saying so |
| The editing (jsdom, on e3) | `../schematic-editing.dom.test.tsx` | Move with Esc and a lost pointer, writing each rack's centre alone; Connect under a minted key, and a refused end's words; a Shift session's trunk and Undo; the host's veto of every leg a gesture leaves — a run gathered onto the core refusing the trunk, an open trunk and an Extend from a frame joining its racks to another, onto the core refused; Retarget; Extend and Del on a leg and a net; Del on racks with their runs and legs; Save per record, one refused; a drawing read only; a draft the rail narrows out; a trunk a Shift session grows, and a record's, taking a tap on its bar, its junction and each leg wherever its bus draws, a leg selecting its leg (hand retest, 27 Oct 2026) |
| The library (jsdom, on e3) | `../schematic-library.dom.test.tsx` | The tabs and their counts, the rail's backlog count; the templates grouped, following their sources (`3 of 5`, emptied with Clear filters); an author's tab following its source; the Backlog, another session's change and a narrowing; a tab's search its own; the Index's rows, its fly, selection and zone in view — told once the camera rests, never during a fly: a zone's row clicked keeps its zone open as the camera flies there, and Fit closes the zone the view opened (#1570) — its keys and its search; the Layers' Hide, Isolate, Lock and Show all, persisting under the `id`; a locked layer's entities never selecting |
| The drops (jsdom, on e3) | `../schematic-drop.dom.test.tsx` | A rack template added where it lands, its key minted and selected, one step Undo takes back, Save writing it; a backlog row placed; a fibre template over a run, its ends and key kept; an owner's card setting a rack's owner, the rack marked; each refusal's words; a drawing read only; ⏎ on the selection, on several and at the view's centre; a touch screen's tap; Connect taking the picked template's values |
| The inspector (jsdom, on e3) | `../schematic-inspector.dom.test.tsx` | The pane's tabs and the issues' count; the drawing's counts and each record's last save with who made it; an item's head, its kind's form, its details' form, its position, Unplace, Delete and what it is joined to — each edit one step, tinted, Undo taking it back, Save writing it; a kind's own Details and its `update`; read only, every field shown and none edited; an area's form, a run's ends as Choosers, a feed's sides as tags, an emptied side refused, a leg's Remove; several by kind and Delete; Enter and a double-click opening Details; Issues — another session's commits, the app's check, a refused Save — each selecting what it names |
| The loading (jsdom, on e3) | `../schematic-loading.dom.test.tsx` | The line's words — the racks in view on a zoom, the details of the racks drawn waiting on theirs, a narrowing's filtering (#1398); a pan into cells not read washed under the grid, the paint and the cards, once revealed, a rack drawn before standing in, and the wash gone once the window lands; a window the view leaves before it lands dropped, each of its requests aborted on its way to e3 (CL6); a rack drawn before its details with a placeholder in its meter's place, one drawn before keeping its own; the inspector's fields of a row not read yet as placeholders, no input; a failed area's box at the top-left of the area with Retry, the line saying so, no banner |
| The narrow layout (jsdom, on e3) | `../schematic-narrow.dom.test.tsx` | Below 480px of main no card dragging, the canvas no drop cell and a selected run no handle — a press at its end re-targeting nothing — the tools without Move or Connect, the one held kept for a wider main; resizing keeping the selection and the drafts; Connect to… recording a run as a Connect drag does, Save writing it, the host's veto refusing a pair in the footer; the Backlog's card picked in Details with its Place, and a tap on the selected card placing another, each at the view's centre, and Place with the view's centre off the drawing refused in words that say what brings the drawing there; a run's ends and a trunk's sides held to the veto (#1394); a refusal's words standing through a resize alone and going at the next press on the canvas, zoom, Find pick or Fit (hand retest, 27 Oct 2026) |
| The camera (jsdom, on e3) | `../schematic-camera.dom.test.tsx` | A pan renders no card — the canvas committing a frame at a time as it moves — and a tap that selects a card renders that card again, and no other (#1393, invariant 13) |
| The fingers and the gesture in flight (pure in the shared core, and jsdom on e3) | east-ui-components' `src/pointer/touches.test.ts`, `gestures.test.ts`, `surface.dom.test.tsx`; `camera.test.ts`, `../schematic-touch.dom.test.tsx` | Pure, in the core: what one, two and three fingers begin, a pinch's steps, each way a finger ends; every state three fingers can reach — each put down, moved, ended and heard, ended and never heard, in every order, the window losing the page between any two — the record holding what a plain list of the events would, and with no finger left on the page the next a press; long seeded runs against the same list. One gesture in flight: over every state two fingers and a mouse can bring a surface to, a gesture beginning only at rest and ending once, landing only on its own pointer's release, never both a gesture and a pinch, and with no pointer left on the page the next press a press. A surface's handlers: which presses it takes, each pointer captured, the window heard only while it holds one, and a surface inside another keeping its own pointers' events. Here: a pinch's step keeping each finger on its point, composing, held at the zoom's limits with what is asked past them kept, never a ratchet. On the canvas: a finger taken back, one whose capture is lost and one never heard of again each gone, so the next finger alone pans and zooms by nothing; every finger captured by the canvas; a second finger letting go of a marquee, a zoom box and a Move, recording nothing; a third starting and tapping nothing; a pinch keeping the drawing under its fingers, two carried together panning, one in from a closer zoom landing on Fit's camera as it ends; another pointer's release ending none of a gesture, a mouse moved with no button held and the window losing the page ending it; and, after any seeded run of fingers put down, moved, lifted, taken back, lost and never heard of again, one finger panning (invariants 33, 34) |
| A kind read by area around the view (jsdom, on e3) | `../schematic-review-camera.dom.test.tsx`, `../schematic-floor-reads.dom.test.tsx` | A zoom letting go of no selected rack the window no longer holds — `onSelect` hearing nothing, Details reading it by its key — until a read proves it gone or a new choice leaves it out; `fit` flying when the narrowing changes, never as a zoom moves the window, to a narrowing's racks as the area index finds them — the window off them, or the racks shaded at Fit; the drawing's counts unmoved by a zoom, the links never counted from the window; Issues' line for the racks out of view; Space on a frame's button or a tool's radio theirs while the pointer rests over the canvas |
| Drafts off the window (jsdom, on e3) | `../schematic-review-drafts.dom.test.tsx` | A rack a draft moved off its window that a new choice leaves out — hidden, waiting in its session; dimmed, drawn as context where its draft has it; a rack a draft unplaced in the Backlog wherever the view goes; Delete and Unplace in Details leaving the keyboard on the heading of the view drawn in their place; the Index listing a drafted rack where its draft has it, one a gesture made in its zone and none a draft deleted; Issues listing every unsaved change the hidden narrowing leaves out — a rack moved past the floor's edge, and a run read through its own source re-targeted, the rack it runs from deleted by another session — its line naming the choice that hides it, and Go to issue clearing just that choice and selecting it once it draws; the same rack dimmed listed with no such line, and off the window listed where its draft has it (ruled 27 Oct 2026) |
| Packed dots (jsdom, on e3) | `../schematic-packed-dots.dom.test.tsx` | A tap where packed dots overlap picking the dot drawn on top — the worst colour — never the nearest centre under it (invariant 9) |
| The card layer (jsdom) | `card-layer.dom.test.tsx` | Each card's size written in place, the same map across batches, and a card the layer lets go of leaving it |
| A window's reads (jsdom, on e3) | `../schematic-window-reads.dom.test.tsx` | A kind read by area's reads counted in the request log: a window one search of its cells' counts and one read of their runs, the rows from the index alone, never a page of the record nor a read of it whole; a zoom inside the window's margin reading nothing, a pan past it searching only the cells it adds; its details one read by the runs of the cells it read, no key sent; a narrowing its area index doesn't lead one `within` of the window's rows, drawing only the racks it holds (SC18, SC20, SC21) |
| The library by area (jsdom, on e3) | `../schematic-area-library.dom.test.tsx` | The Backlog of a kind read by area paged through its area index's unplaced clause, never the record whole, and counted; a choice an area index leads narrowing its pages exactly, one it doesn't asked of each page's rows, a row it leaves out drawn as context and never dragged; ⏎ on a row placing it at the view's centre, drawn while its draft waits, and Save writing it; the Index reading an open zone's racks by its box, counted once read — each rack's dot in its load's status beside its figure, their details read by the box's cells, never whole, and a zone opened never shown empty, the tree as it was until its racks land (#1570) — and its search's through the source's `search` fields, each under its zone (D51, D52) |
| The links (jsdom, on e3) | `../schematic-links.dom.test.tsx` | The run under the pointer lit — named in `data-lit-link` — none over the bare floor, none under a card that covers it, none once the pointer leaves the canvas, and none while a press's gesture is under way (#1403) |
| The narrowing (jsdom, on e3) | `../schematic-narrowing.dom.test.tsx` | Hidden: a choice leaving the canvas, the counts, the Index, the Backlog, the Choosers and what an item is joined to the racks it holds, a run or a feed whose racks it hides going with them; dimmed: context faded, greyed and taking no tap, out of every list and count, every rack read once whatever the choice, a draft drawn where it stands as context and saved; a match's emphasis and fit; a choice building no builder, hidden or dimmed; while a new choice is read, what was drawn stands in, kept and retained — `aria-disabled`, its selection kept, no rack drawn as context before the choice's own keys land, taking no Del, no Move, no Connect and no edit in Details — until it lands (#1398, CL8) |
| The carrier (jsdom) | `../schematic-carrier.dom.test.tsx` | `<Schematic>` as the `Schematic` extension through the dispatcher, in its frame; its functions decoded — each kind's rows, the zones' patterns from their rows, `onSelect` writing the whole selection to State, each entity named by its reference, drafts included, and `canConnect`'s words, `none` and a throw |
| IR contract | e3-ui's `test/schematic/schematic.spec.ts` + `.examples.tsx` + `schematic-docs.spec.ts` | The kinds' bindings and refusals, their closed functions over decoded bytes, the payload, examples↔tests parity, doc examples, plugin index |
| The move | `test/schematic-moved.spec.ts` (this package) | east-ui and east-ui-components publish nothing of the Schematic but its slot recipe |
| Visual | the showcase's responsive suite (`east-ui-showcase/tests/responsive/`) | `schematic-frame.spec.ts` — the frame's geometry, the library's pane beside main, an editable frame given no pane (`schematicHandover`) its toolbar, its canvas and its footer (#1395), the fold ladder at 1440/1024/768/390/360px and a 294px parent, with Find's pick held — in the frames a 1440px and a 1024px window give it, on a phone and in a 294px parent — the history's buttons in the row and taking their clicks, and Find's box folded to its icon, its popover holding the pick and its count (ruled 26 Oct 2026, "Find folds"), the colours on canvas and cards, the tokens and mono font, inline styles, in both themes; Fit's margin and centring on the data centre and the floor of 20,000 racks in boxes of every shape and on a phone, no two cards overlapping, and Zoom out and Zoom in at Fit and at the limit in the faint ink and not-allowed cursor (#1393); `schematic-editing.spec.ts` — Move and Connect by the mouse and by touch, and a refused end's caption in the danger ink; `schematic-library.spec.ts` — the pane, its tabs and cards, the Index's tree rows and focus ring, the Layers' pick-panel rows, on a desktop and on a phone, its touch targets, in both themes; `schematic-index.spec.ts` — the Index following the view on the floor of 20,000 racks (#1570): zoomed into a hall, it opens once the camera rests, with its racks and their loads — no other hall open or marked on the way, none open without its racks, no rack without its load — its row at the list's top and each rack's dot in its load's status with its figure; scrolled into its racks, the row stuck at the top on the pane's paper over them; a click closing it for as long as the view stays; Find's fly to a rack in another hall opening that hall alone; Fit closing it; `schematic-eyebrow.spec.ts` — on the floor of shaped units, Hall 3's and the duct bank's eyebrows within 1px of their outlines' points nearest their boxes' top-left, at Fit, zoomed into the zone and close in, each text the canvas paints read through its 2D context with its transform (#1546); `schematic-drop.spec.ts` — real drags of a rack template, an owner's card, a fibre template and a backlog row: the caption at the screen's resolution and the card drawn where it said, the canvas's own ground under a drop, a refusal's red caption and cursor, a drop target's card in the brand, in both themes, and the touch tap on a phone; `inspector-form.spec.ts` — the inspector's forms measured beside the Sheet's, the Plan's and the Flowchart's: the drawing, a rack, a run's ends, a feed's sides, a cooling unit's own Details, several, an area read only, a changed field's tint and an issue's row, pinned on a desktop in both themes and overlaid on a phone; `schematic-narrowing.spec.ts` — the rail at every width, with both pointers and in both themes, each source's counts, and context's look as the page computes it; and, a new choice's read held, the canvas kept — its grid's rules dashed, the cards' words in the third ink and their edges as they were — and retained, every rack as the last choice drew it, all of it lifted as the choice lands, in both themes (#1398); `schematic-window.spec.ts` — the floor of 20,000 racks: its density's words in the footer, inside the rail on a phone, a tap on the density zooming in, the footer then saying nothing, and zoomed in until its racks draw as cards, no two overlapping and a pan leaving which draw as cards as it was (#1393); zoomed into a hall's front rows, the canvas's tier a dot's (`data-lod`), its racks reading their loads by the runs of the window's cells, no key sent, and a pan inside the window reading none (D45); the switch counting the view — past 5,000 racks in it shaded, the footer saying more, and a view of fewer drawn though its window's cells hold more — and the wheel out to Fit shading the floor in the cells it opened in (D49); the minimap drawing the floor's whole density wherever the view is, no rack's dot, and on a phone a quarter of the canvas's width at most; a pan past the window read washing the cells not read, under the grid, the paint and the cards, taking no pointer, following the camera, and gone once the window lands (#1398); and the canvas's own paint read through its 2D context, never a screenshot — the density in one of the theme's heat steps, nothing past the racks, and each rack's dot in its load's status token, in both themes (#1395); and, a hall chosen on the rail at Fit, its 2,000 racks' dots, packed a metre or two apart, in their status colours, the dots' paper never a block over them, each hot rack's centre the danger colour, over every neighbour's, and the hall's eyebrow over them, in both themes (ruled 26 Oct 2026, "Legible dots"); `schematic-records.spec.ts` — a rack moved by the mouse where the racks draw as cards kept as a draft while the view goes to the floor's far end, drawn where it was let go on the way back, saved and read back after a remount; and on a phone a rack found by Find and moved across the floor by Details' `x` and `y`, drawn off the window it was read in, saved and read back through its area index, Save reachable with the rack selected (#1395); `schematic-links.spec.ts` — the colours and the caption font the canvas's probe reads for its links are what the page computes for the Plan's links' parts, at rest and lit, in both themes (#1403); `schematic-phone.spec.ts` — on a phone at 390 and 360px and in a 294px parent, in both themes: the row's rail icon, View and history, nothing to drag, the View's tools without Move or Connect, Details' Position, Connect to… and Delete 44px tap targets inside the pane and Connect to…'s list inside the window; one finger panning and two pinching about their midpoint; a run Connect to… records and a Backlog card's Place through Save and a remount; Place with the view's centre panned off the drawing refused in the footer's words, in view beside the open inspector, until Fit; and in a wide window a box narrowed to 294px and widened again, the selection and the draft kept (#1394); and, under `E3_UI_PERF=1` alone (`schematic-perf.spec.ts`, #1393, SC30, SC42), the floor as seeded and filled to its 50,000 racks through its patch doors: wheeled from Fit to 40× and back, and dragged along its rows where they draw as cards, no frame over 50 ms and no long animation frame as its windows land, and where they draw as dots none over 80 ms — the windows landing as the drag moves, their rows decoded on the main thread, a hitch of a frame or two accepted (ruled 25 Oct 2026); and its first paint at Fit, a window the minimap jumps to at the cards' zoom and a pan into cells not read, each at its p50 and p95; the toolbar sweep (`visual-invariants.spec.ts`), the key search's box 28px and centred in the row beside the Sheet's, the Plan's and the Flowchart's, its popover's 32px (`toolbar-key-search.spec.ts`), the touch targets (`toolbar-touch.spec.ts`), the cold load (`builder-loading.spec.ts`), the data centre's shadows (`foundations.spec.ts`) |

The jsdom files lay the canvas out — its box, pointer capture and the element
at a point — through `../schematic.test-utils.ts`, which also gives them the
camera the canvas fits a drawing with (`fitted`, through `fitView`) and the one
it stands at (`cameraOf`), a world point and a tap there under a camera, a zoom
into a box, and an item's card.

`make build` type-checks this package before vite bundles it
(`pnpm typecheck`, #589); `make lint` runs eslint.

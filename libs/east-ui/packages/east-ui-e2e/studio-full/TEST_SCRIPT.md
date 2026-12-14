# Studio — the full by-hand test script

A procedure for trying **every** feature, setting and layout of the Studio
page builder over a real e3, in a real browser, as the people who use it do:
an author who builds pages and a reader who opens them. It runs against the
`studio-full` lab (`studio-full/package.tsx`), whose data is the same in every
deployment, so the numbers below can be checked.

It is written to be handed to someone — or an agent — who has not seen the
Studio before. Nothing here is automated; the showcase's Playwright suite
(`east-ui-showcase/tests/responsive/studio-*.spec.ts`, `snap-grid-*.spec.ts`)
measures geometry and is no substitute for using the thing.

## Contents

1. [Setup](#1-setup)
2. [How to run it and what to report](#2-how-to-run-it-and-what-to-report)
3. [The fixture](#3-the-fixture)
4. [The cases](#4-the-cases) — A Library · B Readers · C A page shown · D Toolbar and panes · E Palette ·
   F Canvas · G Layout tab · H Source, view, kind · I Wells · J Value pills · K Group pills · L Combo series ·
   M Display · N Axes · O A visual's own filter · P Clicks · Q Follows and linking · R Every kind drawn ·
   S Tile states · T Rows and CSV · U Page filters · V Text and components · W History and saving · X Preview ·
   Y Publish · Z Templates · AA Alerts · AB Two tabs · AC Every source · AD Screen sizes and the phone ·
   AE Keyboard · AF What a reload keeps · AG Build a page from nothing
5. [Leads to confirm](#5-leads-to-confirm)
6. [Where things are defined](#6-where-things-are-defined)

---

## 1. Setup

```bash
cd libs/east-ui/packages/east-ui-e2e
make studio-full WS=studio-full-run1     # deploy the lab to a fresh workspace and run it
make page                                # build the harness page
make serve-api                           # e3's server on :3300 (leave running)
make serve-page                          # the page on :4300 (leave running, another terminal)
```

- The e3 CLI starts two runners: `east-node` (the records' indexes) and
  `east-c` (the `ui()` tasks). Both must be on `PATH`; a deploy that fails
  with `spawn east-node ENOENT` or `spawn east-c ENOENT` is missing one.
- The repository and the built page live under `LAB_DIR`
  (`~/.cache/east-ui-e2e` unless given: `make … LAB_DIR=/some/dir`).
- The author's surface: `http://<host>:4300/?task=studio_full_library#studio-full-run1`
- The readers' surface: `http://<host>:4300/?task=studio_full_readers#studio-full-run1`
- The bar over the surface lists the repository's workspaces; the address's
  hash chooses one.

**A run changes the workspace.** Saves, publishes, copies, deletes and alert
firings are kept. Start each full run on a workspace of its own
(`WS=studio-full-run2`, …), and start sections **AA** (alerts), **AB** (two
tabs) and **AG** (from nothing) on a fresh one where the case says so. The
browser keeps things too (the page last shown, unsaved drafts, a reader's
filters, the autosave choice): use a new browser profile, or clear the site's
storage, before a run.

The harness has no theme switch: this script runs in the light theme. The
showcase (`east-ui-showcase`, `#e3/studio/studio/<example>`, `?theme=dark`)
is where the dark theme is checked.

## 2. How to run it and what to report

- **Use it by hand.** Click, drag, type and read the screen. Take a screenshot
  at each expected result that is about how something looks, and zoom in on
  it; a measurement or a DOM read is not a look. Hold a drag mid-gesture and
  look before letting go.
- **Window sizes.** Unless a case says otherwise: a window 1440 px wide or
  more, 900 px tall or more. Section AD gives the other sizes.
- **One case, one verdict**: `pass`, `fail`, `blocked` (say by what) or
  `not run` (say why). A case marked **[probe]** asserts no result: write down
  what happens and say whether a business user would be helped or stopped by
  it.
- **Do not fix anything, and do not change the lab** to make a case pass.
- A label in double quotes is the exact text the Studio shows. Text that
  differs — even in case or punctuation — is a finding. (Small capitals are
  styling: `X AXIS` on screen is the label "X axis".)

Report in two parts:

```markdown
## Results
| Case | Verdict | Evidence | Note |
|------|---------|----------|------|
| A1   | pass    | a1.png   |      |
| F7   | fail    | f7-a.png, f7-b.png | see D-03 |

## Defects
### D-03 — <one line: what is wrong, in the user's words>
- Case: F7 · Severity: S2
- Steps: 1 … 2 … 3 …
- Expected: …
- Actual: …
- Evidence: f7-a.png (before), f7-b.png (after)
- Workspace, browser, window size: …
```

Severity: **S1** a task cannot be finished · **S2** a wrong number, a lost
edit, or a control that does the wrong thing · **S3** confusing, inconsistent
or needs a workaround · **S4** cosmetic.

## 3. The fixture

### 3.1 Sources

Six sources, between them every kind of field and every way a source is bound.

| Source (key) | Bound by | Rows | Date range field | What it is for |
|---|---|---|---|---|
| Orders (`orders`) | `Data.bindPaged` — read a window at a time | 3,000 | Ordered | The large one: every view over a paged source |
| Daily units (`daily`) | `Data.bind` — read whole | 180 | Day | A time series: forecast bands, days with no value |
| Bore readings (`readings`) | `Data.bind` over a **Dict** | 240 | none | Keyed rows, a number x axis, numbers under zero |
| Tickets (`tickets`) | `Record.bind` — a record | 60 | Opened | A record as a source: statuses, people, dates that are none |
| Shipments (`shipments`) | `Data.bind` | 48 | Sent at | A field of every East type, each beside its optional twin |
| Returns (`returns`) | `Data.bind` | **0** | none | What every visual says of no rows |

Dates are bucketed and shown in UTC.

### 3.2 Fields, by kind

A field's **kind** decides which wells take it and how it is placed:
`date`, `text`, `number`, `boolean`, or `other` (a list, a set, a dict, a
struct, a variant whose cases carry data). A closed set of names is `text`.
An optional field is its value's kind.

**Orders** — 16 fields

| Label | Kind | Notes |
|---|---|---|
| Ordered | date | 1 Jan 2025 – 31 Dec 2026; the page's range |
| Shipped | date, optional | none on 120 open orders |
| Order | number (whole) | an ID by its name (`order_id`): never a number axis |
| Region | text | Central, East, North, South, West |
| Channel | text | store, online, phone |
| Customer | text | 24 names, Alder … Zelkova |
| Category | text | Packs, Tents, Boots, Repairs |
| Status | text (closed set) | open, shipped, returned |
| Carrier | text (closed set), optional | road, air, sea; none on 120 |
| Revenue | number, USD | 26.91 – 5,983.65 |
| Units | number (whole) | 1 – 15 |
| Discount | number, percent, optional | none on 1,791; 5% – 45% |
| Margin | number, percent, optional | none on 66; **under zero on 444**; exactly −0.0 on 13 |
| Priority | boolean | true on 403 |
| Gift | boolean, optional | none 1,489 · false 1,246 · true 265 |
| Note | text, optional | none on 2,404 |

**Daily units** — 15 fields: Day (date), Date as text (text — a date as
`2026-07-01`), Weekday (text), Kind (closed set: historic, predicted), Units
(whole number, **optional: none on the 30 forecast days**), Forecast median,
P05, P25, P75, P95 (numbers), Unit price (USD), Temperature (number, **under
zero on 53 days**, −7.28 to 29.78), Revenue (USD, compact), Refunds (USD),
Returns (whole number, compact).

**Bore readings** — 8 fields, keyed `A-000` … `C-079`: Reading (whole number,
an ID by its name), Step (whole number, 0–79), Depth (number, 0–39.5),
Pressure (number), Temperature (number, −6.38 to 21.4, under zero on 43),
Probe (text: Probe A, B, C), Good (boolean, false on 6), Drift (number,
optional, set on 47). **No date field.**

**Tickets** — 12 fields: Ticket (text, `T-1001` … `T-1060`), Subject (text),
Requester (text), Assignee (text, optional: none on 8), Team (text: Billing,
Delivery, Product), Priority (closed set: low, normal, high, urgent), State
(closed set: open, waiting, solved), Opened (date), Closed (date, optional:
none on 34), Age (days) (whole number, 0–58), Escalated (boolean, true on
12), Satisfaction (number, optional: set on 21).

**Shipments** — 17 fields, labelled from their names (the surface gives none):

| Label | Kind | Label | Kind |
|---|---|---|---|
| Sent at | date | Arrived at | date, optional (none on 8) |
| Depot | text | Comment | text, optional (set on 12) |
| Mode | closed set (road, air, sea) | Hold | closed set, optional (customs, weather, address; none on 32) |
| Parcels | whole number | Pallets | whole number, optional (set on 16) |
| Weight | number | Refund | number, optional (set on 6, **all under zero**) |
| Insured | boolean | Signed | boolean, optional (none 8) |
| Labels | other — a list of text | Stops | other — a set of text |
| Charges | other — a dict of numbers | Destination | other — a struct (city, postcode) |
| Proof | other — a variant whose cases carry data (signature, photo, missing) | | |

**Returns** — Returned at (date), Reason (text), Refund (number), Units
(whole number). No rows.

### 3.3 Pages

Project **Trail supply** unless said. A tile's key is given where a case
names it.

| Page | State in the library | What it holds |
|---|---|---|
| Every visual | Live (v1) | 14 visuals over Orders, one of each kind. Starting filter: Ordered in Oct – Dec 2026. Two alerts on "Top customers" |
| Region orders | Live (v1) | A KPI and the orders' records: what a click on a "Top customers" bar opens |
| Forecast | **Live · edited** (v3 live; the draft adds two tiles) | A combo over Daily units: two bands, a dashed median, units split by Kind, price as points on the right axis. The draft adds a temperature area and a line over a number x axis (Bore readings) |
| Tickets desk | Live (v1) | Over the Tickets record: a list whose click selects, a deck, a KPI that asks for a pick, records that follow the list |
| Every field | Live (v1) | Over Shipments: a text block, records of every field a well takes, records of the five `other` fields, a column chart, a pie |
| States on purpose | Live (v1) | Tiles that cannot draw, each for its own reason (section S) |
| Layout lab | **Draft**, never published | Placements sized every way; three visuals over the source with no rows |
| KPI over a chart | a **template** | A KPI over a column chart |
| Ledger | Live (v1), project **Finance** | The orders' records |

### 3.4 Components and alerts

- **Revenue total** — framed; tags `money`; collections Sales.
- **Daily table** — framed; as tall as its rows; tags `rows`; collections Sales, Forecast.
- **Refunds (bare)** — no frame; least height 80 px; tags `money`.
- **Old total** — withdrawn (`deprecated`): no palette offers it; its placement on States on purpose draws on.
- **Twin note** — listed twice on purpose: its placement says so.
- Alert **Customer over 40,000** on Every visual › Top customers — watching.
- Alert **Customer over 500,000** on the same tile — paused.

### 3.5 Reference values

Computed from the lab's data outside the Studio. A visual that shows another
number is wrong, or is narrowed by something the case did not mention.

| What | Value |
|---|---|
| Orders, all rows | 3,000 orders · revenue 2,739,014.57 · units 19,132 · 24 customers |
| Orders by year | 2025: 1,500 orders, 1,281,521.15 · 2026: 1,500 orders, 1,457,493.42 |
| Orders by region (count) | Central 528 · East 594 · North 657 · South 610 · West 611 |
| Revenue by region | Central 480,950.07 · East 530,638.10 · North 584,504.64 · South 555,878.66 · West 587,043.10 |
| Revenue by category | Tents 1,218,651.24 · Boots 804,600.78 · Packs 646,124.96 · Repairs 69,637.59 |
| Orders by status / carrier | shipped 2,689 · returned 191 · open 120 / road 2,048 · air 571 · sea 261 · none 120 |
| Orders by channel | store 1,496 · online 998 · phone 506 |
| Mean margin, all rows | 20.71% (over the 2,934 that have one) |
| Revenue per unit, all rows | 143.16 |
| Top customers, all rows | Rowan 129,956.42 · Ironbark 129,483.39 · Spruce 129,346.85 · Karri 126,193.19 · Elm 125,441.87 · Oak 124,736.32 · lowest Yew 88,774.65 |
| **Oct – Dec 2026** (Every visual's starting filter) | 378 orders · revenue 437,390.83 · units 2,919 · mean margin 18.82% |
| … a year before (Oct – Dec 2025) | 378 orders · revenue 401,251.05 |
| … the period before (Jul – Sep 2026) | 378 orders · revenue 383,166.68 |
| … revenue by month | Oct 132,429.41 · Nov 149,329.70 · Dec 155,631.72 |
| … revenue by category | Tents 199,815.11 (46%) · Boots 113,107.38 · Packs 113,001.09 · Repairs 11,467.25 |
| … revenue by region | South 103,923.79 · North 92,366.98 · West 84,717.11 · East 83,724.74 · Central 72,658.21 |
| … top customers | Rowan 30,378.74 · Elm 28,994.02 · Quince 28,946.20 · Zelkova 27,568.55 · Birch 23,333.07 · Larch 22,418.41 · the other 18: 275,751.84 |
| … orders, region × month (Oct, Nov, Dec) | Central 23, 21, 19 · East 26, 24, 27 · North 36, 27, 28 · South 25, 29, 23 · West 18, 22, 30 |
| … South: revenue per unit | 165.75; South › Packs 89.72 (under the goal of 120) |
| Daily units | 180 days, 1 Jul – 27 Dec 2026 · 150 historic, 30 predicted · revenue 617,518.74 · refunds 5,843.88 · returns 369 · units 20,796 |
| Daily returns by weekday | Fri 54 · Mon 47 · Sat 68 · Sun 51 · Thu 46 · Tue 57 · Wed 46 |
| Bore readings | 240 · 80 a probe · 6 not good · pressure 100.62 – 488.60 |
| Tickets | 60 · open 21, waiting 13, solved 26 · low 12, normal 26, high 16, urgent 6 · Billing 22, Delivery 19, Product 19 |
| Tickets by team | Billing: mean age 25.73, mean satisfaction 2.25 · Delivery: 34.32, 2.88 · Product: 34.63, 3.70 · every team's worst priority is urgent |
| Tickets by assignee | Ana 12 · Ben 11 · Chen 15 · Dee 14 · none 8 |
| Shipments | 48 · road 34, air 11, sea 3 · hold: none 32, customs 6, weather 6, address 4 · parcels: road 235, air 93, sea 18 · pallets: road 25, air 12 |
| Returned orders | 191 |

---

## 4. The cases

### A. The author's library

Open the author's surface.

| Case | Steps | Expected |
|---|---|---|
| A1 | Look at the cards. | Eight page cards: Ledger first (project Finance), then Trail supply's in name order — Every field, Every visual, Forecast, Layout lab, Region orders, States on purpose, Tickets desk. No template among them. |
| A2 | Read each card's face. | Title; a status pill — "Live" on six, "Live · edited" on Forecast, "Draft" on Layout lab; one line summing its tiles by kind; its tags as chips; a byline "{project} · {N} components" ("1 component" for one). The preview is the page's layout as boxes. A published page's card draws its **live** layout: Forecast's shows two tiles, not four. |
| A3 | Read each card's actions. | A published page: "Open", a pen named "Edit {title}", and a More named "More for {title}". Layout lab (never published): "Edit" and More, and no pen. |
| A4 | Toolbar: press "Templates", then "Pages". | A switch named "Pages or templates". Templates shows one card, "KPI over a chart", with no pill, its action "Start a page". Pages returns the eight. **[probe]** whether the choice survives a reload. |
| A5 | Narrow by the rail: Project = Finance; clear; Tag = weekly; clear; Name search "field". | Finance leaves Ledger alone. Tag weekly leaves Every visual and Forecast. "field" leaves Every field. Each clears back to eight. |
| A6 | Narrow to nothing (Name search "zzz"). | "No pages match the filters" and "Change or clear the filters to see more pages.", with a way to clear them. |
| A7 | With Project = Finance chosen in the rail, read the New button. Clear the rail and read it again. | "New page in Finance"; then "New page". |
| A8 | Press "New page". Read the popover before typing. | Head "New page". A name field with the placeholder "Page name", focused. "Starts as a blank grid." A "Project" field holding "Trail supply". A tags field with the help "A word or two each, to find the page by." "Cancel" and "Create page". **[probe]** whether "Give the page a name to create it." is already showing before anything was typed or pressed, and whether that reads as a scolding. |
| A9 | Press Enter with no name. Type a name, clear Project, press Enter. | "Give the page a name to create it." Then "Give the page a project to create it." No page is made. |
| A10 | Name it `Every visual` (a name in use), press "Create page". | Refused with "Every visual is already a page or a template here." The popover stays; no second card appears. |
| A11 | Name it `KPI over a chart` (the template's name). | Refused the same way: a name is its own across a project's pages **and** templates. |
| A12 | Name it `Notes`, add the tags `one` and `two words`, press "Create page". | The builder opens on an empty page (section F). Back in the library a card "Notes" shows "Draft", both tags, "Trail supply · 0 components" or "Empty page". |
| A13 | "New page", name `Elsewhere`, Project `Finance`, create; go back. | The card is under Finance, beside Ledger. |
| A14 | Templates → press the template's card. | The New page popover opens saying "Starts from KPI over a chart." Create `From template`: the builder opens with a KPI over a column chart. |
| A15 | Card More on Every field. | "Duplicate…", "Save as template…", then, apart, "Delete…" (marked as destructive). |
| A16 | More → "Duplicate…". | A popover "Duplicate · Every field", the name prefilled "Every field copy", a Project field, the hint "Copies it as last saved. The copy starts as a draft.", the button "Duplicate". Duplicate: the copy opens in the builder with the same tiles; in the library it is a "Draft". |
| A17 | Duplicate Forecast (Live · edited). | The copy holds the **draft's** four tiles (as last saved), not the live two. |
| A18 | Duplicate a page into project `Finance`. | The copy's card is under Finance; the original is unchanged. |
| A19 | More → "Save as template…" on Tickets desk; accept the name. | The name is prefilled "Tickets desk template". After saving, Templates shows it; Tickets desk is unchanged. |
| A20 | More → "Delete…" on the copy made in A16 (a draft). Read, then "Cancel". | Head "Can't be undone", "Delete {title}?", "It was never published: no reader loses it.", the button "Delete page". Cancel deletes nothing. |
| A21 | Delete the copy for real. | The card goes. A band over the library says "{title} deleted." and can be dismissed. |
| A22 | "Delete…" on Region orders (published; another page opens it). Read, then Cancel. | "Readers lose it now, with its live version, v1." and "A visual that opens it will show No page." |
| A23 | "Delete…" on Every visual. Read, then Cancel. | It also says its alerts go: "Its 2 alerts go too." (with "its draft" or unsaved changes named too, where it has them). |
| A24 | Delete a template (the one made in A19). | "Pages started from it keep what they took.", the button "Delete template". `From template` (A14) still opens with its tiles. |
| A25 | Press "Open" on a card, then "Back to library". | The library returns. **[probe]** where the keyboard focus is: on the card that was opened (Enter opens it again), or lost. |
| A26 | Open a page, then reload the browser. | The same page is shown again, not the library. |
| A27 | Tab through the library with the keyboard alone. | Every control is reached in reading order; each has a visible focus ring; Enter and Space press it. |

### B. The readers' library

Open the readers' surface.

| Case | Steps | Expected |
|---|---|---|
| B1 | Look at the cards. | Only published pages: Ledger, Every field, Every visual, Forecast, Region orders, States on purpose, Tickets desk. **No** Layout lab, no pages made as drafts in section A. |
| B2 | Look for an author's controls. | No "New page", no "Templates", no status pill, no pen, no More. Each card's one action is "Open". |
| B3 | Open Forecast. | The **live** version: two tiles. The bar holds "Back to library" alone — no pill, no View/Edit, no More. |
| B4 | Open Every visual; click a bar, a slice, a row; add and remove a filter. | Everything a reader does on a page works (sections P, U). Nothing offers to edit. |
| B5 | As an author in another tab, publish a change to a page (section Y). Return here and reopen it. | The reader sees the new version without redeploying; after a reload at the latest. |
| B6 | As an author, delete a published page; return here. | Its card is gone after a reload at the latest. |
| B7 | **[probe]** Open a page whose alert fires (Every visual). | Whether a reader's visit writes the firing, and whether a reader sees the bell and the banner (section AA). |

### C. A page shown in the library's frame

Author's surface.

| Case | Steps | Expected |
|---|---|---|
| C1 | Open Every visual. | Bar: "Back to library", the pill "Live", a switch "View or edit" with "View" pressed and "Edit", and a More at the far end. Under it the page's filters, then the page. |
| C2 | Open Forecast. | The pill reads "Published · draft has changes". The first half of the switch reads "Published"; hovering it says "Shows the version last published. The draft's changes show once it is published." The page shows the two live tiles. |
| C3 | Press "Edit". | The builder, on the **draft**: four tiles. The pill reads "Live · edited". |
| C4 | Press "Published" (or "View"). | Back to the live two tiles; no edit was lost. |
| C5 | In the builder make one change, do not save, switch to View. | The Edit half is named "Edit, 1 unsaved change" (2: "changes"). Switch back: the change is still there. |
| C6 | On Layout lab (a draft) press "View". | "Layout lab is not published yet" and "Publish it to show it here." |
| C7 | More, on a page shown. | "Duplicate…" and, apart, "Delete…". Each does what it does on a card (A16, A20). **[probe]** A card's More also offers "Save as template…" (A15): is its absence here noticed? |
| C8 | Delete the page that is shown. | The library returns with the "{title} deleted." band. |
| C9 | Narrow the window to under 600 px while a page is shown. | "Back to library" becomes an arrow alone, named by those words; the switch becomes two icons; nothing overlaps or leaves the row. |

### D. The builder: toolbar and panes

Open Every visual and press "Edit". Window at least 1700 px wide for D1.

| Case | Steps | Expected |
|---|---|---|
| D1 | Read the toolbar, left to right. | "Back to library" · the status pill · "View"/"Edit" · "20 px grid · snap on" · a width readout "{n} px" · Zoom ("Zoom out", a %, "Zoom in") · an issues chip ("0 issues") · "Undo", "Redo", "Discard", "Save" with a chevron named "Automatic saving" · "Design width": "Desktop", "Tablet", "Mobile" · "Save as template" · "Preview" · "Publish…" · More. |
| D2 | Narrow the window slowly from 1700 px to 600 px. Stop at each change. | Nothing ever overlaps, wraps or is cut, and parts fold in about this order: the grid chip, the readout, the saved time; the design widths to icons; Zoom into a "View" chip (which then also lists the design widths); "Save as template", "Preview", "Publish…" into More; the status; Undo/Redo/Discard/Save last. Every folded control is still reachable and named. |
| D3 | Zoom out to its least, in to its most. | 50% to 150% in steps of 10. "Zoom out" is off at 50%, "Zoom in" at 150%. The canvas scales; the tiles keep their proportions; the grid stays aligned with the tile edges. |
| D4 | Design width: Desktop, Tablet, Mobile. | The page is laid out at 1440, 1024, 390 px, centred. The readout follows, and says " · fixed widths squeezed" or " · one column" where that is so. Mobile is one column. Nothing is saved by switching. |
| D5 | Collapse and expand the left pane and the inspector (the chevrons). | Named "Collapse Components"/"Expand Components" and "Collapse Inspector"/"Expand Inspector". The canvas takes the room. The collapsed rail is itself a button. |
| D6 | Narrow the window until the canvas would be under 480 px beside both panes. | A pane becomes an overlay over the canvas with a dimmed backdrop; Esc and a click on the backdrop close it. |
| D7 | With nothing selected, read the bar over the canvas and the inspector. | "No selection" and "Click a component on the grid to arrange it". Inspector: "Nothing selected" and "Click a component on the grid to see what it reads and its layout." |
| D8 | Select a tile; read the same two places. | The bar shows the tile's icon and name. The inspector shows "Selected visual" (or "Selected component", "Selected text", "Selected group"), the name, and for a visual a line of keys like `chart · column · orders`. Two tabs: "Configure" and "Layout". |
| D9 | Select a visual while on Layout; then a component; then a visual. | Selecting a visual or a text shows Configure. Selecting a component keeps the tab that was showing. **[probe]** whether being moved off Layout surprises. |
| D10 | More, in the builder at full width. | "Duplicate…" and "Delete…". When the toolbar is folded (D2) it also holds "Save as template…", "Preview", "Publish…". |

### E. The palette

| Case | Steps | Expected |
|---|---|---|
| E1 | Read the left pane. | Tab "Components". A search "Search 19 components…" (14 visuals and 5 developers' cards). Two groups: "Visuals · you configure" (14: KPI, Column, Bar, Line, Area, Combo, Scatter, Pie, Records, Summary, Pivot, List, Deck, Text) and "Built by developers". |
| E2 | Read the developers' group. | Revenue total, Daily table, Refunds (bare), and Twin note **twice**. No "Old total" (withdrawn). Each card says what it reads ("Full daily") or "no data", and carries a lock named "Logic fixed by the developer". |
| E3 | Search "tab", then a word nothing matches. | "tab" leaves Daily table. No match: "No matches" and `Nothing matches "…"`. Clearing restores all. |
| E4 | The "Group by" menu: each choice. | "Configured by" (the default), "Category", "Tags", "Collections", "None". Under Category the developers' cards sit under Display and Collections. Under Collections, Daily table appears in both Sales and Forecast. |
| E5 | The "Filter" menu: choose a tag, then a collection; clear. | The cards narrow; the button counts the filters; a foot says how many are hidden, with "Show all"; "Clear filters" restores. |
| E6 | Click a visual card (do not drag). | **[probe]** Nothing is placed. Is it clear that a card must be dragged? |
| E7 | Click the Revenue total card while Layout lab is open. | **[probe]** Whether the card's first placement on the page is selected, and whether the card says it is on the canvas and how many times. |
| E8 | Open a page whose every visual reads a listed source, then remove every source-reading tile. | The visual cards stay offered (the surface lists sources). |

### F. The canvas: place, move, resize, remove

Use a new page (`New page` → `Canvas`) unless a case names another.

| Case | Steps | Expected |
|---|---|---|
| F1 | Look at the empty page. | A dashed zone "Drag from the library" over a 20 px grid. No filters rail. |
| F2 | Drag the Column card over the page and hold. | The zone reads "Drop here", and "Drop component here" under the pointer. A ghost of the card follows the pointer. |
| F3 | Drop it. | A tile fills the page: "Add fields to draw it", a ticked "Pick a source", "A field in X axis", "A number in Values". The toolbar counts one unsaved change. A "Starting filters" rail appears. **[probe]** The new tile is not selected: is it clear what to do next? |
| F4 | Drag the KPI card over the tile's **right** side, hold, drop. | While held, a line with a "+" marks the tile's right side and the announcement names it ("right of …"). Dropped, the two share the row. |
| F5 | Drag Bar to each of: the tile's left side, above it, below it, the page's top edge, foot, left edge, right edge, the gap between two tiles. Hold each before dropping. | Each has its own mark, drawn **over** the tiles and their handles, never under. The drop lands where the mark was. Undo after each. |
| F6 | Drag Text into the row; drag List to the page's side. | Text arrives saying "Write here what the page says." A KPI or a text dropped into a column is as tall as its content. A list or a deck dropped at the page's side is 320 px wide. |
| F7 | Drag an existing tile by its body to another place. Hold mid-drag. | The same marks as a card's. The tile's old place closes up; no empty group is left behind; one Undo puts it back. |
| F8 | Select a tile. Read its frame. | A badge "{name} · {width} × {height}" — sizes as "50%", "320 px", "content" or "fill". A bar of buttons: "Edit"; for a visual "Link on the canvas" and, once it has a field to click, "Add a linked visual"; "Duplicate"; "Remove from page". Handles on the right edge, the bottom edge and the bottom-right corner. |
| F9 | Drag the right-edge handle. | Named "Drag to change width". The width follows in whole grid cells; the badge follows as you drag; the neighbour gives or takes the room. Esc mid-drag puts it back. |
| F10 | Drag the bottom handle; then the corner. | "Drag to change height"; "Drag to change width and height". A height dragged on a tile sized by its content becomes a fixed px height. |
| F11 | Try the top edge, the left edge and the other three corners. | **[probe]** They do not resize. Do they look as if they should? |
| F12 | Drag a handle less than half a cell. | Nothing changes and no undo step is added. |
| F13 | After any resize, look at every tile's edges against the grid (zoom the screenshot). | Left, right, top and bottom edges sit on grid lines, at Desktop and Tablet widths. |
| F14 | "Duplicate" on a tile. | A copy to its right, or below when there is no room; the copy is selected; one undo step. |
| F15 | "Remove from page"; then the Delete key on another selected tile. | The tile goes; a group left empty goes with it; one Undo each. |
| F16 | Click empty canvas. Press Esc with a tile selected. | Both clear the selection. |
| F17 | Arrow keys with a tile selected; `[` and `]`; `{` and `}`. | Arrows move the **selection** to a neighbour. `[` / `]` change the width by a cell, `{` / `}` the height. |
| F18 | With the keyboard alone, try to move a tile to another place, and to place a palette card on the page (Tab to it; Space, Enter, the arrows). | **[probe]** Whether either can be done without a pointer, and if so whether Esc cancels and a screen reader is told each step. |
| F19 | Open Layout lab in Edit. Select the row that holds the text and the two components (inspector → Layout → "Within"). | The group is outlined with handles and a badge, named "Row" or "Column" with "N across" / "N down". It has no "Remove" and Delete does nothing to it. |
| F20 | Design width Mobile. Try to drag a tile and to resize one. | One column: no handles, no drag. **[probe]** Is it said anywhere why? |
| F21 | Design width Tablet on Layout lab. | Fixed widths give way (the readout says so; the badge reads "320 px (… now)"). Nothing overlaps; no tile is narrower than its content can bear. |
| F22 | Scroll a long page (Every visual) in the builder with a tile selected. | The selection frame, badge and bar stay on their tile; the toolbar and panes stay put. |

### G. The Layout tab

Open Layout lab in Edit; select a tile; inspector → "Layout".

| Case | Steps | Expected |
|---|---|---|
| G1 | Read the tab for the first text tile. | "Within": the groups that hold it, outermost first. "Width" and "Height", each a strip "Share", "Fixed", "Content", "Fill" with the current one pressed and, for Share and Fixed, an amount ("320 px", "100%"). "Arrangement": "Across", "Down", "Make shares equal", off for a tile, with "A group's own: pick one under Within". |
| G2 | A tile that sits on the page itself (Every field's records). | "Within" shows "Page" alone, off. |
| G3 | Press a group's name under "Within". | That group is selected: "Selected group", its Arrangement now on. |
| G4 | Width → each of Share, Fixed, Content, Fill, on a tile in a row of three. Undo between. | **Share**: a percentage of the row; the amount edits it. **Fixed**: px; the note "A screen too narrow for it takes it down". **Content**: as wide as what it holds. **Fill**: the room the others leave. The same four choices are offered on **every** tile, wherever it sits. The badge and the canvas follow at once. |
| G5 | Height → each of the four, on a tile in a column. | The same four. Fixed shows "A screen too short for it takes it down". A chart, a table or a list given Fill fills the height the row leaves; one given Content takes its own. |
| G6 | Amount: type `40` Enter (Share). Type `333` Enter (Fixed). Type `0`. Type `abc`. Press ↑ and ↓. Press Esc mid-edit. | Share steps by 5 between 5 and 100; Fixed by 20 between 20 and 4,000 and lands on a whole cell (333 → 340 or 320). 0 and letters are refused or clamped, never saved as they are. Esc puts back the number. **[probe]** each of these: is the clamp said? |
| G7 | Give two tiles in a row Fill width. | They share the room left equally. |
| G8 | Give every tile in a row a Fixed width narrower than the row. | The row keeps empty room; nothing stretches. |
| G9 | Group selected: "Across" ↔ "Down". | The group's tiles turn from a row to a column and back; sizes stay sensible. |
| G10 | Group selected: change one tile's share so the row no longer sums to 100, then "Make shares equal". | Every share in the group becomes equal. |
| G11 | A tile with nothing under it, Height → Fixed 400 px. | It is 400 px tall; the page below is empty. |
| G12 | Component tiles: Refunds (bare) Height → Fixed 40 px; Revenue total Height → Fixed 40 px. | Neither is laid out lower than its least height (80 px for Refunds (bare), 160 px for the others). |
| G13 | Daily table (180 rows): Height Content, then Fixed 300 px, then Fill in a row 480 px tall. | Content: bounded — the page does not grow by 180 rows without limit **[probe: what bounds it]**. Fixed and Fill: the table scrolls inside its tile. |
| G14 | Every change in G4–G13. | One undo step each. Publish's change list calls it "Resized" (section Y). |
| G15 | **[probe]** Look for a way to set a tile's title, its order, or a least/greatest size from this tab. | None is offered. Note whether a title can be set anywhere. |

### H. Configure: source, view, kind

New page; drop a Column card; select it; inspector → "Configure".

| Case | Steps | Expected |
|---|---|---|
| H1 | Read the tab top to bottom. | "Source", "View", then the kind strip (labelled "Chart" or "Table"), the wells, then sections "Filter", "Display", "Axes", "Clicks and links", "Alerts", "{Source} fields". KPI has no Display. Pie and the non-charts have no Axes. |
| H2 | Open "Source". | Six sources by name with icon and description: Orders, Daily units, Bore readings, Tickets, Shipments, Returns. A search "Find a source". |
| H3 | With fields placed from Orders, change Source to Tickets. | **[probe]** What happens to pills whose fields Tickets lacks: each should say "{Source} has no field {field}. Pick another or remove it.", and the tile "needs a field". |
| H4 | "View": hover each of the five. | Tooltips "KPI", "Chart", "Table", "List", "Deck". Under it: "Switching view resets the wells." |
| H5 | Fill a chart's wells, switch View to Table and back to Chart. | The wells are empty after each switch (the hint said so). The source, the visual's own filter, its click and what it follows are kept. Chart returns as Column; Table starts as Records. One Undo restores the wells. |
| H6 | Chart kinds: hover each of seven. | "Column", "Bar", "Line", "Area", "Combo", "Scatter", "Pie". The hint under the strip changes: "Column · categories or periods side by side", "Bar · categories compared by length", "Line · a value over time", "Area · a value over time, filled to its base", "Combo · lines, points, areas, columns and bands on one x axis", "Scatter · one point per group, at two values", "Pie · one value's shares of its total". |
| H7 | Table kinds. | "Records", "Summary", "Pivot", by name. |
| H8 | With X = Ordered (Month), Values = Revenue and Units, Split by empty: switch Column → Bar → Line → Area. | X, Values, Stack, Legend and the axes carry over each time; the tile redraws as that kind. |
| H9 | From that Line, switch to Combo. | Each value becomes a series drawn as a **Column**. **[probe]** A line became columns: is that what a user expects? |
| H10 | Combo → Scatter. | Point = the x field; X and Y = the first two values (a count where one is missing). |
| H11 | Column → Pie. | Slices = x; Value = the first value. |
| H12 | Records (Columns: Region, Category, Revenue) → Summary → Pivot → Records. | To Summary/Pivot the first two columns become the groups. Back to Records the groups' fields become columns. |
| H13 | Every switch in H5–H12. | One undo step each; Undo restores exactly what was there. |
| H14 | Close and open each section's heading. | It folds. Closed, the heading says what is set (" · legend hidden", " · value, x", " · opens Region orders", " · 2 alerts"). Open or closed is remembered while the builder is open. Axes starts closed unless an axis has something set. |

### I. Wells

For each kind, place the fields named, then try the ones it must refuse.

| Kind | Wells (label — what it takes) |
|---|---|
| KPI | "Value" — one value · "Compare with" — optional value · "Trend" — optional, **a date only** |
| Column, Bar, Line, Area | "X axis" — one group · "Values" — a list of values, held to one while Split by is set · "Split by" — optional field |
| Combo | "X axis" — one group · "Series" — a list |
| Scatter | "Point" — one field · "X" — one value · "Y" — one value · "Colour by" — optional field |
| Pie | "Slices" — one group · "Value" — one value |
| Records | "Columns" — a list of **any** field, `other` kinds included · "Sort by" — optional |
| Summary | "Rows" — up to **2** groups · "Values" — a list |
| Pivot | "Rows" — one group · "Columns" — one group · "Value" — one value |
| List | "Item" — one group · "Caption" — optional, any field · "Values" — up to **2** |
| Deck | "Item" — one group · "Caption" — optional, any field · "Metrics" — up to **4** · "Status" — optional, **text only** · "Fill" — optional value · "Group by" — optional field |

| Case | Steps | Expected |
|---|---|---|
| I1 | For **each** of the 13 kinds: start from a new card and fill every well from Orders, using the slot ("Add a field" / "Add a value"). | The tile draws as soon as its needed wells are filled; until then it lists what is missing ("A field in {well}", "A number in {well}"). Needed: charts X axis + Values; Combo X axis + Series; Scatter Point; Pie Slices; Records Columns; Summary Rows + Values; Pivot Rows + Columns; List and Deck Item. A KPI is never empty: it draws a count at once. |
| I2 | Open a slot's chooser. | Head: the well's name. A search "Find a field". Sections "Dimensions" then "Numbers". A foot naming the keys (move, Enter chooses, Esc closes). **[probe]** For a value well, are the numbers easy to reach, or under a long list of dimensions? Is the search focused on open, so typing finds at once? |
| I3 | In a chooser, look for fields the well refuses (Shipments: Labels, Stops, Charges, Destination, Proof in an X axis). | Listed as refused, with "{well} cannot take {field}", and not choosable. |
| I4 | Open "{Source} fields" at the foot of the tab. | Every field of the source with its kind's mark; "In use" on those placed; a search; "Drag a field onto a well." |
| I5 | Drag a field from that list over each well and hold. | The well it may go in reads "Add {field} to {well}"; one that refuses reads "{well} cannot take {field}"; a full one "{well} takes no more". An empty slot reads "Drop {field} on {well}". Dropping on a refusing well does nothing. |
| I6 | Fill a list well to its limit (Summary Rows: 2; List Values: 2; Deck Metrics: 4) and try one more. | No slot is offered past the limit; a drop is refused with "{well} takes no more". |
| I7 | Column chart: put two values in Values, then a field in Split by. | Values draws the first value only, and the Values well says "Values takes the first value only". Remove Split by: both values draw again. |
| I8 | Reorder pills in a list well: drag by the grip; then ⌥↑ / ⌥↓ on a focused pill. | The order changes, and the legend, the columns or the series follow. Focus stays on the moved pill. |
| I9 | Press × on a pill in an optional well, a list well, and a **required single value** well (Pie's Value, KPI's Value). | Optional and list: the pill goes. Required value: it becomes a Count and the well never shows an empty slot. **[probe]** does it read as if nothing happened? |
| I10 | Press × on the X axis of a daily chart, then put the same date back through "Add a field". | The field returns grouped by **Month** — the default for any date — whatever it was before. **[probe]** A chart of days collapses to one or two points: is it clear the pill's "Month" chip is what to change? |
| I11 | Click a single pill's kind mark (named "Change {name}"). | The chooser opens to swap the field in place; the pill's other settings are kept where they still apply. |
| I12 | **Every field kind, placed fresh** — for each row of the table below, drop the field on a Column chart's X axis, then on its Values, and read the pill. | See the table. |

Default pills (I12):

| Field (source) | On X axis (a group) | On Values (a value) |
|---|---|---|
| Ordered (Orders) — date | chip "Month"; Order "Time order" | "Distinct" |
| Shipped (Orders) — optional date | chip "Month"; a group for the orders with none **[probe: how is it named?]** | "Distinct" |
| Region — text | no chip; Order "High first" | "Distinct" |
| Status — closed set | as text | "Distinct" |
| Carrier — optional closed set | as text; a group for none | "Distinct" |
| Note — optional text | as text; a group for none (2,404 rows) | "Distinct" |
| Revenue — decimal | no chip; Order "Value order" (thousands of groups: see I13) | "Sum" |
| Units — whole number | no chip; "Value order"; 15 groups | "Sum" |
| Discount, Margin — optional numbers | "Value order"; a group for none | "Sum" |
| Order — a whole number named as an ID | "Value order" | "Sum" **[probe: a sum of IDs is offered]** |
| Priority — boolean | Order "High first"; two groups | "Distinct" |
| Gift — optional boolean | three groups: true, false, none | "Distinct" |
| Date as text (Daily units) — text that looks like a date | text: no "Month" chip, "High first" | "Distinct" |
| Labels, Stops, Charges, Destination, Proof (Shipments) — other | **refused** | **refused** |

| Case | Steps | Expected |
|---|---|---|
| I13 | X axis = Revenue on Orders (nearly 3,000 different values). | The chart draws at most 500 groups and says so ("Showing 500 of …" groups); the builder stays responsive. |
| I14 | Records → Columns: add Labels, Stops, Charges, Destination, Proof from Shipments. | Accepted (Columns takes any field). The cells read like "2 labels", "2 stops", "2 entries", "Eastwood · 2122", "photo · 1", and "no data" where there is none. |
| I15 | List or Deck → Caption: a struct (Destination) and a list (Labels). | Accepted; the caption reads as in I14. |

### J. Value pills

Column chart over Orders, X = Region, Values = Revenue. Click the pill (or its edit button, "Edit {name}").

| Case | Steps | Expected |
|---|---|---|
| J1 | Read the pill's face and its settings. | Face: the field's name and the chip "Sum". Settings open **in place** under the pill — not in a popover — headed "Aggregate", and only one pill is open at a time. |
| J2 | Choose each aggregate: Sum, Mean, Min, Max, Distinct, Count. | The chip follows. The tile's title and legend name it "Revenue", "Average revenue", "Lowest revenue", "Highest revenue", "Different revenues", and for a count the rows' name. Check North: sum 584,504.64; count 657. |
| J3 | "Per another field…" → Units. | A chooser headed "Per", section "Numbers", every number field but Revenue. The chip reads "Per Units"; the value is named "Revenue per unit". North ≈ revenue ÷ units of North; all rows 143.16. |
| J4 | After choosing Count, open the aggregates again. | **[probe]** Only "Count" is offered: getting Sum back means placing the field again. Is that a trap? |
| J5 | A text field's value (Values = Customer). | Only "Distinct" and "Count". |
| J6 | "Period": "Current", "Prev", "Yr ago". | On a page with a date filter (Every visual): the value is measured over the period before, or a year before — check against 3.5 (383,166.68 / 401,251.05 for revenue). The pill notes "previous" / "year ago". Without a date filter the tile says "Comparing periods needs a date filter on Orders" and "Filter the page by date to compare it with another period." |
| J7 | "Goal": press "Set", type `100000`; then clear it. | Unset it reads "Not set" with "Set". Set: a goal line labelled "goal 100k" on a chart; the pill notes "goal 100k"; in a Summary a miss is marked "below goal". "Clear Goal" removes it. |
| J8 | "Better": "Higher", "Lower". | With a goal, the wrong side of it is the negative colour: under it for Higher, over it for Lower. A KPI's change turns from good to bad accordingly and says "lower is better". |
| J9 | "Format": "Auto", "Number", "Percent", "Money". | Help: "Auto shows it as its field's format says." Auto on Revenue is USD; on Margin a percent. Number shows a plain number; Percent a share; Money opens "Currency code". |
| J10 | Money: type `aud`; then `AU`; then `12`. | `aud` becomes AUD and the unit follows. A wrong code is refused with "A currency's code is three letters, as AUD" and is not saved. |
| J11 | "Label": type `Sales`; clear it. | The legend, the axis title, the column header and the tile's own title use it; cleared, the name returns. |
| J12 | Enter or Space on a focused pill; Esc inside its settings. | Enter/Space open and close. Esc closes and returns focus to the pill's edit button. |
| J13 | Every setting in J2–J11. | One undo step each. |

### K. Group pills

Column chart over Orders, Values = Revenue.

| Case | Steps | Expected |
|---|---|---|
| K1 | X = Ordered. Open the pill. "Period": "Day", "Week", "Month", "Qtr", "Year". | The chip follows, and so does the tile's name ("Revenue by day", "… by week", "… by month", "… by quarter", "… by year"). Month: 24 columns; Qtr: 8, labelled like "Q1 2025"; Year: 2 (1,281,521.15 and 1,457,493.42). Day: at most 500 are drawn, and the tile says how many of how many. |
| K2 | X = Region (text). Open the pill. | No "Period" (a date's alone). |
| K3 | "Order": each of "High first", "Low first", "A to Z", and "Time order" (a date) or "Value order" (a number or text). | Region High first: West, North, South, East, Central (by revenue). A to Z: Central … West. A date in "High first" orders its months by value, not time. |
| K4 | "Keep the first": Set → 3. | Help: "Empty keeps every group; the rest fold into Other." Three bars and "Other 2" (the count of what it holds), in the muted colour; the pill notes "top 3 + Other". Other's value is the rest's total. |
| K5 | Keep the first = 0; a negative; 1.5; clear. | Least 1; a bad value is refused, not saved. Clear returns every group. |
| K6 | Keep the first on a date axis; on a number axis. | **[probe]** What "first" means there, and whether Other makes sense on a time axis. |
| K7 | X = Units (a whole number), Order "Value order". | Columns at 1 … 15 in number order. |
| K8 | Split by = Region on a Column chart; Display → Stack "Stacked". | A stacked split draws its first two values and "Other". Clustered draws each value its own series. **[probe]** Three regions folded into Other: is that expected, and can it be changed? |

### L. Combo series

Open Forecast in Edit and select "Units and forecast"; or build one: Combo over Daily units, X = Day by Day, Series = Units.

| Case | Steps | Expected |
|---|---|---|
| L1 | Add a series from a number field. | It arrives as "Line + points", on the left axis, in the legend, not split. |
| L2 | Open a series pill. Read its settings. | The aggregates; "Draw as" with six marks; "Axis": "Left", "Right"; "In legend" (a switch); "Split by"; two folds, "Style" and "Goal and format", both closed each time the settings open. |
| L3 | "Draw as": each of "Line", "Line + points", "Points", "Area", "Column", "Band". | The hint under it: "Line · a continuous trace", "Line + points · a trace with a dot at each bucket", "Points · a dot at each bucket", "Area · filled down to zero", "Column · bars side by side or stacked", "Band · shaded between this value and High". The chip on the pill follows; the tile redraws. |
| L4 | Band, before choosing High. | A field "High" reading "Pick a number field" with the hint "A band draws nothing until High is set." The pill notes "needs high"; the well says "{name} is a band with no High field — open it to pick one." |
| L5 | High = P95 for a band whose value is P05. | A shaded band between the two. High keeps the low value's aggregate. |
| L6 | "Axis" → "Right". | A second axis on the right with its own scale; the legend marks the series "… · right"; the pill notes "right". |
| L7 | "In legend" off. | The series draws; the legend has no row for it. |
| L8 | "Split by" on the Units series: open it. | "None", then "Dimensions" — **text fields only** (Weekday, Kind, Date as text). Choose Kind: two lines, "… · historic" and "… · predicted". The pill notes "split by Kind". |
| L9 | With the split set, style one value: predicted → Dash "Dashed", Opacity 0.6. | Rows for the split's values; each row's style form starts "As the series" for Colour, Dash and Curve. Only the predicted line changes. "Find a value" finds a value not listed. |
| L10 | "Style", for each mark (L3). | Column: "Colour". Line and Line + points: "Colour", "Dash", "Width", "Curve", "Opacity". Points: "Colour", "Point size", "Opacity". Area: "Colour", "Fill opacity", "Width", "Curve", "Opacity". Band: "Colour", "Fill opacity", "Curve". A setting a mark has no use for is not shown. |
| L11 | Colour. | "Auto" and swatches "Series 1" … "Series 5". On States on purpose › "A colour no swatch holds" the area's Colour also offers "Custom (#b45309)". |
| L12 | Dash: "Solid", "Dashed", "Dotted". Curve: "Smooth", "Straight", "Step before", "Step after". | The line follows each. The pill notes "dashed" / "dotted". |
| L13 | Width `0`, `13`, `2.5`. Opacity `-1`, `2`, `0.4`. Point size `0`, `30`, `8`. Fill opacity `1.5`, `0.3`. | Refused with "Width is between 0.5 and 12", "Opacity is between 0 and 1", "Point size is between 1 and 24", "Fill opacity is between 0 and 1"; the good values apply. |
| L14 | "Goal and format": Period, Goal, Better, Format, Label. | As a value pill's (section J). Closed, the fold says what is set, after a dot and apart by commas ("· goal 150, previous, lower is better, money, label X"). |
| L15 | Units is none on the 30 forecast days. Look at the Units line there. | The line stops where the values stop: no drop to zero, no line across the gap. |
| L16 | A series that draws nothing in the filtered range. | The legend or the pill says so ("no values", or "no values for predicted"). |
| L17 | Reorder the series; remove one; undo. | Drawing order and legend order follow the pills. |
| L18 | Display → Stack, on a combo with two Column series. | "Clustered", "Stacked", "Percent" apply to the columns alone; lines are unchanged. |

### M. Display

| Kind | Options | Check |
|---|---|---|
| Column, Bar, Area, Combo | "Stack": "Clustered", "Stacked", "Percent" · "Legend": "Auto", "Hidden" | Percent's axis runs 0 – 100% |
| Line, Scatter | "Legend": "Auto", "Hidden" | Line has no Stack |
| Pie | "Donut" (a switch) · "Legend": "Values", "Names", "Hidden" | Donut shows its total in the middle |
| Records | "Descending" (a switch) | With a Sort by field set |
| Summary | "Total row" (a switch) | A row "Total" |
| Pivot | "Heat map" (a switch) | Cells shaded in five steps with a legend |
| List | "Ranking bar" (a switch) | A bar under each item, by its first value |
| Deck | "Layout": "Grid", "List" · "Status shown": "Latest", "By rank" · "Statuses" | L and M10 |
| KPI | none | No Display section |

| Case | Steps | Expected |
|---|---|---|
| M1 | For each kind, set each option to each value; Undo each. | The tile follows at once; each is one undo step; the closed Display heading names what is not the default (" · stack percent", " · legend hidden", " · donut"). |
| M2 | Every visual › "Revenue by month" (stacked, split by Region): Stack → "Percent". | Each column is 100%; the axis says percent. |
| M3 | Bar chart, one value, no stack, no axis set (Every visual › Top customers). | The value is printed at each bar's end and no value axis is drawn. Setting an axis part (section N) draws the axis. |
| M4 | Pie → Legend "Values", "Names", "Hidden"; Donut on and off. | Values: each slice's name, value and share. Names: names alone. Hidden: none. A pie draws its top four slices and Other unless "Keep the first" says otherwise. |
| M5 | Every visual › "Revenue by category" (a donut in a quarter-width tile 220 px tall). | **[probe]** How large the ring is drawn beside its legend. |
| M6 | Records → Sort by Revenue, Descending on and off. Then click a column's header. | The order follows. **[probe]** What a click on a header does, and whether it is kept. |
| M7 | Summary → Total row. | "Total" sums every group: on Every visual, revenue 437,390.83 (shown short). A group row folds and unfolds its second level. |
| M8 | Pivot → Heat map on and off. | On: the highest cells darkest; a legend of five steps reading like "8–16" and "≥32". Off: plain numbers. |
| M9 | List → Ranking bar. | The first item's bar is full; the others are in proportion to their first value. |
| M10 | Deck (Tickets desk › Teams) → Statuses. | One row per value of the Status field with "{N} rows"; five colour dots, "Success", "Warning", "Danger", "Info", "Neutral", the group named "Colour of {value}"; a "Pulse" switch. Hint: "By rank shows the first of these an item's rows hold; ⌥↑ and ⌥↓ move one. A value with no colour is neutral." |
| M11 | Deck with no Status field. | "Put a text field in Status to colour its values." |
| M12 | Deck → "Status shown": "By rank" vs "Latest"; reorder the statuses with ⌥↑ / ⌥↓. | By rank: each card shows the first status in the list that any of its rows holds (all three teams hold an urgent ticket: all show urgent). Move urgent below high: all show high. Latest: the status of the item's last row. |
| M13 | Deck → Layout "Grid" / "List"; Fill; Group by = State. | Grid: cards side by side. List: one a row. Fill: a bar toward the fill value's goal (5). Group by: cards under a heading a group. |

### N. Axes

| Kind | Groups in the Axes section, in order |
|---|---|
| Column, Bar | "Value axis" |
| Line, Area | "X axis" (when x is a date bucketed finer than a quarter, or a number field in value order), then "Value axis" |
| Combo | "X axis" (the same rule, and only with no Column series), "Y axis (left)", "Y axis (right)" |
| Scatter | "X axis", "Y axis" |
| Pie, KPI, tables, list, deck | no Axes section |

| Case | Steps | Expected |
|---|---|---|
| N1 | For each chart kind, open "Axes" and read the groups. | As the table. Each group opens and closes on its own. |
| N2 | A measure axis: read its fields. | "Least" and "Greatest", each "Not set" with "Set" and the help "Empty fits the values". "Starts at zero": "Auto", "Always", "Never", with the help "Auto: from zero; lines when near it". "Ticks", help "3 unless set". |
| N3 | "Set" on Least, on Greatest. | The field starts at the value the chart is **drawing now**, never at zero or an arbitrary number. |
| N4 | Least 50000, Greatest 150000 on a Column chart of revenue by region. | The axis runs exactly between them; taller columns are cut at the top, not drawn outside the plot. |
| N5 | Least 200, Greatest 100. | Refused with "Least must be under Greatest"; nothing is saved. |
| N6 | "Starts at zero": Always, Never, Auto, on a line whose values sit far from zero (Daily units › Unit price, 21 – 28). | Always: the axis starts at 0. Never: it starts near the least value. Auto: a line near zero includes it; one far from it need not. |
| N7 | Ticks: 2, 10, 1, 11. | 2 to 10 apply; 1 and 11 are refused or clamped and say so. The ticks are round numbers, evenly spaced, none overlapping. |
| N8 | "Clear Least", "Clear Greatest", "Clear Ticks". | Each returns to "Not set" and the chart fits its values again. |
| N9 | Line over Daily units, X = Day by Day: "X axis" → "Start", "End". | Help "Empty: the first date" / "Empty: the last date". "Set" starts at the chart's own first or last date (1 Jul 2026 / 27 Dec 2026) — **never today's date**. Start 1 Sep, End 30 Sep: 30 days drawn. |
| N10 | The same, with X = Day by **Month** on a short range (one group). | **[probe]** "Set" on Start: which date it starts at. |
| N11 | Start after End. | Refused with "Start must be before End". |
| N12 | X = Day by Qtr; by Year. | Qtr: no "X axis" group. Year: an X axis group with Start and End. |
| N13 | Line over Bore readings, X = Depth, Values = mean Temperature, Split by = Probe (Forecast's draft has it). | "X axis" has "Least", "Greatest", "Starts at zero" (help "Auto: over its values") and "Ticks" (help "Up to this many; 10 unless set"). The bottom ticks are numbers, each at its number's place, evenly spaced — not one label per reading. The value axis runs under zero and the zero line is drawn. |
| N14 | On N13: X axis Least 10, Greatest 20. | Only depths 10 to 20 are drawn; the tile says how many groups of how many. |
| N15 | The same chart with X = Reading (`reading_id`) or Step in "High first". | No "X axis" group: an ID by its name, or a number ordered another way, stands as categories. |
| N16 | A number just placed on x (Units on a Column chart, then switch to Line). | It stands on a number axis at once, in "Value order", with its X axis group first in the section. |
| N17 | Combo: "Y axis (right)" → "Scale": "Own", "Left's". | Left's: the right axis takes the left's scale and its own fields go. Own: its own fields return, unset. |
| N18 | Combo with a Column series added. | The "X axis" group goes (columns stand in bands). **[probe]** Is a Start/End that was set lost silently? |
| N19 | Scatter: "X axis" and "Y axis". | Each a measure axis; x's Ticks help reads "4 unless set". |
| N20 | Every axis setting. | One undo step each; the closed heading names the axes that hold something (" · value, x"). Saved, published and reloaded, each setting is still there. |

### O. A visual's own filter

Column chart over Orders (X = Region, Values = count). Inspector → "Filter".

| Case | Steps | Expected |
|---|---|---|
| O1 | Read the section. | A condition row, "Add condition", "Add group", and "Narrows this visual alone, before the page's filters." |
| O2 | Field = Status, "is", `returned`. | The chart counts 191 in all. The tile says it is narrowed. |
| O3 | For each field kind, add a condition and read the comparisons offered. | **Text** (Region): "is", "is not", "contains", "starts with". **Number** (Revenue): "is", "is not", "is at least", "is at most", "is more than", "is less than". **Date** (Ordered): "is in year", "is in month", "is on or after", "is before", "is in the last … hours/days/weeks". **Closed set** (Status): "is", "is not", its cases offered as choices. **Boolean** (Priority): "is yes", "is no". **Optional** (Carrier, Discount, Gift, Note, Shipped): also "is missing", "has a value". **List** (Shipments › Labels): "has at least". |
| O4 | Carrier "is missing". Discount "has a value". Gift "is yes". | 120 orders; 1,209; 265. |
| O5 | Two conditions; switch between all and any. | With two or more, a choice between all of them and any of them appears; the count follows (and, or). |
| O6 | "Add group": a group inside the conditions. | A nested set with its own all/any. |
| O7 | Leave a condition unfinished (a field, no value). | The filter does not apply half-made, and nothing errors. **[probe]** A new visual's Filter section already shows an empty condition row: is that clear? |
| O8 | "Remove filter". | Shown only while a filter is set; removes it whole. One undo step. |
| O9 | A visual's own filter and a page filter together (Every visual: a tile filtered to Region is North, page filter Oct – Dec 2026). | Both apply: North in Oct – Dec 2026, 92,366.98. |
| O10 | States on purpose › "Its own filter: returned orders". | 191 rows, every Status "returned". |
| O11 | States on purpose › "A filter its source refuses". | "Orders could not be read", with the reason. **[probe]** Is there a "Retry", and is the reason one a business user could act on? |

### P. Clicks

Inspector → "Clicks and links" → "On click". Clicks **act** on a published page and in Preview; on the canvas a click selects the tile.

| Case | Steps | Expected |
|---|---|---|
| P1 | Open "On click" on a chart, a KPI, a table, a list, a deck. | "Filter this page", "Select it", "Nothing", and under "Open a page" the project's pages by title. Defaults: a chart and a KPI filter; a table, a list and a deck select. |
| P2 | "Open a page": read the list. | Trail supply's pages only — no Ledger (Finance), no templates. A search "Find a page". |
| P3 | Choose Region orders. | The box reads "Open Region orders", with "Opens the page narrowed to what is clicked." Closed, the section says " · opens Region orders". |
| P4 | Every visual, published: click the Rowan bar in "Top customers". | Region orders opens, narrowed to Customer is Rowan: the filter shows as a chip; the KPI and the records hold Rowan's orders alone (with the page's own date filter, if it carried: **[probe]** which filters arrive). **[probe]** How the reader gets back to Every visual, and whether its filters are as they were left. |
| P5 | Click "Other 18" in the same chart. | **[probe]** What opening a page on Other does. |
| P6 | A chart set to "Filter this page" (Every visual › "Revenue by month"): click Nov. | A page filter for November appears as a chip; every other Orders tile narrows (378 → November's orders, 149,329.70). The clicked chart marks November and keeps its other columns. Click Nov again: cleared. |
| P7 | ⌘/Ctrl-click a second column. | Both are in the filter. |
| P8 | A list set to "Select it" (Tickets desk › Tickets): click T-1003. | The row is marked selected; nothing else on the page narrows except its followers (section Q). Click again: cleared. ⌘/Ctrl-click adds. |
| P9 | "Nothing". | Nothing happens on click and the marks show no pointer. |
| P10 | A KPI set to "Filter this page". | **[probe]** A KPI names no field: what a click does, and whether the option should be offered. |
| P11 | Esc on a published page with a selection. | The selection clears (not while typing in a field or with a popover open). |
| P12 | Keyboard: Tab to a row or a card, Enter or Space. | It presses, as a click does. |
| P13 | Switch a visual's View (Chart → Table) after setting its click. | The click is kept: a table that now filters says " · filters the page". **[probe]** expected? |

### Q. Follows and linking

| Case | Steps | Expected |
|---|---|---|
| Q1 | Tickets desk, published: with nothing picked, read the three right-hand tiles. | The KPI says "Pick a ticket in Tickets" and "This KPI shows the ticket you select."; it and the records are tagged "nothing selected". The records show all 60. The list is tagged "leads 2". |
| Q2 | Click T-1034 in the list. | **Both** followers update, every time: the KPI shows 3 (its satisfaction), the records show T-1034's one row. Each is tagged "follows Tickets". |
| Q3 | Click ten different tickets, quickly and slowly. | Both followers follow every click — never one without the other, never a stale value. Do the same in Preview and in the builder's canvas. |
| Q4 | Click a ticket with no satisfaction (T-1001). | The KPI shows "no data", not the last ticket's number. |
| Q5 | Click the picked ticket again. | Back to Q1. |
| Q6 | In Edit, select the records → "Clicks and links". | "Follows" names the list. "Match": "Tickets' field" = "This visual's field", with a line like "Tickets' Ticket against Tickets' Ticket." "With nothing selected": "Show all" (pressed), "Ask to pick". "Stop following". |
| Q7 | Switch the records to "Ask to pick"; the KPI to "Show all". | The records then ask for a pick; the KPI shows the mean over all (2.83). |
| Q8 | "Stop following". | The tile no longer follows; the leader's "leads" count drops. "Link on the canvas" is offered again. |
| Q9 | "Follows" → open it on a visual that follows nothing. | "Nothing", then "Visuals whose click selects" — each with a line "{View} · {source}" — and a search "Find a visual…". Hint: "Pick a visual whose click selects: this one then shows what is selected there." A visual that already follows this one is listed off: "It follows this visual already". |
| Q10 | Choose a leader whose source differs (a Daily units chart following an Orders list). | "Match" lets each side's field be chosen. **[probe]** Any field of any kind can be matched: what does a mismatch (a date against text) do? |
| Q11 | Tile bar → "Link on the canvas" on a follower-to-be. | A banner: "Click the visual {name} should follow" and "The outlined visuals can lead. Esc cancels." The visuals that can lead are outlined. Esc or "Cancel" ends it with nothing changed. |
| Q12 | Click a leader whose click already selects and whose field matches. | Linked at once; one undo step. |
| Q13 | Click a leader whose click filters (a chart). | A popover "Follow {leader}": "{leader}'s {field} matches this visual's", and "{leader} will select on click instead of filtering the page." "Cancel" / "Link". Link: the leader's On click becomes "Select it". One Undo reverses both. |
| Q14 | Click a leader matched only by name across two sources. | The popover adds "Matched by name. {follower} reads {source}; {leader} reads {leaderSource}." and lets the field be changed. |
| Q15 | Try to link a leader to its own follower; try a KPI as leader. | "{leader} follows this visual already: linking them would make a cycle." and "{leader} has nothing to select, so nothing can follow it." |
| Q16 | Tile bar → "Add a linked visual" on a list. | A new empty Column chart is added that follows the list, and the list's click becomes "Select it". One Undo removes all of it. |
| Q17 | Remove a leader from the page. | Its followers are tagged "leader removed" and say "The visual this one follows was removed" / "Link it to another visual, or stop following." (States on purpose › "A follower whose leader is gone" shows the tag.) |
| Q18 | A chain: A leads B, B leads C. | Each follows its own leader; a pick in A does not skip to C. |

### R. Every kind drawn, against the reference values

Open **Every visual** (published; filter Oct – Dec 2026) and check each tile against 3.5. Then remove the date chip and check the all-rows values.

| Case | Tile | Expected (with the starting filter) |
|---|---|---|
| R1 | Revenue (KPI) | 437k USD; a change against a year ago (401k: about +9%); a trend line; "175% of goal 250k" and the amount over. |
| R2 | Orders (KPI) | 378; against the previous period 378: no change, shown as no change — not as a rise or a fall. |
| R3 | Mean margin (KPI, titled) | 19% (18.82%). |
| R4 | Revenue by category (donut) | Tents 200k 46%, then Boots and Packs 113k each, Repairs 11k; the note "USD · share of 437k". |
| R5 | Revenue by month (stacked columns split by Region) | Oct, Nov, Dec totalling 132k, 149k, 156k. A legend of the first two regions and "Other". |
| R6 | Top customers (bars) | Rowan 30.4k, Elm 29.0k, Quince 28.9k, Zelkova 27.6k, Birch 23.3k, Larch 22.4k, "Other 18" 275.8k in the muted colour. |
| R7 | Units by week (line) | 13 or 14 weeks; the first and last are part weeks. |
| R8 | Revenue by month (area, goal 90,000) | A dashed line labelled "goal 90k"; every month over it. |
| R9 | Customers (scatter) | 24 points, coloured by region, a legend of five, the caption "x units · y revenue, USD". |
| R10 | Revenue and average margin by region (combo) | Five columns on the left axis, a line with points on the right, the legend marking it "… · right". |
| R11 | Customers (list, ranking bar) | Rowan first, its bar full; each item's region as its caption; revenue and an order count. |
| R12 | Revenue by region and category (summary) | South first (104k). "Revenue per unit" against a goal of 120: the rows under it (South › Packs, 89.72) are marked "below goal". A "Total" row. |
| R13 | Orders by region · month (pivot, heat) | The 5 × 3 counts of 3.5; North › Oct (36) darkest. |
| R14 | Orders (records) | 378 rows, "Showing 1–50 of 378", eight pages. Newest first. Order 12997 shows 2026-12-31 18:58. |
| R15 | Records' cells, by field kind | A date as a date and time; a whole number with no decimals and an ID with no thousands separator; USD with two decimals; a percent as a percent, **negative margins with a minus**; a boolean as true/false; a closed set by its case's name; a field with none as "no data" in **one** style in every column. **[probe]** A margin of −0.0: how it prints. |
| R16 | Remove the page's date chip. | Revenue 2.74M, Orders 3,000, margin 21%; records "Showing 1–50 of 3,000"; the two KPIs that compare periods now say "Comparing periods needs a date filter on Orders". |

Then, each of these once:

| Case | Page › tile | Expected |
|---|---|---|
| R17 | Forecast (Edit) › Units and forecast | Two shaded bands (the wider one not in the legend), a dashed median, units as a line with points that **ends** where the forecast begins, a dashed and fainter "predicted" series, price as points on the right axis. |
| R18 | Forecast (Edit) › Average temperature by week | The area crosses zero: the fill runs to the zero line both ways and the zero line is drawn. |
| R19 | Forecast (Edit) › Temperature down the bore | Three lines over a number axis 0 – 40; values under zero at depth. |
| R20 | Tickets desk › Teams (deck) | Three cards: Billing 22 tickets, mean age 25.73; Delivery 19, 34.32; Product 19, 34.63. Each tagged urgent in the danger colour, its dot pulsing; a fill bar toward 5 (2.25, 2.88, 3.7). |
| R21 | Every field › both tables | 48 rows each; every optional column shows values and "no data". The second table's cells read as in I14. |
| R22 | Every field › Parcels by mode | road 235, air 93, sea 18; pallets road 25, air 12, and nothing for sea. |
| R23 | Every field › Shipments by hold (pie) | Four slices: none 32 (67%), customs 6, weather 6, address 4. **[probe]** How the slice for "none" is named. |
| R24 | Layout lab › the three "No rows" tiles | Each says "no data" and "Returns has no rows" — a KPI, a chart and a table alike. |

### S. Tile states

Open **States on purpose** (published), then again in Edit.

| Case | Tile | Expected |
|---|---|---|
| S1 | A source no surface lists | `No source "stock" is listed` and "This surface lists no source with this key." |
| S2 | A component no surface lists | `No component "retired_widget"` and "This surface lists no component with this key." — **all of it readable** inside its 180 px tile. |
| S3 | A component listed twice | `Two components share the key "twin_note"` and "A surface lists each component once." |
| S4 | A withdrawn component | Draws "Returns 369". In Edit, the palette has no card for it. |
| S5 | A field the source lacks | Meta "needs a field"; "Orders has no field" and `warehouse`. In Edit: "Pick another field", and the pill in its well says "Orders has no field warehouse. Pick another or remove it." |
| S6 | A period, on a source with no date | "Bore readings has no date to compare periods by" and "Measure this value over the current period instead." |
| S7 | A period, on a page with no date filter | "Comparing periods needs a date filter on Orders" and "Filter the page by date to compare it with another period." Add a page filter Ordered is in year 2026: it draws 1.46M against the year before. |
| S8 | A follower whose leader is gone | Tagged "leader removed"; shows every ticket. In Edit, its Clicks and links says so (Q17). |
| S9 | A filter its source refuses | "Orders could not be read", with the reason (O11). |
| S10 | Do these tiles show their placement's title? | **[probe]** Visual tiles show a title; component tiles and message tiles may not. Is a title that is set but never drawn a trap? |
| S11 | A new, empty visual of each kind (drop a card). | "Add fields to draw it", "Pick a source" ticked, and what each needed well wants (section I1). |
| S12 | Loading: throttle the network (DevTools → Slow 3G) and open Every visual. | Each tile shows "loading" and a skeleton of its own kind, then its drawing. No tile jumps in size when its data arrives. |
| S13 | Stop the API server (`make serve-api`) and click a filter. | Tiles say "{Source} could not be read" with "Retry". Start the server; "Retry" draws them. |
| S14 | A filter that leaves nothing (page filter Ordered is in year 2030). | Each tile: "no data" and "No {rows} for {the filters that caused it}". |
| S15 | Pick a ticket whose rows a follower lacks. | "no data", naming the pick as the cause. |

### T. A tile's menu: rows and CSV

| Case | Steps | Expected |
|---|---|---|
| T1 | A tile's "Visual menu" (⋯). | "Show rows" and "Export CSV". |
| T2 | "Show rows" on a chart. | A popover "Rows · {name}" with the rows behind it, a count ("378 rows"), and "Export CSV". |
| T3 | "Export CSV" on a chart, a summary, a pivot, records. | A file downloads; its rows and values are the tile's, under the page's filters. **[probe]** What the file is named, and whether Records exports every row (378) or the 50 on screen. |
| T4 | Open the CSV. | One header row; dates as ISO text; numbers unformatted; a field with none as an empty cell; text with commas or quotes quoted. |
| T5 | Records: page 2, the last page, back; the pager on a list. | "Showing 51–100 of 378" …; first and last pages disable the arrow that has nowhere to go. |
| T6 | Records with 14 columns in a narrow tile. | It scrolls sideways inside its tile; the header moves with the cells; the page does not scroll sideways. |

### U. Page filters

A page has **starting filters** — what every reader starts with, set in the builder — and each reader's own changes to them, kept in that reader's browser.

| Case | Steps | Expected |
|---|---|---|
| U1 | Every visual, published: read the rail. | The source's name, a chip "Ordered at: Oct – Dec 2026" with ×, and a "+ FILTER" chip named "Add filter". **[probe]** The chip names the field "Ordered at"; the source labels it "Ordered", and every well and column says "Ordered". |
| U2 | "Add filter". | With several sources on the page, a "Source" choice; with one, the head "Add filter · {source}". A condition as in section O. "Cancel" and "Add filter" — off until the condition is finished. |
| U3 | Add Region is North. | A second chip; every Orders tile narrows (Q4 North: 92,366.98; 91 orders). Tiles over other sources do not change. |
| U4 | Click a chip. | "Filter · Orders" with "Remove filter", "Cancel", "Apply". Change it to South and Apply: tiles follow. |
| U5 | × on a chip; Delete on a focused chip. | Removed. |
| U6 | Add six filters in a narrow window. | The chips fold into "+N more", which lists them and offers to clear all. Folded right down, a summary chip reads "1 filter" / "{N} filters" / "No filters". |
| U7 | Change a reader's filters, go back to the library, reopen the page; reload. | The reader's filters are kept for that page in that browser. |
| U8 | In the builder: "Starting filters" rail. | The caption's tooltip: "Every reader starts with these filters, and can change or clear them." Add, change, remove and clear are each an undo step. The canvas's tiles narrow by them. |
| U9 | Change the starting filters, Save, Publish; open the page as a reader who had changed filters before. | **[probe]** Which wins: the new starting filters or the reader's kept ones? Is the reader told? |
| U10 | A page with tiles over two sources (Forecast's draft: Daily units and Bore readings): add a filter on each. | Each filter narrows its own source's tiles; the chips are grouped by source. |
| U11 | Remove every tile over a source that has a starting filter. | The chip says "This page no longer lists {source}. Remove the filter." |
| U12 | A page with only text and components. | No filters rail. |
| U13 | A date filter by each comparison (in year, in month, on or after, before, in the last N days). | The chip words the range plainly; the tiles follow. A filter on the last 30 days counts back from now: with data ending in 2026 it may leave nothing, and the tiles then say why (S14). |

### V. Text and developers' components

| Case | Steps | Expected |
|---|---|---|
| V1 | Drop a Text card; select it. | "Selected text"; Configure offers "Heading" and "Body". The tile is bare (no frame). |
| V2 | Heading `Notes`; Body two paragraphs apart by a blank line, one with a line break inside. | A heading over two paragraphs; the line break kept; leading and trailing spaces dropped. |
| V3 | Empty the heading; empty the body. | No empty heading box; an empty text tile still can be selected and removed. |
| V4 | Very long body in a short Fixed-height tile. | **[probe]** It scrolls or is cut: which, and is it said? |
| V5 | Drop Revenue total; select it. | "Selected component". Configure is read-only: what it shows and reads, marked as fixed by its developer ("fixed by developer"); no wells. |
| V6 | Place Revenue total twice. | Both draw; the palette card counts "×2". |
| V7 | Refunds (bare). | No tile frame on the canvas or published. |
| V8 | Component tiles and titles. | **[probe]** Layout lab gives two component placements a title ("Fills the room left", "As tall as its content"): are they drawn? |

### W. History and saving

| Case | Steps | Expected |
|---|---|---|
| W1 | Make five different edits (add, move, resize, configure, starting filter). | The Edit count rises; Undo steps back through them in reverse, one edit each; Redo forward. |
| W2 | Ctrl/⌘+Z, Ctrl/⌘+Shift+Z, Ctrl/⌘+Y — with focus on the canvas, in the inspector (not in a text field), and in a text field. | Undo and redo the page from anywhere but a text field, where they act on the text. Hover Undo: "Undo · Ctrl+Z / ⌘Z"; Redo: "Redo · Ctrl+Shift+Z / ⌘⇧Z". |
| W3 | Undo to the start; Redo to the end; make a new edit after an Undo. | Undo is off at the start; a new edit drops the redo steps. |
| W4 | "Discard" with several unsaved edits. | **[probe]** On a desktop every draft goes at once with no question asked (a phone asks: "Discard {N} draft changes?"). Can it be undone? Is that acceptable? |
| W5 | "Save". | The status passes through "Saving…"; the toolbar shows "Saved · {time}"; the Edit count clears; the library's pill becomes "Live · edited" for a published page. |
| W6 | Save, reload the browser. | The saved page returns as saved. |
| W7 | Edit without saving, reload. | The drafts are still there (kept in the browser) and Undo still works; or a banner says they could not be kept. |
| W8 | Edit without saving, go Back to library, open another page, return. | The first page's drafts are still there, its Edit count intact. |
| W9 | The chevron beside Save ("Automatic saving") → "Autosave" on. | The chevron's tip reads "Autosave is on". An edit saves by itself about two seconds after the last change; the saved time updates. Off again: edits wait for Save. The choice survives a reload. |
| W10 | Autosave on: drag a resize slowly for five seconds. | It does not save mid-drag, and the drag is not interrupted. |
| W11 | Save while the API server is stopped. | "No answer yet — retry to find out whether it saved" or a refusal that says why; the drafts are **not lost**; "Retry request" works once the server is back. |
| W12 | Undo after a Save. | **[probe]** Whether history survives a save, and what an Undo then means for what is saved. |

### X. Preview

| Case | Steps | Expected |
|---|---|---|
| X1 | "Preview", with unsaved edits. | The page as a reader would see it, **with** the unsaved edits, in a frame headed by the project and the title. A "Device" switch: "Desktop", "Tablet", "Mobile"; "Exit preview"; "Publish…". |
| X2 | Each device. | The page at 1440, 1024 and 390 px. Mobile is one column, each tile full width, in reading order. |
| X3 | Click, select, follow and filter in Preview. | All act as on a published page (sections P, Q, U). Nothing done here is saved. |
| X4 | "Exit preview". | The builder, as it was: same selection, same drafts, same undo history. |
| X5 | Alerts in Preview. | They are not checked here: no firing is written. |
| X6 | Preview a page with fixed widths at Tablet and Mobile. | Fixed widths give way; fixed heights fit; no sideways scroll. |

### Y. Publish

| Case | Steps | Expected |
|---|---|---|
| Y1 | A never-published page with one tile, saved: "Publish…". | A popover "Publish · {title}": "Ready to publish"; "{title} · v1"; "1 change · first version"; the change "Added {tile}" with where it sits and its size; "Cancel" and "Publish v1". |
| Y2 | "Publish v1". | The pill becomes "Live". The library's card says "Live". The readers' library lists it. |
| Y3 | "Publish…" again at once. | "Up to date"; "v1 live"; "No changes since v1"; Publish is off. |
| Y4 | Make one change of each kind, saving none: add a tile, remove one, move one, resize one, change a title, configure one, change the starting filters. "Publish…". | "Ready to publish"; "v1 → v2"; "{N} changes since v1"; one line each: "Added", "Removed", "Moved", "Resized", "Retitled", "Configured", and "Changed Starting filters". Because the edits are unsaved, a "Save as draft" button is offered beside "Publish v2". |
| Y5 | "Save as draft". | Saved, not published: the pill reads "Live · edited"; readers still see v1. |
| Y6 | "Publish v2". | Saved and published together. Readers see v2. |
| Y7 | Forecast (v3 live, draft edited): "Publish…". | "v3 → v4" and the draft's changes ("Added" the two tiles). Publish: the pill "Live"; the card's preview now shows four tiles. |
| Y8 | A change that returns the draft to the live layout (add a tile, remove it, save). | "Up to date": nothing to publish. |
| Y9 | **[probe]** Name of a tile in the change list vs on the canvas. | A chart titled "Revenue by month" on its tile is listed as "Column chart · Orders" here. Can a reader of the list tell which tile is meant? |
| Y10 | Look for a way back to an earlier version. | **[probe]** None is offered. |

### Z. Templates

| Case | Steps | Expected |
|---|---|---|
| Z1 | Builder → "Save as template". | A popover "Save as template · {title}", the name prefilled "{title} template", placeholder "Template name", "Save template" / "Cancel". |
| Z2 | Empty name; a name in use. | "Give the template a name to save it."; "{name} is already a page or a template here." |
| Z3 | Save as template with **unsaved** edits on the page. | **[probe]** The template holds the page as last saved, not the edits on screen. Is that said? |
| Z4 | Library → Templates → the new card → start a page. | The page starts with the template's tiles and starting filters. Changing the page does not change the template. |
| Z5 | Open a template to edit (its More, or its card). | The pill reads "Template"; "Save as template" is off with "A template is open — open a page to save it as a template"; "Publish…" says "Templates are not published". |
| Z6 | Duplicate a template. | "Copies it as another template." The copy is a template. |
| Z7 | Templates with none left (delete all). | "No templates yet" and "Save a page as a template in the builder." |

### AA. Alerts

Start on a **fresh workspace**. Author's surface.

| Case | Steps | Expected |
|---|---|---|
| AA1 | Open Every visual (published). Look at "Top customers"'s bell. | It marks an alert as firing; its name reads "Alerts · Top customers · 1 alert firing". A banner on the page: "Customer over 40,000 fired at {time}" and how many rows met it, with "Show rows" and "Dismiss". |
| AA2 | "Show rows". | "Rows · Customer over 40,000": the rows that met it. **[probe]** With the page showing Oct – Dec 2026 no single customer passes 40,000 (the most is 30,378.74), yet it fires: the alert is checked without the page's filters, and may count the "Other" row. Is it clear to a user what was checked? |
| AA3 | Press the bell. | A list: "Customer over 40,000" — "Firing since {time}"; "Customer over 500,000" — "Paused". Then "New alert". Order: firing, paused, cleared, watching. |
| AA4 | "New alert". | A name prefilled "Top customers alert" ("Alert name"); "Fires while a row" with a condition; "Paused — not checked"; "Now" with "Run" and "Finish the condition, then Run."; "Cancel" and "Save". |
| AA5 | Condition Revenue is more than 25000; "Run". | "{c} of {N} rows meet it now" (1 row: "meets"). A condition nothing meets: "None of its {N} rows meets it now". |
| AA6 | Save with no name; with the name of another alert; with an unfinished condition. | "Give the alert a name to save it."; "Another alert is named {name}."; "Finish the condition to save the alert." |
| AA7 | Save a good alert. | It is saved at once — not with the page: no Save or Publish of the page is needed. The list shows it "Watching", then "Firing" once the published page is opened or reloaded. |
| AA8 | Open an alert: change its condition; pause it; "Delete" → "Delete {name}?" → "Keep", then "Delete". | Each is saved at once. Paused alerts are not checked. Keep deletes nothing. |
| AA9 | An alert on a visual with more than 200 rows (the Orders records). | Refused: "This visual has {N} rows: an alert watches at most 200. Narrow it, or keep fewer groups." **[probe]** "Run" counted them without a warning before Save refused. |
| AA10 | An alert on an empty visual. | "Fill this visual's wells to set an alert on it." |
| AA11 | In Edit: a visual's Configure → "Alerts". | The same list and editor, with "Checked on the published page. An alert is saved as you write it, not with the page." Closed, the heading counts them (" · 2 alerts"). |
| AA12 | Make an alert stop being met (raise its threshold); reopen the page. | It reads "Cleared {time}". **[probe]** Does the fired banner stay until dismissed? |
| AA13 | Open the published page in two tabs at once while an alert starts firing. | One firing is recorded, not two. |
| AA14 | Alerts on a KPI, a pivot, a deck. | The bell and editor are offered on every kind of visual whose source is listed; the condition's fields are the visual's own. |
| AA15 | Delete Every visual (A23). | Its alerts go with it; nothing reports an alert for a page that is gone. |

### AB. Two tabs: conflicts

Fresh workspace. Open the same page in Edit in two browser tabs (or two browsers), A and B.

| Case | Steps | Expected |
|---|---|---|
| AB1 | A: resize a tile, Save. B (opened before): move a **different** tile, Save. | B's save combines with A's: both changes are there after a reload. |
| AB2 | A: set a tile's width to 30%, Save. B: set the **same** tile's width to 60%, Save. | B is not saved over A. B says "Conflicts — choose which changes to keep", shows "{N} conflicts", and a banner "{N} of your changes conflict with newer changes" with "Choose". |
| AB3 | B: open the conflicts. | "Conflicts · {N}": "Someone else changed these while you were editing. Choose which version to keep. These changes are not saved until every one is chosen." Each has "Yours" and "Theirs", what it was, and "Go to". "Keep all mine" / "Use all theirs". Save is off, saying "Choose {N} conflicts to save". |
| AB4 | Choose every one; Save. | "All {N} conflicts chosen. Save is on." The saved page holds exactly what was chosen. |
| AB5 | A: remove a tile, Save. B: configure that tile, Save. | B is told, and can keep or drop its change; nothing is saved silently and nothing is lost silently. |
| AB6 | A: Publish. B (older): "Publish…" → Publish. | B is refused: "Another write changed this page first — review it and publish again". |
| AB7 | A: delete the page. B: Save. | B is told the page is gone; no page reappears; B's work is not thrown away without a word. |
| AB8 | A: in the library, start deleting a page; B: save a change to it; A: confirm. | "{title} changed since it was read, so it was not deleted. Review it and delete it again." |
| AB9 | A and B both create a page of one name. | The second is refused: "{name} is already a page or a template here." |
| AB10 | A saves; look at B's **library**. | B's cards update (the pill, the preview) without a reload, or after one at the latest. |

### AC. Every source, every binding

Repeat a short build over **each** source: a KPI, a chart, records, a list.

| Case | Source | Check |
|---|---|---|
| AC1 | Orders (paged, 3,000) | Every view works without reading the source whole: watch the network tab — requests are queries and windows, never one 1.5 MB read. Records pages through 60 pages. |
| AC2 | Daily units (whole, an Array) | 180 rows; Units' gaps are gaps (L15). |
| AC3 | Bore readings (whole, a **Dict**) | Rows are the dict's values; a KPI counts 240. **[probe]** Is the key (`A-000`) reachable as a field? Period comparisons say the source has no date (S6). |
| AC4 | Tickets (a **record**) | 60 rows; visuals work as over a dataset. Change a ticket through the CLI (`e3 mutate`) and reload: the visuals follow. |
| AC5 | Shipments (every type) | Section I12/I14: each field kind lands where its kind says; the five `other` fields only in Records' Columns and in Caption. |
| AC6 | Returns (no rows) | Every kind says "no data" / "Returns has no rows"; nothing errors; wells still list the fields. |
| AC7 | Two sources on one page | Each tile reads its own; filters are per source (U10). |
| AC8 | Source descriptions and icons | The Source chooser, the fields list's heading ("{Source} fields") and the filters rail name each source as section 3.1 does. |

### AD. Screen sizes and the phone builder

| Case | Steps | Expected |
|---|---|---|
| AD1 | Published pages at 1440, 1024, 768 and 390 px wide (every seeded page). | No sideways scroll of the page; no tile narrower than its content can bear; fixed widths give way; at 390 px one column in reading order; charts keep their axes legible; tables scroll inside themselves. |
| AD2 | The library at 1024, 768 and 390 px. | Cards reflow; the toolbar folds (New page to a plus named "New page"); nothing overlaps. |
| AD3 | The builder with the window 560 px wide or less. | The phone builder: tiles in reading order, each captioned with its size; a bottom strip of tabs for Components and the Inspector; the toolbar in two rows (status, "Save as template", "Preview", "Publish"; then history). |
| AD4 | Phone: tap a tile; tap it again. | Selected, with a bar: "Move", "Width" with "Narrower" / "Wider", "Remove", and a line saying what the change will do. Tapped again: deselected. **[probe]** There is no height control here. |
| AD5 | Phone: "Add a component" → tap a card → tap a slot. | Intro: "Tap a component, then tap where it goes on the page. On desktop you drag it onto the grid." Then a bar "Adding · {name}", "Tap a dashed slot to add it there. Nothing is added until you do.", a count of slots, slots named "New row", "Left of {tile}", "Right of {tile}", "Above {tile}", "Below {tile}". "Cancel" adds nothing. |
| AD6 | Phone: "Move" → a slot. | "Moving · {name}" and "Tap a dashed slot to move it there. Nothing moves until you do." |
| AD7 | Phone: Inspector → Layout. | Kind buttons, a stepper ("Decrease width" / "Increase width", and for height), Within, "Move", Arrangement, "Make shares equal". |
| AD8 | Phone: Inspector → Configure, on a chart. | Every control of sections H–Q is reachable and usable by touch; nothing needs a hover; choosers fit the screen. |
| AD9 | Phone: an empty page. | "No components on {page}", "Tap Add a component and pick one." |
| AD10 | Phone: Discard. | Asks first: "Can't be undone", "Discard {N} draft changes?", "The drafts and their history go. Everything stays as it was when this session started.", "Cancel" / "Discard changes". |
| AD11 | Phone: Preview. | An arrow "Back to the builder", "Preview", "Publish", the three devices, and a caption "{device} · {px} px · the layout, each tile by name". |
| AD12 | Touch targets on a phone (toolbar, pills, chips, handles). | Each is large enough to tap without hitting its neighbour (about 44 px). |
| AD13 | Browser zoom 200% at 1440 px. | Still usable; nothing is cut. |

### AE. Keyboard

| Case | Steps | Expected |
|---|---|---|
| AE1 | Build a page with the keyboard alone: place a card (F18), fill wells (the choosers), set a pill (J12), save, publish. | Everything after the card is placed is possible; focus is always visible; focus never falls to the top of the page after a popover closes. **[probe]** placing the card (F18). |
| AE2 | Every popover and chooser: Esc. | Closes it and returns focus to what opened it. A chooser's Esc closes the chooser, not the settings behind it. |
| AE3 | Every strip of choices (View, kinds, Stack, Width kinds): arrows and Tab. | Reachable; the pressed one is announced as pressed. |
| AE4 | With a page shown or the builder open, Tab from the top of the page. | **[probe]** The library's own buttons ("Open Ledger", "Edit Ledger", …) are still in the page behind the frame: does Tab land on any of them, or a screen reader read them? |
| AE5 | A screen reader, or the accessibility tree: tiles, pills, handles, the canvas. | Tiles are named "{name}, {width} wide, {height} high"; handles by what they change; the canvas "Page layout"; changes are announced ("Added …", "Removed …", "Duplicated …", "Selected …", "Selection cleared"). |

### AF. What a reload keeps

| Case | Steps | Expected after a reload |
|---|---|---|
| AF1 | A page shown / a page in Edit. | The same page, the same mode. |
| AF2 | Unsaved edits. | Kept, with their undo history (W7). |
| AF3 | A reader's filters and selections on a page. | Filters kept for that page; **[probe]** selections. |
| AF4 | Pages/Templates choice; the rail's filters; the autosave choice; folded sections; zoom; design width; collapsed panes. | **[probe]** each: say which are kept and which are not, and whether that is consistent. |
| AF5 | Clear the site's storage, reload. | The library, nothing lost that was saved. |

### AG. Build a page from nothing, as its user would

Fresh workspace. No steps are given on purpose: do it as someone who was
told only what is wanted. Note every place you stop to think, guess, or
undo — each is a finding even where everything "works".

> *"I run support and sales for a trail-gear supplier. I want one page: this
> quarter's revenue against last year's at the top; revenue by month with
> the regions stacked; my ten best customers, and when I click one, their
> orders in a table beside it; the open tickets by team with the urgent ones
> standing out; and a forecast chart of daily units with its range shaded
> and next month dashed. The top row should stay one line of three; the
> customers list should be a fixed 320 px wide with the table filling the
> rest; it has to work on a tablet. Tell me when a customer passes 40,000."*

| Case | Expected |
|---|---|
| AG1 | The page is built, saved and published without leaving the Studio, without reading documentation, and without a control doing something other than what its label says. |
| AG2 | It reads correctly at Desktop, Tablet and Mobile. |
| AG3 | Its numbers match 3.5. |
| AG4 | A reader opens it, clicks a customer and sees their orders; the alert exists. |
| AG5 | Time taken, and the list of stops. |

---

## 5. Leads to confirm

Seen while the lab was built, or read from the code, and **not yet
confirmed as defects**. Try each; report it as a defect or strike it.

1. **A date put back on an axis comes back by Month** (I10), so a chart of
   days looks emptied. Whether the default should fit the data's span.
2. **"Set" on an X axis Start gave today's date** rather than the data's
   first, when the chart held one date group (N10).
3. **A new visual is not selected when dropped** (F3); the inspector still
   says "Nothing selected".
4. **A value well's chooser lists Dimensions before Numbers** and its search
   may not be focused on open (I2).
5. **The Filter section of a new visual opens with an empty condition row**
   (O7).
6. **A stacked split shows two values and "Other"** even with five (K8).
7. **A donut in a narrow tile is drawn very small** beside its legend (M5).
8. **"no data" is drawn bolder in number columns** than in text columns of
   one table (R15).
9. **`No component "…"` is cut off in a 180 px tile**: the key and the hint
   line are not visible (S2).
10. **Titles set on component placements are not drawn** (S10, V8).
11. **Publish's change list names a tile by its kind and source**, not by
    the title on the tile (Y9).
12. **The Edit count stayed at 1 after three edits to one new tile.** What
    it counts (edits, or tiles changed).
13. **The alert fired on a page whose visible values never reach its
    threshold** (AA2).
14. **A margin of −0.0** in 13 orders: whether it prints as "-0%" (R15).
15. **Choosing Count on a number is one-way** (J4).
16. **× on a required value well turns it into a Count** (I9).
17. **A line switched to Combo becomes columns**, and with them the X axis
    group goes (H9, N18).
18. **Two "Split by" rules**: a combo series offers text fields only; a
    chart's Split by well takes dates, numbers and booleans too (L8).
19. **The inspector's "Follows" lists only visuals whose click already
    selects**; canvas linking offers any visual with a field to click, and
    switches it (Q9 vs Q13).
20. **"Match" lists every field of the source**, whatever its kind (Q10).
21. **A deck's statuses can be recoloured but not uncoloured** (M10).
22. **"Period" names two different things**: a value's period and a date
    group's bucket (J6, K1).
23. **Three of a tile's four corners look like handles and do nothing**
    (F11).
24. **Desktop Discard asks nothing; the phone asks** (W4, AD10).
25. **The phone tile bar has no height control** (AD4).
26. **Mobile design width turns the canvas to one column with no handles and
    no drag**, and says why only in the readout (F20).
27. **A name in use is refused only after the write** when creating or
    duplicating a page from the library (A10); the builder's Save as
    template refuses before.
28. **Save as template saves the page as last saved**, not what is on screen
    (Z3).
29. **The 200-row alert limit is enforced at Save, not at Run** (AA9).
30. **No way back to an earlier published version** (Y10).
31. **"Open a page" offers at most 200 pages, of the same project only**
    (P2).
32. **A page filter's chip names a field by its name in words ("Ordered
    at"), not by the label its source gives it ("Ordered")** (U1).
33. **The library's buttons stay in the page while a page or the builder is
    shown over it** (AE4).

## 6. Where things are defined

For whoever fixes what this script finds. All under
`libs/east-ui/packages/`.

| What | Where |
|---|---|
| This lab | `east-ui-e2e/studio-full/package.tsx` |
| Every word the Studio says | `e3-ui-components/src/studio/messages-en.ts` |
| The canvas's words; the history bar's and conflicts' | `east-ui-components/src/layout/snap-grid/messages.ts`; `east-ui-components/src/editing/messages.ts` |
| A filter's comparisons | `e3-ui-components/src/query/model/messages-en.ts` |
| Views, kinds, wells, options (the model) | `e3-ui/src/studio/editors.ts`, `content.ts`, `configure.ts`, `wells.ts`, `series.ts`, `source.ts` |
| The Configure tab | `e3-ui-components/src/studio/configure.tsx`, `wells.tsx`, `pill-menus.tsx`, `series-menu.tsx`, `follows.tsx`, `own-filter.tsx`, `deck-statuses.tsx` |
| The builder, its toolbar, the inspector, the palette | `e3-ui-components/src/studio/builder.tsx`, `inspector.tsx`, `palette.tsx`, `phone.tsx` |
| The canvas and its layout | `east-ui-components/src/layout/snap-grid/` (`editor.tsx`, `layout.ts`, `phone.tsx`) |
| Tiles and what they draw | `e3-ui-components/src/studio/visual-tile.tsx`, `visual/` (`chart-spec.ts`, `values.ts`, `states.tsx`) |
| The library, a page's frame, its actions | `e3-ui-components/src/studio/library.tsx`, `page-frame.tsx`, `page-actions.tsx`; `e3-ui-components/src/shared/library-frame.tsx` |
| Publish and Preview; templates | `e3-ui-components/src/studio/publish.tsx`, `save-template.tsx`; `e3-ui/src/studio/publish.ts`, `pages.ts` |
| Page filters; clicks; linking | `e3-ui-components/src/studio/filter-rail.tsx`, `page-filters.tsx`, `starting-filters.ts`, `page-clicks.tsx`, `linking.tsx` |
| Alerts | `e3-ui-components/src/studio/alert-*.tsx`; `e3-ui/src/studio/alerts.ts`; `e3-ui-components/src/query/visual/alert.ts` |
| Limits | 500 groups a visual, 50 rows a page of records (`e3-ui-components/src/query/visual/print.ts`); 4 slices a pie before Other (`e3-ui-components/src/studio/visual/chart-spec.ts`); 200 rows an alert watches (`e3-ui-components/src/query/visual/alert.ts`) |

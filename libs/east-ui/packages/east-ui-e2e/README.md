# east-ui-e2e

e3-ui surfaces end to end over a real e3: a repository on disk, served by
e3's own server (`e3-api-server`), drawn by a page as an app draws a deployed
`ui()` task (`E3Provider`, `ReactiveDatasetProvider`, `UITaskPreview`). Every
read a surface makes is a request to the server, answered from files, so what
the harness measures is what a deployment does.

It is no part of the showcase or its GitHub Pages build. CI type-checks and
lints it; nothing here runs in CI.

## The plan-steps lab

One Plan over a print works far larger than the showcase's: 4,000 machines in
forty halls — in each, 70 presses, 20 crews and 10 bays — and as many steps of
work on them over five years (2022 to 2026) as you ask for. The halls are a
record made as the package is exported, the canvas's rows, each hall a group
with its machines beneath it drawn as what they are, narrowed by the rail by
name and site. The steps are one record of every kind of step, seeded from a
generated file, each a row keyed by a variant: a press's runs and the setups
before them, a crew's shifts, a bay's deliveries. A kind of event per kind of
step draws each its own way on the machines of its kind
(`Schedule.events.kinds`) — the runs as bars and the setups as marks on the
presses, the shifts as chips on the crews, the deliveries as tiles on the
bays — every kind read a cell at a time through the rail's one source of the
steps and its one series index, in time order under the hall. Nothing reads
the steps whole: the window and its count are their interval index's, the
shading zoomed out a machine's summary a month, the horizon's bars the
record's totals, and each hall's own row the steps under it a column, from the
record's totals by hall.

## Running it

```bash
cd libs/east-ui/packages/east-ui-e2e
make plan-steps STEPS=5000000 WS=steps-5m    # generate, deploy, seed, run
make plan-steps STEPS=10000000 WS=steps-10m
make page                                     # build the page
make serve-api                                # e3's server on :3300 (leave running)
make serve-page                               # the page on :4300 (leave running)
```

Then open `http://<host>:4300/#steps-5m`. The bar over the Plan lists every
workspace in the repository.

The repository, the generated files and the built page live under
`LAB_DIR` (`~/.cache/east-ui-e2e` unless given). Five million steps is a
94 MB file, a workspace of them made in under three minutes; ten million,
twice that.

## The plan-nested lab

One Plan over rows nested three deep, and far more rows than a screen shows:
forty groups (the finishing room, the presses no hall holds, the shared store
and thirty-seven halls), the lines in each, the presses on each line, and
beneath each press a row for each kind of step its jobs land on. Every hall,
line and press stores a share a day over six years, drawn on its own row
through the rows' nested series index, a day a cell and a week's or a month's
column its days' mean. The finishing room's machines state nothing they hold,
so the room, its lines and its machines draw no share. The jobs are one record
of 600,000, three kinds of them by the kind of row they land on, read a cell
at a time through a series index in the rows' order. Every group but the
shared store starts folded.

It is the shape a page of nested rows takes at scale, and what a fold, an
unfold, a change of range or period and "Expand all" cost on it is what it is
for measuring.

```bash
make plan-nested WS=nested SEED_FLAGS="-j 4"   # generate, deploy, seed, run
make page
make serve-api                                 # leave running
make serve-page                                # leave running, in another terminal
```

Then open `http://<host>:4300/?task=plan_nested#nested`.

Seeding builds the records' indexes with a runner a core unless `SEED_FLAGS`
says otherwise: about nine minutes here, and some gigabytes a runner. A
workspace is seeded once: remove it (`e3 workspace remove`) to make it again,
or to finish a run whose seeding failed part-way. The generator writes the
same files for the same count on the same Node.

`plan-nested/gateway.ts` stands a hosted gateway's time limit in front of the
lab's server, to see what a page does when a read runs past it:

```bash
pnpm exec tsx plan-nested/gateway.ts 3301 3300 30000    # 30 s, as a hosted gateway
```

and the page reads through it with `?api=http://<host>:3301`: it listens on
every interface, as the server and the page do, unless a fourth argument names
a host. A request the server has not answered in time is answered 504, while
the server works on. Given a size and a part of an address, it holds every
such request until the limit, never passing it on: a read that cannot finish.

## The studio and query labs

The page library and the query library in place (east-workspace#1890): each
shows what a card opens — a page, a saved query's result — and the builder
over it, in its own frame, over a record it pages through its indexes and
never reads whole. A real server refuses what a page's own e3 lets through: a
read of a record whole on a surface that pages it. So these are where the
libraries' reads by key, and the saves, the publishes, the copies and the
deletes built from them, are tried end to end.

```bash
make studio                                    # deploy and run, workspace "studio"
make query                                     # deploy and run, workspace "query"
make page
make serve-api                                 # leave running
make serve-page                                # leave running, in another terminal
```

Then open, for an author and for a reader of each:

- `http://<host>:4300/?task=studio_library#studio` and `?task=studio_readers#studio`
- `http://<host>:4300/?task=query_library#query` and `?task=query_readers#query`

The studio lab's pages are a small sales desk's: two components, visuals over
its orders — the Regions page's bars open Region orders, narrowed to the bar
clicked — a page never published, a template, another project's page, and an
alert set on Regions, which a delete of that page removes with it. The query
lab's saved queries read its orders and its customers.

A workspace keeps what is saved, published, copied and deleted in it. Deploy
the package to another name (`make studio WS=studio-2`), or remove the
workspace (`e3 workspace remove`), to start again from the package's own.

## The studio-full lab

The whole Studio, for trying every feature, setting and layout of it by hand
(east-workspace#1963). [`studio-full/TEST_SCRIPT.md`](studio-full/TEST_SCRIPT.md)
is the procedure: some four hundred numbered cases, each with what to do and
what must be seen, and the lab's own numbers to check a visual against.

```bash
make studio-full WS=studio-full-run1           # deploy and run; "studio-full" unless WS is given
make page
make serve-api                                 # leave running
make serve-page                                # leave running, in another terminal
```

Then open `http://<host>:4300/?task=studio_full_library#studio-full-run1` for
an author, and `?task=studio_full_readers#studio-full-run1` for a reader.

Its data is a trail-gear supplier's, generated in the package and the same in
every deployment:

- **Six sources**, between them every kind of field and every way a source is
  bound: 3,000 orders read a window at a time (`Data.bindPaged`), 180 days of
  a forecast read whole, 240 readings held in a Dict, 60 tickets in a record
  (`Record.bind`), 48 shipments with a field of every East type beside its
  optional twin, and a source with no rows.
- **Five components**: two framed, one bare, one withdrawn, one listed twice
  on purpose.
- **Seven pages, a template and another project's page**: one of every visual
  with a starting filter, a page a bar's click opens, a published page whose
  draft has moved on, a list that leads a KPI and a table, a page over every
  field type, a page of tiles that cannot draw (each for its own reason), and
  a draft of every way a placement is sized.
- **Two alerts** on one visual, one watching and one paused.

The deploy starts two runners, `east-node` (the records' indexes) and
`east-c` (the `ui()` tasks): both must be on `PATH`. A run of the script
changes the workspace, so each run starts on a workspace of its own
(`WS=studio-full-run2`).

## The sheet-records lab

The two indexed Sheet examples at scale (east-workspace#1946), both editable with action columns:

- `?task=sheet_record_indexes#sheet-records`: 50,000 flat work orders across cell kinds (action column with a form case, closed-set enum, boolean, formatted quantity, set of tags, integer and date), narrowed through maintained record indexes behind a rail.
- `?task=sheet_record_nested_indexes#sheet-records`: 12,000 grouped production batches (~48,000 step lines spanning many record segments), scoped (`site: North`) and initially narrowed (`status: Active`) behind a rail, with a group `sub` and a line action column.

```bash
make sheet-records                             # deploy and run, workspace "sheet-records"
make page
make serve-api                                 # leave running
make serve-page                                # leave running, in another terminal
```

Hold both surfaces to their scroll budgets with `bench/run.ts`:

```bash
pnpm exec tsx bench/run.ts \
  --page="http://127.0.0.1:4300/?task=sheet_record_indexes&api=http://127.0.0.1:3301#sheet-records" \
  --gateway=http://127.0.0.1:3301 \
  --journeys=sheet_cold_load,sheet_wheel_scroll,sheet_fast_thumb_drag \
  --maxLongTasks=0 --maxP95FrameMs=50
```

## Adding a lab

A lab is a directory holding an e3 package whose `ui()` task the page draws
(`?task=<name>`), and whatever generates its data. Give it a target in the
Makefile that deploys the package and fills its records.

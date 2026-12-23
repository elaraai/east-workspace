# east-ui-e2e — e3-ui surfaces end to end over a real e3: a repository on
# disk, served by e3's own server, drawn by a page as an app draws a deployed
# ui() task. No part of the showcase or its build; CI type-checks and lints it.

## Where the harness keeps its repository, the files it generates and the
## page it builds: outside the checkout, as they run to gigabytes.
LAB_DIR ?= $(HOME)/.cache/east-ui-e2e
REPO := $(LAB_DIR)/repo

## The e3 server's port and the page's, both on every interface, for a browser
## on the LAN. The page reads the server on its own host's port 3300 unless its
## address names another (`?api=http://host:port`).
API_PORT ?= 3300
PAGE_PORT ?= 4300

## plan-steps: how many steps its workspace holds. WS names the workspace:
## steps-<STEPS> unless given.
STEPS ?= 5000000

.PHONY: help plan-steps plan-number plan-nested plan-deep-tree sheet-records studio studio-full query page serve-api serve-page

help:
	@echo "east-ui-e2e (e3-ui surfaces over a real e3)"
	@echo ""
	@echo "  plan-steps STEPS=n WS=name - A workspace of n steps of every kind over five years on 4,000 machines in"
	@echo "                               40 halls, one record keyed by a variant, each kind of step drawn its own"
	@echo "                               way: the steps generated once into LAB_DIR, the package deployed, the"
	@echo "                               steps seeded and the dataflow run (a workspace is seeded once: remove it"
	@echo "                               to make it again)"
	@echo "  plan-number WS=name        - A workspace with event kinds (samples & treatments) on a numeric day axis"
	@echo "  plan-nested JOBS=n WS=name - Rows nested hall, line, press, step, a share a day at each level, some thousands"
	@echo "                               of presses over six years, and n jobs (600,000) on their step rows: a nested"
	@echo "                               Plan at scale (SEED_FLAGS=\"-j 4\" bounds the runners its seeding starts; a"
	@echo "                               workspace is seeded once: remove it to make it again, or after a run that failed)"
	@echo "  plan-deep-tree EVENTS=n GROUPS=g YEARS=y WS=name"
	@echo "                             - A 6-level flat-node deep tree (Assets/Utilities/Fleet -> Group -> Set -> Resource"
	@echo "                               -> Telemetry/Work -> Channel/Work type) over 2 composite-ready records with"
	@echo "                               Plan.series.tree, split-float Plan.band({ lo, hi }), Slice filters across"
	@echo "                               Assets and sub-parts, and direct Event-ID search"
	@echo "  sheet-records WS=name      - The two indexed Sheet examples at scale (?task=sheet_record_indexes for 50,000"
	@echo "                               flat work orders across cell kinds; ?task=sheet_record_nested_indexes for 12,000"
	@echo "                               grouped batches / ~48,000 step lines spanning many segments), both editable"
	@echo "                               with action columns"
	@echo "  studio WS=name             - A page library in place: an author's (?task=studio_library) and a readers'"
	@echo "                               (?task=studio_readers), over one pages record with an alert set on a page"
	@echo "  studio-full WS=name        - The whole Studio, for trying every setting of it by hand (studio-full/TEST_SCRIPT.md):"
	@echo "                               an author's library (?task=studio_full_library) and a readers'"
	@echo "                               (?task=studio_full_readers) over six sources, between them every kind of field and"
	@echo "                               every way a source is bound, and pages of every visual, in every state"
	@echo "  query WS=name              - A query library in place: an author's (?task=query_library) and a readers'"
	@echo "                               (?task=query_readers), over one saved queries record"
	@echo "  page                       - Build the page into LAB_DIR"
	@echo "  serve-api                 - e3's server over the repository, on :$(API_PORT), no sign-in"
	@echo "  serve-page                - The built page on :$(PAGE_PORT); #<workspace> chooses one"
	@echo ""
	@echo "  LAB_DIR=$(LAB_DIR)"

## The steps are seeded as the record's first state, which builds their
## indexes: a workspace is seeded once, so remove it (`e3 workspace remove`) to
## make it again.
plan-steps: $(LAB_DIR)/steps-$(STEPS).beast2
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),steps-$(STEPS)) --from-source plan-steps/package.tsx
	pnpm exec e3 seed $(REPO) lab_steps $< -w $(or $(WS),steps-$(STEPS))
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),steps-$(STEPS))

plan-number:
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),plan-number) --from-source plan-number/package.tsx
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),plan-number)

## The indexed Sheet examples at scale (east-workspace#1946): 50,000 flat work orders and 12,000 grouped batches
## (~48,000 lines across many segments), both editable with action columns.
sheet-records:
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),sheet-records) --from-source sheet-records/package.tsx
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),sheet-records)

## The libraries in place (east-workspace#1890): a page library, and a query library, each an author's and a readers'
## over one record. A workspace keeps what is saved, published, copied and deleted in it: deploy it again to another
## name, or remove it (`e3 workspace remove`), to start from the package's pages and queries.
studio:
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),studio) --from-source studio/package.tsx
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),studio)

## The whole Studio (east-workspace#1963): six sources — one paged, one a Dict, one a record, one of every East type,
## one with no rows — five components (one withdrawn, one listed twice on purpose), and pages of every visual in every
## state a library shows. What studio-full/TEST_SCRIPT.md is run against; a run of it changes the workspace, so deploy it
## to a new name to run it again. The deploy starts east-node and east-c: both must be on PATH.
studio-full:
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),studio-full) --from-source studio-full/package.tsx
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),studio-full)

query:
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),query) --from-source query/package.tsx
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),query)

## plan-nested: how many jobs its workspace holds, and what its seeding is run with: it builds the records' indexes
## with a runner a core unless told otherwise (`SEED_FLAGS="-j 4"`). Each record is seeded as its first state, so a
## workspace is seeded once: remove it (`e3 workspace remove`) to make it again, or to finish a run whose seeding
## failed part-way, as a record that holds a state is not seeded again.
JOBS ?= 600000
SEED_FLAGS ?=

plan-nested: $(LAB_DIR)/nested-rows-$(JOBS).beast2 $(LAB_DIR)/nested-jobs-$(JOBS).beast2
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),nested-$(JOBS)) --from-source plan-nested/package.tsx
	pnpm exec e3 seed $(REPO) nest_rows $(LAB_DIR)/nested-rows-$(JOBS).beast2 -w $(or $(WS),nested-$(JOBS)) $(SEED_FLAGS)
	pnpm exec e3 seed $(REPO) nest_jobs $(LAB_DIR)/nested-jobs-$(JOBS).beast2 -w $(or $(WS),nested-$(JOBS)) $(SEED_FLAGS)
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),nested-$(JOBS))

## The rows and the jobs, written once for each count by one run of the generator: each is written beside its name
## and moved into place whole, and a file that is missing is made again.
$(LAB_DIR)/nested-rows-%.beast2 $(LAB_DIR)/nested-jobs-%.beast2:
	mkdir -p $(LAB_DIR)
	pnpm exec tsx plan-nested/generate.ts $(LAB_DIR)/nested-rows-$*.beast2.part $(LAB_DIR)/nested-jobs-$*.beast2.part $*
	mv $(LAB_DIR)/nested-rows-$*.beast2.part $(LAB_DIR)/nested-rows-$*.beast2
	mv $(LAB_DIR)/nested-jobs-$*.beast2.part $(LAB_DIR)/nested-jobs-$*.beast2

## A file of steps, written once for each count.
$(LAB_DIR)/steps-%.beast2:
	mkdir -p $(LAB_DIR)
	pnpm exec tsx plan-steps/generate.ts $@.part $* && mv $@.part $@

## plan-deep-tree: 6-level deep tree over 2 composite-ready records (`deep_nodes` + `deep_events`).
EVENTS ?= 1000000
GROUPS ?= 50
YEARS ?= 5
DEEP_KEY := $(EVENTS)-$(GROUPS)-$(YEARS)

plan-deep-tree: $(LAB_DIR)/deep-tree-nodes-$(DEEP_KEY).beast2 $(LAB_DIR)/deep-tree-events-$(DEEP_KEY).beast2
	pnpm exec e3 repo create $(REPO) --exist-ok
	pnpm exec e3 workspace deploy $(REPO) $(or $(WS),deep-tree-$(EVENTS)) --from-source plan-deep-tree/package.tsx
	pnpm exec e3 seed $(REPO) deep_nodes $(LAB_DIR)/deep-tree-nodes-$(DEEP_KEY).beast2 -w $(or $(WS),deep-tree-$(EVENTS)) $(SEED_FLAGS)
	pnpm exec e3 seed $(REPO) deep_events $(LAB_DIR)/deep-tree-events-$(DEEP_KEY).beast2 -w $(or $(WS),deep-tree-$(EVENTS)) $(SEED_FLAGS)
	pnpm exec e3 dataflow run $(REPO) $(or $(WS),deep-tree-$(EVENTS))

$(LAB_DIR)/deep-tree-nodes-$(DEEP_KEY).beast2 $(LAB_DIR)/deep-tree-events-$(DEEP_KEY).beast2:
	mkdir -p $(LAB_DIR)
	pnpm exec tsx plan-deep-tree/generate.ts $(LAB_DIR)/deep-tree-nodes-$(DEEP_KEY).beast2.part $(LAB_DIR)/deep-tree-events-$(DEEP_KEY).beast2.part $(EVENTS) $(GROUPS) $(YEARS)
	mv $(LAB_DIR)/deep-tree-nodes-$(DEEP_KEY).beast2.part $(LAB_DIR)/deep-tree-nodes-$(DEEP_KEY).beast2
	mv $(LAB_DIR)/deep-tree-events-$(DEEP_KEY).beast2.part $(LAB_DIR)/deep-tree-events-$(DEEP_KEY).beast2

page:
	pnpm exec vite build --outDir $(LAB_DIR)/page --emptyOutDir

serve-api:
	pnpm exec e3-api-server --repo $(REPO) --host 0.0.0.0 -p $(API_PORT) --cors

serve-page:
	pnpm exec vite preview --outDir $(LAB_DIR)/page --host 0.0.0.0 --port $(PAGE_PORT) --strictPort

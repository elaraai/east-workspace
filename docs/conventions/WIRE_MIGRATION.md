# Wire migration rule

Every value e3 persists or ships is a beast2 value of a declared East type, but
a log, which is its runner's own text. A
struct's fields encode by position, so changing a type changes its wire: bytes
written under the old type do not decode under the new one. This document says
how a change to one is made, so that no change picks its own. The beast2
container itself is governed by
[`BEAST2_WIRE_VERSION.md`](./BEAST2_WIRE_VERSION.md).

What e3 keeps and ships names the release that wrote it — a repository's
record, an execution state, a package zip — and so does a transfer request,
beside the protocol number that decides whether a server takes it. The release
is the version the release scripts write into every package, and into
e3-types' `E3_RELEASE` with them (`scripts/set-npm-version.mjs`, guarded by
`scripts/check-version-drift.mjs`).

## One rule per kind

| Kind | Examples | At a change |
|---|---|---|
| **Package-borne** — written by the SDK at export and carried in a package | task objects, package objects, function objects, record, mutation and index objects, IR bundles, environment specs and the files they name (each a Blob), and the package zip's package ref and release (each a String) | A package an older SDK exported keeps working, as it was written: what its objects lack reads as empty ([A field added to a package's object](#a-field-added-to-a-packages-object)). A program that calls a builtin that is gone deploys, and is refused when it runs, with an error that says to export it again. Any other change to an object's type is one an older package does not read under: it fails with an error that says to re-export it. An import refuses a zip a newer release exported, naming that release. |
| **Stored state** — written by e3 as it runs and kept in a repository | datasets and their segment manifests, record states, commits and deltas, execution status, the dataflow's execution state and its events, unit plans, kept function calls, and the repository's own records: its repository record and the upgrade under way, package refs, workspace state, dataset refs, execution owners and plan pointers, the adoption memo, locks and run records | The release that changes a stored form ships a repository upgrade step, and a repository an older release wrote is upgraded in place when that release first opens it: its records keep their states and histories. A reader refuses a stored form no step carried forward, naming the release that wrote it. A repository from before repositories recorded their upgrades is re-created: deployed again, and its data imported again. |

No reader keeps an earlier type, or a decoder for one. Readers read the current
form, as writers write it: an upgrade step carries a repository's records into
it, and a package's object is read into it by the type its own bytes name. Every
other form is an error that says what to do.

A PR that changes a wire says which kind it changes.

## A field added to a package's object

A package's objects — task, package, function, record, mutation, index and
migration objects, and environment specs — are named by their hashes, by the
package, the workspaces it is deployed to and the executions it has made, so
nothing rewrites one. Their types grow so that one an older SDK wrote still
reads:

- **A struct gains only a field that can be empty** — an Option, an Array, a Set
  or a Dict — **and empty means what the object did without it.** A variant may
  gain cases. The one reader of them all (`readStored`, e3-types `stored.ts`)
  compares the type an object's bytes name with today's, and reads one that
  lacks only such fields and cases, giving it each field empty. gc takes an
  object for one of its kind by the same test, and keeps what it names. A field
  whose empty value would mean something else is a new object kind, or a case.
- **Any other change** — a field renamed, retyped, moved or removed, or one with
  no empty value — is one no older package reads under. A deploy reads every
  object of a package first, and refuses it before it changes the workspace.
- **A field that names objects ships a repository upgrade step that rewrites
  nothing**, as `composite-records-gate` does. An earlier e3 passes over a field
  it does not know, and its gc would sweep what only that field names; the step
  has it refuse the repository instead.
- **A repository is kept from the last release before each such change**, from
  1.0.122 on (e3-core `test/fixtures/release-*/workspace.zip`, written by that
  release), and every test run opens each as this release does and works it with
  no deploy: a write, a call, a run, a load, gc, an export and an import. A change
  to one of these types adds the repository of the release before it.

## Making a change

- **A struct gains or loses a field, or a variant a case:** change the type,
  under the rule above where a package's object holds it. Where the old bytes
  could decode as something else, the reader refuses them by what it can see,
  rather than misreading them.
- **A stored form changes** — a record moves, is renamed or takes another
  type, or the dataflow's execution state gains an event: the release ships a
  named upgrade step that rewrites a repository's records into the new form.
  A change to a record's East type is every backend's, and its step goes
  through the storage backend (`REPOSITORY_UPGRADES` in e3-core's
  `repository-record.ts`), a dataflow run's state through the backend's
  run-state store (`StorageBackend.runStates`); a change to one backend's own layout — a local
  repository's files, the cloud's items — is that backend's step
  (`StorageBackend.upgrades`). A step is idempotent — it leaves a record
  already in the new form as it is — and once released it is never edited,
  reordered or removed. It applies in parts, so a host whose compute has a
  time limit applies a step of any size: each part goes on from where the last
  stopped, by a cursor of the step's own, which is kept beside the repository
  record (`RefStore.repositoryUpgradeRead`). Any process takes a step up from
  its cursor, and a step a crash cut short is taken up, not started again. A
  step's cursor, like the step, never changes once released. The repository
  record, which every backend keeps through its ref store, lists the steps a
  repository has had, each with the release that applied it, once each is
  done. Every way into a repository opens it (`repositoryOpen`): the steps it
  has not had are applied, the backend's before the shared ones, in order,
  before anything reads it and with the repository held still; and a
  repository that has had a step this e3 does not know is refused, naming the
  release that applied it. One with no repository record is refused before
  anything in it is read, naming the fix. A host whose requests have a time
  limit leaves the steps to a job of its own (`repositoryOpen`'s
  `apply: false`), which applies them a part per run
  (`repositoryUpgradeStep`).
- **A new object kind names other objects:** it carries a `kind` tag, and lands
  with a GC test. GC dispatches a tagged object on its tag, through a table of
  the kinds and what each names. An object whose fields begin with the
  kind's and that carries its tag is walked for the fields this build knows, so
  a later version that appends fields stays reachable. An object without a tag
  GC recognizes by its type: the kind's, or an earlier form that reads as it.

## Frozen wires

These cannot change without breaking every reader of the bytes they name. A
change to one is a new version of the thing, not an edit to it.

- **The beast2 container:** its magic, its frame format and its index. Readers
  refuse index flag bits they do not know, so a new flag is a new container
  version.
- **The beast2 well-known type registry:** its ids are pinned.
- **A recursive type's id:** the first 62 bits of the SHA-256 of its beast2
  type-table section, written for the type alone. IR carries it, so a change
  to its definition changes the bytes of every program holding a recursive
  type.
- **The segment manifest** (`$segments`): readers recognize it by its exact
  field set, so a changed struct is a different object to every reader.
- **A unit of one `run` or one `merge`, and its result** (east's
  `runner_protocol.ts`). A task or a call is given nothing else, on its
  project's own runner of any release after 1.0.147, up to e3's own.
  - No struct in such a unit changes, and no name holds or means anything else
    than it did.
  - What an author can ask for keeps its name. A program gets a new name only
    where its author asked for what is new.
  - A new kind of work, output or `decode` is named to sort last. One no longer
    used stays, as `Never`.
  - A result gains only outcomes, and fields that can be empty, where empty means
    what the result meant without them.
  - The command line, the files a runner reads and writes, and how many, the exit
    codes and the environment variables stay, and what each means. A new variable
    is one a runner may pass over.
  - It ends only in a release that gives the unit itself a new field, so that
    every older runner refuses, and says so.

  Two tests hold it. East's `runner_protocol.spec.ts` keeps the bytes of eight
  units, which `encodeUnit` writes cut to what each holds; and
  `released-runtime-compat.spec.ts` (`libs/e3/test/integration`) runs a small
  package on published runners under this tree's e3, which alone shows a change
  of meaning. Records are outside it: a Save, a load, an index, and the program
  e3 writes to merge a summary, on a runner their author names, need one of e3's
  own release.

## Changes

- **east-ui's `UIComponentType` loses its heatmap `Calendar` arm (#1144, #1146)** — package-borne. Re-export packages with the current SDK: variant case indexes after Calendar change. The record-backed calendar is e3-ui's single `<Calendar>` extension; its renderer is in e3-ui-components. The shared Schedule kind also gains the by-key event read, schedule roles and inspector/overlap fields used by Plan and Calendar. Application event, resource and template records retain their own types; no stored record migration is introduced.

Each wire changed under this rule, with the kind it is.

- **east-ui's `UIComponentType` loses its `Plan` arm (#1177, #1191)** —
  package-borne. The canvas is e3-ui's `<Plan>`, carried as the `Plan`
  extension, its payload the canvas, its event kinds and their resources. A
  variant encodes its case by its index among its
  cases, which are sorted by name, so every case after `Plan` moves down one,
  and a UI value encoded under either type does not decode under the other.
  A UI task carries the type in its IR and in what it outputs, so packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type.
- **east-ui's `UIComponentType` loses its `Sheet` arm (#1179, #1216)** —
  package-borne. The spreadsheet is e3-ui's `<Sheet>`, carried as the `Sheet`
  extension, its payload the sheet and its panes. As with the Plan's arm,
  every case after `Sheet` moves down one, so a UI value encoded under either
  type does not decode under the other: packages are re-exported, and the
  dataflow computes each UI task's output again under the new type.
- **east-ui's `UIComponentType`'s `EmptyState` arm loses its `glyph` (#1263)**
  — package-borne. An empty state's one mark is its `icon`, a Font Awesome
  solid icon, and `EmptyState`'s text `glyph` is refused at build. The arm's
  fields after `glyph` move up one, so a UI value encoded under either type
  does not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. A UI task's output
  is not stored state, so no repository upgrade step ships with it.
- **east-ui's `IconType` style `variant` keeps only `solid` (#1263)** —
  package-borne. East UI draws Font Awesome's solid set only: an icon's
  `prefix` stays a String, which a factory refuses at build when it is not
  `"fas"`, naming the icon, and `IconVariantType` loses its `brands`, `light`,
  `regular` and `thin` cases. `solid` moves from the fourth case to the first,
  so an icon's style that names its variant under either type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. As with the EmptyState's glyph, no
  repository upgrade step ships with it.

- **east-ui's `UIComponentType` loses its `Board` and `Roster` arms (#1162, #1174)** — package-borne. Re-export packages and recompute UI task outputs: the sorted variant case indexes change. Staffing now uses e3-ui's `Roster` extension. Its new `Roster.Types.Weeks` is an application record type; this change does not rewrite an existing backend record or introduce a repository upgrade step. Applications adopting it declare and seed their own weeks record.
- **east-ui's `UIComponentType` loses its `Flowchart` arm (#1243, #1244)** —
  package-borne. The flowchart is e3-ui's `<Flowchart>`, carried as the
  `Flowchart` extension, its payload its canvas, where its flows come from — a
  record of flows or the host's — and its panes. As with the Plan's and the
  Sheet's arms, every case after `Flowchart` moves down one, so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type.
- **e3-types' `LockOperationType` gains `workspace_copy` (#1224)** — stored
  state: a lock's record names the operation that took it, and a workspace's
  copy takes both its locks as one. The case is named to sort after every case
  before it, so its tag is the last: a lock an earlier release wrote reads as
  itself, since a header whose variant holds the first cases of the asked
  type's reads as it, and no upgrade step is shipped. An earlier release
  refuses a copy's lock, naming both types, as it refuses any form it does not
  read.
- **east-ui's `UIComponentType` loses its `App`, `Pages` and `Route` arms
  (#1227)** — package-borne. An app's navigation is its host's; a page's own
  is its `Breadcrumb` and `NavList`, which stay. `App` sorts third among the
  cases, so nearly every case moves down, by one, two or three, and a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. Until a package is re-exported, a reader that decodes its UI
  outputs against the type the package declares, as `UITaskPreview` does,
  still reads them, and one holding `App`, `Pages` or `Route` fails as it
  renders: the `nav_*` platform functions they call are gone.
- **e3-types' `RecordPlanType` gains `unassigned` and `unassign`, and the run
  summaries `waiting` (#1363)** — stored state, while a deploy runs. A record
  plan is a deploy's answer for a record declared with no initial value:
  `unassigned` for one the workspace does not hold, which the deploy leaves
  unassigned for its first state to be committed, and `unassign` for one the
  `reset` policy sends back to unassigned, having no initial value to reset it
  to. A deploy also reports its plans through the lock it holds, for a watcher
  to read (`LockProgressType`'s `deployment`: a `DeployProgressType` whose
  records are `RecordDeployStateType`, each naming its plan), and a server's
  deploy job carries them in its status (`WorkspaceDeployStatusType`), so a
  lock store keeps a plan for as long as a deploy runs. Both cases are named
  to sort after every case before them, so their tags are the last: a plan an
  earlier release wrote reads as itself, since a header whose variant holds
  the first cases of the asked type's reads as it, and no upgrade step is
  shipped; an earlier release refuses one this release wrote, naming both
  types, as it refuses any form it does not read. A package may now carry a
  record whose ref is `unassigned` — package-borne, with no type changed: a
  release before this one deploys such a package with the record declared and
  never minted, so a package declaring a record with no initial value is
  deployed by this release or later. A run leaves a task whose input is
  unassigned waiting, and its dependents with it, rather than fail: a task
  status, `waiting`, which the execution state holds as a string, so its form
  does not change, and no event, since a run's events are stored. The run
  summaries gain `waiting` — e3-types' `ExecutionStateSummaryType`, which a
  store derives from the task statuses, and the API's
  `DataflowExecutionSummaryType` and `DataflowResultType` — which no store
  keeps in those types' forms, so no upgrade step is shipped.
- **e3-types' `ApiExecutionStatusType` gains `stopping` (#1286)** — neither
  package-borne nor stored: the dataflow poll's answer, for a run asked to stop
  that has not yet stopped. The case is named to sort after every case before
  it, so its tag is the last: a client reads a poll a server of an earlier
  release answers, since a header whose variant holds the first cases of the
  asked type's reads as it, and a client of an earlier release refuses a poll
  this release answers, naming both types, as it refuses any type it does not
  read. The run summary a state store answers (`ExecutionStateSummaryType`)
  gains `cancelRequested`, which no store keeps in that type's form, so no
  upgrade step is shipped.
- **e3-ui's `Roster` narrows through `Slice.bindRecords` alone (#1340,
  #1342)** — package-borne. The `Roster` extension's payload loses
  `visiblePeople`, `visibleSource`, `recordSlice` and `duties`. Its `slice` is
  the chrome of a Slice over several records, each source's keys in a new
  `narrowed`, and its new `activities` lists every activity; an app's library
  tab (`RosterAuthorTabType`) gains the `source` it follows. `Roster.Types.Group`
  loses `skills`, `Roster.Types.Skill` gains `group`, and `Roster.Types.Context`
  trades `duties` for `activities`. A UI value encoded under either type does
  not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. A UI task's output is
  not stored state, so no repository upgrade step ships with it. An
  application's own record that holds `Roster.Types.Group` or
  `Roster.Types.Skill` values — a configuration's groups, or its duties —
  changes type with it; moving its skills and duties into an activities record
  is that record's own migration, as with any record whose type an application
  changes.
- **e3-ui's `Calendar` narrows through `Slice.bindRecords` alone (#1340,
  #1343)** — package-borne. The `Calendar` extension's payload loses its local
  `slice` and its `recordSlice`: its `slice` is the chrome of a Slice over
  several records — a source per event kind, resource kind and templates record
  it narrows — and each source's keys are in a new `narrowed`. The Schedule
  kinds it carries (`ScheduleKindType`, and with it the Plan's
  `PlanEventKindType`) gain `templatesSource`, the source a templates list
  names, and their backlog reads (`unscheduled`, `planUnscheduled`) take the
  window the canvas reads, `(from, to, drafts)`; an app's library tab
  (`ScheduleAuthorTabType`) gains the `source` it follows. A UI value encoded
  under either type does not decode under the other: packages are re-exported,
  and the dataflow computes each UI task's output again under the new type. A
  UI task's output is not stored state, so no repository upgrade step ships
  with it. A Calendar's templates written in the code become a templates record
  of the application's own, as with any record an application declares.
- **e3-ui's `Plan` narrows through `Slice.bindRecords` alone, its templates
  records (#1340, #1344)** — package-borne. The `Plan` extension's payload
  gains `narrowed`, each source's keys by its name; its canvas's `slice`
  (`PlanRootType`) becomes the chrome of a Slice over several records, and the
  canvas loses `recordSlice`. The resources' rows seam (`PlanEventBlocksType`)
  takes the resources the rail shows, by resource kind, after the ids the
  viewer hides. A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so
  no repository upgrade step ships with it. A Plan's templates written in the
  code become a templates record of the application's own, as with any record
  an application declares.
- **e3-ui's `Sheet` narrows through `Slice.bindRecords` alone, its
  templates records (#1340, #1345)** — package-borne. The `Sheet` extension's
  payload gains `narrowed`, each source's keys by its name; its root's `slice`
  becomes the chrome of a Slice over several records, and it loses
  `recordSlice`, `recordViews` and `onRecordViewsChange`. `Sheet.Types.View`
  goes: `views` holds `Sheet.Types.RecordView`, whose `narrowing` is every
  source's state by the source's name. A template on the wire
  (`SheetTemplateWireType`) gains the `source` its list follows, and an app's
  library tab (`SheetLibraryTabType`'s `tab`) gains the `source` it follows. A
  UI value encoded under either type does not decode under the other: packages
  are re-exported, and the dataflow computes each UI task's output again under
  the new type. A UI task's output is not stored state, so no repository
  upgrade step ships with it. An application's own record of saved views
  (`Array<Sheet.Types.View>` in a dataset a `Data.bind` shares) changes type
  with it; rewriting those views as `Sheet.Types.RecordView` is that record's
  own migration, as with any record whose type an application changes.
- **e3-ui's `Flowchart` narrows through `Slice.bindRecords` alone, its
  templates records (#1340, #1346)** — package-borne. The `Flowchart`
  extension's payload gains `slice`, the chrome of a Slice over several
  records — the `flows` source a record's Flows tab pages, and a source per
  templates list or tab that names one — and `narrowed`, each source's keys by
  its name; its `canvas` loses the local `slice` the host's tables were
  narrowed by. The paged arm of its `source` loses `chrome`, the one record's
  rail, and gains `search`, a page of the narrowing the Flows tab's own search
  finds. A library tab on the wire (`FlowchartLibraryTabType`) gains the
  `source` it follows: a templates list's, always; an app's tab's, when it
  names one. A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so
  no repository upgrade step ships with it. A Flowchart's templates written in
  the code, or held in an input, become a templates record of the
  application's own, keyed by each template's key, as with any record an
  application declares.
- **east-ui's `RowSourceType` gains `live`, and a record Slice's narrowed
  `data` names its narrowing (#1340, #1354)** — package-borne. A rail's
  narrowed source — a record Slice handle's `data`, `Slice.rows(slice,
  source)` — is one source per binding whatever the narrowing: its reads read
  the narrowing when they run, its `id` names the source alone, and it gains
  `query`, the narrowing it serves, printed (`Paged.Types.LiveSource`). A
  builder over it is not built again when a choice changes. `RowSourceType`
  gains the `live` arm that carries it; `live` sorts after `inline`, so `paged`
  and `pinned` move down one, and a UI value encoded under either type does not
  decode under the other. The record Slice's operations lose
  `slice_record_page`, `slice_record_seek` and `slice_record_data_count`, which
  took the narrowing as an argument, for `slice_record_data_page`,
  `slice_record_data_seek` and `slice_record_data_query`, which read it.
  Packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it.
- **e3-ui's `Roster` asks the app's fit (#1319, #1334)** — package-borne. The
  `Roster` extension's payload gains `fit`, after `check`: the binding of the
  app's `e3.function` a Find fix asks who fits (`Option<FuncBinding>`), none
  when the Roster offers no Find. A fix's `find` names its need as
  `Roster.Types.Need`, which holds the same cases as before, so a fix encodes
  as it did. A UI value encoded under either payload type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. A UI task's output is not stored
  state, so no repository upgrade step ships with it.
- **e3-ui's `Roster` takes the app's own records through Schedule's kinds
  (#1365, #1368, #1369)** — package-borne. The `Roster` extension's payload
  trades `sourceId`, and the `read`, `apply` and `window` over
  `Roster.Types.Weeks`, for its duty kind (`duty`, Schedule's Roster kind over
  the app's duty rows), its periods (`periods`, what `Schedule.periods`
  builds) and its targets (`targets`), each closed over beast2 bytes as
  Schedule's kinds are, so the payload is one type whatever the app's rows
  hold. It trades `forecast` for `targets`, `costs` for `pay` and `currency`,
  and its `inspector`'s forms for a Boolean: a duty's own form is its kind's
  `inspector`, a target's `Roster.targets`'. Its `check` takes its request as
  bytes, and an app's library tab is Schedule's (`ScheduleAuthorTabType`).
  `Roster.Types.Weeks` and `Roster.Types.Costs` are removed. The types over a
  week become constructors of the app's duty row type — `Assignment(R)`,
  `Week(R)`, `CheckContext(R)`, `FitRequest(R)` and the new `PayRequest(R)` —
  each assignment carrying the duty's own row and losing `offset`, `overtime`
  and `agreed`. `Status` is Schedule's period status, `Rules` loses `agree`,
  `Context` loses `costs`, `Coverage`'s hours lose `overtime`, `Issue`'s kind
  loses `agree`, `Fix` loses `agree` and its `start` names the later start's
  time rather than its hours, and `Proposal` names its `day`, `group` and
  `shift` in place of its week and slot. A UI value encoded under either type
  does not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. A UI task's output
  is not stored state, so no repository upgrade step ships with it. An
  application's weeks record (`Roster.Types.Weeks`, #1174) and its forecast
  and proposals records hold types that are removed or changed; moving them
  into the application's own records — its duties, the weeks of its rota and
  its targets — is those records' own migration, as with any record whose type
  an application changes.
- **Schedule's kinds take the Roster's and the Allocation's roles (#1365,
  #1367)** — package-borne. `Schedule.events` takes the builders' roles, and a
  kind builds two closed forms beside the Calendar's and Plan's —
  `ScheduleRosterKindType` and `ScheduleAllocationKindType` — which the
  Roster's and the Allocation's payloads carry, beside the closed periods of
  the new `Schedule.periods` (`SchedulePeriodsKindType`). The Calendar's and
  Plan's kinds on the wire (`ScheduleKindType`, `PlanEventKindType`) are
  unchanged. The Allocation's extension, which takes them too, is new in this
  release: no earlier release wrote it, so no form of it moves.
- **east-ui's `UIComponentType` loses its `Schematic` arm, and the schematic
  draws the app's records (#1384, #1386)** — package-borne. The schematic is
  e3-ui's `<Schematic>`, carried as the `Schematic` extension. Its payload is
  not the root the arm carried, the host's rows mapped to items, zones, links
  and nets: it carries a kind over the app's record for each
  (`SchematicItemKindType`, `SchematicZoneKindType`, `SchematicLinkKindType`,
  `SchematicNetKindType`), each closed over beast2 bytes as Schedule's kinds
  are, so the payload is one type whatever the app's rows hold; its layers;
  the chrome of a Slice over several records (`slice`) and each source's keys
  (`shown`); how a row the narrowing leaves out draws (`narrowed`); and its
  library's tabs. A prop the root took that the payload does not is refused at
  build, naming what replaces it. As with the Plan's, the Sheet's and the
  Flowchart's arms, every case after `Schematic` moves down one, so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
- **e3 gains the area index, and the interval index a constructor of its own
  (#1385)** — package-borne, and no wire changes. `e3.recordIndex.area` builds
  an index object as every index's is: its key function, which the SDK
  generates as it generates an interval index's, and its projection, the whole
  row. A deploy builds an index its state lacks, so no upgrade step ships.
  `e3.recordIndex.interval` builds the object the `interval` option built, so
  no interval index changes form, and a package already exported deploys as it
  did; `e3.recordIndex` now refuses the option, naming the constructor, so a
  package's source that wrote it moves to the constructor before its next
  export.
- **east-ui's record Slice gains the `window` choice and the `area` index
  metadata (#1385)** — package-borne, and an application's saved views change
  type with it. `RecordSliceIndexType` gains `area` after `interval`, built
  only from a package's declarations, and `RecordSliceChoiceType` gains
  `window`, which a read gives an area index's `__area` and a rail never holds.
  A UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it. `window` is named to sort after every
  case before it, so its tag is the last and theirs are kept — but a narrowing
  is a `Dict` of choices, and beast2 reads a collection's elements as exactly
  the asked type (east's `checkDecodeType`): a variant there holds every case
  of the asked type or does not read. So a narrowing an earlier release wrote
  does not decode under the new type. One a browser kept for a rail
  (`enableSlicePersistence`) is set aside, and the rail starts from its slice's
  `initial`. An application's own record of saved views
  (`Array<Sheet.Types.RecordView>`, whose `narrowing` is each source's state)
  changes type with it: a deploy resets an input that holds them to its
  package's value, since its type changed, and refuses a record that holds them
  until the record declares the migration that carries them across, as with any
  record whose type an application changes.
- **e3-ui's `Schematic` takes the Plan's props, and its layers and shapes from
  the app's rows (#1401)** — package-borne. The `Schematic` extension's
  payload trades `name` for `id`; its `inspector` is off unless given, a
  kind's own Details being its kind's `inspector`, which the kinds' wire
  already carried; it loses `selectZoomFocus` and the five callbacks —
  `onSelectionChange`, `onZoneSelectionChange`, `onSelectLink`,
  `onViewportChange` and `onItemOpen` — and gains `onSelect`, the whole
  selection as an `Array<Schematic.Types.Ref>`; and its `canConnect` takes a
  `Schematic.Types.Candidate`, `{ kind, from, to }`, and answers an
  `Option<String>`, where it took two references and answered a Boolean.
  `Schematic.Types.Layer` gains `color`, after `tone`, and the library's tabs
  on the wire (`SchematicLibraryTabType`) trade `templates` and `unplaced`,
  each naming a slot, for `templates` and `backlog`, each over every kind and
  holding `Null`. The selection, zone selection and viewport event types are
  removed. A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so
  no repository upgrade step ships with it. An application's record whose rows
  held a `Schematic.Types.Geometry` for a footprint or a zone's shape keeps
  its own fields instead — a radius, an outline's corners — from which an
  accessor makes the shape; rewriting its rows is that record's own migration,
  as with any record whose type an application changes.
- **e3-ui's `Sheet` draws its `rows` source's narrowing over the record's rows
  as the lens (#1349)** — package-borne, and an application's saved views
  change type with it. A sheet over the rows of its slice's `rows` source takes
  that source's record, every row in the record's order — a `pinned` arm over
  the record's own rows — where it took the narrowing's rows in a `live` arm,
  and draws the narrowing over them, placed by e3 from the source's index.
  `Sheet.Types.RecordView`'s `reveals` holds the runs of rows the planner
  opened by their first and last rows' keys (`Sheet.Types.Reveal`), where it
  held row positions. A UI value encoded under either type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. A UI task's output is not stored
  state, so no repository upgrade step ships with it. An application's own
  record of saved views (`Array<Sheet.Types.RecordView>`) changes type with
  it, as with `window` above: a deploy resets an input that holds them to its
  package's value, and refuses a record that holds them until the record
  declares the migration that carries them across.
- **e3 gains the series and summary indexes: an index object gains `form`, and
  a record's describe each index's `summary` (#1039)** — package-borne, and the
  describe route's answer. `RecordIndexObjectType` gains `form`, after
  `runner`: `entries` for an index as every package declared one before, or
  `summary`, naming the IR of the merge a summary's build sums its pieces by.
  An index object an earlier SDK exported does not decode under the new type:
  a read through it, or a reindex, is refused, naming the fix — re-export the
  package — and gc, which knows an index object by its current shape, no
  longer walks it, so the programs only it names are swept. A deploy of the
  re-exported package builds each index under its new object, so no upgrade
  step ships, and a record's state, its commits and its deltas keep their
  forms: a summary's arm of a delta (`RecordSummaryOpType`'s `add`) and its
  collection, `Dict<{ik, k: Null}, RecordSummaryTotals>`, are new, and no
  earlier release wrote either. `e3.recordIndex.series` builds an index object
  as the area index's does: its key function, which the SDK generates — an
  entry per time tile an event touches — and its projection, the whole row.
  The describe route's index entries (`RecordSignatureType`) gain `summary`,
  after `multi`, which tells a client to decode a summary's window with its
  `key` Null and never to join it: an answer of either release does not decode
  as the other's, and a client refuses an earlier server's answer, naming both
  types, as it refuses any type it does not read.
- **east-ui's record Slice gains the `series` and `summary` index metadata
  (#1039)** — package-borne. `RecordSliceIndexType` gains `series` and
  `summary`, after `area`: how a series or a summary index files a record's
  events (`RecordSliceTilingType` — its key field, its start and end fields,
  and its tile, `RecordSliceTileType`), built only from a package's
  declarations, which a binding marks a series or a summary index's `__tile`
  with, as it marks an area index's `__area`. Neither index serves the rail's
  narrowing, so `RecordSliceChoiceType` and `RecordSliceStateType` keep their
  forms, and no narrowing, kept or saved, changes type. A UI value encoded
  under either index type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
- **e3-ui's `Sheet` lens draws only the rows its narrowing keeps:
  `Sheet.Types.RecordView` loses `context` and `reveals`, and
  `Sheet.Types.Reveal` goes** — package-borne, and an application's saved
  views change type with it. Under its `rows` source's narrowing a sheet draws
  only the record's rows the narrowing keeps, one after another, each at its
  row number — no rows beside them, no gaps and no runs opened — so a saved
  view holds every source's narrowing and its folds, and nothing of the lens.
  A UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it. An application's own record of saved
  views (`Array<Sheet.Types.RecordView>`) changes type with it, as with the
  lens's first form above: a deploy resets an input that holds them to its
  package's value, and refuses a record that holds them until the record
  declares the migration that carries them across.
- **e3-ui's `Roster` gains the People layout's month, the app's week patterns
  and the shifts' colours (#1406)** — package-borne. The `Roster` extension's
  payload gains `patterns`, the app's week patterns (`Roster.Types.Pattern`:
  its `key`, its `label` and seven `Option<String>` `days` from the week's
  first day), and its `narrowed` keys a `patterns` source; its library's tabs
  on the wire (`RosterLibraryTabType`) gain `patterns`, holding the tab's
  `name` and `icon`; its settings gain `tileTimes` (`always` or `different`)
  and `letters`, and their `period` gains `month`, which sorts between `day`
  and `week`, so `week` moves down one; and each shift (`Roster.Types.Shift`)
  gains `color`, an `Option<ColorToken>`. east-ui gains `ColorTokenType` and
  `ColorShadeType`, public beside `ColorSchemeType`: a variant of the theme's
  hues, each holding a variant of its shades, `Style.ColorToken("teal",
  "500")` building one, for every component that takes a colour from here
  on. A UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it. An application's record of shift
  times gains a colour field of its own, which `Roster.shifts`' `color`
  accessor reads the token from, and one of week patterns is a record of its
  own; adding either is that record's own migration, as with any record whose
  type an application changes. The Roster's persisted view — viewer state, a
  browser's own — gains a period per layout; a view kept under the old shape
  reads as the defaults.
- **e3-ui's five collection builders take the app's optimiser, and east-ui's
  editing origin gains `optimise` (#1409, #1411)** — package-borne. The
  `Roster`, `Calendar`, `Sheet`, `Plan` and `Allocation` extensions' payloads
  each gain `optimise`, the binding of the app's `e3.function` the Elara eye
  calls over the period in view (`Option<FuncBinding>`), `none` for a builder
  with no eye: after `fit` on the Roster's and the Allocation's, after
  `canDrop` on the Calendar's and the Plan's, after `inspector` on the
  Sheet's. The Calendar's and the Plan's resource kinds on the wire
  (`ScheduleResourcesType`, `PlanResourcesType`) each gain `keyType`,
  `rowType` and `records`, after their last field: the kind's key and row
  types, and its records read whole as bytes at `DictType(K, R)` when a run
  starts (`Option<() => Blob>`, `none` for a kind paged a window at a time) —
  what the run's request carries of the kind beside the events, as context.
  The Sheet's editing declaration on the wire (`SheetEditingType`) gains
  `project`, after `decode`: an entry as `entryType` bytes and its id to the
  wire row the source would show for it (`Sheet.Types.Row` bytes) — what a
  row the optimiser answers lands in the session as.
  east-ui's `EditingOriginType` gains the case `optimise`, a run's
  result recorded as one step of the session: it sorts between `move` and
  `pasted`, so every case after it moves down one, and it travels in the patch
  event (`EditingPatchEventTypeWith`) an app's patch observer reads at the
  same package version. A UI value encoded under either type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. A UI task's output is not stored
  state, so no repository upgrade step ships with it. The request and result
  types each builder's `Types` constructs (`OptimiseRequest`, `OptimiseResult`)
  are new, and an app's optimiser is an `e3.function` of its own package: no
  earlier release wrote either, so no form of them moves.
- **e3-ui's `Plan` blocks say what each entry makes of chart rows (#1398)** —
  package-borne. `Plan.Types.Block` gains `charts`, after `parent`: how many
  chart rows each of the block's entries makes, where every entry makes as
  many (`Option<Integer>`), `none` where that varies by entry — a `match` on a
  series that makes one, children whose rows hold one — and for a fixed
  block, which no entry makes. The narrow layout's Measures tab counts a paged
  source by it. It travels in the `Plan` extension's payload — the canvas's
  rows, a paged source's windows, the event kinds' blocks and a paged resource
  kind's — and `rows` moves down one after it, so a UI value encoded under
  either type does not decode under the other: packages are re-exported, and
  the dataflow computes each UI task's output again under the new type. A UI
  task's output is not stored state, so no repository upgrade step ships with
  it.
- **e3-ui's `Plan` event kinds read every event's row at once (#1409, R24)** —
  package-borne. The Plan's event kind on the wire (`PlanEventKindType`) gains
  `planRows`, after `planEvent`: its events' rows over a window and its
  backlog's beside them, by key, the drafts in place, as beast2 of the
  record's own `DictType(K, R)` — what a run's request finds each event's row
  in, read once a kind rather than once an event. It travels in the `Plan`
  extension's payload, and `inspector` moves down one after it, so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
- **e3-ui's `Plan` reads its rows' collections by name, and a table's values
  take typed numbers (#1436)** — package-borne. `Plan.Types.Drop` gains `id`,
  after its other fields: the new item's id, which the renderer mints as the
  card lands and the series puts the item into its collection under.
  `Plan.Types.Gesture` gains the case `value` (`Plan.Types.ValueEdit`: the
  row, the table position, the bucket's start and the number typed, or `none`
  for a cleared cell), which sorts after `drop` and `move`, so their tags are
  kept. `Plan.Types.RowEdits` gains `values`, after `move`: the table
  positions whose values take a typed number. Each travels in the `Plan`
  extension's payload — a drop, a row's edits, and each editable series'
  write, which takes the gesture — so a UI value encoded under either type
  does not decode under the other: packages are re-exported, and the
  dataflow computes each UI task's output again under the new type. A UI
  task's output is not stored state, so no repository upgrade step ships with
  it.
- **e3's generated index keys nest the row's fields under `on`, e3's parts
  beside them (#1432)** — package-borne. An interval index's key is
  `{ on, node, at }`, an area index's `{ on, area }`, and a series or a
  summary index's `{ on, tile, key }`: `on` the declaration's leading fields at
  their key types, a struct with no fields when it lists none, where today's
  keys held them flat beside `__interval`, `__area` and `__tile`. No name is
  reserved, so `e3.recordIndex.area` no longer refuses a row field named
  `__area`, nor `.series` and `.summary` one named `__tile`. A definition's
  `on` is the leading fields alone. Each such index a package declares changes
  type, so it is rebuilt as the package is deployed, as any changed index is;
  an index is derived from its record, so no repository upgrade step ships.
- **east-ui's record Slice reads by area beside the narrowing, and a binding's
  index metadata names each index's kind (#1432)** — package-borne, and an
  application's saved views change type with it. `RecordSliceChoiceType` loses
  `window`: a read by area gives its clause apart, `RecordSliceAreaType`
  (`window` or `unplaced`), in `RecordSliceReadType` (`{ where, area }`), which
  `pageWhere`, `countWhere` and the scan take; the rail's state, its presets
  and `contains` keep the narrowing alone. `RecordSliceIndexType.fields` holds
  an index's row fields alone — a generated index's `on` — and the binding's
  metadata (`IndexedSourceType`'s `indexes`) gives each index as
  `{ fields, kind }`, `kind` its one case, `plain` or a generated kind's
  marker. A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A narrowing is a `Dict` of choices, read at
  exactly the type it was written with, so one kept or saved under the earlier
  type does not decode, and resets. A UI task's output is not stored state, so
  no repository upgrade step ships with it.
- **e3's series and summary indexes put the key first, and a series index
  files each event once, at the level its length fits (#1433)** —
  package-borne. A series index's key is `{ on, key, level, tile }`: each
  event filed once, at the finest level from its declared tile up to the year
  whose shortest tile holds its length, under that level's tile holding its
  start, or, past a year, under each year it touches — where it was filed
  under every tile it touched, `{ on, tile, key }`. `level` is e3-types'
  `RecordLevelType`. A summary index's key is `{ on, key, tile }`, its totals
  as they were. Each such index a package declares changes type, so it is
  rebuilt as the package is deployed, as any changed index is; an index is
  derived from its record, so no repository upgrade step ships.
- **e3 gains the nested form of the series index, and the record's other
  indexes carry its lean rows beside it (#1434)** — package-borne.
  `e3.recordIndex.series(name, record, { collections, tile, summary? })`
  builds an index object as every index's is: its key function a row's
  entries, `(K, V) → Dict<IK, P>`, as a summary's gives its contributions; its
  key e3-types' `NestedEntryKeyType`, `{ collection, row, path, run, level,
  tile, item }`; its value `NestedEntryType`. Beside it, each of the record's
  other indexes that carries nothing or the row carries the row without the
  listed collections instead, so it changes type. And every index's and
  mutation's program is generated anew — rows read a field at a time, and
  built, through East's builders for names held as values — so each index a
  package declares is rebuilt as the package is deployed, as any changed index
  is, and a deploy builds the nested index its state lacks. An index is
  derived from its record, so no repository upgrade step ships.
- **A recursive type is written under the hash of its type table (#1202,
  #1462)** — package-borne, and no type changes. The `id` a recursive type's
  `wrapper` and its `ref`s carry was a counter of the process that wrote it,
  so one program's IR held other ids in another process or runtime; it is the
  first 62 bits of the SHA-256 of the type's beast2 type table, which every
  runtime writes alike, and a decoder names each wrapper it reads by it. IR,
  function manifests and package objects that hold a recursive type get new
  bytes once: packages are re-exported, and the dataflow runs each task over
  them again. A dataset's type is its type table, which writes no id, and a
  segment manifest writes its collection's type renamed canonically, so
  neither changes, and no repository upgrade step ships with it. A reader
  takes an id as the bytes give it, so IR an earlier SDK wrote still reads.
- **e3-ui's `Flowchart` draws one flowchart over the app's records (#1498,
  #1500)** — package-borne. The `Flowchart` extension's payload is not one
  flow of a record of flows or the host's: it trades `source` and `open` for a
  kind over the app's record for each of its states and transitions and,
  beside them, its lanes and its decisions (`FlowchartStateKindType`,
  `FlowchartTransitionKindType`, `FlowchartLaneKindType`,
  `FlowchartDecisionKindType`), each closed over beast2 bytes as the
  Schematic's kinds are, so the payload is one type whatever the app's rows
  hold. Each source's keys move from `narrowed` to `shown`, and `narrowed`
  says how a row the narrowing leaves out draws, `hide` or `dim`. Its
  `inspector` is a Boolean, a kind's own Details being its kind's
  `inspector`. The library's tabs on the wire (`FlowchartLibraryTabType`) lose
  `flows` and gain `lanes`; a kind's tab holds its `name` and `icon` alone
  (`FlowchartKindTabWireType`), its cards being on its kind, and an app's tab
  is Schedule's (`ScheduleAuthorTabType`). `Flowchart.Types.Flows`, `Flow`,
  `State`, `Link`, `Lane` and `Trigger` are removed. A UI value encoded under
  either type does not decode under the other: packages are re-exported, and
  the dataflow computes each UI task's output again under the new type. A UI
  task's output is not stored state, so no repository upgrade step ships with
  it. An application's record of flows (`Flowchart.Types.Flows`) holds a type
  that is removed; moving its flows into records of its own — its states, its
  transitions, its lanes and its decisions, each keyed by String, each row its
  own type — is those records' own migration, as with any record whose type an
  application changes.
- **e3-ui's `Flowchart`'s states and transitions gain their details (#1498,
  #1507)** — package-borne. The `Flowchart` extension's payload's state and
  transition kinds (`FlowchartStateKindType`, `FlowchartTransitionKindType`)
  each gain a last field, `details`, an Option of `FlowchartDetailsType`: the
  reads the app gives the kind — `Flowchart.figure`, `.histogram`, `.list` and
  `.tags`, each described once with where it shows — and its rows' values,
  read as the kind is, whole or by key, closed behind one function over a
  row's bytes (`FlowchartDetailRowType`), so the payload stays one type
  whatever the app's rows hold. `Flowchart.Types.TagColor` is new: a tag's
  palette and variant, for an app that keeps its tags' looks as data. A UI
  value encoded under either type does not decode under the other: packages
  are re-exported, and the dataflow computes each UI task's output again under
  the new type. A UI task's output is not stored state, and the details are
  the app's own records, read only, so no repository upgrade step ships with
  it.
- **e3's functions take inputs: a function object gains `inputs`, and its
  `inputTypes` becomes `argTypes`, as a function's signature does (#1514)** —
  package-borne, and the function routes' answer. `FunctionObjectType` gains
  `inputs`, after `bodyIr`: the paths of the datasets a call reads from its
  workspace, which a call passes the body before the caller's arguments; and
  its `inputTypes` becomes `argTypes`, the arguments a caller passes alone. A
  function object an earlier SDK exported does not decode under the new type:
  a call, a list or a describe of its package's functions is refused, naming
  the fix — re-export the package — and gc, which knows a function object by
  its current shape, no longer walks it, so the body and the environment only
  it names are swept: re-export a package with functions before a gc. Packages
  are re-exported, so no repository upgrade step ships. The function routes'
  signature (`FunctionSignatureType`, which list and describe answer) gains
  `inputs` and trades `inputTypes` for `argTypes` alike: an answer of either
  release does not decode as the other's, and a client refuses a server's
  answer of the other release, naming both types, as it refuses any type it
  does not read — so `e3 call`, e3-ui's `Func.bind` and the server they call
  are of one release. A call's result names the inputs it read before its
  dataset arguments, in `ExecuteResultType`'s `inputs`, whose type does not
  change.
- **e3 keeps the calls of named functions through a workspace (#1554)** —
  stored state, new, and new API types beside it. A call is a record of the
  repository's call store, `FunctionCallJobType` (e3-types `function-call.ts`):
  the call as the API answers it, `FunctionCallType`, and what its run needs
  and no reader is shown. The store is new — a repository opens with none — so
  no earlier release wrote a form of it, and no repository upgrade step ships;
  a change to its type from here on ships one, as any stored form's does. The
  API's types for a call (`FunctionCallStateType`, `FunctionCallArgType`,
  `FunctionCallSummaryType`, `FunctionCallType`, `FunctionCallStatusType`,
  `FunctionCallAnswerType`, `FunctionCallPageType`) are new, and the routes that
  answer them too, so no client reads an earlier answer of them: an earlier
  server has no `…/functions/:fn/calls` route, answers it 404, and
  e3-api-client calls it through the sync route, whose types do not change.
  A one-shot started as a call (`…/one-shot/calls`) is kept the same way, its
  program its caller's: the call's `function` (`FunctionCallSummaryType`'s and
  `FunctionCallType`'s) and its `package` are Options, `none` for it, and its
  job's `functionObject` names the anonymous function object its start stored,
  which the call alone roots. An earlier server has no `…/one-shot/calls`
  route, answers it 404, and e3-api-client runs the one-shot within one request
  (`…/one-shot`), whose types do not change.
  `ErrorType` gains no case: a call the workspace does not keep is `internal`.
  `FunctionCallStateType` and `FunctionCallStatusType` are kept forms: a case
  either gains is named to sort after every case before it, so its tag is the
  last.
- **e3's split calls gain `first`, a cancel, and a report of how they ran
  (#1104, #1105, #1110)** — neither package-borne nor stored in a repository:
  the split-call routes' request and answer, and a transfer store's record of
  a call's job. `SplitCallRequestType`'s output gains `first`, a call that
  stops once it has its first `limit` elements; `SplitCallStatusType` gains
  `cancelled`, and its `completed` gains `report`, how the call ran
  (`SplitCallReportType`); and e3-core's job record (`SplitCallJobType`) gains
  `first`, its status (`SplitCallJobStatusType`) `cancelled`, and its outcome
  `report`. `first` sorts between `dict` and `fold`, and `cancelled` before
  every case. A struct that gains a field reads under neither type whatever
  its variants' cases are named, so with `completed`'s struct changed no
  naming would keep an answer readable, and the cases keep the names that say
  them: a request or an answer of either release does not decode as the
  other's. A server refuses a client's request of the other release, and a
  client the server's answer, naming both types, as each refuses any type it
  does not read — so `e3`, the query builder and the server they call are of
  one release, as the function routes' are (#1514). A store keeps a job's
  record while its call runs and for minutes after it ends, and no upgrade
  step ships: a split call in flight as its server's release changes is lost
  — its record no longer decodes, and its poll fails — and a relaunch is
  served the units it finished from the execution cache.
- **TypeScript writes a variant's cases in name order, and a struct's fields
  in the order given, whatever their names (#1574, #1578)** —
  package-borne, and an application's stored state that holds such a
  variant. A variant's cases are in East's order, their names as strings
  sort, by code point, and a case's tag is its position there. TypeScript
  held a variant's cases as an object, which lists a name that is an array
  index — `"50"`, `"100"` — before every other, in numeric order, and it took
  that order for the cases': its type values, so the type section beast2
  writes and each case's tag, listed `"50"` before `"100"`, where east-c and
  east-py — and every runtime's comparisons — put `"100"` first. It also
  sorted names by UTF-16 code unit, so a name with a character past U+FFFF
  sorted before one in U+E000–U+FFFF where the two first differ (`"𝐀"`,
  U+1D400, before `"Ａ"`, U+FF21), which the others put after it, flipping
  such a variant's tags, its recursive ids and its default. A value
  TypeScript wrote read on east-c or east-py as another case. TypeScript now
  sorts the cases by code point and lists them so wherever their order shows:
  a type's `cases` object lists them in that order (`Object.keys`), as do its
  type value and so the bytes it writes, a printed type, a type's default and
  a match's arms, so every runtime writes one form. Only a variant with a
  case so named changes: east-ui's `ColorShadeType`, and with it
  `ColorTokenType` and each type that holds one; no type of e3's own, nor of
  e3-cloud's, holds one. Their type values, the ids of the recursive types
  holding them and the IR of every program holding them get new bytes once:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type.

  A struct's fields are in the order its type gives them, and TypeScript's
  object of them could not keep a field named like an array index in its
  place: `StructType({ b, "10": …, "2": … })` listed `"2"`, `"10"`, `b`, where
  python's declaration keeps `b`, `"10"`, `"2"`. `StructType` now refuses a
  field so named given as an object, naming the list it takes instead —
  `StructType([["b", …], ["10", …], ["2", …]])` — which keeps its order, as
  the type's `fields` object lists it; a type value of a struct reads as the
  struct it lists, in that order. A struct with such a field is declared as a
  list before its package is next exported: listing its fields in the order
  the object gave them keeps the bytes an earlier TypeScript wrote of it. No
  type e3, e3-cloud or east-ui declares has such a field. e3's tree types —
  a struct of a package's dataset names at each level — list the names in
  the package structure's order, by code point (`"10"` before `"2"`), where
  an earlier release's object listed a name like an integer first, in numeric
  order. A level holding a dataset so named and another whose name sorts
  before it by code point (`"2"` beside `"10"` or `"1a"`) makes a tree of
  another type: a tree an earlier release stored of it is refused as another
  type, never misread. No package deployed today names its datasets so, and
  no repository upgrade step ships: a workspace of such a package is removed
  and deployed again.

  Bytes an earlier TypeScript wrote of such a variant are refused, never read
  as another type. A type value, or a beast2 type table, that lists a
  variant's cases out of East's order is refused on every runtime —
  TypeScript's `fromEastTypeValue`, east-c's type values and type tables, and
  east-py's through east-c's — naming the fix, which is to re-export the
  package or reset the state: east-c and east-py had sorted such a header and
  read its tags at other positions. And every reader of a collection checks
  the header's type against the type it was asked for, as the whole decode
  does, refusing one of another type, naming both: the pages, whole or
  through a range reader, the lazy value, the segment iterator, and a
  manifest, its own type at open and each segment's header as it is read.
  Before, those decoded the segments by the asked type's positions. So no
  form of them is carried forward. A deploy refuses an application's record
  that holds such a variant, a field of a `ColorToken`, as a changed type with
  no migration: deploy with `--schema=reset` to reset it to the package's
  initial value, setting again what was changed since. Until then a read of
  the record's state is refused. An input that holds one and
  was set in the workspace is reset to the package's value, as any input whose
  type changed. No repository upgrade step ships, since no type e3 stores for
  itself holds such a variant.
- **A record's programs run on east-c unless they name a runner (#1573)** —
  package-borne, and no type changes. A mutation or an index declared with no
  `runner` names east-c with no platform (`DEFAULT_RECORD_RUNNER`) where it
  named east-node with east-node-std: its program calls no platform function
  (`checkPure` refuses one), and east-c runs a write's program in tens of
  milliseconds where east-node took a quarter of a second. A mutation's and an
  index's object name their runner, so a package re-exported changes each
  such object: a deploy of it keeps each record's state and history, with a
  `$deploy` commit, as for any changed mutation, and rebuilds each index once,
  under its new object, as for any changed index. A package an earlier SDK
  exported deploys as it did, its programs on the runners it named. A local e3
  whose east-c cannot run — none is found, or the one found records no result,
  as a launcher with no native binary does — runs a record's program on
  east-node, saying so in the execution's log, and e3 in a browser runs it as
  it runs every unit. No stored form changes, so no repository upgrade step
  ships.
- **e3-ui's `Sheet` takes a system of records' column kinds, and a new entry's
  key and the fields no person can set from the app** — package-borne.
  `Sheet.Types.ColumnKind` gains `title`, `person`, `boolean`, `toggle`,
  `cycle`, `age` and `audit`, the kinds e3-ui's `<Record>` builds its grid
  from and `<Sheet>` refuses at build, and its `quantity` arm gains `unit`,
  after `uom`: one unit for every row. A variant encodes its case by its index
  among its cases, which are sorted by name, so every case after `action`
  moves down. The root (`Sheet.Types.Root`) trades
  `newRowId`, which took nothing and returned a key's text, for `newKey`, an
  East function from the keys taken, each as its text, to a new one
  (`Option<Function([Set<String>], String)>`); with none, the renderer mints a
  UUID. Its editing declaration (`SheetEditingType`) gains `unsettable`, after
  `newGroup`: a new row's and a new group's required fields that no column,
  band cell or form sets, each with the label the sheet gives it
  (`SheetUnsettableType`), which only the app's `newRow` and `newGroup` give.
  A UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it. The `Record` extension and
  `Record.Types.Change`, the last change a row's field holds for an audit
  column, are new: no earlier release wrote either, so no form of them moves.
- **east-ui's editing session loses its apply mode: every edit waits for
  Save** — package-borne. The shared session's fields (`EditingSessionFields`:
  east-ui's `EditingType` and `SnapGridEditingType`, e3-ui's `PlanEditingType`
  and `SheetEditingType`) lose `mode`, which chose between Save and applying
  each ready gesture as it landed, and e3-ui's Plan settings
  (`PlanSettingsType`) lose `applyMode`, keeping `date`. They travel in
  east-ui's `SnapGrid` arm and in every e3-ui builder's payload, each Schedule
  kind's session among them, so a UI value encoded under either type does not
  decode under the other: packages are re-exported, and the dataflow computes
  each UI task's output again under the new type. A UI task's output is not
  stored state, so no repository upgrade step ships with it.
- **e3-ui's new rows take the app's `values` (#1526)** — package-borne. A new
  row's fields no role maps are the app's East function of what the builder
  decided of it, closed into its kind's `create` as their defaults were, so
  the Allocation's bin kind, the Schematic's link and net kinds and the cover
  targets keep their forms. Two kinds' functions change type: the Roster's
  duty kind (`ScheduleRosterKindType`) takes a new duty in its `create`
  (`Roster.Types.NewDuty`: its roles and the pattern that made it), where it
  took the roles, and the periods (`SchedulePeriodsKindType`) take the
  period's start before its row in `publish` and `dismiss`, which the
  periods' `values` makes a new row from. They travel in the `Roster`'s and
  the `Allocation`'s payloads, so a UI value encoded under either type does
  not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. A UI task's output
  is not stored state, and a new row is the app's record's own, so no
  repository upgrade step ships with it.
- **e3-ui's `Flowchart` and `Schematic` take records keyed by any key type
  (#1549)** — package-borne. Each kind on the wire — `FlowchartStateKindType`,
  `FlowchartTransitionKindType`, `FlowchartLaneKindType`,
  `FlowchartDecisionKindType`, `SchematicItemKindType`,
  `SchematicZoneKindType`, `SchematicLinkKindType` and
  `SchematicNetKindType` — gains `keyType`, after its last field: its
  record's key type. Each kind a gesture makes rows of — every one but the
  decisions and the zones — gains `rowKey` before it: the kind's `key`, a new
  row's key's text from its row's bytes, `none` without `key`. Keys travel as
  their text, as before. A UI value encoded under either type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. A UI task's output is not stored
  state, so no repository upgrade step ships with it. An application's records
  keep their types: one keyed by String reads as it did, and re-keying one by
  another type is that record's own migration (`migration.rekey`). The form's
  specs keep their type (`FieldSpecType`): a variant whose cases hold data gets
  the `select` editor and its cases' specs, where it got `readonly`.
- **e3-ui's `Record` reads its columns from data at the browser's day, and
  writes them through the Sheet's decode** — package-borne. `SheetColumnType`
  gains `from` and `mark`, after `detailCell`: a column from data's column and
  member, the field it reads and writes, and whether its cells take a clear
  (`SheetColumnFromType`); and where the column's marks cross, two unrendered
  cells beside it, its words and whether it locks (`SheetMarkCellsType`). The
  root (`Sheet.Types.Root`) gains `cellsAt`, after `editing`: a row's cells at
  a day, over its entry or its draft (`SheetReadFromType`), which the renderer
  calls with the browser's local calendar date at UTC midnight — a row from
  the source holds none of them. Its editing declaration's `decode`
  (`SheetEditingType`) takes that day after the prior wire row, and writes
  each cell from data a gesture changed through its column's `write`. They
  travel in the `Sheet` and `Record` extensions' payloads, so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, and a column from data
  reads and writes a field the app's record already holds, as it holds it, so
  no repository upgrade step ships with it.
- **e3-ui's `Plan` items carry a status, the builders' one (#1541)** —
  package-borne. `Plan.Types.Run.status` is an `Option` of
  `Plan.Types.Status` (`{ label, tone, ring }`: its words, its tone and
  whether it draws as an open ring) where it was an `Option` of a tone;
  `Plan.Types.BucketEvent` loses `tone` and holds `status`, the same `Option`,
  in its place; `Plan.Types.Chip` gains `status` after `state`, and
  `Plan.Types.EventMark` after `kind`. `Plan.Types.Status` is the type an
  event kind's status case already is (`Schedule.Types.Status`, and the
  Schematic's `Schematic.Types.Status`): one definition
  (e3-ui's `utils/status.ts`) under the three names, so the Schedule's and the
  Schematic's kinds on the wire do not change. The four items travel in the
  `Plan` extension's payload — the canvas's rows, a paged source's windows,
  the event kinds' blocks and a paged resource kind's — so a UI value encoded
  under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under
  the new type. A UI task's output is not stored state, so no repository
  upgrade step ships with it. An application's records keep their types: a
  status is made by the series' map, from whatever the row holds.
- **A record's ref remembers its last 16 keyed requests (#1599)** — stored
  state, and no type changes. A record's ref holds its version vector, a
  `Dict<String, String>`, and in it the commit protocol's reserved entries.
  Beside `$idem` and `$idem.commit`, which keep their meaning — the last keyed
  mutation's key and the commit that answers it — it gains `$idem.log`: the
  keyed requests before the last, each by its key's SHA-256 and the commit
  that answers it, under the head commit the entry was written at
  (e3-core's `records.ts`, `RECORD_KEYS_REMEMBERED`). A ref an earlier release
  wrote holds no such entry and reads as one that remembers its last request
  alone, so no repository upgrade step ships. An earlier release carries the
  entry as it carries any reserved entry it does not know, and does not keep
  it: past a commit of its own the entry names another head than the ref's,
  and this release reads it as none, so a request it named is a new request,
  as it was to that release. The API's types do not change: a request
  repeated under a key the record remembers is answered `committed` with a
  commit and a state, as the last one always was — the commit that answered
  it first, and the state the record holds as the repeat is answered, where
  it was that commit's own, which a record has left once anything is written
  since. A backend implements nothing for it, since a ref store keeps a ref's
  version vector whole.
- **e3-rack's replies lose e3's response type: rack protocol 3 and hub control
  protocol 3 (#1634)** — neither package-borne nor stored: what a rack's agent
  and its source exchange (`/api/rack/*`), and what a hub and the e3 processes
  of its machine exchange over its sockets. Every reply was e3-types'
  `ResponseType(T)`, whose type holds the API's `ErrorType`, which gains cases
  with releases; a rack serves the hubs of several releases, a hub the e3 of
  several projects, and beast2 reads a blob only as the type its header names,
  so no reply decoded across releases. A success is now the BEAST2 of the
  route's own type, and a refusal a status and JSON (the machine protocol) or
  plain text (the sockets). The machine protocol is numbered (`RACK_PROTOCOL`,
  3) and named in every request's `x-e3-rack-protocol`; `GET /api/rack/hello`
  answers it in JSON before any credential. Two structs gain one String each,
  `RackLeaseRequestType`'s `offer` and `RackHeartbeatRequestType`'s `report`,
  whose text is JSON read for the fields a build knows, as a lease's event and
  result already are (a result gains `reason` and `retries` there, and a
  lease's `resources` `reserveBytes`, what a rack books for it, at most its
  cap; no type changes for either): what grows from here on is JSON, and the structs keep their
  forms. The hub's status (`HubStatusType`) gains `outcomes`, and its capacity
  snapshot's racks (`CapacitySnapshotType`) `features`, `target` and `problem`.
  An agent and a source of other protocols refuse each other by name (`426
  upgrade-required`, and `incompatible` in `e3 rack list`), and an e3 that
  finds a hub whose hello it cannot read asks it to drain and runs locally:
  e3, the hub and the rack's agent are released together. No form is stored
  in these types, so no repository upgrade step ships.
- **e3-rack's `RackRuleType` gains `memoryLimit` and `gpu` (#1634, #1633)** —
  stored state, of a local repository's own layout: its rack policy,
  `rack/policy.beast2`, which the rack package reads and writes. A rule gains
  `memoryLimit`, after `allowHostCoupled` — an `Option<Integer>` of bytes, the
  most one piece of the rule's work may be capped at on a rack — and `gpu`, a
  Boolean. The policy's header names the whole policy type, so one an earlier
  release stored does not decode under the new type, and the release ships the
  first step of the local backend's own (`LOCAL_REPOSITORY_UPGRADES`, e3-core's
  `storage/local/rack-policy-limits.ts`): `rack-policy-limits` rewrites the
  file when the repository is opened, every rule as it was, with no memory
  limit and no GPU. A repository with no policy file has the defaults and is
  left without one; a file in neither form is left as it is, and a read
  refuses it as before, naming its reset. The step's two forms are frozen in
  e3-core, which the rack package depends on and not the other way: the form
  it writes is held to `RackPolicyType` by the rack package's own test, over a
  policy release 1.0.107 stored. An earlier release refuses a repository that
  has had the step, naming this release, as it refuses any step it does not
  know.
- **A lease may name an environment, and a local repository keeps the layers
  of one built for a rack (#1633)** — no type changes. A lease's event already
  carried `environment`, and the storage route already answered a manifest and
  its layers (`RackStorageRequestType.envManifest`,
  `RackStorageResponseType.env`): the local hub refused both, and now serves
  them from the session that owns the repository. A result's `reason` gains
  the code `environment-failed`, which a reader that does not know it takes as
  a rack's fault, as it takes any. What is kept is new, of a local
  repository's own layout: `rack/env-layers`, the gzip tar layers of an
  environment installed for a rack's platform (`blobs/sha256-<hex>`) and the
  manifests that name them (`manifests/<envHash>-<e3 release>-<platform>.json`,
  e3-rack's `EnvLayerManifest`, JSON). It is what a build made and can make
  again, never state: a manifest names the release that built it, in its name
  and in itself; a release reads only the manifests of its own name, and builds
  what it does not find; an earlier release never looks there; and gc removes a
  manifest whose environment nothing reaches and each layer no kept manifest
  names. So no repository upgrade step ships, and a later release that packs
  layers otherwise builds its own beside these.
- **e3's functions list the records a call may draft: a function object and
  its signature gain `drafts` (#1619)** — package-borne, and the function
  routes' answer. `FunctionObjectType` gains `drafts`, after `inputs`: the
  names of the records a call may pass drafts of, each a record one of the
  function's inputs reads, and none for a function that lists none. A
  function object an earlier SDK exported does not decode under the new type:
  a call, a list or a describe of its package's functions is refused, naming
  the fix — re-export the package — and gc, which knows a function object by
  its current shape, no longer walks it, so the body and the environment only
  it names are swept: re-export a package with functions before a gc. Packages
  are re-exported, so no repository upgrade step ships for it. The function
  routes' signature (`FunctionSignatureType`, which list and describe answer)
  gains `drafts`, after `inputs`, alike: an answer of either release does not
  decode as the other's, and a client refuses a server's answer of the other
  release, naming both types, as it refuses any type it does not read — so
  `e3 call`, e3-ui's `Func.bind` and the server they call are of one release.
- **A function's call passes drafts: the call request gains `drafts`
  (#1619)** — neither package-borne nor stored in a repository: the function
  routes' request. `FunctionCallRequestType` gains `drafts`, after `limits`:
  the unsaved edits a call lays over the records its function reads, in
  order, each a record, one of its mutations and that mutation's arguments
  (`FunctionDraftType`); none for a call that passes none. A struct that gains
  a field reads under neither type, so a request of either release does not
  decode as the other's: a server refuses a client's request of the other
  release, naming both types, as it refuses any type it does not read — and
  `e3 call`, e3-ui's `Func.bind` and the server they call are of one release
  already, by the function's signature (above). A program that calls e3 from
  East, through e3-api-client's `e3_function_call`, holds the request's type
  in its IR, and is package-borne by it: one an earlier SDK exported is
  refused as its runner checks it, naming the type the function takes and the
  one the program passes — re-export its package. No store keeps a request: a
  kept call holds its drafts in a form of its own (below), so no repository
  upgrade step ships for it.
- **A call's result names the records it drafted and what of its drafts ended
  it, and may end `conflict` (#1619)** — neither package-borne nor stored in a
  repository: the function, one-shot and split-call routes' answers.
  `ExecuteResultType` gains `drafts`, after `inputs`: each record the call
  drafted, once, with the commit it stood at as the call started, which its
  drafts were laid over (`FunctionDraftedType`), and none for a call that
  passed no draft. It gains `draftEnd`, after `drafts`: what of its drafts
  ended a call before its function ran (`FunctionDraftEndType`) — `draft`, the
  draft whose mutation failed or ran out of the call's time, with its record,
  its mutation, its place among the call's, their count and how it ended
  (`FunctionDraftFailureType`), or `laid`, every draft laid as the call's
  timeout ended, and how many — and none for any other end. A caller reads
  that from the result, never from its stderr, whose first line says it for
  people, and which a function's own output may begin the same way. And its
  `outcome` gains `conflict`, a draft that no longer fits its record, with
  the record, the mutation, the draft's place among the call's and the
  refusal's words (`FunctionDraftConflictType`). The result is what a sync call answers, and
  two more answers hold it: a kept call's status (`FunctionCallStatusType`'s
  `completed`) and a split call's (`SplitCallStatusType`'s `completed`, as its
  `result`). A one-shot and a split call take no draft, so theirs names none,
  no draft ends it, and it never ends `conflict`; its type changes all the
  same. With the struct changed,
  no naming of the case would keep an answer readable (#1104, above), so it
  has the name a Save's outcome has (`MutationResultType`): an answer of
  either release does not decode as the other's, and a client refuses a
  server's answer of the other release, naming both types — so `e3`, e3-ui's
  `Func.bind`, the query builder and the server they call are of one release,
  as they were. A program that calls `e3_function_call` or
  `e3_one_shot_execute` holds the result's type in its IR, and is refused as
  one that holds the request's is: re-export its package. No store keeps a
  result — a kept call keeps a state of its own (below), and a split call's
  job an outcome of its own (`SplitCallOutcomeType`), whose type does not
  change — so no repository upgrade step ships for it.
- **A kept call holds its drafts and what of them ended it, and may end
  `conflict` (#1619)** — stored state, and the call routes' answers.
  `FunctionCallType` gains `drafts`, after `inputs`: each draft the call
  passed, in order (`FunctionCallDraftType`) — its record, its mutation, and
  its arguments by the object they were stored as, `none` for a mutation that
  takes none. It gains `draftEnd`, after `drafts`: what of its drafts ended
  it, as its result names it (above), which a store writes as the call ends
  (`FunctionCallEnd`'s `draftEnd`) and the call store's contract suite holds
  every backend to. The
  commit a drafted record stood at is the record's, held once for it below and
  named by the call's result (`FunctionDraftedType`), never once a draft.
  `FunctionCallStateType` gains `conflict`, how a call ended whose draft no
  longer fits its record (`FunctionDraftConflictType`). The record a store
  keeps (`FunctionCallJobType`) gains `drafted`, after `keep`: for each record
  the call drafts, what its run lays the drafts from
  (`FunctionCallDraftedType`) — where the workspace holds the record, the
  state it held as the call started and the commit it stood at, read together,
  and the object of each mutation its drafts name — so the run reads the
  workspace no more, and lays the same state however often it runs. gc
  keeps what a kept call names (`functionCallRoots`), and so, for as long as
  the call is kept: each draft's arguments, each drafted record's state and
  mutations, and among its inputs the drafted state, which nothing else
  names.
  The release ships the repository upgrade step `function-call-drafts`
  (e3-core `upgrades/function-call-drafts.ts`): every call an earlier release
  kept is rewritten in the new form, holding no draft and none ending it,
  whatever its state. It
  reads each call as its store holds it and writes it back the same way
  (`FunctionCallStore.readStored`, which every backend's call store
  implements). A unit of the step is a call, keyed `<workspace>/<id>`, 16 at
  a time. A call whose lifetime has ended is carried too, and forgotten at its
  next read, as it would have been; a call already in the new form is left as
  it is, and so is one in neither form.
  `conflict` sorts second among a call's states, where #1554 (above) had a
  new case of `FunctionCallStateType` named to sort last. That keeps an
  earlier call readable where a case is all a release adds; here the call's
  struct gains a field beside it, so no naming would (#1104, above), and the
  state has the name a Save's outcome has. The call routes' answers hold the
  call, its state or its result (`FunctionCallType`,
  `FunctionCallSummaryType`, `FunctionCallPageType`, `FunctionCallStatusType`,
  `FunctionCallAnswerType`), and change with them: an answer of either
  release does not decode as the other's, and a client refuses a server's
  answer of the other release, naming both types — so `e3 call`, e3-ui's
  `Func.bind` and the server they call are of one release, as the function's
  signature already holds them.
- **east-ui's editing session gains its draft form, and e3-ui's bound record
  the draft of each mutation (#1620)** — package-borne. The shared session's
  fields (`EditingSessionFields`: east-ui's `EditingType` and
  `SnapGridEditingType`, e3-ui's `PlanEditingType` and `SheetEditingType`)
  gain `toDraft`, after `onApply`: the batch `onApply` takes, over the same
  bytes, answered as a draft of the source's write and not written
  (`EditingWireToDraftType`) — the draft's bytes, no change, or the refusal a
  Save of the batch meets before it writes. A session that saves through
  e3-ui's `Record.onApply` holds one: a Schedule kind's that saves to its
  record, a Sheet's over a record, and a Sheet's or a Plan's handed
  `Record.onApply` as its Save. Every other holds `none`: the SnapGrid's, the
  query builder's and Studio's, whose Save is the builder's own function, and
  a Save of the host's own. The fields travel in east-ui's `SnapGrid` arm and
  in every e3-ui builder's payload, each Schedule kind's session among them,
  so a UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. e3-ui's `Record.bind` handle
  (`RecordBindHandleType`) gains `draft`, after `commit`: one function for
  each mutation the handle binds, from the arguments `mutate.<name>` takes to
  the mutation's call as a draft (`FuncDraftType`, which is e3-types'
  `FunctionDraftType`), made by a new UI platform function, `record_draft`. A
  program that binds a record holds the handle's type in its IR; one an
  earlier SDK exported names a handle with no `draft`, and is bound one
  without, as a handle has what its type names — it is re-exported for its
  session's fields all the same. A UI task's output is not stored state, and a
  draft is written nowhere, so no repository upgrade step ships with it.
- **e3-ui's bound function names the records its function lists, and its
  call sends drafts (#1620)** — package-borne. `Func.bind`'s platform function
  (`function_bind`) takes a second argument, after the function's name: the
  names of the records the function lists in its `drafts`. The handle's
  `binding` (`FuncBindingType`) gains `drafts`, after `name`, which holds
  them, and its `error` (`FuncErrorType`) gains the kind `conflict`, a draft
  that no longer fits its record (e3-types' `FunctionDraftConflictType`),
  which sorts first among its kinds. A function that lists no record keeps the
  handle it had (`FuncBindHandleType`) but for those two. One that lists a
  record has a handle type of its own (`FuncBindDraftsHandleType`): its `call`
  takes the call's drafts after the function's arguments, an Array of
  `FuncDraftType`, and it gains `drafted`, after `read` — the records drafted
  by the call that gave `read`'s result, each with the commit it stood at
  (`FuncDraftedType`, which is e3-types' `FunctionDraftedType`). Behind the
  handles, `function_call` takes the drafts as a third argument, and
  `function_drafted` is a new UI platform function, which the function
  platform's list carries wherever it is spread. A program that binds a
  function holds the bind's call and the handle's type in its IR: one an
  earlier SDK exported passes `function_bind` the name alone, and is refused
  as it is checked, naming the count (`Platform function 'function_bind'
  expects 2 arguments but got 1`) — re-export its package. The binding travels
  in five builders' payloads as well — the Calendar's, the Plan's and the
  Sheet's `optimise`, and the Roster's and the Allocation's `fit` and
  `optimise` — so a UI value encoded under either type does not decode under
  the other, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, and a call's drafts ride
  the function routes' request, whose change is #1619's (above), so no
  repository upgrade step ships with it.
- **east-ui's record Slice takes its page's scope (#1621)** — package-borne.
  A source's config (`RecordSliceConfigType`) gains `scope`, after `presets`:
  each scoped field's exact values, as `.east` literals, in a `values` clause
  (`RecordSliceWhereType`). The record bind's platform function
  (`slice_bind_record`) takes a fifth type parameter, the scoped fields — a
  Struct with a Null field named for each — and the handle it answers
  (`RecordSliceHandleType`) gains them as `scoped`, after `source`, and
  `pageBase`, after `pageWhere`: a page of the rows the page holds of the
  source, the scope's on a scoped page, which a Sheet's rows read. A program
  that binds a record Slice holds the bind's type parameters in its IR: one an
  earlier SDK exported names four, and is refused as it is checked, naming the
  count (`Platform function 'slice_bind_record' expects 5 type parameters,
  got 4`) — re-export its package. The config travels in the handle every
  payload with a rail over records embeds (`RecordSliceBindType`'s `config`),
  east-ui's and each e3-ui builder's, so a UI value encoded under either type
  does not decode under the other, and the dataflow computes each UI task's
  output again under the new type. The narrowing the store keeps
  (`RecordSliceStateType`) is unchanged, and holds the viewer's choices alone,
  never the scope, so a narrowing kept or a view saved under the earlier type
  still decodes. A UI task's output is not stored state, so no repository
  upgrade step ships with it.
- **A task's and a function's inputs name the index of a record they read
  (#1617)** — package-borne, and the task and function routes' answers.
  `TaskInputType` gains `index`, after `path`: the index of the record at
  `path` the input reads, by its name on the record, and `none` for the dataset
  itself. `FunctionObjectType`'s `inputs` is an Array of `FunctionInputType` —
  a path, and the same `index` — where it was an Array of paths. A task object
  or a function object an earlier SDK exported does not decode under the new
  type: a run, a status, a call, a list or a describe of its package is
  refused, naming the fix — re-export the package. gc walks each as it did: it
  reads an object under the type its own header names, and what it walks of
  either — a program, what an output folds with, an environment — is where it
  was. Packages are re-exported, so no repository upgrade step ships for it.
  The answers that hold them change with them — a task's details
  (`TaskDetailsType`'s `inputs`) and a function's signature
  (`FunctionSignatureType`'s `inputs`) — so an answer of either release does
  not decode as the other's, and a client refuses a server's answer of the
  other release, naming both types: `e3`, e3-ui and the server they call are
  of one release, as they were. A dataflow's graph, which a stored run's state
  holds, names each input by its dataset's path alone, as it did — an index's
  by its record's — so no stored run changes, and which index an input reads
  is the task object's. An execution is keyed by the objects it read: for an
  index, the manifest its record's state names for it, which a backend finds
  through the store's own reads (e3-core `inputObject`). No execution recorded
  before names one, so none is re-keyed.
- **A call's result and a kept call name the index an input read (#1617)** —
  the function, one-shot and split-call routes' answers, and stored state.
  `ExecuteResultType`'s `inputs` and `FunctionCallType`'s are each an Array of
  `InputReadType` — a path, the `index` of the record there that was read, and
  the hash the dataset was pinned at — where an entry was a path and a hash.
  For an index the hash is its record's, the state it was read at, which is
  the hash the call's other inputs of that record name; a dataset argument, a
  one-shot's and a split call's among them, names no index. An answer of
  either release does not decode as the other's, and a client refuses a
  server's answer of the other release, naming both types. A program that
  calls `e3_function_call` or `e3_one_shot_execute` holds the result's type in
  its IR, and one an earlier SDK exported is refused as its runner checks it:
  re-export its package. A split call's job keeps what it read in a form of
  its own, a path and a hash, which does not change.
  The release ships the repository upgrade step `function-call-index-inputs`
  (e3-core `upgrades/function-call-index-inputs.ts`), after
  `function-call-drafts`: every call an earlier release kept is rewritten in
  the new form, each of its inputs naming no index, whatever its state. It
  reads the form `function-call-drafts` writes, as that step froze it, and
  each call as its store holds it, and writes it back the same way
  (`FunctionCallStore.readStored`, which every backend's call store
  implements). A unit of the step is a call, keyed `<workspace>/<id>`, 16 at
  a time. A call whose lifetime has ended is carried too, and forgotten at its
  next read, as it would have been; a call already in the new form is left as
  it is, and so is one in neither form. gc keeps what a kept call names, an
  input's hash among them: for an index, its record's state, which names the
  index's manifest.
- **e3-ui's builders ask their optimiser of the period in view and land a
  patch, and a bound function names the records it reads (#1622)** —
  package-borne. The request and result types each builder's `Types` gives
  (#1409, above) change whole. A request carries no row. The Calendar's and
  the Plan's (`ScheduleOptimiseRequestType`, a type where it was a constructor
  over the kinds' rows) is `{ from, to, period, run, slice }`. The Roster's is
  the same type, or given `{ edges: true }` that with `fixed`, a Set of the
  keys of the duties at the week's edges the answer must leave as they are.
  The Allocation's is `{ day, run, slice }`, and the Sheet's `{ run, slice }`,
  or over one entry's rows `{ run, slice, entry }`, the entry's key at the
  record's key type. `period` is the new `OptimisePeriodType`, a variant of
  `day`, `week`, `month`, `quarter` and `year`, each with no value, and
  `slice` the new `OptimiseSliceType`: each rail source's narrowing by the
  source's name (`Dict<String, RecordSliceWhereType>`). A result is a patch of
  each record the builder edits — `PatchType` of the record's type, what
  `East.diff` answers — where it was the rows complete: `{ events: { <slot>:
  Patch } }`, `{ duties: Patch }`, `{ bins: Patch }` and `{ rows: Patch }`.
  The Roster's is one form for both requests, its `edges` gone. No builder
  takes the earlier types, and none reads an answer of them. An app's
  optimiser is an `e3.function` of its own package, and re-exporting does not
  carry it: it is written again to the new request, reading what it needs from
  the workspace and listing in `drafts` each record it reads that the builder
  edits. A page that hands a builder a function of the earlier types is
  refused as it is built, naming what the function asks.
  `Func.bind`'s platform function (`function_bind`) takes a third argument,
  after the records the function lists in `drafts`: the names of the records
  the function reads, each taken as an input itself or by an index of it. The
  handle's `binding` (`FuncBindingType`) gains `reads`, after `drafts`, which
  holds them. A program that binds a function holds the bind's call in its IR:
  one an earlier SDK exported passes two arguments, and is refused as it is
  checked, naming the count (`Platform function 'function_bind' expects 3
  arguments but got 2`) — re-export its package. The Sheet's payload's
  `optimise` is an `Option<SheetOptimiseBindingType>` where it was an
  `Option<FuncBindingType>`: the binding, and beside it the record the sheet
  saves to by its name, the type of the rows its Save reaches and, over one
  entry's rows, the record's key type with the entry's key as bytes at it. The
  Calendar's and the Plan's resource kinds on the wire
  (`ScheduleResourcesType`, `PlanResourcesType`) lose `keyType`, `rowType` and
  `records`, which #1409 (above) gave them for a request to carry, and
  `ScheduleResourceRecordsType` goes with them. The binding travels in the
  five builders' payloads — the Calendar's, the Plan's and the Sheet's
  `optimise`, and the Roster's and the Allocation's `fit` and `optimise` — so
  a UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A Sheet's and a Record's page over a rail hands
  the record itself, `record` beside `slice`, where it handed
  `onApply={Record.onApply(record, { keyed: true })}`, which is refused as the
  page is built, naming `record`. A UI task's output is not stored state, and
  a run's call is a function call as any other, kept as #1619 (above) keeps
  one, so no repository upgrade step ships with it.
- **e3-ui's Roster and Allocation ask their fit the question and the page's
  scope, and the call carries their unsaved edits as drafts (#1624)** —
  package-borne. The request types each builder's `Types` gives change whole,
  each a type where it was a constructor over the builder's rows. The Roster's
  (`RosterFitRequestType`) is `{ need, slot, start, scope }`, where it carried
  the week's duties each with its row, the week's targets, every person, the
  configuration and every slot's coverage. The Allocation's
  (`AllocationFitRequestType`) is `{ day, ask, scope }`, where it carried the
  day's bins each with its row and the board's context. `scope` is an
  `OptimiseSliceType` (#1622, above): each rail source's scope by the source's
  name, its fields alone. The answers' types (`RosterFitResultType`,
  `AllocationFitResultType`) are as they were; an answer holds a verdict for
  each subject the function considered. Each builder's `Types` gains what a
  fit's function makes of what it read — `Roster.Types.FitContext` and
  `Roster.Types.Candidate`, and `Allocation.Types.FitContext` — and the
  ready-made rules are plain East functions over them, none a constructor over
  the rows: `Roster.fit(words?)`, `Roster.answer`, `Roster.window`,
  `Allocation.candidates`, `Allocation.answer` and `Allocation.lookahead`.
  `Schedule.Types` gains the two builders' readings of a row,
  `RosterRoles` and `AllocationRoles`, which a context holds. No builder takes
  the earlier request types, and none reads a function of them. An app's fit
  is an `e3.function` of its own package, and re-exporting does not carry it:
  it is written again to the new request, reading what it needs from the
  workspace — its builder's rows through an index of their record — and
  listing in `drafts` each record it reads that the builder edits. A page that
  hands a builder a function of the earlier types is refused as it is built,
  naming what the function asks; one whose function reads a record the builder
  edits and lists no draft of it is refused as it is evaluated, naming the
  record. The binding the payloads carry (`FuncBindingType`) is as #1622 left
  it, and a fit's now names the drafts its function lists. A fit's call is a
  function call as any other, kept as #1619 (above) keeps one, and no stored
  form changes, so no repository upgrade step ships with it.
- **e3-ui's `Plan` draws its event kinds on its own rows, which are the
  resources (#1541, U1, U2)** — package-borne. The `Plan` extension's payload
  loses `resources`, the resource kinds (`PlanResourcesType`, each holding its
  rows, `PlanResourceRowType`), and `blocks`, the seam that made their rows
  (`PlanEventBlocksType`); its `paged`, the seam over a paged resource kind's
  windows (`PlanEventPagedType`), becomes a Boolean, whether the canvas's rows
  are read a page at a time. It gains `landings`, after `plan`: the series of
  its own rows the event kinds land on (`PlanLandingType`), each resources
  series and `kinds` case by its key, with its name, the ways its
  kinds draw, the kinds landing on it, its own series' keys, and whether its
  resources are the canvas's own entries, read by their keys over rows read a
  page at a time. And it gains `seam`, after `events`: how the events join the
  canvas's rows (`PlanEventSeamType`) — `placed`, the events read over a
  window and filed by landing, by way of drawing and by resource
  (`PlanEventPlacedType`, a struct where it was a dict), and `place`, which
  fills the landing rows of any window with them. `PlanEventShownType` goes.
  The canvas's root (`PlanRootType`) gains `unnarrowed`, after `rows`: where
  the rail's `rows` source gives the canvas its rows, every row that source
  narrows, made by the same series — what a pane names a resource the
  narrowing leaves out by, its row read by its key — and none otherwise. A
  series value (`Plan.Types.Series`) gains the arms `resources` and `kinds`;
  its cases are in name order, so the tags of those after `kinds` move. The
  library's Series tab lists no resource kind and no measure, so a viewer's
  hidden ids that named one (`resources.<slot>`, `measures.<key>`), kept by
  the browser, name nothing, and hide nothing.
  `Schedule.resources` loses its Plan half: `Schedule.Types.PlanResources` and
  `Schedule.Types.PlanResourceRow` are removed, and the options only a Plan
  read (`parent`, `sub`, `value`, `status`, `rollup`, `collapsed`,
  `measures`) are refused, each naming `Plan.series.resources`' own; the
  Calendar's, the Roster's and the Allocation's resource kinds keep their
  forms. A Plan given `resources` is refused at build, naming the series that
  replace it. A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so
  no repository upgrade step ships with it. An application's records keep
  their types: the resources a Plan drew are the rows of the record its `data`
  or its rail's `rows` source reads, and moving resources kept in records of
  their own into one record is that record's own migration, as with any
  record whose type an application changes.
- **e3-ui's `Plan` has one drop veto, over what a drop would do (#1541,
  U7)** — package-borne. The canvas's root (`PlanRootType`) keeps `canDrop`,
  whose type changes: an Option of a function from what a drop would do
  (`PlanCandidateType`, `Plan.Types.Candidate`) to an Option of its refusal's
  words, where it was a function from a drag event (east-ui's `DragEventType`)
  to a Boolean. The `Plan` extension's payload loses its own `canDrop`, the
  event kinds' veto over the schedule family's candidate
  (`PlanEventCanDropType`): the root's is the one check of both. A candidate
  says the gesture (`add`, `move`, `remove`, `resize`), the event kind or the
  data series it lands in or leaves, what is dragged — a template, a library
  tab's card, a backlog event, an event, or a data series' item
  (`PlanItemRefType`) — what it lands on, the row it would land on, typed, its
  lane, and its instants there. It is asked, and never stored.
  `Schedule.Types.Candidate` stays the Calendar's, the Roster's and the
  Allocation's. A Plan given a check of either older type is refused at build,
  naming what it is rewritten against. A UI value encoded under either type
  does not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. A UI task's output
  is not stored state, so no repository upgrade step ships with it.
- **e3-ui's `Plan` holds one event or item where it is (#1541, U9)** —
  package-borne. One event as a Plan draws it (`PlanEventItemType`) gains
  `locked`, last: whether its kind's `locked`, a new option of
  `Schedule.events`, holds it where it is, read with the event and its drafts
  in place, and `false` for a kind with no such rule. A run, a bucket's tile,
  a chip and an event mark (`PlanRunType`, `PlanBucketEventType`,
  `PlanChipType`, `PlanEventMarkType`) each gain `locked`, last: an event
  kind's from its event, a data series' from its item's map, `false` where the
  map leaves it out. An event kind as every builder takes it
  (`ScheduleKindType`, so the Calendar's, the Roster's and the Allocation's
  kinds too) gains `locked` after `ready`: none, or the kind's rule over
  entries, one answer each, which the builders' shared recorder asks of the
  row a gesture finds. A locked event is not moved, resized, changed or
  removed in any builder, and an optimiser's answer that changes it is
  refused; a Plan also says why on hover. Nothing is stored of it: the rule
  is the application's, over its own rows. A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so
  no repository upgrade step ships with it.
- **A Plan's library tab says what its cards make (#1541, U1)** —
  package-borne. An author's tab of a Plan's library (`PlanAuthorTabType`, the
  `tab` case of `PlanLibraryTabType`) is the tab every builder's library takes
  (`ScheduleAuthorTabType`) with `create` after it: none, or the event kind
  its cards make an event of, by its slot, and each card's key with what a
  drop reads of the template its kind knows it by — its key, name, group,
  start on a whole day and duration (`PlanTabCreateType`, each a
  `ScheduleCardMadeType`); the template's values stay with its kind. The
  Calendar's, the Roster's, the Flowchart's and the Schematic's tabs keep
  their form. An event kind's `write` makes an event from a card's template
  as from one of its own, under a key of the tab's — its name and the card's
  key as East prints the pair, `(tab="Orders", card="O-1")`, which no other
  tab's card shares — and the kind's `templates` list none of them; the
  gesture is `create`, unchanged. A UI value encoded under
  either type does not decode under the other: packages are re-exported, and
  the dataflow computes each UI task's output again under the new type. A UI
  task's output is not stored state, so no repository upgrade step ships with
  it.
- **A Plan carries its link kinds (#1541, U10)** — package-borne. The Plan's
  payload (`PlanPayloadType`) gains `linkKinds` and `canConnect`, last. The
  first is each link kind `<Plan links>` lists by slot, in that order
  (`PlanLinkKindType`): what every kind over the application's record carries
  of its record (whether it is editable, its session with its patch door, its
  form, its setter and its row type), its slot, name and icon, the event kinds
  each of its ends may name, how many links it holds, its stored links — each
  one's two events and its quantity beside its row's bytes, none past the cap
  an event kind is read under — a drafted link's same roles, its templates
  (each as an event kind's are, `ScheduleTemplateType`, its values every field
  of a link but its two ends), a new link from its two ends and a template's
  values, or none, its key's builder and its key type. The second is the connect
  veto (`PlanCanConnectType`, over `PlanConnectCandidateType`: the link kind
  and the two events), none where the Plan gives none. The canvas's own
  `links` hold the links built in code, as before. A link kind's links are
  rows of the application's own record, in its own row type: nothing of them
  is stored in a form of e3's. A UI value encoded under either type does not
  decode under the other: packages are re-exported, and the dataflow computes
  each UI task's output again under the new type. A UI task's output is not
  stored state, so no repository upgrade step ships with it.
- **A nested series index holds its keys in their own types (#1540)** —
  package-borne, and stored. A nested series index's entry key
  (`NestedEntryKeyType(rowKey, id)`) holds a child row's key, on the path from a
  row down to a node, and an item's id as the index's ids
  (`NestedIdType`): one variant with a case for each collection of child rows
  and of items, named by its place's field names joined with a dot
  (`nestedIdCase`), each holding that collection's Dict's key type. A path
  (`NestedPathType(id)`) is a list of ids, and an item (`NestedItemType`) is
  `id` an id, `at` an instant, `under` a path and an id, or `none`; they were
  text (`RecordNestedPathType`'s String steps and `RecordNestedItemType`, which
  is removed). A collection's place stays `RecordNestedPathType`, its field
  names, and a span's key (`NestedSpanKeyType`) is unchanged. So child rows
  and items may be keyed by any type a Dict is but a DateTime, and their keys
  sort in their types' own order. Every nested series index's stored form
  changes, one whose child rows and items are keyed by String included: a
  package is re-exported, and a deploy builds each nested series index again
  under its new index object, as it builds any index whose object changed; no
  repository upgrade step ships, and no reader keeps the earlier form. A page's
  reader names a node by its typed path, and a task's or a function's reader
  takes one (`path: [variant('members', key)]`).
- **A Plan's events land a step beneath their resource (#1541, U1)** —
  package-borne. An event as the Plan draws it (`PlanEventItemType`) gains
  `child`, last: the key of the row beneath its resource it is on, as that
  row's path ends in it (a String key as it is, any other as East prints it),
  none for a kind with no `child` and for an event whose field holds none. An
  event kind (`PlanEventKindType`) gains `child`: the field holding that key
  and the resources series its rows are of, none for a kind landing on its
  resource's own rows. A landing series (`PlanLandingType`) gains `under`,
  last: for a series a kind's `child` lands on, the landing series its rows
  stand beneath; none for every other, however deep it is nested;
  its `kinds` and `draws` count a kind with a `child` on the series its child
  names, never on its resource's. An event's `lane` is a variant field's
  case, by name, where the kind's `lane` names a variant. The events a window
  files (`PlanEventPlacedType`) keep their type: a series beneath a resource
  files them under the resource's key and the child's, as East prints the two
  together. A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so
  no repository upgrade step ships with it.
- **e3-types' `EnvironmentSpecType` gains `workspace_python`, and every reader
  refuses a spec an earlier SDK exported (#1654)** — package-borne. A
  workspace member's environment names the member, so its build installs the
  member's own dependencies and not its workspace's: `workspace_python`, the
  root's manifest and lock, the members it is of (`subjects`), the sdists of
  the local packages they reach, and the registry distributions it requires
  beside them. The case sorts last, so the five before it keep their tags,
  and a spec an earlier SDK exported decodes under the new type, since a
  header whose variant holds the first cases of the asked type's reads as it.
  But gc, which knows a spec by its current shape, would take such a spec for
  a leaf and sweep the manifest, the lock and the sdists it names, and a later
  build of its environment would fail on a missing object. So every reader of
  a spec — a build, a package export's walk of its objects, the check that an
  environment fits a rack's tier — reads it at exactly the current type
  (e3-types' `decodeEnvironmentSpec`), and refuses another, naming the fix:
  `the environment <hash> was exported by an older e3 SDK — re-export its
  package with the current one`. A spec's bytes hold its type, so every
  spec's bytes and hash change with the case, and each task of a re-exported
  package that names an environment runs again. Packages are re-exported, so
  no repository upgrade step ships.
- **e3-ui's builders make a new row's key by the app's rule, and read every
  key at its record's type** — package-borne. The kind every builder takes
  over an app's record of events (`ScheduleKindType`: the Calendar's events,
  the Plan's event kinds, which carry its fields, and the Roster's duties and
  the Allocation's bins, each inside its builder's own kind) gains `newKey`
  and `rowKey`, after `entries`: the app's rule for a new row's key, given the
  keys taken, each as its text (`Option<Function([Set<String>], String)>`),
  and the key's text the app's `rowKey` builds from a row's bytes
  (`Option<Function([Blob], String)>`), `none` for a kind given neither. The
  Roster's cover targets (`RosterTargetsKindType`) gain the same two after
  `entries`, and the fields the Flowchart's and the Schematic's kinds and the
  Plan's link kinds share (`KindSideFields`) gain `newKey` after `entries`,
  each of them holding its `rowKey` already. The Sheet's editing declaration
  (`SheetEditingType`) gains `underKey` and `rowKey`, last: over a record
  whose entries hold their own key in a field (`keyField`), an entry's draft
  and wire row with a key's text put in that field and in the cell of any
  column over it; over one whose keys the app builds from them (`rowKey`), an
  entry's key's text from its bytes. A Plan's link kind (`PlanLinkKindType`)
  gains `write`, after `create`: a link's row with its ends written from the
  two events given, which is how a link follows an event it joins that moves
  under another key. The Plan's root (`PlanRootType`) gains `rowsKeyType`,
  after `unnarrowed`: the key type `data` holds its entries by, which its key
  searches read a typed key at and order the keys they find by, none for a
  Plan with no `data`. The fit's and the optimiser's types over a builder's
  rows take their record's key type: `Allocation.Types.FitAsk`, `FitRequest`,
  `FitContext`, `FitResult` and `Candidate`, and `Roster.Types.FitContext`
  and `Candidate`, are constructors (`FitRequest({ key })`) where they were
  types, and `Roster.Types.OptimiseRequest({ edges: true, key })` holds
  `fixed` at the duties' key type. At the default key, String, each is the
  type it was, so the fit of an app over records keyed by String takes and
  answers what it did; one over another key type is new. An app's source
  changes all the same, whatever its keys: each of these was a value and is
  now a function to call. `Allocation.Types.FitAsk`, `FitRequest`,
  `FitContext`, `FitResult` and `Candidate`, and `Roster.Types.FitContext` and
  `Candidate`, are written `Allocation.Types.FitRequest()`; the ready-made
  parts `Allocation.fit`, `candidates`, `answer` and `lookahead`, and
  `Roster.answer`, are written `Allocation.answer()`. An app written against
  the release before does not compile until each is called. The shared
  session's declaration (`EditingType`) keeps its fields, and a keyed session
  now says one it always left `none`: `idField`, the field of an entry that
  holds its key, of the key's own type, where its kind names one (`keyField`).
  The session reads none of it for a keyed source; the builder's renderer
  keeps a new row's key there. A UI value encoded under either type does
  not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. A UI task's output
  is not stored state, and an application's records keep their types, so no
  repository upgrade step ships with it.
- **A rack lease's result gains `phases` (#1723)** — neither package-borne nor
  stored: JSON inside the completion's `resultJson` (`RackLeaseResult`), as
  its `reason` and `retries` are, read for the fields a build knows
  (`readRackPhases`): each mark of the lease's time on its rack, in ms after
  the rack received its grant, and the bytes it fetched, read from its cache
  and sent. No BEAST2 struct changes, rack protocol 3 stays as it is and the
  hub control protocol takes no step for it: a hub or a source that knows no
  phases takes the field as nothing, and a rack's agent of an earlier release
  sends none, of which a run prints nothing more. In process, e3-core's
  `ExecutionResult`, `TaskResult`, `TaskCompletedCallback` and e3-types'
  `PartitionProgress` gain an optional `timing`, the line a run prints of
  them; none is encoded, so no repository upgrade step ships.
- **e3-rack's `RackPolicyType` gains `weighFetch` (#1722)** — stored state, of
  a local repository's own layout: its rack policy, `rack/policy.beast2`. The
  policy gains `weighFetch`, a Boolean after `retryTaskFailuresLocally`:
  whether a task or a unit whose closure the racks do not hold would take
  longer to fetch over their link than it last ran runs locally. It is off
  unless the policy turns it on (`e3 rack policy . defaults --weigh-fetch`),
  for a new policy (`DEFAULT_RACK_POLICY`) as for one carried over: off, no
  fetch cost is asked of the hub and work is placed as before it. The
  policy's header names the whole policy type, so one an earlier release
  stored does not decode under the new type, and the release ships the local
  backend's second step (`LOCAL_REPOSITORY_UPGRADES`, e3-core's
  `storage/local/rack-policy-weigh-fetch.ts`): `rack-policy-weigh-fetch`
  rewrites the file in the form `rack-policy-limits` writes, which runs before
  it, into the new one, everything as it was and `weighFetch` off, as a new
  policy has it: an upgraded repository places its work as it did. A repository with no policy file is left without one; a
  file in no form the steps know is left as it is, and a read refuses it as
  before, naming its reset. The step's written form is frozen in e3-core and
  held to `RackPolicyType` by the rack package's own test, over the policy
  release 1.0.107 stored, carried through every step. An earlier release
  refuses a repository that has had the step, naming this release.
- **e3-rack's hub control protocol 6: a session asks what work would fetch
  (#1722), and ends a split scope** — neither package-borne nor stored: what a
  hub and the e3 processes of its sessions exchange over its socket. One
  release moves the protocol from 5 to 6 for two routes, one step:
  - `POST /v1/sessions/:id/fetch-costs` (`FetchCostRequestType`,
    `FetchCostResultType`): of the objects a task or a unit reads, each rack's
    link rate as the hub measures it from the data URLs it serves, and which
    of those objects it served that rack whole; the request names the scope
    the work's lease names (`scope`, an `Option` of its id), and a rack a
    lease of that scope wrote an object on holds it too, which the answer
    lists among its racks.
  - `POST /v1/sessions/:id/scopes/end` (`EndScopeType`): the split task's
    execution a session's units named has ended, so the racks it was granted
    to let what they kept of it go (below). A session's own scope, under a
    policy that keeps what work wrote for the session, is ended by no request:
    the session's end ends it.

  The protocol is negotiated exactly (`HUB_PROTOCOL`), so an e3 that finds a
  hub of protocol 5 asks it to drain and runs locally that once, as for any
  older number. The hub keeps what it measures and the scopes it was told of
  in memory; no form is stored, so no repository upgrade step ships.
- **e3-rack's `RackPolicyType` gains `defaultMerges`, and `RackRuleType`
  `merges`** — stored state, of a local repository's own layout: its rack
  policy, `rack/policy.beast2`. The policy gains `defaultMerges`, a variant
  `rack | local` after `weighFetch`, and a rule `merges`, an `Option` of it
  after `gpu`: where the merge and combine units of a split task the rule
  sends to a rack run, the rule's own else the policy's. The policy's header
  names the whole policy type, so one an earlier release stored does not
  decode under the new type, and the release ships the local backend's third
  step (`LOCAL_REPOSITORY_UPGRADES`, e3-core's
  `storage/local/rack-policy-merges.ts`): `rack-policy-merges` rewrites the
  file in the form `rack-policy-weigh-fetch` writes, which runs before it
  (after `rack-policy-limits`), into the new one, everything as it was,
  `weighFetch` among it, no rule naming merges of its own, and
  `defaultMerges` `rack`: every merge runs where it ran before. Both fields
  ship in the one release, so a repository an earlier release wrote takes
  the steps in order on its next open (`rack-policy-keep` after it, below).
  A repository with no policy
  file is left without one; a file in no form the steps know is left as it
  is, and a read refuses it as before, naming its reset. The step's written
  form is frozen in e3-core and held to `RackPolicyType` by the rack
  package's own test, over the policy release 1.0.107 stored, carried
  through every step. An earlier release refuses a repository that has had
  the step, naming this release. No wire between e3, a hub and a rack
  changes: a merge its policy keeps here is never leased, nor weighed for
  what it would fetch.
- **e3-rack's storage replies carry larger objects inline, and a hub serves a
  rack more transfers at once** — neither package-borne nor stored: what a
  rack's agent and its source exchange (`/api/rack/storage`, `GET
  /api/rack/hello`). No type changes. A storage request may name, in the
  `x-e3-rack-inline-max` header (`RACK_INLINE_MAX_HEADER`), the largest object
  it takes inline in the reply; a hub serves one of at most that size, and at
  most 64 KiB (`RACK_INLINE_OBJECT_MAX`), as the `inline` descriptor it always
  could, within 2 MiB of inline bytes a reply (`RACK_INLINE_REPLY_BYTES`), the
  rest as URLs. A request that names none is served as every request was,
  objects of at most 4 KiB inline (`RACK_INLINE_OBJECT_DEFAULT`); a source
  that does not read the header serves it so too. A hub's hello names
  `inline-objects` (`RACK_INLINE_OBJECTS`), and an agent names a size only to
  a source that does: so an agent and a source of either release keep working
  with each other. A hub's hello's `limits.transfersAtOnce` is 32
  (`RACK_TRANSFERS_AT_ONCE`): an agent takes what the hello says, and one that
  asks for more is told to ask again (`429 busy`), as before. No form is stored
  in these, so no repository upgrade step ships.
- **A unit's rack lease names its split task's execution** — neither
  package-borne nor stored. e3-core gives each unit of a split task the
  execution it runs in, `SplitScope` (a random id, whether a later unit reads
  what the unit writes, and a signal that ends with the execution),
  runtime-only, never hashed or recorded. A unit's lease event, JSON already,
  gains an optional `scope` (`{ "id", "feeds" }`); a rack's report names the
  feature `split-scopes`; and a heartbeat's answer may carry the header
  `x-e3-rack-scopes-ended`, a JSON array of ids, of at most 12 KiB
  (`RACK_SCOPES_ENDED_BYTES`) so an HTTP client's 16 KiB of headers takes it,
  the rest named by the next answers; a reader takes up to 1,024. No BEAST2 struct of rack
  protocol 3 changes, so the rack protocol keeps its number: the hub grants a
  lease with its scope only to a rack whose report names the feature, and
  sends the header only to such a rack, so an agent from before it is granted
  the same lease without one, and an agent that names it, under a hub from
  before it, is never told a scope and keeps nothing. A session ends a scope
  through the control route `POST /v1/sessions/:id/scopes/end`, which is part
  of hub control protocol 6 (above), the one step that also brings
  `fetch-costs`. Nothing is stored, so no repository upgrade step ships.
  Under a policy that keeps what work wrote for the session (below), a whole
  task's lease names a scope too, the session's own, in the same field and to
  the same racks; a call's names none. The feature keeps its name: a rack
  that names it keeps any lease scope's objects, a split task's or a
  session's. Both ship in the one release, so no agent that names the feature
  knew it as a split task's alone.
- **e3-rack's `RackPolicyType` gains `keep`** — stored state, of a local
  repository's own layout: its rack policy, `rack/policy.beast2`. The policy
  gains `keep`, a variant `split | session` after `defaultMerges`: how long a
  rack that keeps a scope's objects keeps what the policy's leases wrote
  there, for a split task's later units (`split`, as before), or for every
  later task and unit of the rack session (`session`: one `e3 dataflow run`,
  or one `e3 watch --start --rack` across its re-runs), whose every task's and
  unit's lease then names the session's own scope. The policy's header names
  the whole policy type, so one an earlier release stored does not decode
  under the new type, and the release ships the local backend's fourth step
  (`LOCAL_REPOSITORY_UPGRADES`, e3-core's `storage/local/rack-policy-keep.ts`):
  `rack-policy-keep` rewrites the file in the form `rack-policy-merges`
  writes, which runs before it (after `rack-policy-limits` and
  `rack-policy-weigh-fetch`), into the new one, everything as it was and
  `keep` `split`: a rack keeps what it kept before. All four steps ship in
  the one release, so a repository an earlier release wrote takes them in
  order on its next open. A repository with no policy file is left without
  one; a file in no form the steps know is left as it is, and a read refuses
  it as before, naming its reset. The step's written form is frozen in
  e3-core and held to `RackPolicyType` by the rack package's own test, over
  the policy release 1.0.107 stored, carried through every step. An earlier
  release refuses a repository that has had the step, naming this release.
  The wires it uses are the lease scope above and hub control protocol 6's
  `fetch-costs`, whose `scope` this release brings with the protocol: no
  further step of either.
- **e3-rack's `HubConfigType` gains `dataOrigins`: hub control protocol 7, a
  hub state step, and a hello's `data-origins`** — three wires, none
  package-borne:
  - Stored state, of no repository: a hub's own configuration,
    `hub-config.beast2` in its private home, which the hub alone reads and
    writes (`hub/config.ts`). The configuration gains `dataOrigins`, an
    `Array<String>` after `tls`: further origins of the same listener over
    which the hub spreads the data URLs it gives a rack. The file's value
    names its whole type, so one an earlier release stored does not decode
    under the new type, and the hub's own step, `hub-config-data-origins`
    (`upgradeHubConfig`), rewrites it as the hub starts, holding its lock,
    before it reads its configuration: everything as it was and no data
    origin, so an upgraded hub serves every data URL where it did. The step
    is idempotent; a file in no form it knows is left as it is, and the read
    refuses it naming the release its envelope says wrote it. The earlier
    form is frozen (`HubConfigBeforeDataOriginsType`) and held by the rack
    package's test to a configuration release 1.0.115 stored. An earlier
    release that finds the rewritten file refuses it as a form it does not
    read, as it would any other: hub state outside a repository keeps no
    record of its steps, and a hub is run by one e3 at a time.
  - What a hub and the e3 processes of its machine exchange over its socket:
    `GET` and `POST /v1/config` carry the configuration, so hub control
    protocol moves from 6 to 7 (`HUB_PROTOCOL`). It is negotiated exactly: an
    e3 that finds a hub of protocol 6 asks it to drain and runs locally that
    once, as for any older number.
  - What a rack's agent and its source exchange, as JSON, so rack protocol 3
    keeps its number: a source configured with data origins names
    `data-origins` (`RACK_DATA_ORIGINS`) in its hello and lists them in a new
    field, `dataOrigins`, which a reader takes only beside the feature, as
    HTTP(S) origins, at most 16 (`RACK_DATA_ORIGINS_MAX`), passing over any
    other entry; a source with none says the hello it said before. A rack's
    report names the feature when its agent fetches a data URL on any origin
    its source's hello lists, through the source's pinned certificate. The
    hub builds a data URL on them only for a rack whose report names the
    feature, so an agent from before it is given every URL on the advertised
    origin, and an agent that names it, under a source from before it, is
    told of none and fetches from the source's origin alone.
- **east-ui's record Slice says the order a series index files in (#1710)** —
  package-borne. A series or a summary index's filing
  (`RecordSliceTilingType`) gains `order`, after `tile`: `key` for an index
  that files a key's events together, as every series and summary index did,
  or `time` for a series index declared `order: "time"`, which files a tile's
  events together in their keys' order (`RecordSliceOrderType`). A binding
  marks such an index's kind with `order=time`; an index in key order is
  marked as it was. The filing travels in a source's config
  (`RecordSliceConfigType`'s `indexes`), which every payload with a rail over
  records embeds, east-ui's and each e3-ui builder's, so a UI value encoded
  under either type does not decode under the other: packages are re-exported,
  and the dataflow computes each UI task's output again under the new type.
  The narrowing the store keeps (`RecordSliceStateType`) is unchanged, so a
  narrowing kept or a view saved under the earlier type reads as it did. An
  index declared in time order is a new index of a record, built as every
  index is when its package is deployed; no index a record already has changes
  its key. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
- **east-ui's record Slice says whether a series index's entries are copies of
  its events (#1725)** — package-borne. A series or a summary index's filing
  (`RecordSliceTilingType`) gains `copy`, after `order`: whether a series
  index's entries carry a copy of each event — what its `value` gives of the
  row — in the row's place, false for one carrying its rows and for a summary.
  A binding marks such an index's kind with `__copy`, and names the copy's
  type in the index's metadata beside its `fields` and `kind` (`copy`, an
  empty Array of it), so the page's runtime reads its entries at the copy's
  type and never joins them; an index carrying its rows is marked as it was. A
  binding's projection no longer counts such an index, as it counts no
  summary: one that lists it beside a summary alone, whose projection was the
  copy, now has none. The filing travels in a source's config
  (`RecordSliceConfigType`'s `indexes`), which every payload with a rail over
  records embeds, east-ui's and each e3-ui builder's, and the metadata in the
  binding, so a UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. The narrowing the store keeps
  (`RecordSliceStateType`) is unchanged, so a narrowing kept or a view saved
  under the earlier type reads as it did. No index changes its key or what it
  carries. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
  The binding (`IndexedSourceType`) gains `copies`, after `maintenance`: for
  each such index it lists, the index's value function, `(K, R) → V`, by the
  index's name — none where it lists none — which a Plan draws a drafted row's
  copy through. The platform function a binding is made by
  (`data_bind_indexed`) takes it as its last argument, typed by a new last
  type parameter, so a UI task's output built by the earlier release calls it
  with one argument fewer: packages are re-exported, and the dataflow computes
  each UI task's output again. A Plan's event kind whose source lists such an
  index reads its cells as copies (`cellsType`, each event's key beside its
  copy); a kind over rows reads them as it did.
- **east-ui's record Slice tells the record's totals from a resource's
  summary (#1732)** — package-borne. A summary index's filing
  (`RecordSliceIndexType`'s `summary`) is one of two
  (`RecordSliceSummaryType`): `keyed`, the filing it was
  (`RecordSliceTilingType`), for a summary filed by key, or `totals`, a
  summary with no key — the record's totals a tile — its start and end fields
  and its tile (`RecordSliceTotalsType`). A binding lists such summaries
  apart from its indexes, in its `totals`, and marks each one's kind with
  `__totals` beside its fields and tile, naming no key; a summary filed by key
  is marked as it was. The filing travels in a source's config
  (`RecordSliceConfigType`'s `indexes`), which every payload with a rail over
  records embeds, east-ui's and each e3-ui builder's, so a UI value encoded
  under either type does not decode under the other: packages are re-exported,
  and the dataflow computes each UI task's output again under the new type.
  The narrowing the store keeps (`RecordSliceStateType`) is unchanged, so a
  narrowing kept or a view saved under the earlier type reads as it did. A
  summary with no key is a new index of a record (`index.summary({ from, to,
  tile })`), built as every index is when its package is deployed; no index a
  record already has changes its key or what it carries. A UI task's output is
  not stored state, so no repository upgrade step ships with it.
- **A nested series index keeps its totals a period each, and its span's key
  gains the period (#1739)** — package-borne. `index.nestedSeries` takes its
  `summary` as a list of periods where it took one tile, and `totals` beside
  it: the periods each node's totals are kept at, none where it lists none,
  and the periods the record's totals are kept at across its rows — a month, a
  quarter and a year where the declaration names none. A node's totals runs
  (`totals`, `subtreeTotals`) hold a tile at each period of `summary`, an
  entry's `level` the period it is kept at, so the entry key
  (`NestedEntryKeyType`) keeps its type, and an index holds a run a period
  where it held one. The span's key (`NestedSpanKeyType`) gains `level`,
  between `collection` and `tile` — `{ collection, level, tile }`, the period
  a tile is of (`RecordLevelType`) — where it was `{ collection, tile }`, a
  collection's months. An item counts once in each tile of a period it
  touches, so a period's totals are read as they are kept, and no reader adds
  a finer period's up into a coarser one. Each nested series index a package
  declares, and the span beside it, changes with them, so both are rebuilt as
  the package is deployed, as any changed index is; an index is derived from
  its record, so no repository upgrade step ships, and no reader keeps the
  earlier form. A write keeps the span from what its patch touched of each
  row — the items and values the patch names, before and after — where it
  read each changed row whole: that is the programs' own, generated at
  export, and no stored form's. A package's source that wrote `summary:
  "month"` writes `summary: ["month"]` before its next export, the builder
  refusing the earlier form by name; and a task's or a function's reader
  names the period it reads, `totals({ …, tile: "month" })`, where its index
  keeps several.
- **e3-ui's nested binding and the Plan's seam name the periods a nested
  series index keeps its totals at (#1739)** — package-borne. A binding that
  lists a nested series index carries the index's part in its type
  (`NestedPartType`, which `data_bind_indexed` takes as a type parameter and
  the part's value beside it): its `summary`, a struct whose one field was the
  index's summary tile, holds a field for each period the index keeps each
  node's totals at, the empty struct where it keeps none, and it gains
  `totals`, after `summary`, a field for each period it keeps the record's
  totals at. The seam a Plan's root carries over rows paged beside the index
  (`PlanNestedType`) holds `summary` as those periods, finest first — an Array
  of `RecordSliceTileType` where it was an Option of one — and gains `totals`,
  after it, the same way. Past its cap a row shades from the period its column
  is where `summary` lists it, else from the coarsest listed that divides the
  column, and the horizon's bars are read at the period of `totals` they count
  by: no page adds a finer period's totals up into a coarser one the index
  keeps. A UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it.
- **e3-ui's `Sheet` and `Record` hear a click on a row (#1726, #1727)** —
  package-borne. The Sheet's root (`SheetRootType`) gains `onRowClick`, after
  `onSelect`: a function over the grid's click on a row (`SheetRowClickType`:
  the row's id, a line's place among its group's lines and the column
  clicked), made from the app's `onRowClick` over `Sheet.Types.RowClick(K)`,
  which hears the row's key read back from the id at the rows' key type —
  `none` where the app gives none. The Record's payload holds the Sheet's
  root, so it gains it too. They travel in the `Sheet` and `Record`
  extensions' payloads, so a UI value encoded under either type does not
  decode under the other: packages are re-exported, and the dataflow computes
  each UI task's output again under the new type. A UI task's output is not
  stored state, and an application's records keep their types, so no
  repository upgrade step ships with it.
- **e3-ui's `Record` draws a row's numbers with east-ui's Trace, Sparkline
  and Meter (#1726, #1728, #1729, #1730)** — package-borne.
  `Sheet.Types.ColumnKind` gains `trace`, `sparkline` and `meter`, the display
  columns `<Record>` builds its grid from and `<Sheet>` refuses at build:
  `trace` holds Trace's `now`, `axis`, `scale` and `future`, a `domain` every
  row shares and its words for no series (`absent`); `sparkline` Sparkline's
  `type`, a `domain` and `absent`; and `meter` the cells a row's max and its
  tone's case are read into at the day, and `absent`. The cases are sorted by
  name, so every case after `lookup` moves down. `Sheet.Types.Cell` gains
  `Series`, a series of numbers (`Array<Float>`), a trace's and a sparkline's
  cell, which sorts between `Null` and `String`, so `String` moves down one. A
  meter's max and tone are read by the root's `cellsAt`, its max cell holding
  a Float — or, where the app's max or tone threw over the row, the error's
  message, a String; and where a mark or a column from data threw over the
  row, `cellsAt` leaves the error's message in the row's `$unread` cell, a
  String, and reads its meters all the same. A custom column's `parse` giving
  a series is refused at build, as a payload no cell of it holds, and a Trace
  or a Sparkline given a `domain` written as numbers that draw no scale is
  refused as it is built. east-ui's `Trace` and `Sparkline` arms gain `domain`, an
  `Option<NumberDomainType>` — the Trace's after `future`, the Sparkline's
  after `type` — one scale for every track, or every line. They travel in
  east-ui's `UIComponentType` and in the `Sheet` and `Record` extensions'
  payloads, so a UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, and
  a display column reads a field the app's record already holds, as it holds
  it, so no repository upgrade step ships with it.
- **e3-ui's `Record` tells the app which rows are ticked (#1736, #1737)** —
  package-borne. The Sheet's root (`SheetRootType`) gains `onTick`, after
  `selection`: a function over the ticked rows' ids (`Set<String>`), which
  the Record's renderer calls after each change of its ticks, made from the
  app's `onTick` over a Set of the record's keys, each read back from its id
  at the record's key type — `none` where the Record is given none, and on
  every Sheet. The Record's payload holds the Sheet's root, so it carries it.
  They travel in the `Sheet` and `Record` extensions' payloads, so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under
  the new type. A UI task's output is not stored state, and an application's
  records keep their types, so no repository upgrade step ships with it.
- **e3-ui's `Record` takes the page's day (#1746)** — package-borne. The
  `Record` extension's payload gains `day`, after `autosave`: the day the
  page sets (`Option<DateTime>`), as the page gives it, `none` where it sets
  none. The renderer reads a row's cells at that day (the root's `cellsAt`),
  writes a gesture's cells from data at it (`SheetEditingType`'s `decode`)
  and counts an age's days and weeks to it, in place of the browser's local
  calendar date at UTC midnight. A UI value encoded under either type does
  not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. A UI task's
  output is not stored state, and a column from data reads and writes a
  field the app's record already holds, as it holds it, so no repository
  upgrade step ships with it.
- **e3-ui's saved queries hold the names of the data sources they read, and
  their tags (#1758)** — an application's record, and package-borne.
  `Query.Types.SavedQuery` gains `tags` after `description` and `sources`
  after `root`, each a set of text: what a person tagged the query, and the
  names of its root, which every write gives through one function. A saved
  queries record is an application's own, declared at e3-ui's type, and one an
  earlier release wrote is carried by that record's own migration, as with any
  record whose type an application changes: the release ships the step,
  `Query.migrations.sourcesAndTags` — listed as `migration.rows("sources_and_tags",
  …)`, its types frozen copies (`e3-ui`'s `query/migrations.ts`) — which a
  deploy runs, giving each query its root's names and no tags; a record
  declared at the new type without it is refused at the deploy, the workspace
  keeping what it held. The type travels in the query builder's payload — the
  bound record's `read` — and in its and the query library's
  `Query.Types.Open`, whose `new` case holds a saved query, so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. What a browser kept of the earlier form — this viewer's recent
  runs, each a saved query as East prints it, and the open query of a builder
  that holds its own — does not read under the new type, and is nothing kept:
  the recent runs start empty, and such a builder opens a new query on its
  first data source.
- **e3-ui's Studio pages record's entry is a struct that holds what it is,
  its project, its title and its tags (#1759)** — an application's record,
  and package-borne. `Studio.Types.Entry` was a variant, `page` — a draft and
  a live version — or `template` — a layout. It is a struct: `kind` (page or
  template), `project` (its key's), `title` (its layout's), `tags` (a set of
  text), `draft` (a page's draft, a template's layout) and `live` (a page's
  published version, none for a template). A pages record is an application's
  own, declared at e3-ui's type, and one an earlier release wrote is carried
  by that record's own migration: the release ships the step,
  `Studio.migrations.entryFields` — listed as `migration.rows("entry_fields",
  …)`, its types frozen copies (`e3-ui`'s `studio/migrations.ts`) — which a
  deploy runs, giving each entry its fields from its key and its layout and no
  tags. e3 runs the steps a record has not applied, by name, so a record lists
  the steps it has not applied and no others: `entry_fields` alone where it
  was first declared once a placement held content, and after `cell_content`
  where it lists that step or still holds the form before it, a placement a
  component's key — a record whose solution skipped the release that shipped
  `cell_content`. A record first declared at the content form has applied
  none, and listing `cell_content` on it has the deploy refused: that step
  takes a form the record never held. Listing `entry_fields` alone on a record
  still at the form before it is refused the same way, the workspace keeping
  what it held. A record declared at the new type without the
  step is refused, where it is declared if it lists `cell_content` alone, else
  at the deploy, the workspace keeping what it held. A seed
  written by hand writes the new form, or `Studio.value`, which builds it.
  The type travels in the builder's, the page library's and the page's
  payloads — the builder's bound record, the page library's patch write of
  the record, and the record's value a page is given — so a UI value encoded
  under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A browser keeps none of it: the page a builder has open is kept by
  its key, and its drafts are of a page's placements and starting filters,
  whose types are as they were.
- **e3-ui's query library pages the saved queries through a Slice (#1761)** —
  package-borne. The `QueryLibrary` extension's payload trades `queries`, the
  saved queries record's bound handle, for `slice`, in its place: the chrome of
  a Slice over the record (`RecordSlicesChromeType`), as every builder narrowed
  over records carries one, its `rows` source paging the saved queries through
  the record's indexes. The library reads them a window at a time and never the
  record whole, so its surface's manifest lists the record among what it pages,
  not among the records it binds. A surface that held the library and its
  `<Query.Builder>` together becomes two, a `ui()` each: the builder reads the
  record whole, which a surface that pages it never loads, so on one `ui()` the
  builder has nothing to read, and says so, naming the record (#1779). A UI
  value encoded under either payload type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output
  is not stored state, and the saved queries record keeps its type, so no
  repository upgrade step ships with it.
- **e3-ui's page library pages the pages record through a Slice, and writes it
  by its patch alone (#1762)** — package-borne. The `StudioLibrary`
  extension's payload trades `pages`, the record's bound handle, for the
  handle's patch write alone (`StudioPagesWriteType`, its `commit`), and gains
  `slice`, after it — the chrome of a Slice over the record
  (`RecordSlicesChromeType`), its `rows` source paging the pages and a
  `templates` source, where it has one, the templates, each scoped by what an
  entry is — and `id`, last, the library's name. The library reads the record
  a window at a time and never whole, so its surface's manifest lists the
  record among what it pages, beside the records it binds to write. A surface
  that held the library and its `<Studio.Builder>` together becomes two, a
  `ui()` each, for the same reason: on one, the builder has nothing to read,
  and says so (#1779). A UI value
  encoded under either payload type does not decode under the other: packages
  are re-exported, and the dataflow computes each UI task's output again under
  the new type. A UI task's output is not stored state, and the pages record
  keeps its type, so no repository upgrade step ships with it.
- **e3-ui's Studio pages record's entry says whether it is published
  (#1894)** — an application's record, and package-borne.
  `Studio.Types.Entry` gains `published`, a Boolean: true for a page with a
  live version, false for one never published and for a template. It is what
  a readers' page library lists its pages by — an index led by `kind` and
  `published`, its `rows` source scoped to both — since a published page was
  told only by its `live`, an option, which no index is on. Every write sets
  it: `Studio.value`, a new page, a template, a publish and a revert. A pages
  record an earlier release wrote is carried by that record's own migration:
  the release ships the step, `Studio.migrations.entryPublished` — listed as
  `migration.rows("entry_published", …)`, its types frozen copies (`e3-ui`'s
  `studio/migrations.ts`) — which a deploy runs, giving each entry
  `published` from its `live`, writing `through: none` into every cell of its
  draft, its live version and its templates (`Studio.Types.Cell` gaining
  `through: Option<String>` after `row` for row-spanning cells; #1868), and
  carrying any combo chart's `columns` and `lines` into `series`
  (`StudioSeriesType`, each column a `column` series and each line a
  `line_points` series, preserving its axis; #1873). The same release gives a
  visual's view a `deck` case (#1879), which the step's own copies hold: a
  variant's cases are indexed in name order, so `kpi`, `list` and `table` each
  move down one, and the step carries every placement into its copies, each
  view as it was — no form before held a deck, so none is made. A record lists
  the steps it has not applied
  and no others, in order: `entry_published` after `entry_fields` where it
  lists that step or still holds the form before it, and alone where it was
  first declared once an entry held its own fields. A record declared at the
  new type without the step is refused at the deploy, the workspace keeping
  what it held; a seed written by hand writes the new form, or
  `Studio.value`, which builds it. The type travels in the builder's, the
  page library's and the page's payloads, as before, so a UI value encoded
  under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under
  the new type.
- **e3-ui's Studio charts store their axes (#1960)** — an application's
  record, and package-borne. Every chart of series (`column`, `bar`, `line`
  and `area`), every combo and every scatter in `Studio.Types.Entry` gains
  `axes`, last: a chart of series `{ value, x, number }`, a combo
  `{ left, right, x, number }` and a scatter `{ x, y }`. A measure axis is
  `StudioAxisType` — `least` and
  `greatest`, each an `Option<Float>`, `zero` (`StudioAxisZeroType`: `auto`,
  `include` or `omit`) and `ticks`, an `Option<Integer>`; a combo's right axis
  is `StudioRightAxisType`, `own`, an axis of its own, or `shared`, the left's
  scale; a time axis's span is `StudioAxisSpanType`, `start` and `end`,
  each an `Option<DateTime>`; and `number`, a `StudioAxisType`, is a chart
  of series' and a combo's x axis where x groups by a number — an Integer or
  a Float field. A pie keeps its form. A pages record an earlier
  release wrote is carried by that record's own migration: the release ships
  the step, `Studio.migrations.chartAxes` — listed as
  `migration.rows("chart_axes", …)`, its types frozen copies (`e3-ui`'s
  `studio/migrations.ts`: `AxisZeroV4`, `AxisV4`, `RightAxisV4` and
  `AxisSpanV4`; `SeriesV4`, `ComboV4` and `ScatterV4`, each the fields
  `entry_published` left it, then `axes`; `ChartV4`, its pie `cell_content`'s;
  `ViewV4`, its deck `entry_published`'s; `VisualV4`, `ContentV4`, `CellV4`,
  `PageV4`, `LiveV4` and `EntryV4Impl`) — which a deploy runs, giving every
  chart of series, combo and scatter in an entry's draft, its live version
  and its templates its axes with nothing set: each measure axis fitting its
  values, `zero` `auto` and no `ticks`, a combo's right axis `own` with
  nothing set, a time axis's span neither end, and a chart of series' and a
  combo's `number` with nothing set as a measure axis is, so each axis that
  was drawn draws as it did. What a chart draws along a number is the
  renderers' own, and no part of the step: from this release a line, an area
  and a combo with no column series draw an x that groups by an Integer or a
  Float field in its values' own order on a number axis, where each drew a
  label a group. A
  pie, every other view and everything else are carried as they were. The
  step takes an entry as `StudioEntryV3Type` and leaves it as
  `StudioEntryV4Type`, which is `Studio.Types.Entry`; the step and
  `StudioEntryV4Type` are exported from `@elaraai/e3-ui` and
  `@elaraai/e3-ui/internal`. A record lists the steps it has not applied and
  no others, in order: `chart_axes` after `entry_published` where it lists
  that step or still holds the form before it, and alone where it was first
  declared once an entry said whether it is published. A record declared at
  the new type without the step is refused at the deploy, the workspace
  keeping what it held; a seed written by hand writes the new form, or
  `Studio.value`, which builds it. The type travels in the builder's, the
  page library's and the page's payloads, as before, so a UI value encoded
  under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under
  the new type.
- **e3-ui's page library and query library show what a card opens in their
  own frame (#1890)** — package-borne. The `StudioLibrary` extension's
  payload: `pages`, the record's write, becomes an option of its history and
  its patch write (`StudioPagesWriteType`) — none for a readers' library —
  and `onOpen` an option; it gains `inPlace`, an option of the sources a
  page's visuals read, the alerts record's handle and whether authors edit in
  place (`edit`, a Boolean), and `shows` and `onShow`, what its frame shows
  (`StudioShowsType`: the library, a page, or a page in the builder) where
  its host holds it. `StudioBuilderPayloadType` and `StudioPublishPayloadType`
  lose `env`, `audience` and `rollout`. The `QueryLibrary` extension's payload gains `queries`,
  an option of the saved queries record's write (`QueriesWriteType`), with
  `onOpen` an option, `inPlace`, an option of the builder's views, and
  `shows` and `onShow` (`QueryShowsType`: the library, a saved query's
  result by its name, or a query in the builder). Neither carries a read of
  its record: in place, a page and a saved query are read by key through the
  library's `rows` source, so one `ui()` holds the library, the page or the
  result, and the builder (#1779 stands for a `<Studio.Builder>` or a
  `<Query.Builder>` placed apart, which read their record whole). A UI value
  encoded under either payload type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, and the
  saved queries record keeps its type, so no repository upgrade step ships
  with it. What a browser keeps: a library in place keeps what its frame
  shows under its own storage key, new with it; and this viewer's recent
  runs each say whether they were a saved query's, so a deleted query's runs
  leave Recent with it — a run kept before one said so is read as one never
  saved, and stays. The Studio's builder's inspector payload changes with
  them (#1879): the kinds a visual may be (`StudioKindType`) gain `deck`, and
  the views' editors (`studioEditors`, `StudioViewEditorType`) a deck's; the
  view every Studio payload carries gains it too, under the pages record's
  step above.
- **A rack runs a whole run for one lease (`rack-runs`)** — three wires, and
  no stored form. A lease's event, which is JSON, gains a fourth mode of its
  `runnerEvent`, `run`: the description of a selection as an object, what the
  run forces, the tiers its tasks need and each task's verdict
  (`RackRunEvent`, read leniently by `readRackRun`). A source grants such a
  lease only to a rack whose report names `rack-runs` and boots every tier
  named, so an agent from before it is never granted one, and its claim runs
  no attempt, as a call's does. Rack protocol 3 gains three routes only such
  a rack calls, each JSON: `/api/rack/run/asks` (the asks it has not
  answered, held as a cancellation watch is), `/answers` and `/logs`; none of
  protocol 3's BEAST2 structs changes, so the rack protocol keeps its
  number. The hub control protocol goes from 7 to 8: a session asks a run
  lease for a task's result (`/v1/sessions/:id/leases/:leaseId/asks`,
  `RunAskType`), and a session's events gain a case, `answered`, which a
  session of protocol 7 could not decode. A run's asks and answers are held
  in the hub's memory and its task logs are teed to the asker, which writes
  them, so no repository upgrade step ships with it.
- **e3-ui's `Plan` root carries its window size, entry row projection and
  right-axis rail switch (#1714, #1750, #1815)** — package-borne.
  `PlanRootType` gains `rowsEntryType` (`Option<EastType>`), `rowsOfEntry`
  (`Option<Function([String, Blob], Array<PlanBlockType>)>`) and
  `windowEntries` (`IntegerType`), after `rowsKeyType` — how one top-level
  entry of `data` is encoded and projected into its canvas rows when read by
  key off the canvas, and how many entries each paged window reads
  (`PLAN_PAGE_SIZE` unless `paging.entries` says otherwise) — and `rightAxis`
  (`BooleanType`), after `style` — whether chart rows read their right axes'
  numbers in a shared rail after every row's plot. They travel in the `Plan`
  extension's payload, so a UI value encoded under either type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. A UI task's output is not stored
  state, so no repository upgrade step ships with it.
- **e3-ui's `Plan` root carries each series' title (#1853)** — package-borne.
  `PlanRootType` gains `seriesTitles` (`Dict<String, String>`), after `pick`:
  each series' title by its key — the Series tab's own lines, whether or not
  the Plan's library lists the tab — which the canvas names a level of its
  rows by. It travels in the `Plan` extension's payload, so a UI value encoded
  under either type does not decode under the other: packages are re-exported,
  and the dataflow computes each UI task's output again under the new type. A
  UI task's output is not stored state, so no repository upgrade step ships
  with it.
- **e3-ui's `Plan` landings declare their nesting path and depth (#1716)** —
  package-borne. `PlanLandingType` gains `within` (`Array<String>`) and `depth`
  (`IntegerType`), after `under`: the series keys a landing series nests inside
  and how many steps its rows' paths hold, which group rows use to plan their
  totals counts. They travel in the `Plan` extension's payload (`landings`), so
  a UI value encoded under either type does not decode under the other: packages
  are re-exported, and the dataflow computes each UI task's output again under
  the new type. A UI task's output is not stored state, so no repository
  upgrade step ships with it.
- **e3-ui's schedule event kinds read cells by handle and name their source
  (#1769, #1771)** — package-borne. `ScheduleKindType`'s `items` and
  `unscheduled` and `PlanEventKindType`'s `planItems` and `planUnscheduled`
  trade their fourth argument `Option<Blob>` for `ScheduleCellReadType`
  (`window | rows(String) | nothing`), and `PlanEventReadsType` trades
  `Dict<String, Option<Blob>>` for `Dict<String, ScheduleCellReadType>`: the
  renderer hands the seams an opaque handle to unpacked entries read through
  the new generic platform function `schedule_cell_rows([T], String) -> T`
  rather than re-encoding beast2 bytes. `PlanEventKindType` also gains `source`
  (`StringType`) before `draw`, naming the shared slice source several case
  kinds of one record read through. They travel in the `Plan`, `Calendar`,
  `Roster` and `Allocation` extensions' payloads, so a UI value encoded under
  either type does not decode under the other and older renderers do not supply
  `schedule_cell_rows`: packages are re-exported, and the dataflow computes
  each UI task's output again under the new type. A UI task's output is not
  stored state, so no repository upgrade step ships with it.
- **e3-ui's `Plan` chart rows carry layer styling, axis labels/ticks, row
  switches, bubbles, target zones and `fold: "none"` (#1753, #1807)** —
  package-borne. `PlanRowKindType`'s `chart` arm gains `grid`, `legend` and
  `tooltip` (`BooleanType`), after `expandable`. `PlanChartAxisType` gains
  `numTicks` (`Option<Float>`) after `tickValues` and `label` (`Option<String>`)
  after `format`. `PlanChartLayerType` gains `style: PlanChartStyleType` on all
  five data arms (`line`, `area`, `column`, `scatter`, `band`), replaces
  `column`'s `series` with `style.stack`, changes `line`'s and `area`'s `fold`
  from `PlanFoldType` to `PlanLineFoldType` (adding `none`), changes `scatter`'s
  points from `PlanChartPointType` to `PlanChartScatterPointType` (adding
  `size: Option<Float>`), adds `dash` and `color` to `refLine`, and replaces
  `refBand`'s `{ from, to, label }` with `{ x, y, axis, label, color }`. They
  travel in the `Plan` extension's payload (`PlanRowKindType`), so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
- **e3-ui's schedule event kinds support number axes on `Plan` (`ScheduleInstantType`,
  `ScheduleAxisType`, `ScheduleDurationType.units`, `ScheduleItemType.length`)** —
  package-borne. Introduces `ScheduleInstantType` (`VariantType({ time: DateTimeType,
  number: FloatType })`) and `ScheduleAxisType` (`VariantType({ time: NullType,
  number: NullType })`). `ScheduleDurationType` decouples from `TimeStepType` to add
  `units: FloatType` (which sorts before `weeks`). `ScheduleItemType` (and
  `PlanEventItemType`) replaces `start`/`end: Option<DateTime>` with
  `Option<ScheduleInstantType>` and gains `length: FloatType` after `minutes`.
  `ScheduleGestureType`'s `place` and `create` arms replace `start`/`end: DateTime`
  with `ScheduleInstantType`. `ScheduleKindType` gains `axis: ScheduleAxisType` after
  `icon`, and its `items`, `unscheduled`, `event`, `stored` and `count` seams — along
  with `PlanEventKindType`'s `planItems`, `planUnscheduled`, `planEvent`, `planRows`
  and `PlanEventSeamType`'s `placed` — replace their `[DateTime, DateTime]` window
  bounds with `[ScheduleInstantType, ScheduleInstantType]`. They travel in the `Plan`,
  `Calendar`, `Roster` and `Allocation` extensions' payloads, so a UI value encoded
  under either type does not decode under the other: packages are re-exported, and
  the dataflow computes each UI task's output again under the new type. A UI task's
  output is not stored state, so no repository upgrade step ships with it.
- **A rack that keeps what it fetched is granted its repository's object key
  (`sealed-objects`)** — two wires, neither package-borne nor a repository's
  stored state:
  - What a rack's agent and its source exchange. A lease's event, JSON
    already, gains an optional `objectKey` (`RackLeaseEvent.objectKey`: 32
    bytes, base64url with no padding, read with `readRackLeaseObjectKey`),
    the same for every lease of a repository and another for each other; a
    rack's report and a source's hello name the feature `sealed-objects`
    (`RACK_SEALED_OBJECTS`), and a rack honours a key only from a source whose
    hello names it.
    No BEAST2 struct of rack protocol 3 changes, so the rack protocol and the
    lease event's version keep their numbers and the wire golden its bytes: a
    source adds the key as it grants a lease, only to a rack whose report
    names the feature (the routes' `objectKeys`), and never grants one a
    stored event holds. An agent from before the feature is granted the same
    lease without a key. A source from before the feature names none in its
    hello, and stores and forwards whatever a submitter put in an event, an
    `objectKey` among them: an agent that names the feature honours no key
    from it, and keeps nothing between tasks. A poll from a boot the rack's
    registration has not heard from yet is granted none, and a source keeps
    each report with the boot of the heartbeat that carried it (the routes'
    `onReport` is told that boot). A source
    whose host cannot keep the key, or gives one that is not 32 bytes, answers
    the poll `503 source-unavailable` and claims nothing. The shared protocol
    suite gains a case for it, which every host of the routes passes by giving
    its routes `objectKeys` (which names the feature in its hello), and which
    plants a key in a stored lease that no grant may carry; the case is
    unconditional, so a host that runs the suite gives keys from the release
    that adopts this one, and its fixture names `sealed-objects` among its
    features and may name a second repository (`otherRepo`).
  - Stored state of no repository: a hub's private home gains a file,
    `repo-keys.beast2` (`RepoKeysFileType`, a `Dict<String, Blob>` of
    repository alias to key, in the envelope every hub state file has,
    written atomically, its staged file made at 0600 and its bytes synced
    before it is renamed, as every hub state file now is on POSIX), which the
    hub alone reads and writes. A hub without it has no keys, and makes each
    the first time it is asked for, so no step ships. A file it cannot read
    stops the hub starting, naming the file and that removing it costs only
    what racks kept sealed. An earlier release ignores the file.
- **A rack run keeps a placement record, `rack/placement/<ws>.beast2`** — of a
  local repository's own layout, never state: e3-rack's
  `RackPlacementRecordType`, beast2, which `e3 dataflow run` with a rack
  writes and `e3-ui` reads to show where the run's work is. Each rack run of
  the workspace rewrites it whole; a reader that does not decode it, or whose
  run it does not name, ignores it; and nothing upgrades it. So no repository
  upgrade step ships, now or when its type changes. A local placement event
  gains `leaseId`, in TypeScript alone. No stored run state, event, API type,
  route, rack protocol or policy file changes.
- **The Plan's seam over rows paged beside their nested series index makes
  some of a window's rows again (#1438)** — package-borne. The seam a Plan's
  root carries (`PlanNestedType`) gains `refill`, after `rows`: an Option of a
  function `(offset, limit, cells, drafted, shading, refill)` → an Option of the
  rows `refill` (`PlanRefillType`: the rows to make by their series' key and
  their path's text, the paths they stand at, the paths above them, and the
  entries they stand in, which are all the seam reads and fills) names,
  each the row `rows` makes with that id, in the order it makes them; `none`
  where a series of the Plan cannot make its rows alone (a tree, a `views`, a
  `section`, hand-built rows). The root's type holds the seam's, so every Plan's
  payload type changes, its program otherwise the same where it carries no
  seam. A UI value encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it.
- **The Plan's seam over rows paged beside their nested series index makes a
  window's rows a level at a time (#1847)** — package-borne. The seam a Plan's
  root carries (`PlanNestedType`) gains `lazy`, after `refill`: an Option of a
  struct of `rows`, a function `(offset, limit, cells, drafted, shading, folds,
  only)` → an Option of the window's blocks, its rows those that stand under
  `folds` (`PlanFoldsType`: the rows the viewer folded or opened by their key,
  how many levels Collapse all, Expand all or the level stepper left open, and
  the paths the page asks the walk to step beneath), of every entry of the
  window or of those `only` names; `series`, a function `()` → the keys of the
  series the seam reads that the canvas shows; and `levels`, a function `()` →
  for each depth of the rows the canvas draws beneath the top, each series
  drawn there by its key (a `kinds` case drawn `row: false` adding no depth),
  those switched off left out, as a `PlanNestedLevelType`: `under`, the key of
  the series it nests under; `whole`, whether the walk makes its rows whole
  beneath a row of that series that descends — one deriving from the rows
  beneath it; and `pins`, whether the walk makes them beneath one that does
  not — a series that can pin a row stands among those made with it. The
  first is what the toolbar's level stepper counts and names its levels by
  over rows no window holds; the three are what a page cuts the rows it holds
  of an entry to new folds by (`planNestedCut`), where it makes no row again;
  `none` where a series of the Plan cannot make
  its rows a level at a time (a tree, a `views`, a `section`, hand-built rows),
  as `refill`. The root's type holds the seam's, so every Plan's payload type
  changes, its program otherwise the same where it carries no seam. A UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
- **east-ui's unit format takes fraction digits and a sign display (#1829)** —
  package-borne. `Format.Types.Unit` (`UnitFormatType`) gains
  `minimumFractionDigits`, `maximumFractionDigits` and `signDisplay`, after
  `display`, each an Option, as `Format.Types.Number`'s and
  `Format.Types.Percent`'s are: a unit format that leaves them out holds `none`
  in each, and prints as it did. It is the `unit` arm of `Format.Types.Tick`,
  which travels in east-ui's `UIComponentType` — a `Numeric`'s, a `Stat`'s and
  a `Table` column's format — and in e3-ui's payloads that carry a format — the
  Plan's quantities, table rows, heat cells and link kinds, a Schedule kind's
  quantity, a Sheet's quantity column and a group's quantity cell, and a
  decision's `format` — so a value of any type that holds it, whatever format
  it holds, encoded under either type does not decode under the other:
  packages are re-exported, and the dataflow computes each UI task's output
  again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it. An application's input or record that
  holds a format — decisions a `Decision.bind` reads, among them — changes type
  with it: a deploy resets an input that holds one to its package's value, and
  refuses a record that holds one until the record declares the migration that
  carries it across, as with any record whose type an application changes.
- **A dataset's batch reads take a BEAST2 body, and its key searches,
  placements and membership reads answer BEAST2 (#1351, #1843)** — neither
  package-borne nor stored: the dataset routes' request and answer. The five
  batch reads, a `POST` to a dataset's path naming `findKeys`, `rows`, `runs`,
  `place` or `within`, each took a JSON body, and `findKeys`, `place` and
  `within` answered JSON. Each body is now BEAST2 of its batch's request type
  in e3-types (`dataset-batch.ts`: `DatasetFindKeysRequestType`,
  `DatasetRowsRequestType`, `DatasetRunsRequestType`,
  `DatasetPlaceRequestType`, `DatasetWithinRequestType`), a run in each a
  `DatasetRunType`, `{ row, count }`, and a rows read's `keysOf` naming its
  record by a `TreePath` where it named a keypath; the three answer BEAST2 of
  `DatasetFindKeysAnswerType`, `DatasetPlaceAnswerType` and
  `DatasetWithinAnswerType`. A rows and a runs read answered BEAST2 already,
  of the types they did. The query parameters and the headers keep their
  forms, and a refusal is JSON, as it was — a batch past its deadline's `503
  timed_out` (#1836) among them. No reader keeps a decoder for the JSON form:
  a server refuses a body whose content type is not BEAST2's — the JSON a
  client of an earlier release sends, a page open on an earlier bundle among
  them — `415 batch_body_not_beast2`, unread, naming the request type and the
  fix, to reload the page or update e3-api-client, so such a client is told
  and never misread. It is refused before any answer, so no earlier client
  reads an answer of the new form. An earlier server reads a client of this
  release's body as no JSON, and refuses it 400 `bad_request`: e3-api-client
  and the server it calls are of one release.

  The single key search, a `GET` to a dataset's path naming `find`, answered
  JSON, `{ found, row, count }`, since #538. It now answers BEAST2 of
  `DatasetKeyFoundType` in e3-types (`dataset-batch.ts`), the same struct each
  answer of a `findKeys` batch is. Its query parameters and headers keep their
  forms, and a refusal is JSON, as it was. A server refuses a request whose
  `Accept` takes no BEAST2 — the `application/json` a client of an earlier
  release asks with, a page open on an earlier bundle among them — `406
  beast2_not_accepted`, a JSON error body naming the type and the fix, to
  reload the page or update e3-api-client, so such a client is told and never
  handed bytes it would misread. A request with no `Accept` is answered
  BEAST2. Its answer carries `Vary: Accept`, and a client handed an earlier
  release's JSON that a browser kept under the pinned URL asks once more past
  the HTTP cache before it refuses the answer. An operator whose own cache
  keeps pinned answers without honouring `Vary` purges it at the upgrade. An earlier server answers a
  client of this release JSON, which the client cannot decode: e3-api-client
  and the server it calls are of one release, as for the batch reads. No form
  is stored in any of these types, and none is carried in a package, so no
  package is re-exported and no repository upgrade step ships.
- **e3-ui's builders say whether their toolbar holds Search Records (#1885)** —
  package-borne. Six payloads gain `searchRecords`, a Boolean, beside
  `autosave`: the Plan's settings (`PlanSettingsType`) and the Calendar's
  (`CalendarSettingsType`) after `autosave`, the Roster's settings
  (`RosterPayloadType`'s `settings`) after `peopleBands`, the Allocation's
  (`AllocationSettingsType`) after `weekStart`, and the Schematic's and the
  Flowchart's payloads (`SchematicPayloadType`, `FlowchartPayloadType`) after
  `autosave`. A tag left without the prop writes `true`, so a page's source
  builds what it drew before and needs no change. They travel in the `Plan`,
  `Calendar`, `Roster`, `Allocation`, `Schematic` and `Flowchart` extensions'
  payloads, so a UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, no
  browser keeps a payload, and an application's records keep their types, so
  no repository upgrade step ships with it.
- **east-ui's `ChartBandAreaType` gains `axis` and `legend`, and e3-ui's Studio combo chart and well pills hold `series` (#1873)** —
  package-borne (and `Studio.Types.Entry` carried in the unreleased `entry_published` step above).
  `ChartBandAreaType` gains `axis` (`Option<YAxisSide>`) and `legend` (`Option<Boolean>`) after `opacity`,
  so a band draws against its own y-axis and honours `legend: false`. In `e3-ui`, `StudioComboChartType`
  replaces `columns` and `lines` with `series` (`Array<StudioSeriesType>`), and `StudioWellHoldsType` /
  `StudioPillType` replace `axis` with `series`. `ChartSpecType` travels in `UIComponentType` and Studio
  editor types travel in the Studio extensions' payloads, so packages are re-exported and UI task outputs
  recomputed; existing Studio pages records are carried by `Studio.migrations.entryPublished` (above).
- **e3-ui's `Sheet` says whether its toolbar holds Search Records (#1889)** —
  package-borne. The Sheet's payload (`SheetPayloadType`) gains
  `searchRecords`, a Boolean, after `autosave`, as the six payloads of #1885
  (above) did. A tag left without the prop writes `true`, so a page's source
  builds what it drew before and needs no change. The Record's payload
  (`RecordPayloadType`) takes the fields of the Sheet's it keeps, and keeps
  none of this one — the Record's toolbar holds no Search Records — so its type
  does not change. The field travels in the `Sheet` extension's payload, so a
  UI value encoded under either type does not decode under the other: packages
  are re-exported, and the dataflow computes each UI task's output again under
  the new type. A UI task's output is not stored state, no browser keeps a
  payload, and an application's records keep their types, so no repository
  upgrade step ships with it.
- **e3-types' `TaskInputType.partition` widens to `Option<TaskSplitType>`
  (`cut` | `each`) (#1274)** — package-borne. `TaskInputType`'s `partition`
  field previously held `Option<TaskPartitionType>` (`{ by: Array<String> }`),
  covering byte-range partitioning (`e3.partition`) alone. It now holds
  `Option<TaskSplitType>`, a variant with `cut: TaskPartitionType`
  (`e3.partition`) and `each: Null` (`e3.forEach`). A task object exported by
  an older SDK does not decode under the new `TaskObjectType`, and
  `decodeTaskObject` refuses it naming the fix — re-export the package with the
  current SDK. `SplitCallRequestType` keeps `Option<TaskPartitionType>`, and
  stored state (`UnitPlanType`, `ExecutionStatusType`, records, datasets) does
  not change form, so no repository upgrade step ships with it.
- **east-ui's `SnapGrid` and e3-ui's Studio cells can span rows (#1868)** —
  package-borne (with Studio's stored cell change carried by the unreleased
  `entry_published` step above). `SnapGridCellOf` gains `through:
  Option<String>` after `row` (`SnapGrid.cell` defaults it to `none`, so
  existing callers compile unchanged); `SnapGridEditFieldsType` gains optional
  `through: Option<String>` after `row`; and `SnapGridRequestType`'s `change`
  variant gains `rows: Integer` (sorted between `row` and `span`). In e3-ui,
  `StudioCellType` gains `through: Option<String>` after `row`,
  `StudioChangeType` gains `reached: StudioCellChangeType` (sorted between
  `moved` and `removed`), and `InspectorLayoutType` gains `reach: Integer` and
  `reachMost: Integer` after `row`. They travel in east-ui's `SnapGrid` arm and
  in Studio's `StudioBuilder`, `StudioLibrary` and `StudioPage` extension
  payloads, so a UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. Because `historyKeyOf` hashes `entryType`,
  unsaved Studio drafts kept in a browser under the old cell type are not
  restored after the upgrade.
- **east-ui's `ChartDomainType` gains `category` (#1925)** — package-borne.
  `ChartDomainType` gains `category: Array<String>` so a band axis can fix its
  category order (used by Studio combo charts to apply `x.sort`). Because
  variant cases sort by name, `category` sorts before `number` and `time`,
  shifting their tag indexes up by one. `ChartDomainType` travels in
  `ChartAxisType` (part of `ChartSpecType` under `UIComponentType.VisxChart`)
  and in `PlanChartAxisType` (part of e3-ui's `Plan` extension payload), so
  packages are re-exported and UI task outputs recomputed; no stored state or
  application record changes form, so no repository upgrade step ships with it.
- **e3-types' `DataflowExecutionStateType` gains `alignBarrier`, `pinnedOutputs`,
  and `alignStalls`, and `POST /dataflow` returns `DataflowStartResultType`
  (#1465)** — stored state (upgraded in place by repository upgrade step
  `dataflow-align-barrier`) and API wire. `DataflowExecutionStateType` appends
  `alignBarrier: Dict<String, AlignBarrierEntry>`, `pinnedOutputs: Dict<String,
  PinnedOutput>`, and `alignStalls: Integer` to support strictly forward-only
  reactive dataflow with a coordinated monotonic alignment barrier. On open,
  `dataflow-align-barrier` rewrites stored runs from the form
  `dataflow-force-tasks` wrote (`DataflowStateWithForceTasksType`) into the new
  form with empty maps and zero stalls; local repositories also persist a
  workspace's durable wake counter in `workspaces/<ws>/execution-wake.beast2`
  (`IntegerType`). `ExecutionStateSummaryType` (derived, never stored in that
  type's form) appends `filter: Option<String>`. `POST /dataflow` now returns
  `DataflowStartResultType` (`started { runId }` | `handed { runId, since }`)
  instead of `NullType` (`ResponseType(NullType)`); servers and clients upgrade together.
- **Composite records core: `$composite_record` state envelope, `RecordObjectType.sources`,
  `TaskInputType.source`, `FunctionInputType.source`, `TaskSplitType.cut_case`,
  and `RecordSignatureType.sources` (#1465)** — new stored kind (gated by
  repository upgrade step `composite-records-gate`), package-borne, and API wire.
  - **Stored state (new tagged kind):** Composite records always store a
    `$composite_record` envelope (`CompositeRecordStateType`: `{ kind, primary,
    sources, indexes }`, with `indexes` values `{ index, sources, merged }`) so
    per-source primary and index manifests remain independent across commits.
    Because `RecordObjectType` (untagged) also gains `sources: Dict<String,
    RecordSourceObject>`, Upgrade #10 (`composite-records-gate`) is recorded in
    the repository record so earlier e3 releases refuse to open or GC the
    repository rather than sweeping `$composite_record` or widened record
    objects. Deployments must drain older API/GC/worker instances before
    applying `composite-records-gate`.
  - **Package-borne:** `RecordObjectType` gains `sources`; `TaskInputType` and
    `FunctionInputType` gain `source: Option<String>`; `TaskSplitType` gains
    `cut_case: { by: Array<String>, case: String }` (while `TaskPartitionType`
    and `InputReadType` remain wire-unchanged so no function-call upgrade step
    is needed). Packages are re-exported with the current SDK.
  - **API wire:** `RecordSignatureType` gains `sources: Array<RecordSourceSignature>`;
    servers and clients upgrade together.
- **e3-types' `DataflowGraphTaskType` gains `load` (`Option<DataflowLoad>`) and
  `DataflowExecutionStateType` gains `loadFeeds` (#1465)** — stored state
  (upgraded in place by repository upgrade step `dataflow-graph-loads`) and API
  wire (`GET /dataflow/graph`). `DataflowGraphTaskType` appends
  `load: Option<DataflowLoadType>` (`{ record: String, source: String }`) so
  synthetic fed-source load nodes are first-class graph nodes, and
  `DataflowExecutionStateType` appends
  `loadFeeds: Dict<String, Dict<String, String>>` to track effective per-source
  feed version vectors across the run (including content-identical no-op loads).
  On open, `dataflow-graph-loads` rewrites stored runs from
  `dataflow-align-barrier`'s frozen form (`DataflowStateWithAlignBarrierType`)
  into the new form — upgrading both inline `graph` and separately stored
  `graphHash` objects (writing each upgraded graph object before replacing the
  run state, and clearing swept `graphHash` references on non-running historical
  runs).
- **e3-ui composite record bindings, builder row locks, and source metadata
  (#1465)** — package-borne. `RecordBindingType` gains `sources:
  Array<RecordBindingSourceType>` (`{ name, external }`), and
  `RecordBindHandleType` carries a `sources` type marker when bound to a
  composite record. Across the planning builders (`Plan`, `Calendar`, `Roster`,
  `Allocation`, `Sheet`, `Record`, `Flowchart`, `Schematic`), `locked` widens
  from `Boolean` (or absent) to `Option<String>` (carrying the lock reason, such
  as an external composite source name, and failing closed when the author's
  `locked` predicate throws), and editing descriptors (`ScheduleKindType`,
  `PlanEventKindType`, `PlanLinkKindType`, `SheetEditingType`,
  `FlowchartKindType`, `SchematicKindType`, `RosterTargetsKindType`) gain
  `externalSources: Array<String>` and `solutionSource: Option<String>` so the
  browser runtime enforces external-source read-only boundaries and auto-wraps
  newly inserted keys under the solution source. A UI value encoded under either
  type does not decode under the other: packages are re-exported, and the
  dataflow computes each UI task's output again under the new type. A UI task's
  output is not stored state, so no repository upgrade step ships with it.
- **Composite record manual loads: `RecordSourceSignatureType.deliveryType`,
  `RecordLoadJobType`, and HTTP load queue routes (#1465)** — API wire and new
  stored record kind (protected by `composite-records-gate`).
  `RecordSourceSignatureType` appends `deliveryType: Option<EastType>` after
  `feed` so clients (`e3 load`, `e3-ui`, `@elaraai/e3-api-client`) discover each
  external source's delivery schema from `GET /records/:record` without
  inspecting package IR; servers and clients upgrade together. Manual load jobs
  are stored as `RecordLoadJobType` (`e3-types/src/record-load.ts`, state
  `RecordLoadStateType`: `queued`, `running`, `committed`, `noop`, `failed`,
  `invalid`, `conflict`, `cancelled`, `lost`) in `StorageBackend.loads`
  (`workspaces/<ws>/loads/<id>.beast2` locally; IndexedDB `load` records in
  `e3-web`), pinned from GC by `RepoStore.gcScanLoadRoots`. Manual upload and
  queue HTTP endpoints under
  `/api/repos/:repo/workspaces/:ws/records/:rec/...` speak BEAST2
  (`BEAST2_CONTENT_TYPE`) over `TransferUploadRequestType`,
  `ObjectUploadInitResponseType`, `TransferPartResponseType`,
  `ObjectUploadDoneResponseType`, `RecordLoadRequestType`,
  `RecordLoadAnswerType`, `RecordLoadJobType`, and `RecordLoadPageType`. No
  earlier release wrote `RecordLoadJobType`, so no repository upgrade step ships
  with it.
- **e3-ui `SheetActionKindType` gains `scope: SheetActionGateScopeType` (#1946)** —
  package-borne. `SheetActionKindType` (`libs/east-ui/packages/e3-ui/src/sheet/types.ts`)
  adds `scope: SheetActionGateScopeType` (`draft` | `entry` | `siblings`) so the
  browser renderer knows what an action column's gate reads: `draft` (no
  `blocked` rule — checks only whether the row's own draft is complete, so
  untouched stored rows with complete required cells resolve `open` in O(1)),
  `entry` (`blocked` on a plain grouped sheet — reads only the row's own group
  and lines, cached per entry and revision with entry-local batches), or
  `siblings` (`blocked` on a flat or loose-row sheet — reads sibling entries in
  the contiguous run). A UI value encoded under either type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. A UI task's output is not stored
  state, so no repository upgrade step ships with it.
- **e3 gains loops: `TaskBodyType` gains `collect` and `loop`, and a loop's
  execution keeps its steps as `$step`, `$steps` and `$items` objects
  (#1949)** — package-borne, and three new stored kinds.
  - **Package-borne.** `TaskBodyType` gains `loop`, the body of an `e3.for` or
    an `e3.while` (`LoopBodyType`: which of the task's inputs is the first
    state, which the collection it runs over or its bound, its condition, the
    tasks of its step, each with where every input comes from
    (`LoopSourceType`), and which of them leaves the next state and the
    step's part of the collected output), and `collect`, the body of the task
    that collects a loop's steps (`CollectBodyType`: the loop's task object
    and the output's type). A variant's cases are in name order, so `collect`
    sorts first and `command` and `east` each move down one. A task object's
    header names its whole type, so every task object gets new bytes, a task
    with neither body among them: one an earlier SDK exported does not decode
    under the new `TaskObjectType`, and `decodeTaskObject` refuses it, naming
    the fix — re-export the package with the current SDK — and every task of
    a re-exported package runs once more, its execution keyed by its task
    object. gc walks a task object by its body: a loop's names its
    condition's and its step tasks' objects, and a collect's its loop's. A
    loop's step tasks are task objects as any other, written with no paths.
  - **Stored state, new.** A step of a loop is a unit of the loop's task,
    whose `success` names a `$step` object (`LoopStepType`, e3-types
    `loop.ts`): the state the step left, its part of the collected output and
    the executions it ran. A loop's execution lists its steps as a chain of
    `$steps` objects (`LoopStepsType`): the loop's task, its inputs hash, the
    index of the first step listed, each step's inputs hash, the executions
    the step in flight has started, the index object it reads, the list of
    the loop's items, and the object before it. The items a loop runs over,
    each an object of its own, are listed as a chain of `$items` objects
    (`LoopItemsType`): the items, and the object before it. The execution's
    plan pointer names the chain's last `$steps` while the loop runs, which
    names the items; its `success` names the steps alone in `plan` once it
    has ended. Each carries a `kind` tag gc dispatches on, and lands with its
    GC test; the history's prune keeps the executions each names. No earlier
    release wrote any of the three, so no repository upgrade step ships; a
    change to one from here on ships one. `ExecutionStatusType`, the plan pointer (a String) and
    `UnitPlanType` keep their forms: a step's status says `unit`, as a
    piece's does, and a loop's `plan` holds a `$steps` where a split task's
    holds a `$plan`.
  - **An earlier release on the same repository.** It refuses every task
    object this release exported, so it runs none of them. Its gc stops at a
    kept loop's `success`, whose `plan` it cannot read as a unit plan, naming
    the object, and deletes nothing. What it could take otherwise is the
    cache alone — a step's record and the outputs only it names, which a run
    computes again — so no gate step ships: a loop's state and its collected
    output are the workspace's datasets, rooted as any task's output is.
  - **The API's answers.** Neither package-borne nor stored. A task's
    details hold its body (`TaskDetailsType`'s `body`), so they change with
    it. And the dataflow poll's answer (`ApiDataflowExecutionStateType`)
    gains `loops`, after `splits`: each loop in flight, with the steps that
    have ended and the steps it may run (`LoopProgressType`), which the
    orchestrator running the run keeps in memory, as it keeps `splits`. An
    answer of either release does not decode as the other's, and a client
    refuses a server's answer of the other release, naming both types: `e3`,
    e3-ui and the server they call are of one release, as they were. A
    backend's orchestrator reports its loops in `ExecutionProgress.loops`,
    which is optional: one that reports none answers a poll that names no
    loop.
  - **In process.** e3-types' `PartitionProgress` gains the phase `step` and
    an optional `task`, a step task's name within its loop, and e3-core's
    `ExecuteOptions` and `TaskExecuteOptions` gain `loopScope` and `width`;
    none is encoded.
- **east-ui's `SnapGrid` and e3-ui's Studio pages lay out as rows and columns
  that nest, on a px grid (#1962)** — an application's record, and
  package-borne.
  - **An application's record.** A placement of `Studio.Types.Entry` — in an
    entry's draft, its live version and its templates (`Studio.Types.Cell`)
    — trades `row`, `through`, `span`, `height` and `align` for `parent`, an
    `Option<String>` after `key` (the group it sits in, by key; `none`, the
    page), and `width` and `height`, each a `SnapGrid.Types.Size` (`share`, a
    Float percent; `fixed`, Integer px on the 20 px grid; `content`, Null;
    `fill`, Null, the room left): it is `{ key, parent, width, height, title,
    content }`. What a placement
    holds (`Studio.Types.Content`) gains `group`, a `SnapGrid.Types.Direction`
    (`across | down`), which sorts after `component`, so `text` and `visual`
    each move down one: a group is a placement that lays out the placements
    whose `parent` names it, in the page's order. A pages record an earlier
    release wrote is carried by that record's own migration: the release ships
    the step, `Studio.migrations.entryLayout` — listed as
    `migration.rows("entry_layout", …)`, its types frozen copies (`e3-ui`'s
    `studio/migrations.ts`: `SizeV5`, `DirectionV5`, `ContentV5`, `CellV5`,
    `PageV5`, `LiveV5` and `EntryV5Impl`; a visual and a text block read from
    `chart_axes`'s copies) — which a deploy runs, laying out each entry's draft
    and its live version by `layoutCells`, where today's layout draws each
    placement: its rows and the rows a placement reaches become `down` and
    `across` groups, each placement's columns a share and its px height
    snapped to 20 px, so a page draws as it did, but for `center` alignment,
    the 960 px rule and a px height as a stretched placement's floor, which
    are not carried. A page whose draft is its live version stays published.
    The step takes an entry as `StudioEntryV4Type` and leaves it as
    `StudioEntryV5Type`, which is `Studio.Types.Entry`; the step,
    `StudioEntryV5Type` and `layoutCells` are exported from `@elaraai/e3-ui`'s
    internal entry, and the step from the `Studio` namespace. A record lists
    the steps it has not applied and no others, in order: `entry_layout` after
    `chart_axes` where it lists that step or still holds the form before it,
    and alone where it was first declared once a chart held its axes. A record
    declared at the new type without the step is refused at the deploy, the
    workspace keeping what it held; a seed written by hand writes the new
    form, or `Studio.value`, with `Studio.across` and `Studio.down` to build
    its groups.
  - **Package-borne.** east-ui's SnapGrid cell (`SnapGridCellOf`) trades
    `row`, `through`, `span`, `height` and `align` for `parent`, `width`,
    `height` (`SnapGridSizeType`) and `direction` (an `Option` of
    `SnapGridDirectionType`, `some` for a group), gains `minWidth`, and holds
    its `content` as an `Option`, `none` for a group; `SnapGridAlignType` is
    gone. The editing session's fields (`SnapGridEditFieldsType`) are `key`,
    `parent`, `width` and `height`; a drop's place (`SnapGridPlaceType`) holds
    `parent`, `direction`, `edge`, `width` and `height` where it held `row`;
    the session gains `group` (`SnapGridGroupPlaceType`), the author's builder
    of a group's entry; and a host's request (`SnapGridRequestType`) changes a
    tile's or a group's `width`, `height`, `widthAs`, `heightAs`, `direction`
    or `equal` where it changed `span`, `row`, `height`, `align` and `rows`.
    In e3-ui, `Studio.Types.Change` loses `height`, `aligned` and `reached`;
    the inspector's layout (`InspectorLayoutType`) is `{ width, height,
    direction, children, within }` where it held a placement's columns, rows
    and reach; what the inspector shows (`InspectorContentType`) gains
    `group`; and the inspector's payload gains `onSelect`. They travel in
    east-ui's `SnapGrid` arm and in Studio's `StudioBuilder`, `StudioLibrary`
    and `StudioPage` extensions' payloads, which carry the pages record's
    entry, so a UI value encoded under either type does not decode under the
    other: packages are re-exported, and the dataflow computes each UI task's
    output again under the new type. Because `historyKeyOf` hashes the
    entry's type, a Studio draft a browser kept under the earlier cell is not
    restored after the upgrade.
- **e3-ui's `StudioComponentType` gains `minHeight` (#1967)** —
  package-borne. A Studio component gains `minHeight`, an `Option<Integer>`
  after `frame`: a placement of it given a height is laid out no lower than
  the least height it declares, in px, rounded up to the 20 px grid, and no
  lower than 160 px where it declares none. A placement sized by its content
  is laid out as it was. It travels in Studio's `StudioBuilder`,
  `StudioLibrary` and `StudioPage` extensions' payloads, each of which lists
  the solution's components, so a UI value encoded under either type does not
  decode under the other: packages are re-exported, and the dataflow computes
  each UI task's output again under the new type. A placement holds its
  component's key alone (`Studio.Types.Content`'s `component`, a String), so
  no pages record holds a component, and a UI task's output is not stored
  state: no `Studio.migrations` step and no repository upgrade step ship with
  it.
- **e3-ui's `SheetColumnKindType` and `SheetVariantSubcellType` gain
  `calculated`** — package-borne. Both `SheetColumnKindType` and
  `SheetVariantSubcellType` gain the `calculated` arm carrying
  `SheetCalculatedKindType` (for `Sheet.column.calculated` and
  `Record.column.calculated`, standalone or as a `column.variant` case value
  subcell). Because `calculated` sorts after `boolean` / `button` and before
  `custom` / `cycle` / `date`, later variant tags in those two closed wire
  unions shift by one; `SheetCellType` and `SheetVariantValueType` are
  unchanged (calculated cells store their target output value in its normal
  cell arm). A UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so
  no repository upgrade step ships with it.
- **e3's `RecordNestedTotalsType` gains `byKey` for keyed-dict summary totals (#1983)** —
  package-borne. `RecordNestedTotalsType` gains `byKey`, an
  `Option<Dict<String, RecordNestedKeyTotalsType>>` after `values`, holding
  per-key `{ count, positive, sum, min, max, last, atLast }` aggregates for
  `index.nestedSeries.values()` collections of `Dict<DateTime, Dict<String, Float | Integer>>`
  at each declared summary period (`none` for scalar and item collections).
  Because `RecordNestedTotalsType` is carried inside a nested series index's
  `NestedEntryType`, each nested series index changes type and is rebuilt on
  deploy when the package is re-exported; indexes are derived from their
  records, so no repository upgrade step ships with it.
- **e3-ui's `<Plan>` gains `Plan.barCells` (with past-cap `bars` shading), `Plan.axis` `bounds`, and `Plan.axis.period` (#1983, #1985)** —
  package-borne. `PlanHeatCellsType` gains its `bars` arm (sorting first before
  `heat`, `segments` and `weight`), `PlanNestedUseType.shade` gains its `bars`
  arm, `PlanNestedShadingType` holds `PlanNestedShadeType` (adding `bars: Option<Dict<String, Float>>`
  beside `at` and `value`), `PlanTimeAxisType` groups its navigation mode into
  `mode: PlanTimeModeType` (`resolution | period`) and gains `bounds: Option<PlanTimeBoundsType>`
  after `format`, and `PlanNumberAxisType` gains `bounds: Option<PlanNumberBoundsType>`
  after `format`. Each travels in the `Plan` extension's payload, so a UI value
  encoded under either type does not decode under the other: packages are
  re-exported, and the dataflow computes each UI task's output again under the
  new type. A UI task's output is not stored state, so no repository upgrade
  step ships with it.
- **The runner protocol's unit gains a `patch` work, and its result a
  `conflict` outcome (#1990)** — neither package-borne nor stored. A unit
  file and its result (`UnitType`, `UnitResultType`, east's
  `runner_protocol.ts`) are written and read within one launch, by an e3-core
  and the runner it started, and nothing keeps either. A reader takes a blob
  whose variant holds the first cases of the type it asks for, and refuses any
  other; `patch` sorts between `merge` and `run`, and `conflict` before
  `failed`. So a runner of an earlier release refuses every unit file this
  release writes, whatever its work, exiting 2 with no result, and an e3-core
  of an earlier release refuses this release's result. Any case added to the
  work or to the outcome does the same, as does any field added to the unit:
  the protocol is tied to one release, and e3 starts the runners its own
  release installs. The one exception is a task or a call on its project's own
  runner of a release after 1.0.147 (*Frozen wires*, above). east-node, east-c
  and east-py take the cases in one
  change, held to one corpus (`libs/east/test/runner_corpus.spec.ts`), and
  the checked-in unit fixtures of east-c's and east-py's CLI tests are
  generated again, a case's place having moved. A patch reads stored
  collections and writes them as the Writer does, under the manifests and
  segments already stored: no stored form changes, so no repository upgrade
  step ships.
- **e3-ui's `SheetCalculatedKindType` gains `overrideSpec`** — package-borne.
  `SheetCalculatedKindType` gains `overrideSpec: Option<FieldSpecType>` after
  `items`, carrying the optional `FieldForm` spec for a manual override input of
  type `Option<V>` rendered inside the calculated cell's output card (`none`
  when `override` is not configured). Because `SheetCalculatedKindType` travels
  in `SheetColumnKindType.calculated` and `SheetVariantSubcellType.calculated`
  inside UI task payloads, a UI value encoded under either type does not decode
  under the other: packages are re-exported, and the dataflow computes each UI
  task's output again under the new type. A UI task's output is not stored
  state, so no repository upgrade step ships with it.
- **east-ui's `UIComponentType` loses its `Dialog` and `CommandPalette`
  arms** — package-borne. East has no dialog, no command palette and no
  modal: a confirmation, a form and a picker are each a `Popover` anchored to
  the control that opened it, so nothing replaces either by name. The two
  arms go, with their factories and tags (`Dialog`, `CommandPalette`), their
  types (`DialogStyleType`, `CommandPaletteType`, `CommandPaletteStyleType`,
  `CommandType`) and the UI platform function `dialog_open`, which
  `Dialog.open` called; east-ui-components loses their renderers and
  `DialogOpenImpl`, so `OverlayImpl` holds the drawer's alone. `Drawer` and
  `drawer_open` stay. A variant's cases are in name order, so every case from
  `Configurator` to `DeckRows` moves down one and every case from
  `Disclosure` on moves down two, and a UI value encoded under either type
  does not decode under the other: packages are re-exported, and the dataflow
  computes each UI task's output again under the new type. Re-exporting does
  not carry a page that wrote `<Dialog>`, `Dialog.open` or
  `<CommandPalette>`: it does not compile until each is written as a
  `Popover`. Until a package is re-exported, a reader that decodes its UI
  outputs against the type the package declares, as `UITaskPreview` does,
  still reads them; one holding a `Dialog` or a `CommandPalette` draws
  nothing in its place, the renderer having no arm for it, and one whose
  handler calls `Dialog.open` fails, the `dialog_open` platform function it
  calls being gone. A UI task's output is not stored state, so no repository
  upgrade step ships with it.
- **A composite record's ref names a record feed's delivery by the record's
  rows, and marks no `source.load` to be given a delivery again (#2053)** —
  stored state, and no type changes. A composite record's ref holds, in its
  version vector, what each fed source was last given (`$load.<source>`) and
  the sources whose last delivery the next run gives them again (`$pending`).
  Where the feed is a record that has had an index, `$load.<source>` named the
  record's state, another object once the record gains an index though its rows
  are the same; it names the rows, the state's `primary`. And a deploy marked
  every load whose object changed in `$pending`, a `source.load` among them,
  which may add each delivery to the rows it holds and so counted the last one
  twice; only a `source.loadDiff` is marked. The release ships the repository
  upgrade step `composite-load-deliveries` (e3-core
  `upgrades/composite-load-deliveries.ts`): each `$load.<source>` that names a
  record's state is written as that state's rows, and each `source.load` that
  holds a delivery is taken out of `$pending`, whether its source is one read
  from the workspace's deployed package. Without it the first run of this
  release would find a delivery it had not given, and give it. A unit of the
  step is a workspace, 16 at a time, and only a ref a slot of which changes is
  written. A slot whose object gc has taken is left as it is, and so is the
  mark of a workspace whose package this release does not read, which is
  deployed again before it runs. An earlier release refuses a repository that
  has had the step, naming this release.
- **A kept manual load holds its place among its workspace's (#2057)** — stored
  state, and API wire. `RecordLoadJobType` (e3-types `record-load.ts`), what
  `StorageBackend.loads` keeps and `GET …/records/:rec/loads/:id` answers, gains
  `place` (Integer) after `id`: the order loads were sent in, which the store
  gives each as it takes it. A source's loads run in that order, and a
  workspace's are listed by it. They ran in the order of their ids, whose times
  are the clocks of the callers that made them. The release ships the repository
  upgrade step `record-load-places` (e3-core `upgrades/record-load-places.ts`):
  each load an earlier release kept is given its position among its workspace's
  in the order of their ids, the order that release ran them in, whatever its
  state and though its retention has ended. A unit of the step is a load, 16 at
  a time, by `<workspace>/<id>`. A page of loads (`RecordLoadPageType`) keeps
  its type: its `next` is the place the next page goes on from, printed, where
  it was a load's id, and a request that gives a load's id as `before` is
  refused as a bad request. Servers and clients upgrade together. An earlier
  release refuses a repository that has had the step, naming this release.
- **e3-ui's `Record.bind` tags a composite record's load sources (#2079)** —
  package-borne, and no type changes. A binding that gives tags calls a new UI
  platform function, `record_bind_tagged`: `record_bind`'s two arguments, then
  the tags (`RecordSourceTagsType`), a `label` or an `icon` by source. One that
  gives none calls `record_bind` as it did. The tags are no third argument of
  `record_bind`, for a program is held to the arguments its platform functions
  take, so every UI exported before them would be refused. A UI exported by an
  earlier SDK binds as it was, each load source drawn by its own name, and is
  exported again only to give tags; one that gives them needs this release's
  renderer. A tag is in no builder's payload and in nothing stored, so no
  repository upgrade step ships with it.
- **The runner protocol's unit takes several steps, its patch reads a delta, and
  its output is one part (#2099)** — neither package-borne nor stored. A unit
  file and its result (`UnitType`, `UnitResultType`, east's
  `runner_protocol.ts`) are written and read within one launch, as they were
  when they took the patch (#1990, above).
  - `UnitWorkType` gains `steps`, an Array of `UnitStepType` (the four works a
    unit could be, each a step), done in order in one process: a record's write
    is one unit, its program and then the patch that applies what it emitted.
  - A patch job's `ops`, which was a path, is a `UnitPatchOpsType`: `file`, that
    path, or `delta`, the arm of a delta the job applies, whose changes it takes
    and whether it adds them up.
  - A set's and a dict's output is always the one manifest directory
    `<dir>/0.beast2`, where it was a directory for each run the runner closed,
    which the host merged with a unit of its own.
  - `UnitOutputType` gains `changes`, a directory and a merge as a `dict` has
    (#2142): entries that are no table's rows, but changes to one, or what a
    later step of the unit makes one of. They are sorted, folded and written as
    a `dict`'s are, and are of any length, where a row is at most 64 MiB. It
    sorts after `array`.
  - `UnitOutcomeType` gains `refused`, a delta that says why its write is not
    made, which sorts last; and `UnitResultType` trades `timings` for `steps`:
    for each step begun its timings and the patch jobs that had nothing to
    apply.

  A runner of either release refuses the other's unit file, exiting 2 with no
  result, and an e3-core the other's result: the protocol is tied to one
  release, and e3 starts the runners its own release installs. The one exception
  begins with this release: a task or a call on its project's own runner of a
  release after 1.0.147 (*Frozen wires*, above). east-node,
  east-c and east-py take it in one change, held to one corpus
  (`libs/east/test/runner_corpus.spec.ts`), and the checked-in unit fixtures of
  east-c's and east-py's CLI tests are generated again. What a unit writes into
  a repository is what the Writer writes, so no stored form changes and no
  repository upgrade step ships.
- **A program names the functions that run before it, and a record's edits and
  loads have one (#2100)** — package-borne: a field added to three objects, each
  empty in an object an earlier SDK wrote, gated by the repository upgrade step
  `two-pass-programs-gate`.
  - A task object's `east` body and a mutation object gain `before`, and a
    load's `primaryIr` and `deltaIr` gain `primaryBefore` and `deltaBefore`
    beside them, each a `BeforeType` (e3-types `task.ts`): the functions one
    unit runs in order before the program, each with the merge that makes one of
    a key it emits again. Each after the first, and the program, is given what
    the one before it emitted, sorted, and then the task's inputs. Empty, the
    program runs alone, as every program did.
  - The SDK writes one for a `mutation.edit`, for both of a `source.load`'s
    programs and for a `source.loadDiff`'s `deltaIr`, and none for every other.
    Each program emits the delta, or the rows, it emitted, at its type, though a
    delta may leave out a total it moves by nothing, or hold one it left out
    before. So a package re-exported changes each such mutation's object and each
    fed source's: a deploy of it keeps every record's state and history, with a
    `$deploy` commit. No source is given its last delivery again, since a load
    is told by its body, its pieces and its runner, which are as they were; and
    an index's object does not change, so no index is rebuilt.
  - A package an earlier SDK exported runs as it did, by the programs and the
    task objects it was exported with, and every execution its tasks made is
    found again. A task object this SDK exports, or this e3 makes, holds the
    field, so its hash is another: the first deploy of a package exported again
    runs each of its tasks once more. A manual load or a migration an earlier
    release stopped part way through starts over, and a load's list of its
    earlier runs starts with the first one this release makes.
  - gc keeps the functions and their merges. An earlier release's would pass over
    the field and sweep what it names, so a repository this release has opened is
    refused by every earlier one, naming this release, and a host of several
    instances drains the older ones first, as for `composite-records-gate`. No
    repository an earlier release wrote names one, so the step rewrites nothing.
- **A runner container's event for a record's write names each index's object
  (#2100)** — neither package-borne nor stored: JSON between a launcher and the
  container it starts (e3-rack's `runner-event.ts`), whose `targets` for a plain
  record gain `indexes`, the hash of each index's object beside the manifests,
  since the launch itself applies what the program emitted and needs to know how
  each index changes. A container of an earlier release passes over the field;
  one of this release refuses an event without it, naming it. A local hub leases
  no write of a record, so nothing between e3, a hub and a rack changes.

  A launcher and its containers are of one release, and a host takes the event
  from `@elaraai/e3-rack/launch`. While a host moves to this release, what fails
  from the time it updates one of the two until the other follows, by every
  change the release makes (#2101 and #2141, below, among them):

  | Updated first | What fails | What goes on |
  |---|---|---|
  | the containers | a write of a plain record that holds a `Dict` or a `Set`: its event names no index, and is refused. Only a patch by key to one that has no index goes on, since the older launcher applies that itself. A load made by its changes. A write of a composite record with an index, where a container may read the listed objects alone: the older launcher does not list the index's | everything else |
  | the launcher | whatever e3 makes a task for: every write of a record, every load, every index build, a deploy's migrations, and a split function call. And every task of a package this release exported | a task of a package an earlier release exported, any other function call or one-shot call, and an intake |

  A function call over unsaved edits lays each edit as a write of its record
  does, so it fails where that write fails, and goes on where that write goes on.

  So the containers go first, and a host stops its writes for that time where it
  can. Two conditions go with it:

  - **A container leaves opening the repository to its launcher.** One of this
    release that opens a repository applies the upgrade steps, and every launcher
    of an earlier release is refused that repository from then on. Running the
    event opens none.
  - **The older launchers are drained before one of this release opens the
    repository**, as the entry above says of a host of several instances.
- **e3-ui's `Allocation` payload says request, booking and allocations, and
  carries its booking kinds and its panels (#2090, #2091)** — package-borne.
  Its arrivals, bins and parts are `requests`, bookings and `allocations`, in
  the payload, in the Schedule's allocation kind and in what a `fit`, a `check`
  and an `optimise` take and answer. It is one closed value: `kinds`, a part
  for each booking kind with its own requests, functions and nouns; `holders`,
  the resources allocations are on, with what each was last counted at; and
  `panels`, every board's, worked out where the app gives none. A booking's roles on the wire
  (`ScheduleAllocationBookingType`) hold its `end`, its `lands` and its
  `amounts` — how much is in each bin, for a kind that says so — beside
  `AllocationRoles`, which app functions build and which gains nothing. A kind's
  part holds the requests the app says are `booked`, and its `fit` is an option:
  a kind with an amount in each bin asks none. A UI
  task carries the type in its IR and in what it outputs, so packages are
  re-exported with the renamed props — each old name is refused at build by its
  new one — and the dataflow computes each UI task's output again. The app's own
  records keep their types and their rows, so no repository upgrade step ships
  with it.
- **A task and a function say when their author named no runner (#2101)** —
  package-borne, stored state, and the task and function routes' answers. A
  task object's and a function object's `runner` is a `ProgramRunnerType`
  (e3-types `runner.ts`): the cases of `RunnerType` and `default`, that the
  author named none, where the SDK wrote `east_node` with east-node-std for
  them. Each e3 runs `default` on a runtime of its own, with that runtime's
  standard library and the inputs opened lazily (`TaskRunner.defaultRunner`):
  east-c on a machine, in a container and on a rack, east-web in a browser.
  - A package an earlier SDK exported runs as it did: its objects lack a case
    alone, so they read, and each of its tasks and functions runs on the runner
    it names. Exported again, a task that named no runner runs on the e3's own
    default, and every task runs once more, its object being another, as `before`
    (above) already has it in the same release.
  - `RunnerType` does not change, so no mutation, index or load object does. A
    record's programs name east-c, as they did (#1573, above), and a migration
    whose author named no runner names it too, where it named east-node; one a
    workspace has applied is not run again.
  - No request holds `default`: a one-shot's, a split call's and a call's own
    runner are a `RunnerType`, as they were.
  - A task's details (`TaskDetailsType`) and a function's signature
    (`FunctionSignatureType`) hold the runner as it is stored, and gain
    `runtime`, after `runner`: the name of what runs it on the server that
    answers. An answer of either release does not decode as the other's, so `e3`,
    e3-ui and the server they call are of one release, as they were.
  - An earlier release's gc knows a task object by its type, and would take one
    of these for a leaf. `two-pass-programs-gate` (above), released with it,
    has every earlier release refuse the repository, so no step ships for the
    objects.
  - The record a store keeps of a call (`FunctionCallJobType`) holds the runner
    the call runs on: the function's own, which is now `default` where its author
    named none, or one the call named. What runs the call resolves `default`, as
    it does a task's. The record's `runner` is a `ProgramRunnerType` for it, and
    the release ships the repository upgrade step `function-call-default-runner`
    (e3-core `upgrades/function-call-default-runner.ts`), after
    `two-pass-programs-gate`: every call an earlier release kept is rewritten in
    the new form on the runner it names, whatever its state. It reads the form
    `function-call-index-inputs` writes, as that step froze it. A unit of the
    step is a call, keyed `<workspace>/<id>`, 16 at a time. A call whose lifetime
    has ended is carried too, and forgotten at its next read, as it would have
    been; a call already in the new form is left as it is, and so is one in
    neither form. No answer of the API holds a call's runner.
- **A runner that cannot run a program fails it (#2101)** — neither
  package-borne nor stored, and no type changes. A record's program runs on the
  runner it names, and an e3 that cannot run that one says why, where it ran the
  program on east-node (#1573, above). The answer of a container's intake, JSON
  between a launcher and the container it starts (e3-rack's `runner-event.ts`),
  loses `fallback`, which said that it had; a launcher of either release reads
  the other's answer.
- **A task's output can be its first input changed, or changes to a collection:
  `TaskOutputKindType` gains `patch` (#2141) and `changes` (#2142)** —
  package-borne, and a task's details; the runner protocol's exit codes, and JSON
  between a launcher and the container it starts.
  - `TaskOutputKindType` gains `patch`, whose program emits operations by key: the
    output is the task's first input, a Set or a Dict, as they leave it. Its
    `fold` is the merge its emitted changes are folded into a value with, where
    they are not operations. e3 makes these tasks itself, for what a load and a
    Save's rebase change of a stored collection, and the SDK exports none.
  - It gains `changes`, whose program emits changes to a collection's rows, by
    key, which its `merge` folds: they are kept as a `dict`'s entries are, and
    are of any length, where a row is at most 64 MiB. e3 makes these tasks
    itself too, where it wrote `dict`: a mutation's program, the program that
    works out a load's changes, and the program that hands on a stored delta, in
    a launch that applies it, where the launch that made the delta did not. The
    SDK exports none.
  - A task object an earlier SDK exported lacks a case alone, so it reads, and
    runs as it did. An earlier release's gc would take a task object of this one
    for a leaf, and `two-pass-programs-gate` (above), released with it, has every
    earlier release refuse the repository, so no step ships.
  - What applies a load's changes was a mutation's launch over one collection,
    named by no object, and is an execution of such a task. A load an earlier
    release stopped part way through makes them again.
  - A task's details (`TaskDetailsType`) hold its output's kind. An answer of
    either release does not decode as the other's, so `e3`, e3-ui and the server
    they call are of one release, as they were.
  - A runner exits 4 where a unit's changes are refused by what they are applied
    to (`UNIT_REFUSED_EXIT_CODE`, east's `runner_protocol.ts`), where it exited 1,
    as for a program that failed. The unit's result says the same as it did.
    east-node, east-c and east-py take it in one change. A host that stops an
    execution, or loses its runner, records no such code for it.
  - A runner container's event (e3-rack's `runner-event.ts`) loses the
    `collection` arm of its `targets`, and its answer the arm beside it: the
    container applies what such a task emits by the task's own kind. A container
    of this release refuses an event that names it. No local hub leased one, so
    nothing between e3, a hub and a rack changes.
- **A `source.loadDiff` names no program that says what it changes (#2145)** —
  package-borne, and no type changes. The SDK writes its load's `deltaIr` empty,
  and `deltaBefore` with none, where it wrote a program for loads of few rows
  (#2100, above): e3 compares the rows a load wrote with the rows the source held.
  - A package an earlier SDK exported names the program still. It is kept, as
    everything a package names is, and not run: its loads are made as those of a
    package exported again are.
  - No `source.loadDiff` commit names a delta (`RecordCommitType`'s `delta`), as
    none of a load of many rows did. The commits a record has keep theirs.
  - A load is told by its body, its pieces and its runner, which are as they
    were, so no source is given its last delivery again.
- **A record's ref names the last request of each program that gives its name
  (#2143)** — stored state, and no type changes. Beside `$idem.log` (#1599,
  above), a record's version vector, a `Dict<String, String>`, gains a reserved
  entry for each sender, `$sender.<name>`: the commit its last request landed as
  and that request's key, as East prints `Struct { commit: String, key: String }`
  (e3-core's `records.ts`, `SENDER_SLOT`). The write that lands a request of the
  sender writes its entry, and every other carries it, a deploy that keeps or
  migrates the record among them; one that begins the record anew leaves it out.
  A ref an earlier release wrote holds no such entry and reads as one that took
  no request of any sender, so no repository upgrade step ships. An earlier
  release carries the entry as it carries any reserved entry it does not know,
  and does not write it: a request sent through it lands by its key alone, and
  the entry names the sender's last before it. A sender's name is held to what
  every stored name is (e3-types' `names.ts`, the kind `sender`). The API's types
  do not change: no route takes a sender. A backend implements nothing for it,
  since a ref store keeps a ref's version vector whole.
- **A unit is written cut to what it holds, and a result is read in an earlier
  form (#2162)** — neither package-borne nor stored, and no type changes. A
  unit's file named every kind of work and output its e3 knew, so a runner that
  lacked one refused each unit, whatever it held. `encodeUnit` (east's
  `runner_protocol.ts`) names none that sorts after what the unit holds, and
  `Never` for those before it, which every reader takes, but for `steps`: that
  list names every kind of step, and only records write one. And e3-core reads a
  result by `readStored`, as it reads a package's objects. So from this release
  a task or a call goes on where its project's own runner is of an earlier one,
  under the rule in *Frozen wires*, above. The checked-in unit fixtures of
  east-c's and east-py's CLI tests are generated again. A runner of 1.0.147 or
  earlier lacks `changes`, which sorts second, and is told so for all but an
  array's unit; an array's it runs, and its result, which has other fields, does
  not read. e3 says below its words what to do.
- **Two builtins that only east-c and east-py had are gone: `ArraySortDefault`
  and `StringPrintError` (#2177)** — package-borne, and no type changes. Python's
  old `sorted()` with no key wrote the first, and writes the `ArraySort` that
  `sort()` writes; no builder wrote the second. A program that calls either
  deploys, and every runner refuses it as it starts, though the call may stand
  where the program never comes, or under a `catch`: `This runner has no builtin
  'ArraySortDefault': export the package again with the release that runs it`.
  Exported again, it runs. No repository upgrade step ships.
- **e3-ui's kinds say which of a row's fields are one value (#2185)** —
  package-borne. The fields that the Flowchart's and the Schematic's kinds and
  the Plan's link kinds share (`KindSideFields`) gain `together`
  (`Array<Array<String>>`), after `fields`: a list for each value that several
  fields hold, such as a state's lane and order, or a link's two ends. An
  event's roles (`ScheduleRolesType`) hold `parts` as an `Array<String>`, the
  fields that change with its quantity, where it was an `Option<String>`, its
  split alone. And a Roster's duty kind (`ScheduleRosterKindType`) names in its
  `roles` the field of `position` and the one of `activity`, each an
  `Option<String>` where it was a Boolean. They travel in the `Flowchart`,
  `Schematic`, `Plan`, `Calendar`, `Roster` and `Allocation` extensions'
  payloads, so a UI value encoded under either type does not decode under the
  other: packages are re-exported, and the dataflow computes each UI task's
  output again under the new type. A UI task's output is not stored state, so no
  repository upgrade step ships with it.
- **Every builder with items carries the ways they may be coloured (#2172)** —
  package-borne: a Calendar, a Plan, a Roster, an Allocation, a Schematic, a
  Flowchart, a Sheet and a Record. Two types are new, in e3-ui's
  `color/types.ts`: `ColoringType`, one colouring as the app listed it, and
  `ItemColorsType`, what an item answers to each of its kind's colourings. Each
  builder's payload gains `initialColor: Option<String>` and `colorReadOnly:
  Boolean`. `ScheduleKindType` and
  `PlanEventKindType` gain `colorings`, and `ScheduleItemType`,
  `PlanEventItemType`, `PlanRunType`, `PlanBucketEventType`, `PlanChipType`,
  `PlanEventMarkType`, `ScheduleRosterEntryType` and
  `ScheduleAllocationBookingEntryType` gain `colors`. A Roster's and a booking
  kind's `read` answers a row's roles and its colours together
  (`ScheduleRosterReadType`, `ScheduleAllocationBookingReadType`), and a part of
  an Allocation's board gains `requestColorings` and `requestColors`, by the
  request's key. `SchematicItemKindType` and the Flowchart's state kind gain
  `colorings`, and `SchematicItemType` and `FlowchartStateRolesType` gain
  `colors`. `SheetRootType`, which a Record carries too, gains `colorings` and
  `colorsOf`, which answers a row's `SheetRowColorsType`, and `SheetGroupType`
  gains `colorings`. The record slice's handle (`RecordSliceBindType`) gains `ends`
  and `firstValues`, each a UI platform function of its own, so every page with a
  record slice changes type, one with no colouring too. A UI value encoded under
  either type does not decode under the other: packages are re-exported, and the
  dataflow computes each UI task's output again. A UI task's output is not
  stored state and no record changes type, so no repository upgrade step ships
  with it.

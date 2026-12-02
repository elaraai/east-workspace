# Libraries in place — the page library and the query library, view and edit

east-workspace#1890. The visual specs are `Studio Library In Place Spec.html`
and `Query Library In Place Spec.html`, drawn 1:1 with the production styles.
This is what was built from them, what was decided, and where the code departs
from the drawings.

## 1 · What it is

A library shows what a card opens in its own frame. One frame takes turns: the
cards; a page, or a saved query's result, to read; and the builder over it.
One 44px toolbar row holds what the current one needs, and Back to library is
always its first item.

| | Studio | Query |
|---|---|---|
| A card's press | Open: the page's published version | Open: the saved query run once, its result |
| Never published / never saved | its press is Edit | Edit alone: no View · Edit, no More |
| View's row | Back to library · status · View · Edit · More | Back to library · View · Edit · Table · Tree · Download · More |
| Edit's row | the lead, then the builder's own items, More last | the same |
| More | Duplicate…, Save as template…, rule, Delete… | Duplicate…, rule, Delete… |
| Readers (no write given) | published pages only; no Templates, New page, status, Edit, More | no Edit or More on a saved query; New query runs and never saves |

`Studio.Page`, `Studio.Builder` and `Query.Builder` stay as they are, for a
developer to place on surfaces of their own, joined by the host through
`page` / `query` and `onOpen`. A library given no `inPlace` is that joined
form, and draws as it did.

## 2 · The API

```tsx
// Authors: browse, read and edit, all in the library's frame
<Studio.Library pages={pages} slice={{ slice }} components={components} project="Ops console"
    inPlace={{ sources, alerts, edit: { env: "Staging", audience: "Field ops · 24 users", rollout: "Immediate" } }} />

// Readers: no pages, so nothing writes
<Studio.Library slice={{ slice: published }} components={components} project="Ops console" inPlace={{ sources }} />

// Authors: browse, run and edit
<Query.Library queries={saved} datasets={{ orders, customers }} slice={{ slice }} inPlace={{ edit: { views: ["visual", "jq"] } }} />

// Readers: no queries, so nothing saves; New query runs a query of their own
<Query.Library datasets={{ orders, customers }} slice={{ slice }} inPlace={{ edit: {} }} />

// A routed host holds what the frame shows: deep links, the browser's Back, its breadcrumb
<Studio.Library … inPlace={…} shows={route.read()} onShow={go} />
```

- `pages` / `queries` — optional. The record bound to write, of which the
  payload carries the history and the patch write and no read. Omitted, a
  readers' library.
- `inPlace` — what the page, the result and the builder shown in the frame
  read. Studio: `{ sources?, alerts?, edit?: { env?, audience?, rollout? } }`;
  `edit` and `pages` are given together. Query: `{ edit?: { views?,
  resultViews? } }`; `edit` without `queries` gives readers New query.
- `shows`, `onShow` — what the frame shows, where its host holds it:
  `Studio.Types.Shows` is `library`, `page(key)` or `edit(key)`;
  `Query.Types.Shows` is `library`, `view(name)` or `edit(open)`. Omitted, the
  library holds its own, kept under its storage key for a reload. The frame
  draws no title and no breadcrumb: the host draws them from what it is told.
- `onOpen` — optional once `inPlace` is given, and still told; required
  otherwise.

## 3 · Read by key

A library pages its record through its slice and never reads it whole, and a
surface that pages a record cannot also load it whole (#1779). So what the
frame shows is read by key, through the library's `rows` source:

- the page shown, the pages its visuals' clicks open and the pages its
  project's alerts are on; the saved query shown, and the saved queries this
  viewer's recent runs are of, ten at most;
- the builder saves through the record's write alone, each write built from
  the entry it read: `Record.onApply`'s one-entry form takes the entry read by
  key (`current`), `Studio.saveAt` / `saveFiltersAt` / `publishEntry` /
  `newTemplate` / `deleteEntry`, `Query.save` over the one entry and
  `Query.delete`;
- a name another entry holds is refused by the commit, in the words the
  popover used before; a query's tags are suggested from the rail's Tag
  values; a builder's click chooser lists its project's pages through the
  source narrowed by project;
- in the frame the Studio builder's palette has no Pages tab, and the query
  builder's Library tab lists Recent alone: the entries are one Back away, and
  listing them there would read the record whole.

A readers' page library lists published pages through indexes led by `kind`
and `published`. `published` is new on a pages record's entry, a Boolean, and
an earlier record is carried by the step `entry_published`
(`docs/conventions/WIRE_MIGRATION.md`).

## 4 · Decisions

1. **A delete confirms in an anchored popover**, hung from More — never the
   drawings' Dialog. East has no dialogs (`libs/east-ui/CLAUDE.md` › Where the
   code departs from the design system). The popover's words are the
   drawings': what can't be undone, the entry named, what goes with it,
   Cancel and the named verb; the focus on Cancel as it opens.
2. **A readers' list is an index on `published`**, not unpublished cards
   drawn off: the rail's count then counts what a reader can open.
3. **The builder's Pages tab is hidden in place.**
4. **A deleted page's alerts are deleted with it**, in a commit of their own
   to the alerts record the library is given; the question counts them.
5. **Back from Edit goes to the library**, never to View: View · Edit is a
   switch, not a step.
6. **View runs once.** A saved query runs as its frame opens, and View has no
   Run: to read it again, open it again.
7. **Readers get New query**, where the library is given its builder: a query
   that runs and never saves, with no Save… and no Save in its history.
8. **A deleted query's runs leave Recent**: at once for the viewer who deleted
   it; for others, the next time their builder looks the names of its recent
   runs up.
9. **Duplicate and Delete are one commit each**, as New page and Save as
   template are: they are no drafts of an editing session, and are not undone.
   A delete removes the entry as it was read, so one that meets a newer save
   is refused and deletes nothing; the drafts the builder kept of the entry
   are discarded with it.

## 5 · Where it lands

- **e3-ui**: `studio/library.ts`, `studio/pages.ts`, `studio/migrations.ts`,
  `studio/alerts.ts`, `query/library.ts`, `query/queries.ts`,
  `bind/record.ts`.
- **east-ui-components**: a gallery card's own buttons (`LibraryCardExtras`'
  `actions`: the card a group, its action a button whose target covers it, its
  host's quieter buttons at the foot's end); a history bar with no Save
  (`saves={false}`); the `libraryFrame` recipe.
- **e3-ui-components**, shared: `shared/library-frame.tsx` (the frame, Back to
  library, View · Edit, the confirmation, the notice band),
  `shared/records/rows-by-key.ts` (the read by key).
- **e3-ui-components**, Studio: `studio/library.tsx`, `studio/page-frame.tsx`,
  `studio/page-actions.tsx`, `studio/page-status.tsx`, `studio/entries.ts`,
  and `studio/builder.tsx` split into its tag's adapter and
  `StudioBuilderView` over one entry.
- **e3-ui-components**, Query: `query/library.tsx`, `query/query-frame.tsx`,
  `query/query-actions.tsx`, and `query/builder.tsx`'s `QueryBuilderView` over
  what it holds of the saved queries.

## 6 · Tests and examples

- Examples: `studioLibraryInPlace`, `studioLibraryReaders`,
  `queryLibraryInPlace`, `queryLibraryReaders`, each over a record of its own.
- On e3, through the examples: `studio/library-in-place.test.tsx`,
  `query/library-in-place.test.tsx` — the cards, the frame, a save and a
  publish by key with no read of the record whole, the actions, a delete that
  meets a newer save, and the readers' forms.
- Against a real server: the `studio` and `query` labs of
  `packages/east-ui-e2e`.

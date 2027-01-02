# @elaraai/e3-api-server

HTTP server for e3 repositories.

## Installation

```bash
npm install @elaraai/e3-api-server
```

## Overview

REST API server exposing e3-core operations over HTTP. Uses BEAST2 binary serialization for efficient request/response encoding.

Supports two modes:
- **Single-repo mode**: Serve one repository, accessed via `/repos/default`
- **Multi-repo mode**: Serve multiple repositories from a directory, accessed via `/repos/:name`

The server opens a repository before it serves it, as the CLI does: the one
repository when it starts, and each of several at its first request. A
repository an older release wrote is upgraded in place first, and one this e3
cannot open is refused, naming why and the fix. An upgrade waits for work
running in the repository, and no request waits with it: while a run or a task
holds a repository that owes one, a request to it is answered `503` with
`Retry-After` and the JSON error `{ error: { type:
'repository_upgrade_pending', message } }`, naming the steps and the work —
except that run's cancel and poll, so the run can always be stopped. The steps
apply at the first request that finds the repository still.

## CLI Usage

```bash
# Single repository mode
e3-api-server --repo /path/to/repo
e3-api-server --repo /path/to/repo --port 8080 --cors

# Multi-repository mode (serves repos from subdirectories)
e3-api-server --repos /path/to/repos-dir

# With tokens from an identity provider (the three flags together)
e3-api-server --repo /path/to/repo --auth-key /path/to/public.pem --auth-issuer https://issuer.example --auth-audience e3

# With the development login, for local use and CI (it approves any device code)
e3-api-server --repo /path/to/repo --oidc

# Custom port and host
e3-api-server --repo /path/to/repo --port 8080 --host 0.0.0.0

# Longer split calls, and larger results
e3-api-server --repo /path/to/repo --job-timeout 1h --max-result 8M

# Keep 2 GiB of walked segments, so a wide view read again walks none of them
e3-api-server --repo /path/to/repo --kept-segments 2G
```

### CLI Options

| Option | Description |
|--------|-------------|
| `--repo <path>` | Single repository mode - serve one repo at `/repos/default` |
| `--repos <dir>` | Multi-repo mode - serve repos from subdirectories |
| `-p, --port <port>` | HTTP port (default: 3000) |
| `-H, --host <host>` | Bind address (default: localhost). Bound to `localhost`, `127.0.0.1` or `::1`, the server answers only requests whose `Host` names one of those, or an `--allowed-host` ([Authentication](#authentication)) |
| `--allowed-host <name>` | A name the server answers to as well while bound to a loopback name, such as the `Host` a proxy in front of it forwards: a host name or IP address with no port, compared with no regard to case; repeat it for each name. It has no effect on any other `--host`, which answers every `Host` |
| `--cors` | Enable CORS for cross-origin requests |
| `--auth-key <path>` | The public key, a PEM file, that the identity provider's tokens are signed with. Given with `--auth-issuer` and `--auth-audience`, never alone |
| `--auth-issuer <iss>` | The issuer (`iss`) the tokens must name |
| `--auth-audience <aud>` | The audience (`aud`) the tokens must name |
| `--oidc` | Development login: a built-in provider that approves any device code for whoever can reach the server — local use and CI only |
| `--oidc-allow-network` | Serve `--oidc` on a `--host` other than `localhost`, `127.0.0.1` or `::1`, which is otherwise refused: anyone on that network can then log in |
| `--token-expiry <duration>` | The development login's access token expiry, e.g., "5s", "15m", "1h" (default: 1h) |
| `--refresh-token-expiry <duration>` | The development login's refresh token expiry, e.g., "7d", "90d" (default: 90d) |
| `-j, --jobs <n>` | Cores: runner processes in flight at once, across every run and call the server serves and every upload it takes in (default: `E3_JOBS`, else the CPUs available) |
| `--memory <size>` | Memory those runner processes may reserve between them, as `8G` or `512M` (default: `E3_MEMORY`, else the memory available, less a reserve for e3 and the OS) |
| `--call-deadline <duration>` | How long a one-shot call, or a function called through its sync route, may run before it answers, as `90s` or `15m` (default: 120s). A call that names no timeout of its own gets 60s within it |
| `--job-timeout <duration>` | How long a split call's job, or a kept call — of a workspace's function, or a one-shot started as a call — may run, as `30m` or `2h`, which is also the longest timeout a one-shot call may ask for (default: 10m) |
| `--max-result <size>` | The largest result a one-shot, split or kept call answers, as `8M` (default: 1M). The server holds a result in memory while it answers it, so a larger limit takes more of it; a split call's larger result is read from its stored output, by its hash |
| `--max-log <size>` | The most of each of a call's stdout and stderr its answer may carry, as `1M` (default: 256K; a call that names no limit gets 64K) |
| `--kept-segments <size>` | The weight of walked segments the server keeps between requests, as `2G` (default: 64M): about the memory they take. One that holds the segments a view's reads land in walks none of them when the view is read again ([Datasets](#datasets)) |

A malformed value, or one that is not positive, is refused naming its flag,
and the server does not start.

### Authentication

The server runs with one kind of authentication, or none, and says which as
it starts, in one line:

- `Authentication: external tokens (issuer <iss>)`: `--auth-key`,
  `--auth-issuer` and `--auth-audience`, all three. Every request to
  `/api/repos` and below needs a Bearer token signed with the key whose public
  half `--auth-key` holds, naming that issuer and audience, with an expiry
  (`exp`). One or two of the three flags is refused, naming the ones missing,
  and the server does not start.
- `Authentication: development login (--oidc) — approves any device code`:
  `--oidc`, a built-in provider that `e3 auth login <url>` logs in to. It
  approves any device code for whoever can reach the server — at once with
  `E3_AUTH_AUTO_APPROVE=1`, else at a click on its `/device` page — so it is
  for local use and CI. On a `--host` other than `localhost`, `127.0.0.1` or
  `::1` the server refuses to start with it unless `--oidc-allow-network` is
  given too, which lets anyone on that network log in: a trusted development
  network only. It is refused with the `--auth-*` flags.
- `Authentication: none — anyone who can reach http://<host>:<port> has full
  access`: none of these flags.

A request refused is answered `401` with the body `Unauthorized` and a
`WWW-Authenticate` challenge — `Bearer` when it carries no token, `Bearer
error="invalid_token"` when its token is refused — naming nothing of why. A
token without an expiry is refused, and so is a refresh token, which is
exchanged at `/oauth2/token` and never accepted as a Bearer token. The upload
and download URLs (`/api/uploads`, `/api/downloads`) are capabilities, and
need no token.

Bound to a loopback name (`localhost`, the default, `127.0.0.1` or `::1`), the
server answers only requests whose `Host` header names one of those, or a name
`--allowed-host` gives (`allowedHosts`), whatever its port; any other, or
none, is answered `421 Misdirected Request`. Bound to any other address, it
checks no `Host`, and `--allowed-host` changes nothing.

The server speaks plain HTTP. Anywhere but loopback, put it behind a proxy
that terminates TLS, so tokens and data never cross the network in the clear.
A proxy in front of a server bound to loopback either sends it a loopback
`Host` (`localhost:<port>`) — nginx does by default, and Caddy with
`header_up Host {upstream_hostport}` — or forwards the name its callers use,
which the server is then given with `--allowed-host`:

```bash
e3-api-server --repos /srv/e3 --auth-key /etc/e3/public.pem --auth-issuer https://issuer.example --auth-audience e3 \
  --allowed-host e3.example.com
```

## Programmatic Usage

### Single Repository (Embedded Server)

For embedding in applications like VS Code extensions:

```typescript
import { createServer } from '@elaraai/e3-api-server';

// createServer is async
const server = await createServer({
  singleRepoPath: '/path/to/repo',
  port: 3000,
  host: 'localhost',
  cors: true,  // Enable for webview/cross-origin access
});

await server.start();
console.log(`Server listening on http://localhost:${server.port}`);
console.log('Access repository via: /repos/default');

// Graceful shutdown
await server.stop();
```

### Multi-Repository Mode

For serving multiple repositories:

```typescript
import { createServer } from '@elaraai/e3-api-server';

const server = await createServer({
  reposDir: '/path/to/repos',  // Each subdirectory is a repo
  port: 3000,
  host: 'localhost',
});

await server.start();
// Repos accessible at /repos/repo1, /repos/repo2, etc.
```

### With Authentication

Tokens from an identity provider are checked against its public key, from a
PEM file (`publicKeyPath`) or its JWKS endpoint (`jwksUrl`):

```typescript
import { createServer } from '@elaraai/e3-api-server';

const server = await createServer({
  singleRepoPath: '/path/to/repo',
  port: 3000,
  auth: {
    jwksUrl: 'https://issuer.example/.well-known/jwks.json',
    issuer: 'https://issuer.example',
    audience: 'e3',
  },
});
```

A JWKS endpoint's keys are kept for five minutes. A token naming a key they do
not hold fetches them again at most once every 30 seconds, and is refused from
the keys held meanwhile.

The built-in provider is the development login `--oidc` runs, which approves
any device code for whoever can reach the server: for local use and CI.

```typescript
import { createServer } from '@elaraai/e3-api-server';

const server = await createServer({
  singleRepoPath: '/path/to/repo',
  port: 3000,
  oidc: {
    baseUrl: 'http://localhost:3000',
    tokenExpiry: '1h',
    refreshTokenExpiry: '90d',
  },
});

await server.start();
// OIDC endpoints available at /.well-known/*, /oauth2/*, /device
```

### ServerConfig Options

```typescript
interface ServerConfig {
  // Repository mode (specify exactly one)
  singleRepoPath?: string;  // Single repo at /repos/default
  reposDir?: string;        // Multi-repo from subdirectories

  // Server options
  port?: number;            // Default: 3000
  host?: string;            // Default: 'localhost'; a loopback name answers only a loopback Host, or an allowed one
  allowedHosts?: string[];  // Names a loopback-bound server answers to as well, as --allowed-host (a proxy's Host)
  cors?: boolean;           // Enable CORS (default: false)

  // Authentication (optional): one of these, or none
  auth?: AuthConfig;        // External JWT validation
  oidc?: OidcConfig;        // Built-in OIDC provider (the development login)

  // Dataset reads and uploads (optional)
  pageByteBudget?: number;        // Byte budget per dataset page (default: 4 MiB)
  keptSegmentsBytes?: number;     // Walked segments kept between requests, as --kept-segments (default: 64 MiB)
  transferPartBytes?: number;     // Part size for dataset uploads (default: 64 MiB)
  transferCommitWaitMs?: number;  // How long a commit waits before answering `processing` (default: 5000)

  // Runner processes (optional)
  budget?: Budget | BudgetSettings;  // Cores and memory every runner the server spawns shares (default: from E3_JOBS / E3_MEMORY, else the machine)

  // Calls (optional)
  calls?: CallLimits;  // A sync call's deadline, the most a call may ask for, and how a kept call is waited for and kept (below)
}
```

`calls` sets the limits the one-shot, function and split calls run under, as
the CLI's `--call-deadline`, `--job-timeout`, `--max-result` and `--max-log`
do (`resolveCallLimits` turns those flags into it), and how the server waits
for and keeps a call through a workspace — of one of its functions, or a
one-shot started as a call — which outlives its request:

```typescript
const server = await createServer({
  singleRepoPath: '/path/to/repo',
  calls: {
    syncDeadlineMs: 300_000,         // a one-shot or sync function call answers within 5 minutes (default: 120 000)
    ceilings: {
      timeoutMs: 60 * 60_000,        // a split call's job, or a kept call, runs up to an hour (default: 10 minutes)
      maxResultBytes: 8 * 1024 ** 2, // results up to 8 MiB are answered inline (default: 1 MiB)
      maxLogBytes: 1024 ** 2,        // log tails up to 1 MiB (default: 256 KiB)
    },
    windowMs: 20_000,                // a kept call's start waits up to 20 s for it to end (default: 20 000)
    pollWaitMs: 20_000,              // a poll of one is held up to 20 s (default: 20 000)
    lifetimes: { succeededMs: 60 * 60_000, failedMs: 7 * 24 * 60 * 60_000 },  // how long one is kept (default: an hour, a week)
  },
});
```

The deadline applies to one-shot calls and to a function's sync route, and the
ceilings to one-shot calls, split calls and kept calls, a workspace function's
or a one-shot's. A limit no call could meet — a deadline, ceiling or lifetime that
is not positive, or a negative window or wait — makes `createServer` throw a
`RangeError`.

### Mounting the routes on another host

The route factories are exported, so a host that runs e3 on its own backends
mounts them over its own seams. The repositories' routes list, create and
remove repositories through the storage backend's `RepoStore`, and the
repository gate, mounted ahead of every repository's routes, checks that the
repository exists and is not being removed, and opens it without holding the
request. The dataflow routes take the runner, the orchestrator that runs a
repository's dataflows, and the state store it writes: a start leaves nothing
of the run in the request's host, and a poll and a cancel read the latest run
from that store, whichever instance answers them. A host whose cancel answers
once the cancel is recorded, before the run's tasks in other processes or
machines have stopped, has its store's summary say so (`cancelRequested`): the
poll answers the run `stopping` until it has stopped, and a start, a deploy or
a workspace's removal the workspace's lock refuses meanwhile is answered
`workspace_locked` with a `Retry-After`. A run that has ended is answered
`stopping` too while it still holds the dataflow lock it took as it started,
which the poll asks the storage backend's lock service, so a run answered
ended has let its workspace go. The dataset transfer routes
(`createTransferRoutes`) take the transfer backend, whose upload store takes a
delivery in on the runner it was given: an init adopts only what takes nothing
in, and answers at once. A poll reads the latest run's summary from the store
(`readLatestSummary`), and its events only past the poll's cursor, a page of
its limit at a time, from the run's events, which the store keeps apart from
its state, so a store whose reads cost by the byte answers a caught-up poll
cheaply, and any poll by what it serves; the waits and
split progress it serves are the orchestrator's (`getProgress`), which has none
of a run another instance runs. A route answers for the repository in its URL
alone: a job, an upload or a run another repository started is not found
through it.

```typescript
import { Hono } from 'hono';
import { createExecutionRoutes, createRepositoriesRoutes, createRepositoryGate } from '@elaraai/e3-api-server';

const app = new Hono();
app.use('/api/repos/:repo/*', createRepositoryGate(storage, getRepoPath));
app.route('/api/repos', createRepositoriesRoutes(storage));
app.route('/api/repos/:repo/workspaces/:ws/dataflow', createExecutionRoutes(storage, getRepoPath, {
  getRunner: (repo) => runnerFor(repo),
  getOrchestrator: (repo) => orchestratorFor(repo),
  getStateStore: (repo) => stateStoreFor(repo),
}));
```

A host's own middleware may read a request's body before the route does, to
check what the request asks for, say: as bytes through Hono
(`c.req.arrayBuffer()` or `c.req.blob()`), or from a clone of the raw request
(`c.req.raw.clone()`). A route that decodes its BEAST2 body whole reads it
through Hono, which keeps a body once it is read, so it decodes the bytes the
middleware read. A middleware that reads a BEAST2 body as text
(`c.req.text()`, `c.req.json()`) leaves Hono only the text, which it hands on
re-encoded, and the route refuses those bytes as no BEAST2. Such a route
refuses a body of another content type, or none, before any of it is read. A host's own
routes decode theirs the same way with `decodeBody`, or with e3-types'
`decodeBeast2Body`, given the content type and a function that reads the
bytes, which it calls only for a BEAST2 body. Hono keeps the bytes it read
until the request ends. The routes that stream a body as it arrives read the
raw request — a dataset's set and its batch reads, a bundle's import, and the
parts of a dataset upload — so a middleware ahead of them reads a clone of the
body, if any of it.

A host whose requests have a time limit, which an upgrade step may outlast,
leaves the steps to a job of its own. Given `applyUpgrades: false`, the gate
applies none: it answers every request to a repository that owes them `503`
`repository_upgrade_pending` — but a running dataflow's cancel and poll — until
the steps are applied, and calls `onUpgradePending` for each, where the host
starts its job, once. The job applies them with e3-core's
`repositoryUpgradeStep`, a part at a time, each running for the budget it is
given, until none is owed. A part takes the step up where the last one stopped,
whichever process ran it, and waits for work running in the repository as an
open does. No route applies a step itself: the record route (`getRecord`) only
reads, and refuses a repository that owes one as the gate does, gate or no.

```typescript
app.use('/api/repos/:repo/*', createRepositoryGate(storage, getRepoPath, {
  applyUpgrades: false,
  // Each run of the job applies a part, under its time limit, and the job
  // runs again while any step is owed:
  // repositoryUpgradeStep(storage, getRepoPath(repo), { budgetMs: 10 * 60_000 })
  onUpgradePending: (repo) => startUpgradeJob(repo),
}));
```

A host's own routes answer their errors as these do, with the mapping every
route uses, so no host keeps a copy of it that falls behind as it grows:

- `errorToVariant` gives an e3-core error as the API's `ErrorType`, which
  `sendError` answers in BEAST2;
- `errorToHttpStatus` and `sendJsonError` answer it as JSON, as the gate
  answers its refusals;
- `sendUpgradePending` answers a repository that owes upgrades as the gate
  does.

A host's own routes over records answer as the record and dataset routes do:

- `mutationResultOf` gives the outcome of a record operation as the
  `MutationResultType` value the compact route answers with, such as a
  rollback's through e3-core's `recordSystemCommit`;
- `getValuePage` answers a window of a collection the host names by hash,
  such as a record's state at a past commit, with the body, the `X-*` headers
  and the refusals of a dataset's page (`getDatasetPage`).

A host that puts a repository back from a backup passes each ref it writes
through e3-core's `refBegunHere`, which begins a record anew and leaves every
other ref as it is. So no Save that is still on its way from before is taken.
A record's own restore or rollback, through `recordSystemCommit`, needs nothing.

Each is exported from the root and the portable entries, and each handler from
`./handlers` too. e3-api-client reads what they answer: `parsePage` a page,
`parseErrorBody` a JSON refusal, and `objectGet` and `collectionGetStream` a
value by its hash.

A host whose requests have a time limit gives it to the routes that run a
program for a request, so that each answers its typed outcome before the host
cuts it off: the function and one-shot routes take `syncDeadlineMs`, and so do
the record routes, whose mutation and compaction answer `timed_out` or
`conflict` 2 s under it. Where a host cuts a request off and its record routes
were given no deadline, good Saves are lost: the page asks the record as soon
as its request is cut, which ends whatever of it isn't in yet, and the person
reads "Not saved". A call through a workspace outlives any request, so
its start and its poll are held only while the host allows: the workspace
function routes and the one-shot routes take `windowMs`, the longest a start
waits (20 s), and the call routes `pollWaitMs`, the longest a poll is held
(20 s), which a host whose held requests cost it keeps short. Each takes the
transfer backend, whose `functionCalls` dispatch runs each call where the host
runs calls — this server in its own process, e3-cloud on its own compute — and
the routes read the storage backend's call store for whatever the dispatch
cannot say, so a poll is answered alike by whichever instance it reaches. A
one-shot started as a call is held to the one-shot routes' `callCeilings`, the
most it may ask for, which are their `ceilings` unless the host gives others:
a host that runs its calls on other compute than its one-shots and split calls
gives that compute's. Who made a call is `callerOf` (the identity's email, else
its subject), and who may read or cancel one the call routes' `access`, unset
here, where every caller the routes admit may.

A function's call may pass drafts: unsaved edits of the records the function
reads, each a call of a record's mutation, which the call lays over the record,
reads, and never saves. A caller may pass a draft only where they may commit
its mutation, and only the host knows whom its mutate route admits to which:
the workspace function routes require `draftAccess`, as the one-shot routes
require `access`, so every host decides. It is asked for each draft a call
passes, in order, before the call is filed, and the first it refuses answers
`permission_denied` (`path` `draft <record>.<mutation>`). A host that holds its
callers to some mutations gives the rule its mutate route goes by; one whose
record routes admit each caller to every mutation, as this server's do, gives
`allowEveryDraft`.

```typescript
app.route('/api/repos/:repo/workspaces/:ws/functions', createWorkspaceFunctionRoutes(storage, getRepoPath, transferBackend, {
  access, syncDeadlineMs: 25_000, windowMs: 20_000, ceilings: { timeoutMs: 13 * 60_000 },
  // A draft is passed only where its mutation may be committed
  draftAccess: (c, draft) => mayMutate(c, draft.record, draft.mutation),
}));
// A one-shot started as a call runs where the calls above run, under their ceilings
app.route('/api/repos/:repo/workspaces/:ws/one-shot', createOneShotRoutes(storage, getRepoPath, transferBackend, getRunner, {
  access, syncDeadlineMs: 25_000, windowMs: 20_000, callCeilings: { timeoutMs: 13 * 60_000 },
}));
app.route('/api/repos/:repo/workspaces/:ws/calls', createWorkspaceCallRoutes(storage, getRepoPath, transferBackend, {
  pollWaitMs: 2_000,
  // An app's users read and cancel the calls they made; an owner any
  access: (c, call) => isOwner(c) || madeBy(call.caller, c),
}));
```

The record routes' `historyLimit` caps how many commits a history request may
return (and acts as the default when a request names no `limit`); the client
pages on from the last one's parent. Unset, as on this server, neither is
bounded. Their `maxRequestBytes` is the largest request body the host takes,
which a page's requests of several Saves stay under; unset, it is this server's
own, 64 MiB. A limit no request could meet is refused when the routes are
mounted. One request may hold several mutations, each named in its body
(`MutationsRequestType`'s `saves`) and not in its address. So a host that
admits a caller to some mutations alone reads the names there, and refuses the
request where the caller may not make one of them.

```typescript
app.route('/api/repos/:repo/workspaces/:ws/records', createWorkspaceRecordRoutes(storage, getRepoPath, getRunner, {
  syncDeadlineMs: 29_000,  // under a 30 s gateway
  maxRequestBytes: 10 * 1024 ** 2,  // a gateway that takes 10 MiB
  historyLimit: 1_000,
}));
```

A dataset page or key search pinned to the value's hash (`hash=`) never
changes, so it is answered `Cache-Control: private, max-age=31536000,
immutable`: the caller's own cache keeps it for good, and no cache between
keeps a workspace's rows for whoever asks next. A host whose data any caller may
read lets those caches keep it too, a CDN's among them, with the dataset
routes' `cache: 'public'`; `getDatasetPage`, `getValuePage` and
`findDatasetKey` take the same. An answer not pinned is `no-store`, and so is a
batch read's (`findKeys`, `rows`, `runs`, `place`, `within`), a POST whose body
names what it reads.

A batch read is a POST to a dataset's own path, as an upload's init is to its
`/upload`: a host mounts the dataset routes after the transfer routes, at the
same prefix, and the transfer routes pass on to them a POST that is no upload,
and every POST that names a batch, whatever its path ends in — so a dataset
named `upload` is read in batches as any other.

The dataset routes' `keptSegmentsBytes` is the weight of walked segments their
storage backend keeps between requests ([Datasets](#datasets)): unset, its
segments share 64 MiB with those of every backend given none. A host whose
processes outlive their requests, with memory to spare, gives one that holds
what its views' batches walk; one that calls the handlers itself gives its
backend the same with `keepDecodedSegments(storage, bytes)`, and
`decodedSegmentStats(storage)` says what the backend keeps — naming no
backend, every segment the process keeps. A value that is not a positive whole
number of bytes is refused when the routes are mounted. A backend's own
segments stay for as long as the backend lives, and the routes' opened datasets
hold it, so a host done with a backend lets them go,
`releaseDecodedSegments(storage)`, as this server's `stop` does.

```typescript
app.route('/api/repos/:repo/workspaces/:ws/datasets', createDatasetRoutes(storage, getRepoPath, transferBackend, {
  cache: 'public',                  // every caller may read every workspace this host serves
  keptSegmentsBytes: 2 * 1024 ** 3, // a wide view's segments, read again, are not walked again
}));
```

A host whose requests have a time limit gives the batch reads a deadline under
it too, `batchDeadlineMs`, counted from the request's start; unset, as on this
server and in e3-web, a batch reads all it is asked. Past it no segment read
starts. A read of rows or of runs answers the entries the segments it read
reach — `X-Page-Count` short of what it asked, as a page's bounds cut it — and
the client asks again for the rest; a key search (`findKeys`), a membership
read (`within`) or a placement (`place`, whose `placed` a client sizes its next
windows by) that needs a segment it left unread, or a read that reached
nothing, answers 503 `timed_out`, which e3-api-client asks again by itself.
What it read is kept with the decoded segments either way, and a segment kept
is answered from whatever the time, so the next request reads on from there —
while they fit in what the server keeps: a batch of more segments than that may
be cut short each time it is asked. A read of two collections — a joined read
of runs, a read of rows by runs — gives the first half the time it has left,
so the second always has some. The reads in flight at the deadline still land,
at most eight, each one store read and one walk, so a host sets the deadline
under its limit by that.

```typescript
app.route('/api/repos/:repo/workspaces/:ws/datasets', createDatasetRoutes(storage, getRepoPath, transferBackend, {
  batchDeadlineMs: 20_000,  // under a 30 s gateway, less the reads in flight at it landing
}));
```

## API Endpoints

All endpoints are prefixed with `/api/repos/:repo` where `:repo` is:
- `default` in single-repo mode
- The repository name in multi-repo mode

### Repository

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos` | List available repositories (multi-repo mode) |
| PUT | `/api/repos/:repo` | Create repository (multi-repo mode) |
| DELETE | `/api/repos/:repo` | Remove repository (multi-repo mode): marked as being removed first, so a request to it is refused from then on. This server removes it within the request, and answers 200; a host whose removal outlasts a request answers `202 Accepted`, with a `Location` naming the route that says how the removal goes (`RepositoryRemovalType`: `removing`, `removed` or `failed`) and a `Retry-After`, which e3-api-client's `repoRemove` follows until the repository is gone |
| GET | `/api/repos/:repo/status` | Repository status (counts) |
| GET | `/api/repos/:repo/record` | The repository's record: the release that last wrote it, and the upgrades it has had. A read, which applies none it owes: without the gate ahead of it, a repository that owes one is refused as the gate refuses it, 503 `repository_upgrade_pending` with `Retry-After` |
| POST | `/api/repos/:repo/gc` | Start garbage collection (async) |
| GET | `/api/repos/:repo/gc/:id` | Get GC status |

### Packages

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos/:repo/packages` | List all packages |
| GET | `/api/repos/:repo/packages/:name/:version` | Get package details |
| POST | `/api/repos/:repo/import` | Start importing a package zip, as a job: answers the job's id and where to upload the zip |
| POST | `/api/repos/:repo/import/:id` | Import the uploaded zip |
| GET | `/api/repos/:repo/import/:id` | Poll an import job |
| POST | `/api/repos/:repo/packages/:name/:version/export` | Start exporting a package as a zip, as a job: answers the job's id |
| GET | `/api/repos/:repo/export/:id` | Poll an export job: once it completes, where to download the zip |
| DELETE | `/api/repos/:repo/packages/:name/:version` | Remove package |

### Workspaces

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos/:repo/workspaces` | List all workspaces |
| POST | `/api/repos/:repo/workspaces` | Create workspace |
| POST | `/api/repos/:repo/workspaces/:ws/copy` | Copy the workspace to the one the body names (`to`), made or replaced whole: it becomes this workspace as it is now. Answers the target as the list gives it |
| GET | `/api/repos/:repo/workspaces/:ws/bundle` | The workspace as a bundle, streamed: its package, every dataset's ref, the executions its tasks' outputs come from, and every object those reach |
| POST | `/api/repos/:repo/workspaces/:ws/bundle` | Make the workspace from the bundle the body holds, under a name no workspace has. Answers it as the list gives it |
| GET | `/api/repos/:repo/workspaces/:ws` | Get workspace info |
| GET | `/api/repos/:repo/workspaces/:ws/status` | Get workspace status (datasets, tasks, summary). With `?path=` (repeated, each a dataset's keypath, `.inputs.x`), only those datasets and the tasks producing them, each as the whole status gives it: a path that names no dataset is left out, and one that is no keypath is refused 400 `bad_request`. The answer carries an `ETag`; a request whose `If-None-Match` names it is answered `304 Not Modified` with no body, nothing of the workspace read but its revision |
| POST | `/api/repos/:repo/workspaces/:ws/deploy` | Start deploying a package to the workspace, as a job: answers the job's id |
| GET | `/api/repos/:repo/workspaces/:ws/deploy/:id` | Poll a deploy job: `processing` with how far it has got, what the deploy did for each record, index and input, or why it failed |
| GET | `/api/repos/:repo/workspaces/:ws/lock` | What holds the workspace exclusively, and how far it says it has got; none when nothing does |
| DELETE | `/api/repos/:repo/workspaces/:ws` | Remove workspace |
| POST | `/api/repos/:repo/workspaces/:ws/export` | Start exporting the workspace as a package zip, as a job polled at `/api/repos/:repo/export/:id` |

A deploy that migrates a record, or builds an index over one, takes as long as
the record is large, so it runs as a job, on the runner the server runs every
record operation on. Its request names the package, what the deploy does with a
record it cannot keep as it is (`schema`: `migrate`, `fail` or `reset`), what
it does with an input someone set (`inputs`: `keep-edited`, which keeps it
while its type is the package's and is what the client asks unless told
otherwise, or `reset`, which gives it the package's value), whether it may drop a record the package no longer declares
(`allowDropRecords`), and whether it only says what it would do (`plan`). The
job's result says what it did with each input: gave it the package's value,
kept it, reset it and why, took it from its file, or dropped it.

The deploy keeps each task output the execution cache serves for the task's
code and inputs as they are after it, executing nothing, so a reader of the
outputs finds them at once. It reads no `file` source — the client sends each
after the deploy — so it keeps nothing below one: those outputs wait for the
next run. Keeping them stops once 30 s have passed, or once the job's signal
aborts: the bound is asked after the graph is read, before each level of the
graph and between batches of sixteen writes, so past it the keep adds at most
the step in flight and one batch of writes. It writes in the levels' order,
so what it has written is outputs a run would write, every one over outputs
written before it. It never fails the deploy: a keep cut short, by its time,
its host or the store, is a warning in the job's result, which the CLI
prints. The deploy holds the workspace exclusively until the keep has ended,
so meanwhile a dataset write, a record mutation or a run started on that
workspace is refused at once, not queued. And a workspace a package that has
run is deployed to again holds each output the cache serves at once, not
none.

While it runs, the job's `processing` says how far it has got: each file
source's step, and each record's (waiting, migrating step n of m, building
index n of m, done). The deploy reports the same through the workspace's lock,
which `/lock` answers. A workspace deployed for the first time has no status
until its deploy ends, so `/lock` is where another client, such as e3-ui's TUI,
follows that deploy.

A status is answered conditionally. Its `ETag` names the workspace's status
revision, which moves with every write of one of its dataset refs, of its
record, of any run's record of the repository (a split task's unit changes
nothing a status answers, so its write leaves it), and with its lock: a poll
that sends the tag back as `If-None-Match` is answered `304 Not Modified`
while nothing has moved, which reads the revision and nothing else of the
workspace. The revision is read before the status is computed, so a tag is
never newer than the answer it names. Both answers are `Cache-Control:
no-store`: no cache between keeps a status, or answers a poll in the server's
place; with `--cors` the `ETag` is exposed, so a browser client reads it. The
tag does not name the runner's view of an execution recorded running, so a
client that must notice a runner gone asks unconditionally now and then:
e3-api-client's `workspaceStatusSince` asks conditionally, and
e3-ui-components' dataset cache asks unconditionally once its last full answer
is thirty seconds old, and after a fetch it made failed, a new watch or a
refresh.

A copy writes refs only — within a repository every value is shared by its
hash — so it costs what the workspace has of datasets, never what they weigh,
and nothing the target holds needs to run again. A target that exists loses its
refs and its runs. The copy holds the workspace copied shared, so a run in it
goes on, and the target exclusively, as a deploy does: a copy onto a workspace a
dataflow runs in, or that something else holds, is refused `workspace_locked`,
and a copy onto itself `invalid_name`. One whose hold ran out while another
writer made the target stops part way, answered 409 `workspace_conflict`: the
target names what that writer gave it, and may hold refs the copy wrote, until
the copy is made again.

A deploy writes a record, an input and the workspace's own record only over what
it read of them. Its hold can run out while it works, on a host whose locks are
leases, and another writer change one meanwhile. The deploy then stops where it
is, its job failed with a message naming what was changed: each dataset holds
what it held or what the deploy was to give it, and deploying again finishes.

A bundle is a workspace written out as it is, in one stream of beast2
(`WorkspaceBundleType`): what a copy makes within a repository, a bundle makes
in another repository or another e3, whatever its store, and the workspace made
reads as up to date as the one written, with no run. Its routes are a factory of
their own, `createWorkspaceBundleRoutes`, since each streams its bundle within
its request: the local server mounts them, and so does e3-web, and a host whose
requests are capped in time or size mounts them only where its workspaces'
bundles fit. The export holds the workspace shared, as a copy holds its source,
and answers its refusals as JSON before the bundle begins
(`workspace_not_found`, `workspace_not_deployed`, `workspace_locked`); a
failure once it has begun ends the stream short, which a reader refuses. The
import holds the name as a deploy holds a workspace, and writes the workspace's
record last: a name a workspace has is refused `workspace_exists`; a package of
the bundle's name and version that is another package, `package_exists`; and
bytes that are no bundle, a bundle cut short, a ref of a dataset its package
does not declare, or an object left out that the repository does not hold,
`bundle_invalid`. None of them makes a workspace.

### Datasets

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos/:repo/workspaces/:ws/datasets` | List root datasets |
| GET | `/api/repos/:repo/workspaces/:ws/datasets/*path` | Get dataset value (BEAST2); a value over 1 MB that is not a collection answers JSON `{ url }` to download it from |
| GET | `/api/repos/:repo/workspaces/:ws/datasets/*path?segments=true` | A collection answers JSON `{ manifest }`, the manifest to download it by; any other value as above |
| GET | `/api/repos/:repo/workspaces/:ws/datasets/*path?page=true` | A window of a collection (`offset`, `limit`, or a writer's `segment`), or of one of a record's indexes (`index`, `join`), as BEAST2 of its type, placed by its `X-*` headers; pinned with `hash` |
| GET | `/api/repos/:repo/workspaces/:ws/datasets/*path?find=true` | Locate a key (`key`), a prefix (`prefix`), leading fields (`field`, repeated) or a range (`from`, `to`) in a Set's or a Dict's order, or an index's (`index`): BEAST2 of `DatasetKeyFoundType`, `{ found, row, count }`; pinned with `hash` |
| POST | `/api/repos/:repo/workspaces/:ws/datasets/*path?findKeys=true` | Several key searches of one collection or index (`index`), BEAST2 of `DatasetFindKeysRequestType` (`{ queries }`), each in one of `find`'s forms, at most 10,000: BEAST2 of `DatasetFindKeysAnswerType`, each search's `{ found, row, count }`, in order; pinned with `hash` |
| POST | `/api/repos/:repo/workspaces/:ws/datasets/*path?rows=true` | The rows of several keys of a Dict, BEAST2 of `DatasetRowsRequestType`: `keys`, their `.east` literals, at most 10,000 — or `keysOf`, `{ path, index, hash, runs }`, the keys the entries of some runs of another record's index name, its path a `TreePath`, which the server reads from the index, so none is sent: BEAST2 of `datasetRowsType(K, V)` — each key, its row or none, and its position in the Dict's order, in the order asked or the runs' — for the first `X-Page-Count` keys the page budget and a page's 10,000 entries reach (read by runs, of the `X-Run-Entries` the runs hold); pinned with `hash`, the runs with `keysOf.hash`, a stale one refused 409 `runs_hash_mismatch` naming the record's content (`X-Content-SHA256`) |
| POST | `/api/repos/:repo/workspaces/:ws/datasets/*path?runs=true&hash=` | The entries of several runs of a collection's rows, or of an index's (`index`, `join`), BEAST2 of `DatasetRunsRequestType` (`{ runs }`, each `{ row, count }`), ascending and disjoint, at most 10,000: one window of the dataset's type, or the index's window type, holding the first `X-Page-Count` of the runs' `X-Run-Entries` entries a page's bounds reach |
| POST | `/api/repos/:repo/workspaces/:ws/datasets/*path?place=true&hash=` | Where a narrowing's rows sit in a record: BEAST2 of `DatasetPlaceRequestType`, `{ index, runs, offset, limit }`, the runs of one of its indexes, at most 10,000, a window of their entries from `offset`: BEAST2 of `DatasetPlaceAnswerType`, `{ segments: [{ segment, offset, count, rows }], placed }` — each record segment the window's entries fall in, its first row, its row count and how many of them it holds — for the first `placed` entries a page's bounds reach; `X-Total-Elements` the record's rows, `X-Run-Entries` the runs' |
| POST | `/api/repos/:repo/workspaces/:ws/datasets/*path?within=true&hash=` | Which of some index entries a narrowing's runs hold: BEAST2 of `DatasetWithinRequestType`, `{ index, runs, keys }`, each key an entry's index key beside its row's key, `(ik=…, k=…)`, at most 10,000 runs and 10,000 keys: BEAST2 of `DatasetWithinAnswerType`, whether each key is held, in order |
| PUT | `/api/repos/:repo/workspaces/:ws/datasets/*path` | Set dataset value (BEAST2) |

A collection is streamed as the splice of its segments. A client whose host
buffers responses downloads the manifest, the header it names and its segments
through the objects route and splices them itself, as e3-api-client's
`datasetGet` does.

A batch's body is BEAST2 of its request type, which e3-types declares
(`dataset-batch`), a run in each a `DatasetRunType`, `{ row, count }`; the
client encodes it with `encodeBeast2For`, whose frames are deflated. A body of
another content type — the JSON body a client of an earlier release sends — is
refused 415 `batch_body_not_beast2`, unread, naming the request type and the
fix: reload the page, or update e3-api-client. A BEAST2 body that does not
decode as the request type is refused 400 `bad_request`. A key search
(`find`) answers BEAST2 alone: a request whose `Accept` takes none — the
`application/json` a client of an earlier release asks for — is refused 406
`beast2_not_accepted`, naming the type and the same fix; one with no `Accept`
is answered BEAST2. Its answer carries `Vary: Accept`, so a cache keeps it
apart from the JSON an earlier release answered at the same URL. An operator
whose own cache keeps pinned answers without honouring `Vary` purges it at the
upgrade. Refusals are JSON.

A batch's body is at most 16 MiB (`DATASET_BATCH_BODY_MAX`), on the wire and
once inflated: some 1.6 KB of `.east` literals for each of the most queries,
keys or runs a batch names. A larger one is refused 413 `payload_too_large` as
soon as its `Content-Length` says so, or as its bytes pass the cap, and the
rest is never read; one whose frames declare more than the cap once inflated,
read from their headers before any is inflated, is refused 413 too. The body
read is held twice at most while its pieces are joined, 32 MiB.

Its decode holds every list of it — the queries, keys or runs it names, a
search's `fields`, `from` and `to`, a `keysOf` path — to 10,000 entries
(`DATASET_BATCH_MAX`), and all of them to its batch's total: 10,000 for
`runs` and `place`, 20,000 for `rows` and `within`, and 330,000 for
`findKeys`, a search and 32 literals for each. A list past them is refused as
its count is read, before it is built, 400 `bad_request` in the words a
request of one entry too many is refused in. A body whose type section passes
1 KiB, or that names one of its lists twice (a back-reference), is refused 400
`bad_request` too, as no BEAST2 of the request type. So a body the server accepts holds
its 16 MiB of text and at most those entries once decoded: a batch of key
searches of 330,000 distinct literals, the worst, takes some 28 MB of heap, and
29 MB with the route's copy of it; a read of rows, a placement or a membership
read some 19 MB; a read of runs 2 MB.

A host that reads a batch's body ahead of the route — to authorize the record
a `rows` read's `keysOf` names, say — decodes it with e3-types'
`decodeDatasetBatchBody`, the decode the route itself calls, under the same
bounds, never a decode of its own. Its `DatasetBatchBodyError` says which
refusal it is: `payload_too_large`, which the route answers 413, or
`too_many` or `not_beast2`, which it answers 400.

In this release the batch reads' bodies, three of their answers and the single
key search's answer changed form, so a client and the server it calls must be
of one release (see
[`WIRE_MIGRATION.md`](https://github.com/elaraai/east-workspace/blob/main/docs/conventions/WIRE_MIGRATION.md)).

A window's reads are a few requests, never one a search, a run or a row: its
key searches in one `findKeys`, the runs they select in one `runs`, the rows of
the keys it names in one `rows`, and another record's rows for its runs — a
drawing's details — in one `rows` by `keysOf`, the keys read from the index
where the runs' entries are kept, never sent. Each batch places its bounds,
keys or rows by the manifest's fences and counts, which reads nothing, then
reads every segment it touches once, several at a time. A segment is walked
once — its keys checked, where each row starts noted, no value built — and a
search's bounds and a read's rows are decoded from its bytes when asked for,
so a few rows of a large segment cost those rows. The server keeps each walked
segment by content hash, bounded by the bytes it holds (64 MiB between them,
unless it is given more: `--kept-segments`, `keptSegmentsBytes`), and every
page, search and batch reads through them — so a window read again, or a pan
over the same segments, fetches none. A value read whole is streamed as its
segments' bytes, and decodes none of them.

The walk is most of what a batch costs, and the budget decides whether it is
paid again. It is a weight: each kept segment's rows as the bytes they are
stored in, inflated (outside the JavaScript heap), and four bytes a row — a
Set's segment, or one whose rows hold a function, at its decoded weight — which
is near all the memory the kept segments take: a server given a budget holds
up to about that much more memory. A batch reads its segments in order, and the
least recently used go first, so a budget smaller than what one batch walks
keeps none of it for the next ask, which walks them all again. Size it from the views a server serves: the
key searches of a plan expanded across many rows — thousands of range searches
in one `findKeys` — can land in thousands of segments weighing hundreds of
megabytes, walked in seconds a request at the default, and in well under one
asked again of a server whose budget holds them.

A summary index's entry stands for every row of its key — its `key` Null, its
value the rows' totals — so it names no row to join: a `page` or `runs` read of
one with `join` is refused 400 `bad_request`, naming the index, and so are a
`rows` read by its runs (`keysOf`), a `place` and a `within`, which have no row
to place or to answer of. A read by runs also refuses an index whose entries
name keys of another type than the Dict's, East deciding.

Where a narrowing's rows sit among a record's is two reads of its index alone,
never of a record segment. `place` reads the window's entries from the
index's own segments and places each entry's row in the record segment that
holds it by the record's fences, which its manifest carries: a narrowing's runs
name each row once, so a segment's counts over every window add up to the
narrowing's rows in it. `within` reads each run's first and last entries — at
most two index segments a run — and places every key it is asked of among them
by the index entry key's order. Neither evaluates anything over a row: the index
holds what its maintained key functions emitted, and both use only that.

### Objects

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos/:repo/objects/:hash` | An object's bytes; one over 1 MB answers JSON `{ url }` to download it from; a hash that is no SHA-256 in lowercase hex is refused 400 `invalid_name` |
| GET | `/api/downloads/:id` | A download a `{ url }` answer names (no `Authorization`) |

### Dataset transfer

Values too large to `PUT` inline are staged in parts and committed. The init
and the commit name the protocol version with `?protocol=3`, and the client's
release with `&release=`, which decides nothing. A request of another version,
or none, is refused, naming the server's release, the request's, and the fix.

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/repos/:repo/workspaces/:ws/datasets/*path/upload` | Start an upload: `completed` (already stored) or `upload_parts` |
| GET | `/api/repos/:repo/workspaces/:ws/datasets/*path/upload/:id/parts/:n` | URL and headers for part `n` |
| POST | `/api/repos/:repo/workspaces/:ws/datasets/*path/upload/:id` | Commit: `completed`, `error`, or `processing`, with how far it has taken the file in once the store has said |
| GET | `/api/repos/:repo/workspaces/:ws/datasets/*path/upload/:id` | Poll a commit |
| PUT | `/api/uploads/:id` | A package zip being imported (no `Authorization`) |
| PUT | `/api/uploads/:id/parts/:n` | Part `n` of a dataset upload (no `Authorization`) |

A commit takes a collection in by intake units on the repository's runner — a
piece of its segments each, as many at once as the server's budget allows — and
its `processing` says how many pieces are in. An upload stopped part way and
sent again takes up from the pieces it finished.

An init whose bytes the store already knows answers `completed` when adopting
them takes nothing in: the manifest an earlier delivery of them became, or an
object of a value that is not a collection. A collection the store holds whole,
which no finished intake has taken in, is uploaded and committed as any other,
and its commit takes it in.

### Tasks

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos/:repo/workspaces/:ws/tasks` | List tasks |
| GET | `/api/repos/:repo/workspaces/:ws/tasks/:task` | Get task details |

### Functions and one-shot

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos/:repo/packages/:pkg/:version/functions` | A package's functions and their signatures |
| GET | `/api/repos/:repo/packages/:pkg/:version/functions/:fn` | One function's signature |
| POST | `/api/repos/:repo/packages/:pkg/:version/functions/:fn` | Call a package's function with values: its result, inline, within the request, keeping nothing. A dataset argument is `invalid` here, with no workspace to read it from |
| GET | `/api/repos/:repo/workspaces/:ws/functions` | The deployed package's functions |
| GET | `/api/repos/:repo/workspaces/:ws/functions/:fn` | One function's signature |
| POST | `/api/repos/:repo/workspaces/:ws/functions/:fn/calls` | Start a call of one of them, kept for its lifetime: each argument a value, or one of the workspace's datasets, pinned at its hash when the call starts. Waits up to `?wait=` ms for it to end — at most the window, 20 s, which it waits when none is given; `?wait=0` answers at once — and answers its id and status: `completed` with its result, or `running`. `?id=`, a UUIDv7 of now the client chose, names the call, so the client can cancel it before the start answers: one more than five minutes from the server's clock is set aside for an id of the server's, one the workspace keeps a call under already is refused, and one that is no UUIDv7 is refused 400 `bad_request` |
| POST | `/api/repos/:repo/workspaces/:ws/functions/:fn` | Call one of them within the request: the same call, kept, its timeout clamped under the sync deadline, answered as its result; the result names the inputs and datasets it read (`inputs`) |
| GET | `/api/repos/:repo/workspaces/:ws/calls` | The workspace's calls, the latest first: `?function=` (a one-shot call names none), `?state=` (a state's tag), `?before=` (the last page's `next`) and `?limit=` (50, at most 200), each with who made it, when, and how it stands or ended |
| GET | `/api/repos/:repo/workspaces/:ws/calls/:id` | One call whole: its function and package (none for a one-shot), its arguments, the inputs it read, its limits, its value's object, its log tails and when it is forgotten |
| GET | `/api/repos/:repo/workspaces/:ws/calls/:id/status` | A call's status: `running`; `completed` with its result, its value inline; `cancelled`, naming who asked; or `lost`. Held up to `?wait=` ms, at most `pollWaitMs`, until the call ends |
| POST | `/api/repos/:repo/workspaces/:ws/calls/:id/cancel` | Ask a running call to stop: its runner is stopped, and it ends `cancelled`, naming who asked. Answers its status once it has stopped, or `running` while it stops; a call that has ended is left as it is |
| POST | `/api/repos/:repo/workspaces/:ws/one-shot` | Run a caller's program over the workspace's datasets within the request, keeping nothing: its result, naming the datasets it read (`inputs`) |
| POST | `/api/repos/:repo/workspaces/:ws/one-shot/calls` | Start a caller's program as a call, under the same grant: kept for its lifetime among the workspace's calls, naming no function or package, its dataset arguments pinned at their hashes when it starts. Waits up to `?wait=` ms and takes the client's `?id=` as a function's start does, and answers as it does: its id and status, `completed` with its result, or `running`, which the call routes poll and cancel |
| POST | `/api/repos/:repo/workspaces/:ws/one-shot/split` | Launch a split call — a caller's program over a dataset's pieces — as a job: answers the job's id; with `?explain=1` the job plans the pieces the call would run, and runs nothing |
| GET | `/api/repos/:repo/workspaces/:ws/one-shot/split/:id` | Poll a split call: how far it has got, its result, the pieces an explain planned, why it failed, or that it was cancelled |
| POST | `/api/repos/:repo/workspaces/:ws/one-shot/split/:id/cancel` | Cancel a split call: one still running ends `cancelled`, and its units are stopped; one that has ended is left as it is. Answers its status after, as a poll does |

What a caller may run through one-shot is the grant the host gives it
(`OneShotAccess`). This server's, with auth, gives an elevated role (`admin`,
`owner`) any program, and any other identity a platform-free one: a stock
runner given no platform, and a program that calls none. Without auth, a
single-tenant server, it gives any.

A call to a function runs it on the runner its author chose, for any caller.
A call that names a runner of its own is held to the same grant, which the
function routes take as `access`: a runner on the `custom` runtime is refused,
`invalid`, whoever names it, and one that loads a platform package the
function's own runner does not is refused `permission_denied` (path `runner`)
without the elevated grant. A host that mounts the function routes without
`access` refuses every caller such a runner.

A call through a workspace is the server's, and outlives the request that
starts it: it is filed — the function as deployed then, its inputs and dataset
arguments pinned, each value argument stored as an object — run on the server's
runner, held to its own timeout (the server's job limit, `--job-timeout`, ten
minutes by default, unless it asks for less), and kept until the lifetime its
end gives it: an hour for a success
or a cancel, a week for any other end, with no job run to forget it, since
every read leaves out a call past its `expiresAt`. A kept call names its
arguments, the inputs it read and its value by hash, and gc keeps what a live
call names. A call that passes drafts holds them as it holds its arguments,
and each drafted record once, with the state its drafts are laid over and the
commit it stood at, which its result names; its own job lays them before it
reads its inputs, and from then on its inputs name the drafted states, which
nothing else names, so they live as long as the call is kept and are collected
after it. A call still recorded running past its deadline and a grace — its
server stopped before it ended — is answered `lost`. A call found wrong is kept
`invalid`, answered at once. A workspace's removal removes its calls.

A one-shot started as a call (`…/one-shot/calls`) is kept the same way, under
the caller's one-shot grant: its program is stored and filed with the call as
an anonymous function, which no package holds and the call alone keeps from
gc, and the call names no function or package. It runs on the server's runner,
under the job limit unless it asks for less, and is polled, cancelled and
listed as a function's call is. e3-ui's query builder runs its queries so,
through e3-api-client's `oneShotCall`, which runs one within a request
(`…/one-shot`) on a server that has no such route.

A split call runs as a split task, so each
piece and merge is cached: a relaunch is served from the cache, and one after
an append reruns only the pieces the append reached. Its timeout is one budget
for the whole job, counted from its launch: the server's job limit
(`--job-timeout`, 10 minutes by default) unless the call asks for less. A call
is polled, and cancelled, only through the repository and workspace that
launched it, and a caller with a platform-free grant polls or cancels only a
platform-free call, or one such a caller launched. A cancel stops the units
running, and those that finished stay cached, so a relaunch is served them.

### Records

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/repos/:repo/workspaces/:ws/records/:rec` | The record's mutations, indexes and migrations, with their types: whether each index is a summary and whether it is built for the head's state, and when each migration was applied and by which commit, read from the record's ref and state, never its history |
| GET | `/api/repos/:repo/workspaces/:ws/records/:rec/history` | Its commits, newest first: `?limit=` of them (capped at the host's `historyLimit` when set) from `?from=` (verified reachable from the record's head), the head when absent; with no limit, the whole chain, or the host's page (`historyLimit`). Each previews its arguments: the arguments' object, and each argument's type, size and East text, cut at 256 characters, the text of one over 64 KiB left out, and no argument of an object over 1 MiB, which the objects route serves whole |
| POST | `/api/repos/:repo/workspaces/:ws/records/:rec/mutations` | Apply several mutations, one after another: of each `committed`, `invalid`, `failed`, `timed_out` or `conflict`, the first that were begun within the sync deadline, and the error that ended the rest. A page names itself and numbers its Saves (`from`), so one sent again is never applied twice: it is answered as it ended, `not_saved` where it isn't in, or `unknown` where the record no longer remembers the page. It asks what became of earlier ones (`asks`), and with `close` those not in never will be. An empty request answers where the record is (`heard`) and the largest request the server takes (`requestBytes`) |
| POST | `/api/repos/:repo/workspaces/:ws/records/:rec/mutations/:mut` | The address of earlier releases: `invalid`, saying to load the page again |
| POST | `/api/repos/:repo/workspaces/:ws/records/:rec/compact` | Collapse the history to a `$compact` root, the state kept (an elevated role when auth is on) |

### Execution

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/repos/:repo/workspaces/:ws/dataflow` | Start a run of the dataflow (answers 202 once it has started) |
| GET | `/api/repos/:repo/workspaces/:ws/dataflow` | Get workspace status (for polling), with the `ETag` and `304 Not Modified` of `/workspaces/:ws/status` |
| GET | `/api/repos/:repo/workspaces/:ws/dataflow/execution` | The latest run's state, its id (`runId`) and the sequence number of its last event (`lastSeq`), and its events past the poll's cursor (`since`, the `nextSeq` the poll before answered; at most `limit` of them, and never more than 1,000, the default: a `nextSeq` before `lastSeq` left some for the next poll), with the server's budget in use; while the run is in flight, the tasks and units waiting for room and each split task's progress, as the orchestrator running it answers them. A run asked to stop that has not yet stopped is `stopping`, and so is one that has ended — its summary given — until it has let its workspace go: a run answered `completed`, `failed` or `aborted` holds nothing, so a gc, a deploy or a run asked of next takes the workspace |
| GET | `/api/repos/:repo/workspaces/:ws/dataflow/budget` | The budget a run gets: the server's cores and memory, and what its runners hold now (`none` from a host whose runners hold none) |
| POST | `/api/repos/:repo/workspaces/:ws/dataflow/cancel` | Cancel the run in progress: this server answers once the run has ended; a host whose run's tasks run elsewhere may answer once the cancel is recorded, the poll answering the run `stopping` until it has stopped. e3-api-client's `dataflowCancel` follows the run until it has |
| GET | `/api/repos/:repo/workspaces/:ws/dataflow/graph` | Get dependency graph |
| GET | `/api/repos/:repo/workspaces/:ws/dataflow/logs/:task` | Read task logs |

## Request/Response Format

All requests and responses use BEAST2 binary encoding with `Content-Type: application/beast2`.

Response bodies are wrapped in a variant type:
- `{ type: 'success', value: <result> }` - Operation succeeded
- `{ type: 'error', value: <error> }` - Operation failed

Error variants include:
- `invalid_name` - A name, hash or id is not of its form: its kind (a workspace's name, an object's hash, a run's id, …), the value, and why, whichever backend the server runs over
- `workspace_not_found` - Workspace doesn't exist
- `workspace_not_deployed` - No package deployed to workspace
- `workspace_locked` - Workspace is locked by another process; with a `Retry-After` when the holder is a run that is stopping — asked to stop and not yet stopped, or ended and still letting the workspace go — which e3-api-client's start, deploy and workspace removal wait out and ask again
- `package_not_found` - Package doesn't exist
- `package_exists` - Package already exists
- `dataset_not_found` - Dataset path doesn't exist
- `task_not_found` - Task doesn't exist
- `permission_denied` - The caller's grant does not run the request: a one-shot or split call (path `one-shot`), a function call's runner (path `runner`), a draft the host's `draftAccess` does not let the caller pass (path `draft <record>.<mutation>`), or a kept call the host's `access` does not let the caller read or cancel (path `call`)
- `internal` - Internal server error

A request refused whole is answered as JSON instead, `{ error: { type, message } }`, with its HTTP status, among them:
- `workspace_conflict` (409) - Another writer has made or changed the workspace since the request read it, and that change was not written over: send the request again

## Using with e3-api-client

```typescript
import { workspaceList, workspaceStatus, datasetGet } from '@elaraai/e3-api-client';

const baseUrl = 'http://localhost:3000';
const repo = 'default';  // In single-repo mode
const options = { token: '' };  // Empty token if no auth configured

// List workspaces
const workspaces = await workspaceList(baseUrl, repo, options);

// Get workspace status
const status = await workspaceStatus(baseUrl, repo, 'my-workspace', options);

// Get dataset value
const path = [{ value: 'inputs' }, { value: 'data' }];
const data = await datasetGet(baseUrl, repo, 'my-workspace', path, options);
```

## Claude Code plugin

The East ecosystem also ships a [Claude Code](https://claude.com/claude-code) plugin — East language skills, example search, and preemptive diagnostics for East code — installed separately from the `elaraai` marketplace:

```text
# Inside Claude Code
/plugin marketplace add elaraai/east-workspace
/plugin install east@elaraai
```

```bash
# From a terminal
claude plugin marketplace add elaraai/east-workspace
claude plugin install east@elaraai
```

## License

BSL 1.1. See [LICENSE.md](./LICENSE.md).

### Ecosystem

- **[East](https://github.com/elaraai/east-workspace/tree/main/libs/east)**: Statically typed, expression-based language with serializable IR. Run portable logic across TypeScript, Python, C, and other runtimes.
  - [@elaraai/east](https://www.npmjs.com/package/@elaraai/east): Core language SDK with type system, expressions, and reference JS compiler

- **[East Node](https://github.com/elaraai/east-workspace/tree/main/libs/east-node)**: Node.js platform functions for I/O, databases, and system operations.
  - [@elaraai/east-node-std](https://www.npmjs.com/package/@elaraai/east-node-std): Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - [@elaraai/east-node-io](https://www.npmjs.com/package/@elaraai/east-node-io): SQLite, PostgreSQL, MySQL, MongoDB, Redis, S3, FTP, SFTP, XLSX, XML, compression
  - [@elaraai/east-node-cli](https://www.npmjs.com/package/@elaraai/east-node-cli): CLI for running East IR programs in Node.js

- **[East C](https://github.com/elaraai/east-workspace/tree/main/libs/east-c)**: C11 native runtime for executing East IR. Distributed via npm (launcher + per-platform optional dependencies) and as tarballs on each GitHub Release.
  - [@elaraai/east-c-cli](https://www.npmjs.com/package/@elaraai/east-c-cli): npm launcher — installs the matching native binary as an optional dependency
  - `east-c`: Core runtime — type system, IR interpreter, builtins, serialization (Beast2, JSON, CSV, East text)
  - `east-c-std`: Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - `east-c-cli`: CLI for running East IR programs natively

- **[East Python](https://github.com/elaraai/east-workspace/tree/main/libs/east-py)**: Python runtime, standard platform, I/O, and data-science platform functions. Published to PyPI.
  - [east-py](https://pypi.org/project/east-py/): Core Python runtime — type system, IR compiler, 212+ builtins, Cython-accelerated hot paths
  - [east-py-std](https://pypi.org/project/east-py-std/): Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - [east-py-io](https://pypi.org/project/east-py-io/): SQLite, PostgreSQL, MySQL, MongoDB, Redis, S3, FTP, SFTP, XLSX, XML, compression
  - [east-py-cli](https://pypi.org/project/east-py-cli/): CLI for running East IR programs in Python
  - [east-py-datascience](https://pypi.org/project/east-py-datascience/) (PyPI) + [@elaraai/east-py-datascience](https://www.npmjs.com/package/@elaraai/east-py-datascience) (npm): Optimization (MADS, Optuna, Scipy, GoogleOR), ML (XGBoost, LightGBM, GP, Sklearn, neural networks as data run by torch or east-c), Bayesian inference (PyMC), causal inference (DoWhy, EconML, ALE)

- **[East LLM](https://github.com/elaraai/east-workspace/tree/main/libs/east-llm)**: Language models from East programs, on your own hardware: typed answers, scoring and LoRA fine-tuning.
  - [@elaraai/east-llm](https://www.npmjs.com/package/@elaraai/east-llm): The East types and `LLM.*` functions
  - [elaraai-east-py-llm](https://pypi.org/project/elaraai-east-py-llm/): Inference and fine-tuning on PyTorch
  - [@elaraai/east-c-llm](https://www.npmjs.com/package/@elaraai/east-c-llm): Inference on llama.cpp

- **[East UI](https://github.com/elaraai/east-workspace/tree/main/libs/east-ui)**: Typed UI component definitions and React renderer, plus VS Code preview.
  - [@elaraai/east-ui](https://www.npmjs.com/package/@elaraai/east-ui): 50+ typed UI components for layouts, forms, charts, tables, overlays
  - [@elaraai/east-ui-components](https://www.npmjs.com/package/@elaraai/east-ui-components): React renderer with Chakra UI v3 styling
  - [@elaraai/e3-ui](https://www.npmjs.com/package/@elaraai/e3-ui): e3 + UI bridge — Data bindings, `e3.ui()` task, manifest
  - [@elaraai/e3-ui-components](https://www.npmjs.com/package/@elaraai/e3-ui-components): React Query hooks and preview components for the e3 API

- **[e3 — East Execution Engine](https://github.com/elaraai/east-workspace/tree/main/libs/e3)**: Durable execution engine for running East pipelines at scale. Git-like content-addressable storage, automatic memoization, reactive dataflow, real-time monitoring.
  - [@elaraai/e3](https://www.npmjs.com/package/@elaraai/e3): SDK for authoring e3 packages with typed tasks and pipelines
  - [@elaraai/e3-core](https://www.npmjs.com/package/@elaraai/e3-core): Object store, dataflow orchestrator, execution state
  - [@elaraai/e3-types](https://www.npmjs.com/package/@elaraai/e3-types): Shared type definitions for e3 packages
  - [@elaraai/e3-cli](https://www.npmjs.com/package/@elaraai/e3-cli): `e3 repo`, `e3 package`, `e3 workspace`, `e3 dataflow run`, `e3 watch`, `e3 task logs` commands
  - [@elaraai/e3-api-client](https://www.npmjs.com/package/@elaraai/e3-api-client): HTTP client for remote e3 repositories
  - [@elaraai/e3-api-server](https://www.npmjs.com/package/@elaraai/e3-api-server): REST API server for e3 repositories
  - [@elaraai/e3-api-tests](https://www.npmjs.com/package/@elaraai/e3-api-tests): Shared API compliance test suites

## Links

- [East Language](https://github.com/elaraai/east-workspace/tree/main/libs/east)
- [East Python Runtime](https://github.com/elaraai/east-workspace/tree/main/libs/east-py)
- [Elara AI](https://elaraai.com/)
- [Issues](https://github.com/elaraai/east-workspace/issues)
- support@elara.ai

## About Elara

East is developed by [Elara AI Pty Ltd](https://elaraai.com/), an AI-powered platform that creates economic digital twins of businesses that optimize performance. Elara combines business objectives, decisions and data to help organizations make data-driven decisions across operations, purchasing, sales and customer engagement, and project and investment planning. East powers the computational layer of Elara solutions, enabling the expression of complex business logic and data in a simple, type-safe and portable language.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/).*

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/)*

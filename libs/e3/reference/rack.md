# Rack delegation from a local repository

Part of the `e3` skill.

**Setup and routing**

| Signature | Description | Example |
| --- | --- | --- |
| `e3 rack enroll --listen <host:port> [--allow <ip,...>] [--advertise-url <origin>] [--label <label>] [--no-wait]` | Starts the user-wide hub and prints the source origin, the hub's certificate SHA-256, the matching release and a single-use token for the companion's hidden prompts. Waits for a new registration, not activation. Behind an SSH reverse tunnel, listen on the loopback and advertise the relay's origin. | `e3 rack enroll --listen 127.0.0.1:7331 --allow 127.0.0.1 --advertise-url https://relay.example:7401` |
| `e3 rack policy [repo] set <glob> rack\|local [--size <size>] [--memory-limit <size>] [--gpu] [--timeout <min>] [--allow-host-access] [--merges rack\|local]` | First whole-task-name match wins; `*` and `?` are wildcards; setting a rule again replaces it whole. Size: serverless (2 cores, 2 GiB), small (2, 4 GiB), medium (4, 8 GiB), large (8, 16 GiB), xlarge (16, 32 GiB). `--memory-limit 8G` is a ceiling on one piece's cap, never a request; `--gpu` asks for a rack's GPU (an `east-py` task's, or an `east-c` task's whose platforms name `east-c-datascience`). `--merges local` runs a split task's merge and combine units here while its pieces run on the rack: each piece's output is here already, so a merge fetches nothing up the link, and runs under the local `-j`/`--memory` budget; without it, the policy's default. | `e3 rack policy . set 'rollup_*' rack --merges local` |
| `e3 rack policy [repo] enable\|disable\|mode <opt-in\|auto>` | Enable/disable saved opt-in; `mode auto` selects eligible unmatched tasks. Defaults: disabled, opt-in. | `e3 rack policy . enable` |
| `e3 rack policy [repo] defaults [--no-spill] [--claim-timeout <sec>] [--retry-task-failures-locally] [--weigh-fetch\|--no-weigh-fetch] [--merges rack\|local] [--keep split\|session]` | Defaults: large, 1440-minute timeout, spill on, 30-second claim recheck, no task-failure retry, no fetch weighed (off unless you turn it on); merges on the rack, where their pieces run. `--weigh-fetch` turns the weighing on: a task or unit whose inputs the rack does not hold would take longer to fetch over its link (as the hub measures it; a gigabit until it has) than it last ran runs here. `--no-weigh-fetch` turns it off again: work is placed by the rules alone, and the hub is asked no fetch cost. `--merges local` keeps every split task's merges here unless its rule says `--merges rack`: keep that for a task whose merges need more memory or cores than this machine has. A merge kept here is never weighed; a merge on a rack is weighed by its task's earlier merges, and not at all before one has run. Work that takes a GPU, or expects more memory than the run's budget has, is never weighed; work given more cores on a rack than `-j` is taken to run that much longer here. `--keep session` has a rack that keeps scopes keep what every lease of the session wrote — a session is one `dataflow run`, or one `watch --start --rack` across its re-runs — so a later task is offered first (up to 5 s) to the rack that made its input, when that rack could run it, reads it there, and is weighed as fetching none of it; the default, `split`, keeps a split task's pieces for its merges alone. Session keeps task data on a rack until the session ends, or an hour unused, within the rack's bound. `--keep` is the policy's, never a rule's. | `e3 rack policy . defaults --weigh-fetch`, `e3 rack policy . defaults --merges local`, `e3 rack policy . defaults --keep session` |
| `e3 rack policy [repo] show\|unset <glob>\|reset` | Inspect rules, remove an exact pattern, or delete the saved policy. | `e3 rack policy . show` |
| `e3 dataflow run <repo> <ws> --rack\|--no-rack\|--rack-only` | Select rack routing for this run; rack-only disables capacity spill and the fetch weighing but keeps infrastructure fallback: work waits two minutes for an unhealthy rack to come back, and is leased once more after a failed transfer, before it runs locally. It keeps for a rack only what the policy sends to one: merges under `--merges local` still run here. ❗ Refused for remote URLs. | `e3 dataflow run . dev --rack` |
| `e3 watch <source> <repo> <ws> --start --rack` | Reuses a rack session across watch runs and refreshes capacity; a second Ctrl-C stops the watch at once. ❗ `--rack` and `--rack-only` require `--start`. | `e3 watch src/main.ts . dev --start --rack` |
| `e3 run <repo> <pkg.task> <inputs…> -o <out> --rack\|--rack-only` | Runs one task ad hoc on a rack, whatever the policy selects (a rule naming the task still sizes it); a split task's pieces and merges are leased (its merges here under its `--merges local`), its planning stays here. Writes the cache and history a local run writes, says where it ran and why, and ends with the rack summary. A run the cache answers opens no rack session. Ctrl-C leaves its leases and stops the output's write, the file at `-o` left as it was (exit 130). ❗ Refused for remote URLs. | `e3 run . acme-forecast.train ./sales.beast2 -o ./model.beast2 --rack` |
| `e3 call <repo> [-w <ws>] <fn> [args…] --rack\|--rack-only` · `e3 call <repo> --ir <file> [args…] --rack` | Runs one call on a rack, whatever the policy selects, named by `fn:<name>` (an IR file's by its name): its own lease, sized as a whole task, its value back inline or, past 192 KiB, as an object. What no rack can run runs here; `[RACK] fn:<name> → <rack>` or `[LOCAL] fn:<name> (<reason>)` goes to stderr. Its time is its `fn:<name>` rule's `--timeout` when a rule sets one, longer or shorter than the CLI's ten minutes, however long: its drafts and its function share it, the function's part counted from when its lease is queued. A call no rack may run is judged before a rack session opens, and runs here at once, starting no hub. Ctrl-C leaves the lease; a value that came as Ctrl-C did is still printed. ❗ Refused for remote URLs. | `e3 call . -w dev train_once @.inputs.sales --rack` |
| `e3 rack status\|list\|remove <id-or-label>\|approve <id-or-label>\|stop` | Inspect fleet, revoke a rack, admit the boot a quarantined rack last reported, or stop the shared hub. Status never starts an absent hub, and lists how its last leases ended, each with its reason. | `e3 rack status` |
| `e3 rack config [--listen <host:port>] [--allow <ip,...>] [--idle-exit <min>] [--advertise-url <origin>] [--data-origin <origin>]… [--no-data-origins] [--tls\|--no-tls] [--require-approval\|--no-require-approval]` | Configure the shared listener (off by default; HTTPS with the hub's own certificate unless `--no-tls`); every rack and data URL is built on `--advertise-url` when set, and a rack whose agent takes them is given its data URLs on it and each `--data-origin` in turn; zero idle-exit disables automatic shutdown; `--require-approval` quarantines a rack after each reboot until `e3 rack approve` admits it (enrollment admits the first boot). ❗ Plain HTTP only on the loopback or a private address, with `--allow`. | `e3 rack config --listen 10.0.0.5:7331` |

The local process owns graph planning, repository and cache. After a cache
miss, eligible plain task, map and merge bodies can execute on the rack; input
closures and every output object transfer by hash. The session verifies the
whole output graph before success. Placement never changes task/cache hashes.
Local bodies and fallback share the original cores/memory budget; rack bodies
use remote capacity: each lease asks its cores, what it reserves and its cap
(a split task's piece one core, reserving what it was measured to need, capped
half as much again; a task its size's cores, at most the most a rack has,
reserving its cap, its `--memory-limit`, else its size's memory), a rack is given only what its free
resources hold by what each lease reserves, and only work whose cap all its
memory holds, and a run is as much wider as the racks have cores. `e3 rack list` shows each rack's resources and what is free. A run prints `[RACK] <task> → <rack>` when a rack claims a
task, `[RACK] <task> input transfer retried (2 of 5): <cause>` for a transfer
given another try, `[LOCAL] <task> (<reason>)` for a rack's work this machine
runs after all (`spill`, `no-rack-for-tier:<tier>`, or the rack's reason, such
as `input-transfer-failed: <cause>` or `guest-crashed: <detail>`, or
`memory-limit-exceeded: needs 3 GB, limit 2 GB` for work whose cap passes its
rule's limit or every rack's memory, or, under a policy that weighs fetches
(`--weigh-fetch`), `fetch-bound: 903 MB ≈ 90 s to fetch, ran 19 s` for a task
or unit whose closure the rack does not hold would take longer to fetch than
it last ran; a first run, with no run time recorded, follows its policy),
`[RACK] <task> waiting: needs 1 core and 4 GB, <rack> has 0 cores and 1 GB
free` for work queued with no rack having room for what it reserves,
`[RACK] <task> outgrew its 3 GB cap on <rack>: runs again under 4.5 GB` for a
split task's piece its rack stopped at its cap (a whole task fails instead:
`memory-limit-exceeded (cap 16 GB); raise --memory-limit or --size`),
`[RACK] <task> stopped on <rack> at 2.6 GB, its host short of memory: runs
again reserving 2.6 GB` for a piece a rack stopped to keep its host from
running out, as a local run's guard stops one, and ends
with `Rack summary: 1 task and 12 units on <rack> · 0 waited for capacity · 0
ran again · 1 transfer retried · 0 ran locally` (each task or unit once,
though it was leased again). A rack run also keeps
`rack/placement/<workspace>.beast2` in the repository: where each of its tasks
is (on a rack, queued for one, or run here after one), the racks' free cores
and its summary so far, rewritten whole as its work is placed (at most twice a
second) and written final at its end. `e3-ui` on the same local repository
reads it, and draws a `RACK` line and where each task runs on the workspace's
dashboard. It is no state: the workspace's next rack run rewrites it, a run
without a rack writes none, a record whose run was killed is not drawn, and a run's
first write removes what a killed writer of the same record left staged. On a rack that admits by
its resources a split task's pieces are queued together, booked by what each
reserves, and the rack's guard keeps them from running its host out of memory;
a first run's piece reserves e3's estimate, as a local run does, so it is as
wide as a later run and measures no piece first. A function call goes to a rack
only from `e3 call --rack`, and is fit for one as a task is: its runner's tier,
the environment it declares, and its program, scanned for host access (`[LOCAL]
fn:read_config (host-coupled:fs_read_file)`). A local API server's calls,
mutations and intake stay local. Stock runner
configurations qualify, and so does a task that declares a `python` or `node`
environment, with the project platform packages its runner names; commands, a
platform package with no environment (`non-stock-platform:<name>`) and
unscannable IR stay local. Host file/environment/network access stays local
unless a rule deliberately grants `--allow-host-access` and its resources exist
on the rack.

**A task that declares an environment** needs nothing new in its package. On a
rack whose agent composes environments (`environments` among its features in
`e3 rack list`; `Rack: <rack> (…, environments for x86_64-manylinux_2_28)` as
a run starts), the launching machine installs the environment a second time
for the rack's platform, with the same frozen installs, packs it as layers the
rack fetches through the hub, and prints `[ENV] 3f9a2b1c0d4e for
x86_64-manylinux_2_28: building` then `[ENV] 3f9a2b1c0d4e built in 48 s: 4
layers, 2.1 GB (1 new)`. No container runtime on either machine; nothing is
compiled for the rack; a second run builds nothing, and a change to the
project's code makes one small new layer. The layers are kept in the
repository's `rack/env-layers`, which `e3 repo gc` sweeps. On a rack that
composes environments over its tier (`environments-over-tier`), a python
environment is built over the tier's image, without an interpreter and
without what the image holds the same (`[ENV] … over py-datascience: building`,
`[ENV] … built in 41 s: 2 layers, 6.2 MB (2 new), 31 distributions from the
tier`); one whose lock leaves out the image's Python is built whole, and so is
one whose build over the image fails. torch
stays in the tier for a member that asks for it through
`elaraai-east-py-datascience[torch,lightning]` and lists no torch of its own:
its task runs over the `py-datascience` image, which holds it, whatever
platforms its runner names. ❗ What cannot go
stays local, with its reason on the task's `[LOCAL]` line: `environment:tools`
/ `environment:image` (its kind), `environment:windows-host` (a Windows
launching machine), `no-rack-for-environment:<tier>` (no rack composes them),
`environment:no-wheel:<package>` and `environment:native-package:<package>`
(nothing is compiled for another platform), `environment:pnpm` (a pnpm before
11, for another platform), `environment:build-failed` (the tool's message is
in `e3 task logs`; a watch's next run builds it again). A task's tier is its runner's: an `east-py` task runs
on `py-datascience` when its platforms name `east-py-datascience`, when the
environment it declares installs that platform or torch, as its sync installs
them (`elaraai-east-py-datascience`, `torch`), or when its rule says `--gpu`,
and on `py` otherwise; an `east-c` task runs on `c-datascience` when its
platforms name `east-c-datascience`, and on `c` otherwise. Only `--gpu` asks
for the rack's GPU, of an `east-py` task or an `east-c` task on
`c-datascience`, and it is refused for any other (`gpu-not-east-py`). A
`c-datascience` task that asks for one goes only to a rack whose report names
`c-datascience-gpu`; while none that does could hold it, it runs here
(`no-rack-holds:gpu`), whatever GPUs other racks of the tier have.
`py-datascience` work asks no such word. Work no rack of its tier takes runs
here, at once, or under `--rack-only` once two minutes have passed
(`no-rack-for-tier:<tier>`): it never falls back to `py`, which would send torch.

The listener serves HTTPS with the hub's own self-signed certificate, made on
first use and kept in `hub-tls.beast2`; a rack pins it by its SHA-256, which
enrollment prints, so TLS runs end to end through any relay or tunnel. The
usual path is an SSH reverse tunnel from the developer machine to a relay the
rack reaches, with the hub on the loopback (`--allow 127.0.0.1`) and the relay's
origin advertised. Removing the certificate file, with the hub stopped, makes a
new one, which every worker must then pin again. `--no-tls` is for a TLS
terminator in front of the hub; the hub refuses plain HTTP on a wildcard or
public address, or without `--allow`. A listener on every address needs
`--advertise-url` to enroll. `--data-origin <origin>` (repeated) names further
origins of the same listener, each its own connection through the tunnel, over
which the hub spreads the data URLs of a rack whose agent takes them, with the
advertised origin among them: one connection's TCP window bounds every
transfer in it. Each serves the listener's certificate; `--no-data-origins`
clears them.

The handoff targets a prepared independent worker VM with the matching verified
`e3-rack` release. Its `configure --allocation <host-provisioned-path>` prompts
for the source origin, the certificate SHA-256 for an HTTPS origin the hub
serves, the worker label and settings; `enroll --allocation <path>` prompts for
the one-time token. Origins, pins and credentials are encrypted together. A
plain-HTTP origin needs `--allow-vpn-http` on both commands and host
authorization for that exact endpoint, and belongs only on a path encrypted end
to end, such as an SSH tunnel, never across a VPN hub that decrypts traffic.
Never put a source address or token in worker command arguments or plaintext
files. The local mint intentionally displays its token; do not log that output.

Enrollment does not start services or authorize task claims. The local CLI
observes a new registration (optionally filtered by label); compare it with the
worker's result. Before a first heartbeat, status is `enrolled-not-started`.
After managed resume, a ready heartbeat advertises free plus occupied slots;
busy workers stay eligible. Fenced, draining or stopping workers withdraw their
capacity and show `unavailable`. After 45 seconds without a heartbeat, readiness
expires; lease polling cannot prolong it. Source boot approval, when required,
remains an additional gate. This advertisement does not authorize host resource
admission or removal of service/network quarantine.
Resources and mutable whole-GPU assignments belong to the host lifecycle, not
local enrollment flags. The companion accepts up to 32 mutually trusted sources
in one worker. After draining and stopping its services and sockets, use
`configure --allocation <path> --add-source`, confirm the shared trust boundary,
and enter the additional origin privately. It prints the new source UUID for
`enroll --allocation <path> --source <UUID>`; add `--allow-vpn-http` to both for a
plain-HTTP origin. All sources must be enrolled before startup. Each has its own identity,
client, cache and completion journal; actual execution shares one worker-wide
task/GPU limit. Per-source capacity reports are not additive reservations.
A worker is the trust boundary: a shared agent process can access all its
sources' credentials, so separate clients, and a cloud deployment and developer
hubs, need separate worker VMs. The hub keeps no task data; what a worker keeps
between tasks is its own policy, and an agent that keeps nothing works unchanged. Worker-local `source list --allocation <path>`
prints UUIDs/enrollment status; `--show-origins` adds origins only on a terminal.
After drain/stop and source-side revocation, `source remove` or `source reset`
with `--allocation <path> --source <UUID> --acknowledge-revocation` asks for UUID
confirmation. Reset prints a new UUID for fresh enrollment; old pending results
and caches stay in the retired namespace. Other sources and retained data are
preserved, and host endpoint policy must be reconciled before activation. The
flag acknowledges revocation; it does not revoke remotely.

Worker-local `registry status --allocation <path>` reports only whether encrypted
registry credentials are present; it can run while active and does not test access.
After drain/stop, `registry configure --allocation <path>` privately prompts for
username/token without re-entering settings. `registry clear --allocation <path>`
asks for the installation UUID and removes only the stored access. Both require
the same release, the writer lock and no unresolved enrollment/service transition;
they preserve current identities, rotations, settings, journals and cached data.
Credentials stay in the existing encrypted bundle, with no Docker login file.
A later activation receives them; services remain stopped and the next boot fenced.
Repeating configure with the same values or clear when absent does not write.
Clearing/replacing does not revoke a token remotely or purge cached images.

The companion's
`reconcile-services` applies a host-provided next allocation and service budgets
after a completed drain, with stopped units, the previous plan hash and exact
operation/boot binding. It retains ciphertext/journals and network quarantine;
it does not move a GPU, start a worker or change its executable release. For a
compatible release change, invoke the target verified executable's `switch-release`
with the same drain/plan bindings and unchanged resource budgets at the next
allocation generation. It checks both managed-state contracts, updates only the
runtime version in the current encrypted configuration, and preserves identities
and journals through interruption or downgrade. Both four-file releases must stay
available; a downgrade is a new operation, never a saved-state restore. Services
stay stopped and quarantined. If the selected release never resumed, the exact
recorded previous executable's `recover-release` binds the completed release
receipt, current plan and new operation at another generation increase. It
requires the original drain or a valid fenced journal with no operation at the
failed generation, verifies both releases' recorded hashes, and preserves current
credentials and journals. A prior resume attempt, even across reboot, refuses
recovery. General journal repair remains unfinished. Named host management, source aliases, network
activation, incompatible-state migrations and hardware acceptance remain
companion cloud #253 work. This and durable completion retry are implemented in
companion PR #254, separately from the original main protocol pin.

Policy is `<repo>/rack/policy.beast2`; hub state is `~/.e3/rack` (or
`E3_RACK_HOME`). A hub `dataflow run` starts exits after 15 idle minutes, and a
run waits up to 10 seconds for an enrolled rack to report healthy (with none
enrolled, or a policy that selects no task for a rack, it starts at once): run
`e3 rack hub` as a service, or set `--idle-exit 0`, for a hub racks can always
reach. A data URL lasts 15 minutes, which a transfer may use whole; an object is
at most 5 GiB. The hub serves one rack 32 transfers at once (one more is told
to ask again), and reads an object from a byte on (`Range`), so a transfer a slow
link cut short resumes; it keeps a rack's idle connection for 75 seconds. It
sends an object of up to 64 KiB in the reply that asks for it, rather than a URL
to be read in another round trip, to an agent that names the size it takes
(`x-e3-rack-inline-max`; its hello names `inline-objects`).
A hub and the e3 that calls it speak control protocol 7 exactly:
a hub an older e3 started is asked to exit once idle, and `e3 rack stop` with
that e3 replaces it now. A rack's agent and its source speak rack protocol 3:
an agent of another protocol is refused by name each time it asks, and
`e3 rack list` shows its rack as `incompatible: …; update the rack` until it is.
Agents must report bundled e3 at least the project's release. Infrastructure
failure falls back locally with a separate execution attempt, as does an
attempt the rack stopped on its own; the run's own cancellation and the task's
timeout never do. One cancelled subscriber does not stop work shared by other
sessions of the same canonical repository and e3 release.

**Programmatic attachment** (`@elaraai/e3-rack`)

| Signature | Description | Example |
| --- | --- | --- |
| `openRackRunner({ repoPath, workspace, storage, label, budget?, settings?, policy?, rackOnly?, selected?, unreachableWaitMs?, onPlacement?, onEnvironment? })` | Opens a runner/session; preserve the caller's existing budget and process settings, use `rackSlots` to extend orchestrator width, and close in `finally`. The runner's `runDetached` leases a call (`{ functionName }` names it) for the time its spec's limits give it; `rackCallTimeoutMs(policy, name)` is the time a `fn:<name>` rule gives a call, or null. `selected` takes every task and call to a rack whatever the policy's rules and `enabled` say, as `e3 run`/`e3 call --rack` do. Under `rackOnly`, work waits `unreachableWaitMs` (two minutes) for an unhealthy rack before it runs locally. `onPlacement` is told where each task, unit or call runs; `onEnvironment` that an environment's layers are being built for a rack, and what the build came to; `unattached` says why no session opened. `record(runId)`, once a dataflow run has started, keeps its placement record in `rack/placement/<workspace>.beast2` until `close()`, which writes it final. | `const rack = await openRackRunner({ repoPath, workspace: 'dev', storage, label: 'run', budget });` |
| `createDataflowRunnerFactory(options?)` | Pass to `createServer({ dataflowRunner })`; one session per API dataflow, using the server's shared budget. Explicit server opt-in overrides policy.enabled; rules still apply. | `const server = await createServer({ reposDir: './repos', dataflowRunner: createDataflowRunnerFactory() });` |

The API server's optional rack package is needed only for
`e3-api-server --repos ./repos --rack`. Portable handlers receive a runner
factory and do not import hub code. `tools` and `image` environments on a
rack, a local API server's calls on a rack, split calls on a rack, automatic
reconnect after hub restart, and where the work of a server's rack run is
placed (`e3-api-server --rack`, or a remote server) in `e3-ui`, are deferred;
`e3-ui` shows where a local `e3 dataflow run`'s work is placed.

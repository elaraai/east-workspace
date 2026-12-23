# e3-core

Programmatic API for e3 repository operations: repository, objects,
packages, workspaces, dataflow, executions. Plus the pluggable storage,
execution, and transfer backend interfaces.

This is the "libgit2" of e3 — everything `e3-cli` and `e3-api-server`
do is implemented here.

## Key abstractions

- `StorageBackend` — abstracts object/dataset-ref storage (local FS
  today; S3/DynamoDB or EFS in cloud deployments).
- `TaskRunner` — abstracts task execution. `LocalTaskRunner` spawns
  local processes; `MockTaskRunner` is used in tests.
- `DataflowOrchestrator` (e.g. `LocalOrchestrator`) — drives a
  resumable dataflow execution using a pluggable `ExecutionStateStore`
  (`InMemoryStateStore`, `FileStateStore`).
- `TransferBackend` — abstracts large-object upload/download for remote
  repos.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — e3 lib-level overview with the
  full concept glossary.

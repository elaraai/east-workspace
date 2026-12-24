# East LLM Development Standards

**MANDATORY for all East LLM development.**

This package is TypeScript alone: East types, platform function declarations
and the suites. Its implementations are `east-py-llm` and `east-c-llm`.

## TypeScript

- **Types** (`src/types.ts`): every type is exported there and under
  `LLM.Types`, with a doc comment saying what it is for. A type that depends on
  another East type is a function of it (`llmTypedResponseType(T)`). A field
  every runtime ignores is not added.
- **Functions** (`src/inference.ts`, `src/finetuning.ts`): one
  `East.platform` / `East.genericPlatform` each, named as both runtimes
  register it, and reached through `LLM` (`src/llm.ts`), whose generic members
  refuse a type JSON cannot describe before a program is built.
- **TypeDoc** on every export: `@param`, `@returns`, `@throws`, and an
  `@example` for a function.
- East values follow
  [`EAST_TS_INTEROP.md`](../../../../docs/conventions/EAST_TS_INTEROP.md).

## Tests

- `test/*.spec.ts` are export-only: they build and are exported here, and run
  in the runtimes. A case that holds only one runtime is not put in a suite
  both replay.
- Every function a spec exercises has an `example()` in the sibling
  `*.examples.ts` ([`EXAMPLES_AUTHORING.md`](../../../../docs/conventions/EXAMPLES_AUTHORING.md)).
- They run over the tiny model in `test/fixtures`, whose answers mean nothing:
  a test asserts the form of an answer, never what it says.

## Before a pull request

```bash
make -C libs/east-llm build test lint
make -C libs/east-py test-east-py-llm
make -C libs/east-c test-east-c-llm
make -C libs/east-plugin index        # when an example changed
```

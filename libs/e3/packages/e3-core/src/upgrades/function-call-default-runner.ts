/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade that carries kept function calls into the form in
 * which a call's runner may say that its function's author named none
 * (east-workspace#2101): `runner` gained the case `default`.
 *
 * A kept call's beast2 header names its whole type, and a decode refuses a
 * header whose type differs, so every call an earlier release filed is
 * rewritten, whatever its state. Each names a runner, and keeps it.
 *
 * Both forms are frozen. The one it reads is the one
 * `function-call-index-inputs` writes, as that step froze it; the one it writes
 * is that form with the case, frozen here. Nothing but an upgrade reads either:
 * the step reads what the releases before it wrote and writes what it shipped,
 * however the kept call changes after.
 *
 * @packageDocumentation
 */

import {
  NullType, StructType, VariantType, decodeBeast2For, encodeBeast2For, isTypeValueEqual, readBeast2Type, toEastTypeValue, type ValueTypeOf,
} from '@elaraai/east';
import { OBJECT_CONCURRENCY } from '../concurrency.js';
import type { RepositoryUpgrade } from '../storage/interfaces.js';
import { FunctionCallJobWithIndexInputsType } from './function-call-index-inputs.js';
import { workInParts } from './parts.js';

/**
 * A kept call as this upgrade writes it, frozen: the form the releases before
 * it stored, whose runner may be `default`.
 *
 * @internal
 */
export const FunctionCallJobWithDefaultRunnerType = StructType({
  ...FunctionCallJobWithIndexInputsType.fields,
  runner: VariantType({ ...FunctionCallJobWithIndexInputsType.fields.runner.cases, default: NullType }),
});

const BEFORE_TYPE = toEastTypeValue(FunctionCallJobWithIndexInputsType);
const decodeBefore = decodeBeast2For(FunctionCallJobWithIndexInputsType);
const encodeWith = encodeBeast2For(FunctionCallJobWithDefaultRunnerType);

/** The name a repository's record keeps once the upgrade is applied. */
export const FUNCTION_CALL_DEFAULT_RUNNER = 'function-call-default-runner';

/** A kept call in the form before this upgrade, or null for bytes of any
 *  other form, or that do not decode. */
function beforeDefaultRunner(bytes: Uint8Array): ValueTypeOf<typeof FunctionCallJobWithIndexInputsType> | null {
  try {
    return isTypeValueEqual(readBeast2Type(bytes), BEFORE_TYPE) ? decodeBefore(bytes) : null;
  } catch {
    return null;
  }
}

/**
 * Rewrites every function call a repository keeps in the form in which a
 * call's runner may be `default`: one an earlier release filed names a runner,
 * and is otherwise as it was.
 *
 * @remarks
 * Every call is read as it is stored, through the repository's call store
 * (`StorageBackend.calls`, `FunctionCallStore.readStored`), so the upgrade goes
 * through every backend's store alike, and written back through the stored
 * call's own `replace`. A call past its lifetime is carried too: its store
 * forgets it at its next read, as it would have. A call already in the form
 * this upgrade writes is left as it is; and so is one in neither form, which a
 * crash or a failing disk left, and which a read refuses as it did before.
 *
 * A unit of the step is a call. The units go in the order of their keys,
 * `<workspace>/<id>`, {@link OBJECT_CONCURRENCY} at once, and a part stops
 * between batches once its time is up, with the key of the last call it
 * carried as its cursor.
 */
export const functionCallDefaultRunner: RepositoryUpgrade = {
  name: FUNCTION_CALL_DEFAULT_RUNNER,
  async apply(storage, repo, at, until) {
    const units = (await storage.calls.readStored(repo)).map((stored) => ({ key: `${stored.workspace}/${stored.id}`, unit: stored }));
    return workInParts(units, at, until, OBJECT_CONCURRENCY, async (stored) => {
      const bytes = await stored.read();
      const earlier = bytes === null ? null : beforeDefaultRunner(bytes);
      if (earlier !== null) await stored.replace(encodeWith(earlier));
    });
  },
};

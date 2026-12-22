/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade that gives every manual load a repository keeps its
 * place among its workspace's (#2057): the order loads were sent in, which a
 * store gives each as it takes it. An earlier release ran them in the order of
 * their ids, whose times are the clocks of the callers that made them, so that
 * is the order the loads it kept are given places in.
 *
 * A stored load's beast2 header names its whole type, and a decode refuses a
 * header whose type differs, so every load an earlier release kept is
 * rewritten, whatever its state.
 *
 * Both forms are frozen here. Nothing but an upgrade reads either: the step
 * reads what the releases before it wrote and writes what it shipped, however
 * the stored load changes after.
 *
 * @packageDocumentation
 */

import {
  BooleanType, DateTimeType, IntegerType, NullType, OptionType, StringType, StructType, VariantType,
  decodeBeast2For, encodeBeast2For, isTypeValueEqual, readBeast2Type, toEastTypeValue, type EastTypeValue,
} from '@elaraai/east';
import { OBJECT_CONCURRENCY } from '../concurrency.js';
import type { RepositoryUpgrade, StoredRecordLoad } from '../storage/interfaces.js';
import { compareUnitKeys, workInParts } from './parts.js';

/** What a stored load holds beside its id and its place, as both forms do. */
const LOAD_FIELDS = {
  workspace:     StringType,
  record:        StringType,
  source:        StringType,
  deliveryHash:  StringType,
  deliveryBytes: OptionType(IntegerType),
  actor:         StringType,
  force:         BooleanType,
  verbose:       BooleanType,
  state:         VariantType({
    queued:    NullType,
    running:   NullType,
    committed: StructType({ commitHash: StringType, stateHash: StringType, cached: BooleanType }),
    noop:      StructType({ commitHash: OptionType(StringType), stateHash: StringType, cached: BooleanType }),
    invalid:   StructType({ message: StringType }),
    failed:    StructType({ exitCode: IntegerType, stderr: StringType }),
    conflict:  StructType({ attempts: IntegerType, detail: OptionType(StringType) }),
    cancelled: StructType({ by: OptionType(StringType) }),
    lost:      StructType({ message: StringType }),
  }),
  execution:     OptionType(StructType({ taskHash: StringType, inputsHash: StringType, executionId: StringType })),
  queuedAt:      DateTimeType,
  startedAt:     OptionType(DateTimeType),
  endedAt:       OptionType(DateTimeType),
  expiresAt:     DateTimeType,
  leaseOwner:    OptionType(StringType),
  leaseUntil:    OptionType(DateTimeType),
  cancel:        OptionType(StructType({ by: OptionType(StringType), at: DateTimeType })),
  keep:          StructType({ succeeded: IntegerType, failed: IntegerType }),
} as const;

/** A stored load in the form before this upgrade, frozen. @internal */
export const RecordLoadBeforePlacesType = StructType({ id: StringType, ...LOAD_FIELDS });
/** A stored load in the form this upgrade writes, frozen. @internal */
export const RecordLoadWithPlaceType = StructType({ id: StringType, place: IntegerType, ...LOAD_FIELDS });

const BEFORE_TYPE = toEastTypeValue(RecordLoadBeforePlacesType);
const decodeBefore = decodeBeast2For(RecordLoadBeforePlacesType);
const encodeWith = encodeBeast2For(RecordLoadWithPlaceType);

/** The name a repository's record keeps once the upgrade is applied. */
export const RECORD_LOAD_PLACES = 'record-load-places';

/** Whether a stored load's header names a form's type; false for bytes whose
 *  header does not read. */
function isForm(bytes: Uint8Array, type: EastTypeValue): boolean {
  try {
    return isTypeValueEqual(readBeast2Type(bytes), type);
  } catch {
    return false;
  }
}

/** Rewrites a load of the form before this upgrade at its place. */
async function placeLoad(stored: StoredRecordLoad, place: bigint): Promise<void> {
  const bytes = await stored.read();
  if (bytes === null || !isForm(bytes, BEFORE_TYPE)) return;
  let earlier: ReturnType<typeof decodeBefore>;
  try {
    earlier = decodeBefore(bytes);
  } catch {
    return;
  }
  await stored.replace(encodeWith({ ...earlier, place }));
}

/**
 * Rewrites every manual load a repository keeps at its place among its
 * workspace's, in the order of their ids: the order an earlier release ran them
 * in.
 *
 * @remarks
 * Every load is read as it is stored, through the repository's load store
 * (`StorageBackend.loads`, `RecordLoadStore.readStored`), so the upgrade goes
 * through every backend's store alike, and written back through the stored
 * load's own `replace`. A load's place is its position among all its workspace
 * keeps, whatever their form, so a step cut short and taken up again gives each
 * the place it would have had: the repository is held still, and no load comes
 * or goes while it runs. One past its retention is carried too, and one in
 * neither form, which a crash or a failing disk left, stays as it is.
 *
 * A unit of the step is a load. The units go in the order of their keys,
 * `<workspace>/<id>`, {@link OBJECT_CONCURRENCY} at once, and a part stops
 * between batches once its time is up, with the key of the last load it carried
 * as its cursor.
 */
export const recordLoadPlaces: RepositoryUpgrade = {
  name: RECORD_LOAD_PLACES,
  async apply(storage, repo, at, until) {
    const loads = (await storage.loads.readStored(repo))
      .map((stored) => ({ key: `${stored.workspace}/${stored.id}`, stored }))
      .sort((a, b) => compareUnitKeys(a.key, b.key));
    const placed = new Map<string, bigint>();
    const units = loads.map(({ key, stored }) => {
      const place = (placed.get(stored.workspace) ?? 0n) + 1n;
      placed.set(stored.workspace, place);
      return { key, unit: { stored, place } };
    });
    return workInParts(units, at, until, OBJECT_CONCURRENCY, ({ stored, place }) => placeLoad(stored, place));
  },
};

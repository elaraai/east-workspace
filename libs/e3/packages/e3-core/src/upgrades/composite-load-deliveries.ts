/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade that makes what a composite record's ref says of its
 * loads what a run now asks of it, so the first run of this release gives no
 * `source.load` a delivery an earlier release gave it (#2053):
 *
 * - `$load.<source>` names a record feed's delivery by the record's rows. An
 *   earlier release named it by the record's state, which is another object
 *   once the record gains an index, and so for every record that has one.
 * - `$pending` names no `source.load` that holds a delivery. An earlier
 *   release's deploy marked every load whose object changed, and its next run
 *   gave each its last delivery again.
 *
 * Both are values of slots a dataset ref holds, whose types do not change. A
 * release from before the step would find neither as it left it, and give the
 * delivery again; the step in the repository's record refuses it.
 *
 * @packageDocumentation
 */

import {
  DictType, OptionType, StringType, StructType, decodeBeast2For, decodeEastIR, isTypeValueStructurallyEqual, readBeast2Type, toEastTypeValue, variant,
} from '@elaraai/east';
import { WorkspaceRecordType, decodePackageObject, decodeRecordObject, type RecordObject } from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY } from '../concurrency.js';
import { ObjectNotFoundError } from '../errors.js';
import type { RepositoryUpgrade, StorageBackend } from '../storage/interfaces.js';
import { workInParts } from './parts.js';

/** A plain record's state as this upgrade reads it, frozen. */
const FrozenRecordStateType = StructType({
  kind: StringType,
  primary: StringType,
  indexes: DictType(StringType, StructType({ manifest: StringType, index: StringType })),
});

/** A composite record's state as this upgrade reads it, frozen. */
const FrozenCompositeStateType = StructType({
  kind: StringType,
  primary: StringType,
  sources: DictType(StringType, StringType),
  indexes: DictType(StringType, StructType({
    index: StringType,
    sources: DictType(StringType, StringType),
    merged: OptionType(StringType),
  })),
});

/** The two forms of a state, each with the tag its `kind` holds. */
const STATE_FORMS = [
  { kind: '$record', type: toEastTypeValue(FrozenRecordStateType), decode: decodeBeast2For(FrozenRecordStateType) },
  { kind: '$composite_record', type: toEastTypeValue(FrozenCompositeStateType), decode: decodeBeast2For(FrozenCompositeStateType) },
] as const;

/** The most of an object read to tell a state, which is a small one. */
const STATE_BYTES = 1024 * 1024;

const PENDING = '$pending';
const DELIVERY = /^\$load\.([A-Za-z_][A-Za-z0-9_]*)$/;

/** The name a repository's record keeps once the upgrade is applied. */
export const COMPOSITE_LOAD_DELIVERIES = 'composite-load-deliveries';

/** An object's first bytes, or `null` for one gc has taken: nothing roots a
 *  delivery its feed has moved on from. A store that does not answer fails the
 *  step, which is run again. */
async function readHeld(storage: StorageBackend, repo: string, hash: string, length?: number): Promise<Uint8Array | null> {
  try {
    return length === undefined ? await storage.objects.read(repo, hash) : await storage.objects.readRange(repo, hash, 0, length);
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return null;
    throw err;
  }
}

/** What bytes decode to, or `null` for bytes in no form this step reads, which
 *  it leaves as they are. */
function decoded<T>(bytes: Uint8Array | null, decode: (bytes: Uint8Array) => T | null): T | null {
  if (bytes === null) return null;
  try {
    return decode(bytes);
  } catch {
    return null;
  }
}

/** The rows a record's state names; `null` for an object that is no state. */
async function rowsOfState(storage: StorageBackend, repo: string, hash: string): Promise<string | null> {
  return decoded(await readHeld(storage, repo, hash, STATE_BYTES), (bytes) => {
    const type = readBeast2Type(bytes);
    const form = STATE_FORMS.find((each) => isTypeValueStructurallyEqual(type, each.type));
    const state = form?.decode(bytes);
    return state !== undefined && state.kind === form!.kind ? state.primary : null;
  });
}

/** The records a workspace's package declares, by ref path; none when the
 *  workspace has no package, or one this release does not read, which is
 *  deployed again before anything runs. */
async function declaredRecords(storage: StorageBackend, repo: string, workspace: Uint8Array): Promise<Map<string, RecordObject>> {
  const records = new Map<string, RecordObject>();
  const deployed = decoded(workspace, decodeBeast2For(WorkspaceRecordType));
  if (deployed?.type !== 'some') return records;
  const pkg = decoded(await readHeld(storage, repo, deployed.value.packageHash), decodePackageObject);
  for (const hash of pkg?.records.values() ?? []) {
    const record = decoded(await readHeld(storage, repo, hash), decodeRecordObject);
    if (record !== null) records.set(record.path, record);
  }
  return records;
}

/** Whether a source of a record is a `source.load`, whose body takes the rows
 *  it holds beside the delivery and what it emits. */
async function changesItsRows(storage: StorageBackend, repo: string, record: RecordObject | undefined, source: string): Promise<boolean> {
  const declared = record?.sources.get(source);
  if (declared?.kind.type !== 'load') return false;
  const body = decoded(await readHeld(storage, repo, declared.kind.value.bodyIr), decodeEastIR);
  const type = body?.ir.value.type;
  return type?.type === 'Function' && type.value.inputs.length === 3;
}

/**
 * Rewrites the load slots of every composite record of a repository into what
 * this release asks of them.
 *
 * @remarks
 * A unit of the step is a workspace, whose refs are read in one call and
 * written only where a slot changes. A ref already in the new form names no
 * state and holds no such mark, so a part a crash cut short is run again.
 */
export const compositeLoadDeliveries: RepositoryUpgrade = {
  name: COMPOSITE_LOAD_DELIVERIES,
  async apply(storage, repo, at, until) {
    const units = [...await storage.refs.workspaceReadAll(repo)].map(([name, record]) => ({ key: name, unit: { name, record } }));
    return workInParts(units, at, until, OBJECT_CONCURRENCY, async ({ name, record }) => {
      let declared: Map<string, RecordObject> | undefined;
      for (const [path, ref] of await storage.datasets.readAll(repo, name)) {
        if (ref.type !== 'value') continue;
        const versions = new Map(ref.value.versions);
        const given = new Set<string>();
        let changed = false;
        for (const [slot, delivery] of ref.value.versions) {
          const source = DELIVERY.exec(slot)?.[1];
          if (source === undefined) continue;
          given.add(source);
          const rows = await rowsOfState(storage, repo, delivery);
          if (rows === null) continue;
          versions.set(slot, rows);
          changed = true;
        }
        const pending = (versions.get(PENDING) ?? '').split(',').filter((source) => source !== '');
        const left: string[] = [];
        for (const source of pending) {
          if (given.has(source)) {
            declared ??= await declaredRecords(storage, repo, record);
            if (await changesItsRows(storage, repo, declared.get(path), source)) continue;
          }
          left.push(source);
        }
        if (left.length < pending.length) {
          if (left.length === 0) versions.delete(PENDING);
          else versions.set(PENDING, left.join(','));
          changed = true;
        }
        if (changed) await storage.datasets.write(repo, name, path, variant('value', { hash: ref.value.hash, versions }));
      }
    });
  },
};

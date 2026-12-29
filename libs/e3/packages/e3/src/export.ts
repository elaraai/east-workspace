/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Export functionality for e3 packages.
 *
 * Exports a package definition to a .zip bundle that can be imported
 * into an e3 repository. The bundle holds a repository's own forms, and the
 * release that exported it:
 * - `release.beast2` - the release of e3 that exported it, a String, first
 * - `packages/<name>/<version>.beast2` - the package ref: the package object's hash, a String
 * - `objects/<ab>/<cdef...>.beast2` - content-addressed objects
 */

import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { createHash } from 'node:crypto';
import yazl from 'yazl';
import { variant, some, none, BlobType, StringType, compareFor, encodeBeast2For, encodeEastIR, EastIR, AsyncEastIR, printIdentifier, SortedMap, toEastTypeValue, linkImports, type EastType, type FunctionManifest, type LinkedImport } from '@elaraai/east';
import type { Before, Structure, PackageObject, DatasetRef, DatasetSourceWire, FunctionObject, LoopSource, LoopStepTask, MigrationObject, MutationObject, RecordIndexObject, RecordObject, RecordSourceObject, TaskObject, TaskOutputKind, CollectionManifestEntry } from '@elaraai/e3-types';
import { COLLECTION_MANIFEST_KIND, COMPOSITE_RECORD_STATE_KIND, CompositeRecordStateType, E3_RELEASE, PackageObjectType, TASK_OBJECT_KIND, TaskObjectType, FunctionObjectType, MigrationObjectType, MutationObjectType, RecordIndexObjectType, RecordObjectType, decodeCollectionManifest, encodeCollectionManifest, encodeDatasetBlob, pathToString, treePathToRefPath } from '@elaraai/e3-types';
import { buildMutationProgram, builtIndex, hasKeyedDelta, indexBuildProgram, migrationProgram, sourceLoadDeltaProgram, sourceLoadPrimaryProgram, summaryMergeProgram, summed, type GeneratedProgram } from './record-programs.js';
import { readDatasetFileHeader } from './dataset-file.js';
import type { AsyncIRBundle, IRBundle, LoopSourceDef, LoopStepTaskDef, PackageDef, PackageItem, TaskDef } from './types.js';
import { INDEX_PURITY, LOAD_PURITY, MIGRATION_PURITY, MUTATION_PURITY, bundleOf, checkPureIR } from './record-guards.js';
import { expandedInputs } from './index-input.js';
import { CONDITION_PURITY } from './loop.js';
import { compositeSourceNames, isCompositeRecord } from './record-composite.js';
import { runnerProvides, runnerToVariant, type Runner } from './runner.js';
import { captureEnvironment, captureAutoEnvironment, type BuiltSdists, type CaptureEvent } from './environment-capture.js';
import { importedFunctions, resolveFunctionManifests, type ImportReference, type ResolveEvent } from './functions-resolve.js';
import type { EnvironmentDecl } from './environment.js';

/** An environment's files ride the object store as beast2 Blobs of their bytes. */
const encodeFile = encodeBeast2For(BlobType);

/**
 * Exports a package to a .zip bundle.
 *
 * The bundle can be imported into an e3 repository using `e3 package import`.
 * It contains all objects needed for the package, plus the package ref at
 * `packages/<name>/<version>.beast2`, as a repository keeps one.
 *
 * @param pkg - The package to export
 * @param outputPath - Path to write the .zip file
 * @param options - Optional progress callback (see {@link ExportOptions})
 *
 * @example
 * ```ts
 * await e3.export(pkg, './my-package-1.0.0.zip');
 * ```
 */
/**
 * One export progress event (#311, #652). `capture` events surface the
 * per-member environment-artifact builds (`uv build --sdist` / `npm pack`)
 * that dominate multi-package export time; `functions` events, each
 * imported workspace package whose manifest the export produced itself.
 */
export type ExportEvent = ({ kind: 'capture' } & CaptureEvent) | ({ kind: 'functions' } & ResolveEvent);

/** Export options (#311, #628, #652). */
export interface ExportOptions {
  /** Progress callback — receives one event per captured environment member and per resolved import package. */
  onEvent?: (event: ExportEvent) => void;
  /**
   * Function manifests (#628) built elsewhere — what `east-py
   * export-functions` / `east-node export-functions` write, decoded
   * (`decodeFunctionManifest`) — for packages that are not members of this workspace (a
   * published package, another repo). A package this workspace holds needs
   * none: every `East.importFunction` naming a member of the governing uv or
   * npm workspace is exported from that member itself at export time (#652 —
   * `east-py export-functions` on a python member's `east_functions`,
   * `east-node export-functions` on a node member's built `./functions`
   * entry). An explicit manifest wins for its package. Each import is checked for
   * exact type equality and embedded as pure IR; its platform dependencies
   * must be provided by the consuming task's runner (see `runnerProvides`).
   */
  functions?: readonly FunctionManifest[];
  /**
   * Cores: how many workspace packages export their functions at once, a
   * process each (#1459; default: the CPUs available).
   */
  cores?: number;
}

// Named export_ to avoid conflict with reserved word
export async function export_<D extends Record<string, unknown>>(pkg: PackageDef<D>, outputPath: string, options?: ExportOptions): Promise<void> {
  const onCapture = options?.onEvent === undefined
    ? undefined
    : (e: CaptureEvent) => options.onEvent!({ kind: 'capture', ...e });
  const partialPath = `${outputPath}.partial`;

  // Cross-language imports (#628): every East.importFunction in a task's,
  // function's, mutation's, index's or migration's IR resolves against a
  // manifest and embeds as
  // pure IR — the deployed program needs no exporting language at run
  // time. The manifests are the ones given, plus one produced here for
  // every imported package that is a member of this uv or npm workspace
  // (#652): the reference names the package, and that is all the author
  // writes. Each owner links against the manifests exported for ITS
  // runner, whose packages must provide what the embedded functions'
  // platform calls need.
  const explicit = options?.functions ?? [];
  const references: ImportReference[] = [];
  const refer = (bundle: IRBundle | AsyncIRBundle, owner: string, runner: Runner | undefined): void => {
    for (const [name, functions] of importedFunctions(bundle.ir)) references.push({ package: name, functions: [...functions], owner, runner });
  };
  // A task's program, and the functions its output kind folds with. A loop
  // runs no program of its own: its step's tasks do, and its condition's, each
  // named after the loop.
  const referTask = (item: TaskDef, owner: string): void => {
    if (item.body.kind === 'east') refer(item.body.program, owner, item.runner);
    if (item.body.kind === 'loop') {
      for (const step of loopStepTasks(item)) referTask(step.task, stepOwner(item, step));
    }
    if (item.outputKind?.kind === 'dict' && item.outputKind.merge !== undefined) refer(item.outputKind.merge, owner, item.runner);
    if (item.outputKind?.kind === 'fold') refer(item.outputKind.combine, owner, item.runner);
  };
  for (const item of pkg.contents) {
    if (item.kind === 'task') referTask(item, `task "${item.name}"`);
  }
  for (const [fname, fdef] of Object.entries(pkg.functions)) refer(fdef.body, `function "${fname}"`, fdef.runner);
  for (const [rname, rdef] of Object.entries(pkg.records)) {
    // Lower each index's functions once per record rather than per mutation.
    const indexBundles = Object.entries(rdef.indexes).map(([iname, idef]) => ({
      iname,
      idef,
      key: bundleOf(idef.keyFn),
      value: idef.valueFn !== undefined ? bundleOf(idef.valueFn) : undefined,
    }));
    for (const [mname, mdef] of Object.entries(rdef.mutations)) {
      const owner = `mutation "${rname}.${mname}"`;
      if (mdef.body !== undefined) refer(mdef.body, owner, mdef.runner);
      // A Dict record's mutation program embeds every index's key and value
      // functions and links them under the mutation's runner, so index imports
      // must also be resolved for each mutation's runner.
      if (rdef.type.type === 'Dict') {
        for (const { key, value } of indexBundles) {
          refer(key, owner, mdef.runner);
          if (value !== undefined) refer(value, owner, mdef.runner);
        }
      }
    }
    for (const { iname, idef, key, value } of indexBundles) {
      const owner = `index "${rname}.${iname}"`;
      refer(key, owner, idef.runner);
      if (value !== undefined) refer(value, owner, idef.runner);
    }
    if (isCompositeRecord(rdef)) {
      for (const [sname, sdef] of Object.entries(rdef.sources)) {
        if (sdef.kind !== 'load') continue;
        const owner = `load "${rname}.${sname}"`;
        refer(sdef.body, owner, sdef.runner);
        // A `source.load`'s delta program embeds every index's key/value functions under the load's runner.
        if (sdef.mode === 'replace') continue;
        for (const { key, value } of indexBundles) {
          refer(key, owner, sdef.runner);
          if (value !== undefined) refer(value, owner, sdef.runner);
        }
      }
    }
    for (const step of rdef.migrations) refer(step.body, `migration "${rname}.${step.name}"`, step.runner);
  }
  const manifests = await resolveFunctionManifests(references, explicit, process.cwd(), {
    ...(options?.cores !== undefined && { cores: options.cores }),
    ...(options?.onEvent !== undefined && { onEvent: (e: ResolveEvent) => options.onEvent!({ kind: 'functions', ...e }) }),
  });
  const link = (
    bundle: IRBundle | AsyncIRBundle,
    owner: string,
    runner: Runner | undefined,
    purity?: { async: string; platform: string },
  ): IRBundle | AsyncIRBundle => {
    const { ir, imports, sourceMap } = linkImports(bundle, manifests.forOwner(runner));
    if (imports.length === 0) {
      if (purity !== undefined) checkPureIR(owner, bundle, purity);
      return bundle;
    }
    // The linked function, sync or async as its bundle was.
    let linked: IRBundle | AsyncIRBundle;
    if (ir.type === 'Function') linked = new EastIR<EastType[], EastType>(ir);
    else if (ir.type === 'AsyncFunction') linked = new AsyncEastIR<EastType[], EastType>(ir);
    else throw new Error(`${owner}: linking its imports gave no function`);
    // Re-check purity after inlining imports so East.importFunction cannot
    // smuggle platform calls or async code into deterministic record programs.
    if (purity !== undefined) checkPureIR(owner, linked, purity);
    checkImportPlatforms(imports, runner, owner);
    // The importer's map with the embedded functions' locations added, so a
    // task's error trace and profile name the exporter's source (#1271).
    linked.source_map = sourceMap;
    return linked;
  };

  // Create zip file, the release exporting it first, so an import meets it
  // before anything
  const zipfile = new yazl.ZipFile();
  zipfile.addBuffer(Buffer.from(encodeBeast2For(StringType)(E3_RELEASE)), 'release.beast2', { mtime: DETERMINISTIC_MTIME });

  // Initialize empty package object that we'll populate as we iterate
  const tasks = new SortedMap<string, string>(); // name -> task object hash
  const structures = new Map<string, Structure>(); // path -> structure (parallel to tree hierarchy)
  const refs = new SortedMap<string, DatasetRef>(); // refPath -> DatasetRef
  // Unresolved sources: refPath -> descriptor. A `file` input puts the
  // DESCRIPTOR in the package and leaves its ref unassigned; deploy resolves it
  // on the machine that actually has the bytes.
  const sources = new SortedMap<string, DatasetSourceWire>();

  // Resolve environment declarations to content-addressed EnvironmentSpec
  // objects, once per distinct declaration per export run (a project capture
  // shells out to uv/npm — identical declarations must not re-build).
  // Environment spec hashes, memoized per distinct decl/derivation key (a
  // capture shells out to uv/npm). '' marks a key that resolved to "no
  // environment", so it is neither re-derived nor mistaken for a cache miss.
  const environmentHashes = new Map<string, string>();
  // Each local python package's sdist, built once in the export: environments
  // of one declaration whose runners name other stock platforms share it
  const builtSdists: BuiltSdists = new Map();
  const cachedEnvHash = (key: string, capture: () => Uint8Array | null): string | null => {
    let hash = environmentHashes.get(key);
    if (hash === undefined) {
      const specData = capture();
      hash = specData === null ? '' : addObject(zipfile, Buffer.from(specData));
      environmentHashes.set(key, hash);
    }
    return hash === '' ? null : hash;
  };
  const environmentHashFor = (decl: EnvironmentDecl | undefined, runner: Runner | undefined, owner: string): string | null => {
    // The stock platform packages an east-py runner names beside its custom
    // ones: a python workspace member's environment installs them too, so
    // they are part of what it is
    const stock = runner === undefined || runner.runtime !== 'east-py' ? []
      : (runner.platforms ?? []).flatMap((p): string[] => (typeof p === 'string' ? [p] : [])).sort();
    // An explicit `environment` wins (and is the only path to tools/image).
    if (decl) {
      const key = `decl:${JSON.stringify(decl)}${'python' in decl ? `:${stock.join(',')}` : ''}`;
      return cachedEnvHash(key, () => captureEnvironment(decl, owner, (file) => addObject(zipfile, Buffer.from(encodeFile(file))), onCapture, stock, builtSdists));
    }
    // Otherwise derive it from the runner's `{ custom }` platform references, so
    // a project split into workspace packages gets per-package change-detection
    // granularity with no hand-written `environment`.
    if (!runner || runner.runtime === 'custom') return null;
    const customs = (runner.platforms ?? [])
      .filter((p): p is { custom: string } => typeof p === 'object' && p !== null && 'custom' in p)
      .map((p) => p.custom);
    if (customs.length === 0) return null;
    const key = `auto:${runner.runtime}:${[...customs].sort().join(',')}:${stock.join(',')}`;
    return cachedEnvHash(key, () => captureAutoEnvironment(runner.runtime, customs, process.cwd(), owner, (file) => addObject(zipfile, Buffer.from(encodeFile(file))), onCapture, stock, builtSdists));
  };
  const resolveEnvironment = (decl: EnvironmentDecl | undefined, runner: Runner | undefined, owner: string): variant<'some', string> | variant<'none', null> => {
    const hash = environmentHashFor(decl, runner, owner);
    return hash === null ? none : some(hash);
  };

  // Tasks are serialized and written as they are met: the program and the
  // functions the output kind folds with are objects of their own, each linked
  // against the task's runner, and the task object names them. A loop's step
  // tasks are written the same way, as task objects of their own whose inputs
  // and output name no dataset: the loop gives each its inputs, and takes its
  // output. Each task's hash is kept by its definition, since the task that
  // collects a loop's steps names the loop's. A loop's condition is checked
  // pure again here, once the functions it imports are embedded in it: the
  // check `e3.while` made let an import through, unresolved.
  const written = new Map<TaskDef, string>();
  const writeTask = (item: TaskDef, owner: string, label: string, step: boolean, purity?: { async: string; platform: string }): string => {
    const irObject = (bundle: IRBundle | AsyncIRBundle): string =>
      addObject(zipfile, Buffer.from(encodeEastIR(link(bundle, owner, item.runner, purity))));

    let outputKind: TaskOutputKind;
    const kind = item.outputKind;
    switch (kind?.kind) {
      case undefined: outputKind = variant('value', null); break;
      case 'array': outputKind = variant('array', null); break;
      case 'set': outputKind = variant('set', null); break;
      case 'dict': outputKind = variant('dict', { merge: kind.merge === undefined ? none : some(irObject(kind.merge)) }); break;
      case 'fold':
        outputKind = variant('fold', {
          zero: addObject(zipfile, Buffer.from(encodeBeast2For(kind.type)(kind.zero))),
          combine: irObject(kind.combine),
        });
        break;
    }

    let body: TaskObject['body'];
    let runner = runnerToVariant(item.runner);
    switch (item.body.kind) {
      case 'east':
        body = variant('east', { program: irObject(item.body.program), before: [] });
        break;
      case 'command':
        // A custom task's command builds an argv and calls no function, so it
        // is encoded unlinked. The command is what runs, so the task's runner
        // is the custom runtime with an empty one.
        body = variant('command', { commandIr: addObject(zipfile, Buffer.from(encodeEastIR(item.body.command))) });
        runner = variant('custom', { command: [] });
        break;
      case 'loop': {
        // A loop runs no program of its own, so its runner is a command's
        runner = variant('custom', { command: [] });
        const loop = item.body.loop;
        const stepTask = (each: LoopStepTaskDef, owner = stepOwner(item, each), purity?: { async: string; platform: string }): LoopStepTask => ({
          name: each.name,
          task: writeTask(each.task, owner, `${item.name}.${each.name}`, true, purity),
          inputs: each.inputs.map(loopSource),
        });
        body = variant('loop', {
          state: BigInt(loop.state),
          over: loop.over === null ? none : some(BigInt(loop.over)),
          max: loop.max === null ? none : some(BigInt(loop.max)),
          condition: loop.condition === null ? none : some(stepTask(loop.condition, `e3.while '${item.name}': its condition`, CONDITION_PURITY)),
          tasks: loop.tasks.map((each) => stepTask(each)),
          next: BigInt(loop.next),
          part: loop.part === null ? none : some(BigInt(loop.part)),
        });
        break;
      }
      case 'collect': {
        // The loop is written first: what collects its steps reads its state
        const loopHash = written.get(item.body.loop);
        if (loopHash === undefined) {
          throw new Error(`${owner} collects the output of loop "${item.body.loop.name}", which the package does not hold before it`);
        }
        body = variant('collect', { loop: loopHash, type: toEastTypeValue(item.output.type) });
        break;
      }
    }

    const taskObject: TaskObject = {
      kind: TASK_OBJECT_KIND,
      body,
      runner,
      // An index is read through its record's dataset, and composite entry
      // indexes expand into one per-source TaskInput per declared source. A
      // step task's inputs name no dataset: only how its work splits over one.
      inputs: expandedInputs(item.inputs).map((expanded): TaskObject['inputs'][number] => {
        const partition: TaskObject['inputs'][number]['partition'] = expanded.kind === 'partition'
          ? some(variant('cut', { by: [...expanded.input.by] }))
          : expanded.kind === 'forEach' ? some(variant('each', null)) : none;
        if (step) return { path: [], index: none, source: none, partition };
        return expanded.kind === 'partition' || expanded.kind === 'forEach'
          ? { path: expanded.input.dataset.path, index: none, source: none, partition }
          : expanded.kind === 'index'
            ? { path: expanded.input.record.path, index: some(expanded.input.index.name), source: expanded.source === null ? none : some(expanded.source), partition }
            : { path: expanded.dataset.path, index: none, source: none, partition };
      }),
      output: { path: step ? [] : item.output.path, kind: outputKind },
      role: item.role,
      environment: resolveEnvironment(item.environment, item.runner, label),
    };
    const hash = addObject(zipfile, Buffer.from(encodeBeast2For(TaskObjectType)(taskObject)));
    written.set(item, hash);
    return hash;
  };

  // Create root structure as first entry
  structures.set('', variant('struct', new SortedMap()));

  // Iterate over package contents and write each object
  // Contents are topologically sorted, so dependencies come before dependents
  for (const item of pkg.contents) {
    if (item.kind === "datatree") {
      // Trees are accumulated in the structure map

      // Get parent structure
      const parentPath = pathToString(item.path.slice(0, -1));

      const parentStructure = structures.get(parentPath);
      if (!parentStructure || parentStructure.type !== 'struct') {
        throw new Error(`Missing or invalid parent structure at path: ${parentPath}`);
      }

      // Add this tree as a child struct in the structure
      const name = item.path[item.path.length - 1].value;
      const path = `${parentPath}.${printIdentifier(name)}`;
      const childStructure: Structure = variant('struct', new SortedMap());
      parentStructure.value.set(name, childStructure);
      structures.set(path, childStructure);

    } else if (item.kind === "dataset") {
      // Datasets: the value goes to the object store, and its ref into the
      // package object

      // Get parent structure
      const parentPath = pathToString(item.path.slice(0, -1));

      const parentStructure = structures.get(parentPath);
      if (!parentStructure || parentStructure.type !== 'struct') {
        throw new Error(`Missing or invalid parent structure at path: ${parentPath}`);
      }

      const name = item.path[item.path.length - 1].value;

      // Build the ref path from tree path segments (e.g., "inputs/greeting")
      const refPath = treePathToRefPath(item.path);

      // An input's initial value comes from its SOURCE variant; `default` is
      // the internal inline-value channel (record()'s initial state), which
      // is never path-initialised.
      //
      // - `value` and `default` are serialized into the bundle through the
      //   store path's own encoder (a collection root ships segmented +
      //   indexed, so a deployed input is pageable without anyone having to
      //   write it first, #584).
      // - `file` records a DESCRIPTOR and leaves the ref unassigned: the
      //   bytes never travel in the package. The file is validated here,
      //   from its header, so a schema drift is a build error at the
      //   developer's desk rather than a decode failure inside a running task.
      const inline = item.default !== undefined ? item.default
        : item.source?.type === 'value' ? item.source.value as typeof item.default
        : undefined;
      let datasetRef: DatasetRef;
      if (item.source?.type === 'file') {
        // Resolved against the process's cwd exactly as environment capture
        // resolves project paths; an absolute path is used as given.
        const resolved = nodePath.resolve(process.cwd(), item.source.value);
        readDatasetFileHeader(resolved, `input '${item.name}'`, item.type);
        sources.set(refPath, variant('file', { path: resolved }));
        datasetRef = variant('unassigned', null);
      } else if (isCompositeRecord(item) && item.initialSources !== undefined) {
        // Composite records ALWAYS export their initial state as a full
        // `$composite_record` envelope (never a bare flat manifest), even with 0 indexes.
        const sink = (objects: readonly Uint8Array[]) =>
          Promise.resolve(objects.map((bytes) => addObject(zipfile, Buffer.from(bytes))));
        const sourceNames = compositeSourceNames(item);
        const keyCompare = compareFor((item.type as EastType & { readonly key: EastType }).key);
        const sourceManifestHashes = new SortedMap<string, string>();
        const splicedEntries: CollectionManifestEntry[] = [];
        let firstManifest: ReturnType<typeof decodeCollectionManifest> | undefined;
        for (const sourceName of sourceNames) {
          const rawRows = item.initialSources[sourceName];
          const sourceMap = new SortedMap<unknown, unknown>(undefined, keyCompare);
          if (rawRows !== undefined) {
            for (const [id, row] of rawRows.entries()) {
              sourceMap.set(variant(sourceName, id), row);
            }
          }
          const manifestBytes = await encodeDatasetBlob(item.type, sourceMap, sink);
          const manifestHash = addObject(zipfile, Buffer.from(manifestBytes));
          sourceManifestHashes.set(sourceName, manifestHash);
          const decoded = decodeCollectionManifest(manifestBytes);
          if (firstManifest === undefined) firstManifest = decoded;
          for (const entry of decoded.entries) splicedEntries.push(entry);
        }
        const primaryBytes = encodeCollectionManifest({
          kind: COLLECTION_MANIFEST_KIND,
          level: 0n,
          type: firstManifest!.type,
          rule: firstManifest!.rule,
          header: firstManifest!.header,
          entries: splicedEntries,
        });
        const primaryHash = addObject(zipfile, Buffer.from(primaryBytes));
        const compositeStateBytes = encodeBeast2For(CompositeRecordStateType)({
          kind: COMPOSITE_RECORD_STATE_KIND,
          primary: primaryHash,
          sources: sourceManifestHashes,
          indexes: new SortedMap(),
        });
        const stateHash = addObject(zipfile, Buffer.from(compositeStateBytes));
        datasetRef = variant('value', { hash: stateHash, versions: new Map() });
      } else if (inline !== undefined) {
        // A collection root ships as segment objects plus the manifest naming
        // them, exactly as the store's own door writes one, so a deployed
        // input is in the layout before anything writes it.
        const valueData = await encodeDatasetBlob(item.type, inline,
          (objects) => Promise.resolve(objects.map((bytes) => addObject(zipfile, Buffer.from(bytes)))));
        const valueHash = addObject(zipfile, Buffer.from(valueData));
        datasetRef = variant('value', { hash: valueHash, versions: new Map() });
      } else {
        datasetRef = variant('unassigned', null);
      }

      // Store ref in the package-level refs map
      refs.set(refPath, datasetRef);

      // Update structure: add value type with writable flag to parent
      const typeValue = toEastTypeValue(item.type);
      parentStructure.value.set(name, variant('value', { type: typeValue, writable: item.writable }));

    } else if (item.kind === "task") {
      tasks.set(item.name, writeTask(item, `task "${item.name}"`, item.name, false));

    } else {
      throw new Error(`Unknown package item kind: ${(item satisfies never as PackageItem).kind}`);
    }
  }

  // Write function objects (functions are not in pkg.contents — they never
  // enter the data tree, though their inputs do). Mirrors how tasks are
  // written: body IR as a content object, then a small FunctionObject
  // pointing at it and naming the inputs a call reads.
  const functions = new SortedMap<string, string>(); // name -> function object hash
  const functionEncoder = encodeBeast2For(FunctionObjectType);
  for (const [fname, fdef] of Object.entries(pkg.functions)) {
    const bodyIrData = encodeEastIR(link(fdef.body, `function "${fname}"`, fdef.runner));
    const bodyIrHash = addObject(zipfile, Buffer.from(bodyIrData));

    // The FunctionObject stores homoiconic type VALUES (EastTypeType), not
    // the raw TS EastType definitions Expr.type yields.
    const fnObject: FunctionObject = {
      bodyIr: bodyIrHash,
      inputs: expandedInputs(fdef.inputs).map((expanded) => {
        if (expanded.kind === 'index') {
          return { path: expanded.input.record.path, index: some(expanded.input.index.name), source: expanded.source === null ? none : some(expanded.source) };
        }
        if (expanded.kind === 'dataset') {
          return { path: expanded.dataset.path, index: none, source: none };
        }
        return { path: expanded.input.dataset.path, index: none, source: none };
      }),
      // A record is named as a call's draft names it, and as `e3 mutate` does.
      drafts: fdef.drafts.map((record) => record.name),
      argTypes: fdef.argTypes.map((t) => toEastTypeValue(t)),
      outputType: toEastTypeValue(fdef.outputType),
      runner: runnerToVariant(fdef.runner),
      environment: resolveEnvironment(fdef.environment, fdef.runner, fname),
    };
    const fnHash = addObject(zipfile, Buffer.from(functionEncoder(fnObject)));
    functions.set(fname, fnHash);
  }

  // A program a record's declaration generates, and the functions a unit runs
  // before it, each linked, checked pure and written as any body is.
  const programObjects = (
    generated: GeneratedProgram, owner: string, runner: Runner | undefined, purity: { async: string; platform: string },
  ): { program: string; before: Before } => {
    const irObject = (bundle: IRBundle): string => addObject(zipfile, Buffer.from(encodeEastIR(link(bundle, owner, runner, purity))));
    return {
      program: irObject(generated.program),
      before: generated.before.map(({ program, merge }) => ({ program: irObject(program), merge: merge === undefined ? none : some(irObject(merge)) })),
    };
  };

  // Write record objects. The record's own dataset (initial state value + ref +
  // writable:false structure leaf) is written by the dataset branch above —
  // records are datasets. Here we write the separate RecordObject and the
  // mutation, index and migration objects it names, mirroring how functions
  // are written. Deploy mints the record's `$init` commit from the
  // initial-state ref; a record declared with no initial value is exported
  // with its ref unassigned, and holds no state until its first is committed.
  const records = new SortedMap<string, string>(); // name -> RecordObject hash
  const mutationEncoder = encodeBeast2For(MutationObjectType);
  const indexEncoder = encodeBeast2For(RecordIndexObjectType);
  const migrationEncoder = encodeBeast2For(MigrationObjectType);
  const recordEncoder = encodeBeast2For(RecordObjectType);
  for (const [rname, rdef] of Object.entries(pkg.records)) {
    const recordRefPath = treePathToRefPath(rdef.path);

    // A mutation ships its author body AND the program built from it: the
    // program is what runs, and it emits the delta the engine applies. A
    // record whose collection has no delta addressed by key keeps the original
    // protocol — the reducer runs and its whole result is the new state — and
    // says so by naming no program.
    const mutations = new SortedMap<string, string>(); // name -> MutationObject hash
    for (const [mname, mdef] of Object.entries(rdef.mutations)) {
      const owner = `mutation "${rname}.${mname}"`;
      const { program: programIr, before } = hasKeyedDelta(rdef.type)
        ? programObjects(buildMutationProgram(rdef, mdef), owner, mdef.runner, MUTATION_PURITY)
        : { program: '', before: [] };
      if (mdef.body === undefined && programIr === '') {
        throw new Error(`${owner} has neither a body nor a program to run`);
      }
      const bodyIr = mdef.body === undefined
        ? programIr
        : addObject(zipfile, Buffer.from(encodeEastIR(link(mdef.body, owner, mdef.runner, MUTATION_PURITY))));
      const mutObject: MutationObject = {
        bodyIr,
        argTypes: mdef.argTypes.map((t) => toEastTypeValue(t)),
        runner: runnerToVariant(mdef.runner),
        form: variant(mdef.form, null),
        programIr,
        before,
      };
      const mutHash = addObject(zipfile, Buffer.from(mutationEncoder(mutObject)));
      mutations.set(mname, mutHash);
    }

    // An index ships its declared functions AND the program built from them:
    // what runs is the program, and it is linked and encoded like any body.
    // Each as it is built: beside a nested series index, the lean row where it
    // carries none or the row (#1434).
    const indexes = new SortedMap<string, string>(); // name -> RecordIndexObject hash
    for (const [iname, declared] of Object.entries(rdef.indexes)) {
      const idef = builtIndex(rdef, declared);
      const owner = `index "${rname}.${iname}"`;
      const irHash = (expr: { toIR(): unknown }): string =>
        addObject(zipfile, Buffer.from(encodeEastIR(link(bundleOf(expr), owner, idef.runner, INDEX_PURITY))));
      const indexObject: RecordIndexObject = {
        keyIr: irHash(idef.keyFn),
        multi: idef.multi,
        valueIr: idef.valueFn === undefined ? none : some(irHash(idef.valueFn)),
        keyType: toEastTypeValue(idef.keyType),
        valueType: toEastTypeValue(idef.valueType),
        buildIr: addObject(zipfile, Buffer.from(
          encodeEastIR(link(indexBuildProgram(idef.record.type, idef), owner, idef.runner, INDEX_PURITY)))),
        runner: runnerToVariant(idef.runner),
        // A summary's build sums its pieces' totals by the merge it names (#1039).
        form: !summed(idef)
          ? variant('entries', null)
          : variant('summary', { mergeIr: addObject(zipfile, Buffer.from(encodeEastIR(link(summaryMergeProgram(idef), owner, idef.runner, INDEX_PURITY)))) }),
      };
      indexes.set(iname, addObject(zipfile, Buffer.from(indexEncoder(indexObject))));
    }

    // A migration ships its function and, for a step split over the state, the
    // program built from it, which is what runs a piece at a time. A `value`
    // step runs its own function over the whole state, and names no program.
    const migrations: RecordObject['migrations'] = [];
    for (const step of rdef.migrations) {
      const owner = `migration "${rname}.${step.name}"`;
      const irObject = (bundle: IRBundle): string =>
        addObject(zipfile, Buffer.from(encodeEastIR(link(bundle, owner, step.runner, MIGRATION_PURITY))));
      const migrationObject: MigrationObject = {
        form: variant(step.form, null),
        from: toEastTypeValue(step.from),
        to: toEastTypeValue(step.to),
        bodyIr: irObject(step.body),
        programIr: step.form === 'value' ? '' : irObject(migrationProgram(step)),
        runner: runnerToVariant(step.runner),
      };
      migrations.push({ name: step.name, migration: addObject(zipfile, Buffer.from(migrationEncoder(migrationObject))) });
    }

    const recordSources = new SortedMap<string, RecordSourceObject>();
    if (isCompositeRecord(rdef)) {
      for (const sname of compositeSourceNames(rdef)) {
        const sdef = rdef.sources[sname]!;
        if (sdef.kind === 'mutations') {
          recordSources.set(sname, {
            keyType: toEastTypeValue(sdef.keyType),
            kind: variant('mutations', null),
          });
        } else {
          const owner = `load "${rname}.${sname}"`;
          const bodyIr = addObject(zipfile, Buffer.from(encodeEastIR(link(sdef.body, owner, sdef.runner, LOAD_PURITY))));
          const primary = programObjects(sourceLoadPrimaryProgram(rdef, sdef), owner, sdef.runner, LOAD_PURITY);
          // A `source.loadDiff` names no program that says what it changes: e3 compares the rows it wrote
          const delta = sdef.mode === 'replace' ? { program: '', before: [] }
            : programObjects(sourceLoadDeltaProgram(rdef, sdef), owner, sdef.runner, LOAD_PURITY);
          recordSources.set(sname, {
            keyType: toEastTypeValue(sdef.keyType),
            kind: variant('load', {
              deliveryType: toEastTypeValue(sdef.deliveryType),
              feed: sdef.feed === undefined ? none : some(sdef.feed.path),
              bodyIr,
              primaryIr: primary.program,
              primaryBefore: primary.before,
              deltaIr: delta.program,
              deltaBefore: delta.before,
              partition: sdef.partition === undefined ? none : some({ by: [...sdef.partition.by] }),
              runner: runnerToVariant(sdef.runner),
            }),
          });
        }
      }
    }

    const recObject: RecordObject = { path: recordRefPath, mutations, indexes, migrations, sources: recordSources };
    const recHash = addObject(zipfile, Buffer.from(recordEncoder(recObject)));
    records.set(rname, recHash);
  }

  // Get the root structure
  const rootStructure = structures.get('');
  if (!rootStructure) {
    throw new Error('Missing root structure');
  }

  // Build and write the package object
  const packageObject: PackageObject = {
    tasks,
    data: {
      structure: rootStructure,
      refs,
    },
    functions,
    records,
    sources,
  };
  const packageObjectEncoder = encodeBeast2For(PackageObjectType);
  const packageObjectData = packageObjectEncoder(packageObject);
  const packageHash = addObject(zipfile, Buffer.from(packageObjectData));

  // The package ref, as a repository keeps one
  zipfile.addBuffer(Buffer.from(encodeBeast2For(StringType)(packageHash)), `packages/${pkg.name}/${pkg.version}.beast2`, { mtime: DETERMINISTIC_MTIME });

  // Finalize and write zip to disk
  await new Promise<void>((resolve, reject) => {
    const writeStream = fs.createWriteStream(partialPath);
    zipfile.outputStream.pipe(writeStream);
    zipfile.outputStream.on('error', reject);
    writeStream.on('error', reject);
    writeStream.on('close', resolve);
    zipfile.end();
  });

  // Atomic rename to final path
  await fs.promises.rename(partialPath, outputPath);
}

/** A loop's step tasks, its condition's first when it has one. */
function loopStepTasks(item: TaskDef): LoopStepTaskDef[] {
  if (item.body.kind !== 'loop') return [];
  const { condition, tasks } = item.body.loop;
  return [...(condition === null ? [] : [condition]), ...tasks];
}

/** What a task of a loop's step is called where its export names it: the
 *  loop's name, then its own. */
function stepOwner(loop: TaskDef, step: LoopStepTaskDef): string {
  return `task "${loop.name}.${step.name}"`;
}

/** Where an input of a step task comes from, as a task object holds it. */
function loopSource(source: LoopSourceDef): LoopSource {
  switch (source.kind) {
    case 'input': return variant('input', BigInt(source.at));
    case 'task': return variant('task', BigInt(source.at));
    case 'state': return variant('state', null);
    case 'item': return variant('item', null);
    case 'index': return variant('index', null);
  }
}

/**
 * Fixed mtime for deterministic zip output (Unix epoch)
 */
const DETERMINISTIC_MTIME = new Date(0);

/**
 * Validates an owner's resolved imports against its runner (#628): every
 * platform function an embedded function calls must be provided by a
 * package the runner lists (stock families count across runtimes, for the
 * functions each member implements — see `runnerProvides` and
 * `STOCK_PLATFORM_SUBSETS`). A custom-command runner cannot be inspected and is
 * trusted, and an owner that names no runner has the standard library alone.
 *
 * @throws {Error} Naming the owner, the import, the platform function and
 *   the runner's packages
 */
function checkImportPlatforms(imports: LinkedImport[], runner: Runner | undefined, owner: string): void {
  for (const imp of imports) {
    for (const dep of imp.platforms) {
      const where = `${owner} imports ${imp.package}.${imp.name}, which calls platform function "${dep.name}"`;
      if (dep.provider.type === 'none') {
        throw new Error(
          `${where} — its manifest names no package providing it; export it with -p <package> ` +
          `(east-py export-functions / east-node export-functions) so the runner can be checked`);
      }
      if (!runnerProvides(runner, dep.provider.value, dep.name)) {
        if (runner === undefined) {
          throw new Error(
            `${where} provided by ${dep.provider.value}, but it names no runner, and so has the standard library alone — ` +
            `give it a runner whose platforms list the package providing "${dep.name}"`);
        }
        const listed = runner.runtime === 'custom'
          ? 'a custom command'
          : (runner.platforms ?? []).map((p) => (typeof p === 'string' ? p : p.custom)).join(', ') || '(none)';
        if (runnerProvides(runner, dep.provider.value)) {
          // A stock package of the provider's family that implements part of
          // its contract (STOCK_PLATFORM_SUBSETS), and not this function.
          throw new Error(
            `${where} provided by ${dep.provider.value}, but its ${runner.runtime} runner lists ${listed}, ` +
            `which implements only some of ${dep.provider.value}'s functions and not "${dep.name}" — ` +
            `run the task on a runner whose packages provide it`);
        }
        throw new Error(
          `${where} provided by ${dep.provider.value}, but its ${runner.runtime} runner lists ${listed} — ` +
          `add the package providing "${dep.name}" on ${runner.runtime} to the runner's platforms`);
      }
    }
  }
}

/**
 * Adds an object to the zip file at the content-addressed path.
 *
 * @param zipfile - The zip file to add to
 * @param data - The serialized object data (.beast2 format)
 * @returns The SHA256 hash of the data (used as the object ID)
 */
export function addObject(zipfile: yazl.ZipFile, data: Buffer): string {
  const hash = createHash('sha256').update(data).digest('hex');
  const path = `objects/${hash.slice(0, 2)}/${hash.slice(2)}.beast2`;
  zipfile.addBuffer(data, path, { mtime: DETERMINISTIC_MTIME });
  return hash;
}

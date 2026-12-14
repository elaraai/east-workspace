/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { STOCK_PLATFORMS_BY_RUNNER, canonicalPythonName } from '@elaraai/e3';
import type { RunnerValue } from '@elaraai/e3-types';

/** Stock runtime images available to rack agents. */
export type RackTier = 'node' | 'py' | 'py-datascience' | 'c' | 'c-datascience';
/**
 * A stable reason an execution stays on the local host. An `environment:`
 * reason says why the environment the task or call declares cannot go to a
 * rack: its kind (`tools`, `image`), the launching machine (`windows-host`),
 * or what its build for the rack's platform was refused or failed of
 * (`no-wheel:<package>`, `native-package:<package>`, `pnpm`, `build-failed`).
 * A call that names no function (`no-function-name`) has no rule to select it.
 * A merge unit of a split task whose rule, or the policy's default, keeps its
 * merges here (`merges-local`) runs here, its pieces on a rack. A task whose
 * rule asks for a GPU and whose runner's work takes none (`gpu-not-east-py`:
 * it is neither an `east-py` task nor an `east-c` task whose platforms name
 * `east-c-datascience`; the name is from when only `east-py` work took one)
 * runs here.
 */
export type IneligibleReason = 'no-task-name' | 'no-function-name' | 'not-selected' | 'merges-local' | 'custom-runner' | 'gpu-not-east-py'
  | `environment:${string}` | `non-stock-platform:${string}` | `host-coupled:${string}` | 'unscannable';

/** What a task asks of a rack beyond its runner. */
export interface RackTierAsks {
  /** Whether the task declares an environment, which carries the platform
   *  packages its runner names */
  environment?: boolean;
  /** The distributions the environment it declares installs, by name, as
   *  `@elaraai/e3`'s `pythonInstalls` names them */
  installs?: readonly string[];
  /** Whether its rule asks for a rack's GPU */
  gpu?: boolean;
}

/**
 * What only the `py-datascience` image holds of what an environment may
 * install, by PEP 503 name: the datascience platform, and torch, which it
 * installs with torch's CUDA libraries. An environment built over that image
 * leaves either to it, where it is the image's build.
 */
const DATASCIENCE_IMAGE_DISTRIBUTIONS: readonly string[] = ['elaraai-east-py-datascience', 'torch'];

/**
 * Whether a runner's work may take a rack's GPU: work that runs on a
 * datascience tier, whose platform uses one. An `east-py` task always may,
 * its rule's ask moving it to `py-datascience`; an `east-c` task when its
 * platforms name `east-c-datascience`, which runs it on `c-datascience`.
 */
function takesGpu(runner: RunnerValue): boolean {
  switch (runner.type) {
    case 'east_py': return true;
    case 'east_c': return runner.value.platforms.includes('east-c-datascience');
    default: return false;
  }
}

/**
 * Chooses the runtime image a task's work runs over, refusing a
 * project-specific command, and a platform package a rack has nowhere to
 * find: one named by a task that declares no environment.
 *
 * A task's tier is its runner's. An `east-py` task runs on `py-datascience`
 * when its platforms name `east-py-datascience`, the environment it declares
 * installs the datascience platform or torch, or its rule asks for a GPU.
 * That image holds the platform and what it installs, torch among it, so an
 * environment built over it leaves them to the image. An `east-c` task runs
 * on `c-datascience` when its platforms name `east-c-datascience`.
 *
 * The two datascience tiers are those a rack gives its GPU to, which work
 * takes only when its rule asks for one: an `east-py` task, on
 * `py-datascience`, and an `east-c` task on `c-datascience`. A rule that asks
 * a GPU of any other task leaves it here (`gpu-not-east-py`). Which rack's
 * GPU the work is given is the hub's to say, by the tier: a rack gives its GPU
 * to `c-datascience` work only when its report names `c-datascience-gpu`
 * (`RACK_C_DATASCIENCE_GPU`, `rackGivesGpu`).
 *
 * @param runner - The task's wire runner
 * @param asks - Whether the task declares an environment, what that
 *   environment installs, and whether it asks for a GPU
 * @returns Its tier, or the reason it cannot run on the rack
 * @example
 * const route = rackTierFor(task.runner, { environment: true, installs: pythonInstalls(lockText, { kind: 'members', subjects, requires }) });
 */
export function rackTierFor(runner: RunnerValue, asks: RackTierAsks = {}): { tier: RackTier } | { ineligible: IneligibleReason } {
  if (runner.type === 'custom') return { ineligible: 'custom-runner' };
  if (asks.gpu === true && !takesGpu(runner)) return { ineligible: 'gpu-not-east-py' };
  if (asks.environment !== true) {
    const stock: readonly string[] = STOCK_PLATFORMS_BY_RUNNER[runner.type];
    const unknown = runner.value.platforms.find((name) => !stock.includes(name));
    if (unknown !== undefined) return { ineligible: `non-stock-platform:${unknown}` };
  }
  switch (runner.type) {
    case 'east_node': return { tier: 'node' };
    case 'east_c': return { tier: runner.value.platforms.includes('east-c-datascience') ? 'c-datascience' : 'c' };
    case 'east_py': {
      const datascience = asks.gpu === true || runner.value.platforms.includes('east-py-datascience')
        || (asks.installs ?? []).some((name) => DATASCIENCE_IMAGE_DISTRIBUTIONS.includes(canonicalPythonName(name)));
      return { tier: datascience ? 'py-datascience' : 'py' };
    }
  }
}

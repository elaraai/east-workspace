/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for what a workspace's deploy asks of a server: the policy a request
 * names for an input someone set, through a stand-in server given as the
 * `fetch`, which decodes the request as a server does.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBeast2For, encodeBeast2For, equalFor, variant, type EastType, type ValueTypeOf } from '@elaraai/east';
import {
  BEAST2_CONTENT_TYPE, InputPolicyType, PackageJobResponseType, ResponseType, WorkspaceDeployRequestType, WorkspaceDeployStatusType,
} from '@elaraai/e3-types';
import { workspaceDeploy } from './workspaces.js';

const BASE = 'https://e3.test';
const DEPLOY = '/api/repos/r/workspaces/ws/deploy';

/** A BEAST2 success, as the server sends one. */
function success<T extends EastType>(type: T, value: ValueTypeOf<T>): globalThis.Response {
  const body = encodeBeast2For(ResponseType(type))(variant('success', value) as never);
  return new Response(body, { status: 200, headers: { 'Content-Type': BEAST2_CONTENT_TYPE } });
}

/**
 * A server that starts a deploy job and answers it completed, keeping each
 * deploy request it was sent, decoded.
 */
function server(): { requests: Array<ValueTypeOf<typeof WorkspaceDeployRequestType>>; fetch: typeof globalThis.fetch } {
  const requests: Array<ValueTypeOf<typeof WorkspaceDeployRequestType>> = [];
  const decode = decodeBeast2For(WorkspaceDeployRequestType);
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    if (init?.method === 'POST' && pathname === DEPLOY) {
      requests.push(decode(new Uint8Array(await new Response(init.body).arrayBuffer())));
      return success(PackageJobResponseType, { id: 'job-1' });
    }
    if (pathname === `${DEPLOY}/job-1`) {
      return success(WorkspaceDeployStatusType, variant('completed', { records: [], indexes: [], inputs: [], warnings: [] }));
    }
    return new Response(`unexpected ${init?.method ?? 'GET'} ${pathname}`, { status: 500 });
  }) as typeof globalThis.fetch;
  return { requests, fetch };
}

const samePolicy = equalFor(InputPolicyType);

describe('workspaceDeploy', () => {
  it('workspaceDeploy sends keep-edited when no policy is given', async () => {
    const { requests, fetch } = server();
    await workspaceDeploy(BASE, 'r', 'ws', 'p@1.0.0', { token: null, fetch });
    assert.equal(requests.length, 1);
    assert.ok(samePolicy(requests[0]!.inputs, variant('keep-edited', null)), 'the request asks to keep the inputs people set');
  });

  it('sends the policy it is given', async () => {
    const { requests, fetch } = server();
    await workspaceDeploy(BASE, 'r', 'ws', 'p@1.0.0', { token: null, fetch }, { inputs: 'reset' });
    assert.ok(samePolicy(requests[0]!.inputs, variant('reset', null)), 'the request asks to reset them');
  });
});

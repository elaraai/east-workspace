/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Requests to a running server that name the `Host` they are addressed to,
 * or name none, for the specs of the loopback `Host` check.
 *
 * @internal
 */

import { request } from 'node:http';
import { connect } from 'node:net';

/**
 * Asks a server on 127.0.0.1 for a path with the given `Host` header.
 *
 * @param port - The port it listens on
 * @param path - The path to ask for
 * @param host - The `Host` header to send
 * @returns The response's status and body
 *
 * @internal
 */
export function getWithHost(port: number, path: string, host: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Asks a server on 127.0.0.1 for a path in HTTP/1.0 with no `Host` header.
 *
 * @param port - The port it listens on
 * @param path - The path to ask for
 * @returns The response's status line
 *
 * @internal
 */
export function statusLineWithoutHost(port: number, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let answer = '';
    const socket = connect(port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.0\r\n\r\n`));
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => { answer += chunk; });
    socket.on('end', () => resolve(answer.split('\r\n')[0]!));
    socket.on('error', reject);
  });
}

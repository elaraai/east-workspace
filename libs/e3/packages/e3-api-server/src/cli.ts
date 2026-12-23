#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { createRequire } from 'node:module';
import { Command, InvalidArgumentError } from 'commander';
import { parseMemory, resolveBudget, type Budget } from '@elaraai/e3-core';
import { createServer, type DataflowRunnerFactory } from './server.js';
import { resolveCallLimits, type CallLimits } from './call-limits.js';
import { authenticationLine, resolveCliAuth } from './cli-auth.js';
import { parseAllowedHost } from './loopback.js';

const require = createRequire(import.meta.url);
const packageJson = require('../../package.json') as { version: string };

/**
 * Collects each `--allowed-host`, refusing one that is not a host name or an
 * IP address with no port.
 */
function collectAllowedHost(value: string, previous: string[]): string[] {
  try {
    return [...previous, parseAllowedHost(value)];
  } catch (err) {
    throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
  }
}

const program = new Command();

program
  .name('e3-api-server')
  .description('HTTP server for e3 repositories')
  .version(packageJson.version)
  .option('--repos <dir>', 'Directory containing e3 repositories (multi-repo mode)')
  .option('--repo <path>', 'Path to a single repository (single-repo mode, access via /repos/default)')
  .option('-p, --port <port>', 'HTTP port', '3000')
  .option('-H, --host <host>', 'Bind address', 'localhost')
  .option('--allowed-host <name>', 'A name the server answers to as well as localhost, 127.0.0.1 and ::1 while bound to one of them, as the Host a proxy in front of it forwards: a host name or IP address with no port, repeated for each name. It has no effect on any other --host, which answers every Host', collectAllowedHost, [] as string[])
  .option('--cors', 'Enable CORS')
  .option('--rack', 'Delegate eligible tasks to the rack enrolled with this machine (needs @elaraai/e3-rack)')
  .option('--oidc', 'Development login: a built-in provider that approves any device code for whoever can reach the server — local use and CI only')
  .option('--oidc-allow-network', 'Serve --oidc on a --host other than localhost, 127.0.0.1 or ::1: anyone on that network can log in (a trusted development network only)')
  .option('--token-expiry <duration>', 'Access token expiry (e.g., "5s", "15m", "1h")', '1h')
  .option('--refresh-token-expiry <duration>', 'Refresh token expiry (e.g., "1h", "7d", "90d")', '90d')
  .option('--auth-key <path>', 'JWT public key path (external auth; needs --auth-issuer and --auth-audience)')
  .option('--auth-issuer <iss>', 'Expected JWT issuer (external auth; needs --auth-key and --auth-audience)')
  .option('--auth-audience <aud>', 'Expected JWT audience (external auth; needs --auth-key and --auth-issuer)')
  .option('-j, --jobs <n>', 'Cores: runner processes to keep in flight across every run and call the server serves and every upload it takes in (default: $E3_JOBS, else the CPUs available)')
  .option('--memory <size>', 'Memory those runner processes may reserve between them, as 8G or 512M (default: $E3_MEMORY, else the memory available, less a reserve for e3 and the OS)')
  .option('--call-deadline <duration>', 'How long a one-shot call, or a function called through its sync route, may run before it answers, as 90s or 15m (default: 120s); a call that names no timeout of its own gets 60s within it')
  .option('--job-timeout <duration>', 'How long a split call\'s job, or a kept call of a workspace\'s function, may run, as 30m or 2h, which is also the longest timeout a one-shot call may ask for (default: 10m)')
  .option('--max-result <size>', 'The largest result a one-shot, split or kept call answers, as 8M (default: 1M). The server holds a result in memory while it answers it, so a larger limit takes more of it; a split call\'s larger result is read from its stored output, by its hash')
  .option('--max-log <size>', 'The most of each of a call\'s stdout and stderr its answer may carry, as 1M (default: 256K; a call that names no limit gets 64K)')
  .option('--kept-segments <size>', 'The weight of walked segments kept between requests, as 2G (default: 64M): about the memory they take. One that holds the segments a view\'s reads land in walks none of them when the view is read again')
  .action(async (options: {
    repos?: string;
    repo?: string;
    port: string;
    host: string;
    allowedHost: string[];
    cors?: boolean;
    rack?: boolean;
    oidc?: boolean;
    oidcAllowNetwork?: boolean;
    tokenExpiry: string;
    refreshTokenExpiry: string;
    authKey?: string;
    authIssuer?: string;
    authAudience?: string;
    jobs?: string;
    memory?: string;
    callDeadline?: string;
    jobTimeout?: string;
    maxResult?: string;
    maxLog?: string;
    keptSegments?: string;
  }) => {
    // Validate mutually exclusive options
    if (options.repos && options.repo) {
      console.error('Error: Cannot specify both --repos and --repo');
      process.exit(1);
    }
    if (!options.repos && !options.repo) {
      console.error('Error: Must specify either --repos or --repo');
      process.exit(1);
    }

    const port = parseInt(options.port, 10);
    const host = options.host;

    // The authentication flags fail closed: a combination that does not give
    // one kind of authentication whole refuses to start
    const resolved = resolveCliAuth({
      host,
      port,
      oidc: options.oidc,
      oidcAllowNetwork: options.oidcAllowNetwork,
      tokenExpiry: options.tokenExpiry,
      refreshTokenExpiry: options.refreshTokenExpiry,
      authKey: options.authKey,
      authIssuer: options.authIssuer,
      authAudience: options.authAudience,
    });
    if ('error' in resolved) {
      console.error(`Error: ${resolved.error}`);
      process.exit(1);
    }
    const authentication = resolved.auth;

    let budget: Budget;
    let calls: CallLimits;
    let keptSegmentsBytes: number | undefined;
    try {
      budget = resolveBudget({ jobs: options.jobs, memory: options.memory });
      calls = resolveCallLimits({
        callDeadline: options.callDeadline, jobTimeout: options.jobTimeout, maxResult: options.maxResult, maxLog: options.maxLog,
      });
      if (options.keptSegments !== undefined) {
        const bytes = parseMemory(options.keptSegments);
        if (bytes === null) {
          throw new RangeError(`--kept-segments must be a size in bytes, or with a K, M, G or T suffix (binary units, as 2G), got '${options.keptSegments}'`);
        }
        keptSegmentsBytes = bytes;
      }
    } catch (err) {
      console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }

    let dataflowRunner: DataflowRunnerFactory | undefined;
    if (options.rack) {
      try {
        // A dynamic optional peer keeps the ordinary server independent of
        // rack. Resolve at runtime so the server also builds before its peer.
        const moduleName = '@elaraai/e3-rack';
        const rack = await import(moduleName) as { createDataflowRunnerFactory(options: { labelPrefix: string }): DataflowRunnerFactory };
        dataflowRunner = rack.createDataflowRunnerFactory({ labelPrefix: 'e3-api-server' });
      } catch (error) {
        console.error('--rack needs @elaraai/e3-rack installed next to e3-api-server');
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
      }
    }

    const server = await createServer({
      reposDir: options.repos,
      singleRepoPath: options.repo,
      port,
      host,
      allowedHosts: options.allowedHost,
      cors: options.cors,
      auth: authentication.type === 'external' ? authentication.auth : undefined,
      oidc: authentication.type === 'oidc' ? authentication.oidc : undefined,
      budget,
      calls,
      keptSegmentsBytes,
      dataflowRunner,
    });

    await server.start();
    console.log(`e3-api-server listening on http://${host}:${server.port}`);
    if (options.repos) {
      console.log(`Serving repositories from: ${options.repos}`);
    } else {
      console.log(`Serving single repository from: ${options.repo}`);
      console.log(`Access via: http://${host}:${server.port}/repos/default`);
    }
    console.log(`Budget: ${budget.cores} ${budget.cores === 1 ? 'core' : 'cores'}, ${(budget.memory / 1024 ** 3).toFixed(1)} GiB`);
    console.log(authenticationLine(authentication, host, server.port));
    if (authentication.type === 'oidc') {
      console.log(`  Token expiry: ${options.tokenExpiry}`);
      if (process.env.E3_AUTH_AUTO_APPROVE === '1') {
        console.log('  Auto-approve mode enabled (E3_AUTH_AUTO_APPROVE=1)');
      }
    }

    // Handle shutdown signals: the first stops the server once the record
    // loads it runs have ended, and another does not wait for them
    let stopping = false;
    const shutdown = async () => {
      if (stopping) process.exit(1);
      stopping = true;
      console.log('\nShutting down once the record loads it runs have ended (again to stop now)...');
      await server.stop();
      process.exit(0);
    };

    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
  });

program.parse();

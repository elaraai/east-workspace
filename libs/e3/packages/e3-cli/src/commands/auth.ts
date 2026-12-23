/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Authentication commands for e3 CLI.
 */

import { Command } from 'commander';
import {
  fetchDiscovery,
  startDeviceAuth,
  pollForTokens,
  setCredential,
  removeCredential,
  listCredentials,
  getCredential,
  getValidToken,
  isExpired,
  decodeJwtPayload,
  normalizeServerUrl,
  type CredentialEntry,
} from '../credentials.js';
import { formatError, exitError } from '../utils.js';

/**
 * A program and its arguments, run without a shell.
 */
export interface BrowserCommand {
  /** The program that opens the URL */
  file: string;
  /** Its arguments, the URL the last of them */
  args: string[];
}

/**
 * Resolves how to open a URL in the default browser, as a program and its
 * arguments that run without a shell.
 *
 * The URL is parsed first, and only an `http:` or `https:` one is opened: the
 * parsed `href` is passed as a single argument, never the text as given, so no
 * character in it is read as anything but part of the URL.
 *
 * @param url - The URL to open, as the server gave it
 * @param platform - The platform to open it on (`process.platform`)
 * @returns `open` on macOS, `rundll32 url.dll,FileProtocolHandler` on
 *   Windows, `xdg-open` elsewhere, each given the URL; `null` when the value
 *   is not an `http:` or `https:` URL
 *
 * @example
 * ```ts
 * browserCommand('https://e3.example/device?user_code=ABCD-2345', 'linux');
 * // { file: 'xdg-open', args: ['https://e3.example/device?user_code=ABCD-2345'] }
 * browserCommand('file:///etc/passwd', 'linux');
 * // null
 * ```
 */
export function browserCommand(url: string, platform: NodeJS.Platform): BrowserCommand | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  switch (platform) {
    case 'darwin':
      return { file: 'open', args: [parsed.href] };
    case 'win32':
      return { file: 'rundll32', args: ['url.dll,FileProtocolHandler', parsed.href] };
    default:
      return { file: 'xdg-open', args: [parsed.href] };
  }
}

/**
 * Try to open a URL in the default browser.
 *
 * @param url - The URL to open
 * @returns Whether the browser was opened: `false` for a value that is not an
 *   `http:` or `https:` URL, which is left for the user to open by hand, or
 *   when the program fails
 */
async function openBrowser(url: string): Promise<boolean> {
  const command = browserCommand(url, process.platform);
  if (command === null) {
    return false;
  }
  const { execFile } = await import('node:child_process');

  return new Promise((resolve) => {
    execFile(command.file, command.args, (error) => {
      resolve(!error);
    });
  });
}

/**
 * Create the auth command group.
 *
 * Includes login/logout/status/token/whoami all nested under `e3 auth`.
 */
export function createAuthCommand(): Command {
  const auth = new Command('auth')
    .description('Authentication commands');

  auth.addCommand(createLoginCommand());
  auth.addCommand(createLogoutCommand());

  // e3 auth status - List all saved credentials
  auth
    .command('status')
    .description('List saved credentials')
    .action(() => {
      const creds = listCredentials();
      if (creds.length === 0) {
        console.log('No saved credentials.');
        console.log('Run: e3 login <server>');
        return;
      }

      console.log('Saved credentials:\n');
      for (const { server, expiresAt } of creds) {
        const expired = isExpired(expiresAt);
        const status = expired ? '(expired)' : '(valid)';
        console.log(`  ${server} ${status}`);
        console.log(`    Token expires: ${expiresAt}`);
      }
    });

  // e3 auth token <server> - Print access token for use with curl
  auth
    .command('token')
    .description('Print access token for a server (for curl/debugging)')
    .argument('<server>', 'Server URL')
    .action(async (server: string) => {
      const serverUrl = normalizeServerUrl(server);
      try {
        // getValidToken handles refresh automatically if token is expired
        const token = await getValidToken(serverUrl);
        // Print just the token, suitable for: curl -H "Authorization: Bearer $(e3 auth token <server>)"
        console.log(token);
      } catch (err) {
        exitError(formatError(err));
      }
    });

  // e3 auth whoami [server] - Show current identity
  auth
    .command('whoami')
    .description('Show current identity')
    .argument('[server]', 'Server URL')
    .action((server?: string) => {
      const creds = listCredentials();
      if (creds.length === 0) {
        console.log('Not logged in to any servers.');
        return;
      }

      const servers = server ? [server] : creds.map((c) => c.server);
      for (const serverUrl of servers) {
        const credential = getCredential(serverUrl);
        if (!credential) {
          console.log(`${serverUrl}: Not logged in`);
          continue;
        }

        try {
          const payload = decodeJwtPayload(credential.accessToken);
          const expired = isExpired(credential.expiresAt);
          const status = expired ? '(token expired)' : '';
          console.log(`${serverUrl}: ${status}`);
          console.log(`  Subject: ${payload.sub ?? 'unknown'}`);
          if (payload.email) {
            console.log(`  Email: ${payload.email}`);
          }
          console.log(`  Issuer: ${payload.iss ?? 'unknown'}`);
        } catch {
          console.log(`${serverUrl}: Invalid token`);
        }
      }
    });

  return auth;
}

/**
 * Create the login command.
 */
export function createLoginCommand(): Command {
  return new Command('login')
    .description('Log in to a server using OAuth2 Device Flow')
    .argument('<server>', 'Server URL (e.g., http://localhost:3000)')
    .option('--no-browser', 'Do not open browser (for CI/headless environments)')
    .action(async (server: string, options: { browser: boolean }) => {
      const serverUrl = normalizeServerUrl(server);

      console.log(`Logging in to ${serverUrl}...`);

      // Fetch OIDC discovery document
      let discovery;
      try {
        discovery = await fetchDiscovery(serverUrl);
      } catch (err) {
        exitError(`Failed to connect to server: ${formatError(err)}\nMake sure the server is running with --oidc enabled.`);
      }

      // Start device authorization
      let deviceAuth;
      try {
        deviceAuth = await startDeviceAuth(discovery);
      } catch (err) {
        exitError(`Failed to start login: ${formatError(err)}`);
      }

      // Display user code and URL (unless in quiet CI mode)
      if (options.browser) {
        console.log('\nTo complete login:');
        console.log(`  1. Open: ${deviceAuth.verification_uri}`);
        console.log(`  2. Enter code: ${deviceAuth.user_code}`);
        console.log(`\nOr visit this URL directly:`);
        console.log(`  ${deviceAuth.verification_uri_complete}`);

        // Try to open browser
        const opened = await openBrowser(deviceAuth.verification_uri_complete);
        if (opened) {
          console.log('\nBrowser opened. Waiting for approval...');
        } else {
          console.log('\nWaiting for approval...');
        }
      } else {
        console.log('Waiting for server approval (--no-browser mode)...');
      }

      // Poll for tokens
      try {
        const tokens = await pollForTokens(
          discovery,
          deviceAuth.device_code,
          deviceAuth.interval,
          deviceAuth.expires_in
        );

        // Save credentials
        const entry: CredentialEntry = {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        };
        setCredential(serverUrl, entry);

        // Show identity
        const payload = decodeJwtPayload(tokens.access_token);
        console.log(`\nSuccessfully logged in as: ${payload.sub ?? 'unknown'}`);
        console.log(`Token expires: ${entry.expiresAt}`);
      } catch (err) {
        exitError(`Login failed: ${formatError(err)}`);
      }
    });
}

/**
 * Create the logout command.
 */
export function createLogoutCommand(): Command {
  return new Command('logout')
    .description('Log out from a server')
    .argument('<server>', 'Server URL')
    .action((server: string) => {
      const serverUrl = normalizeServerUrl(server);
      const removed = removeCredential(serverUrl);
      if (removed) {
        console.log(`Logged out from ${serverUrl}`);
      } else {
        console.log(`Not logged in to ${serverUrl}`);
      }
    });
}

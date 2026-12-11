#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The text check (scripts/lib/text-check.mjs), as the workflows run it.
 *
 *   node scripts/text-check.mjs pull <number>
 *     Checks one pull request — its title, body, commit messages, the paths
 *     and added lines of its files, and any design document its commits add —
 *     and fails, naming the places, when it meets a rule. Reads TEXT_RULES,
 *     GITHUB_TOKEN and TEXT_CHECK_REPO from the environment.
 *
 *   node scripts/text-check.mjs sweep
 *     Reads the repository's issues and comments, and blanks out what meets
 *     the list: a comment is posted again blanked out and deleted; a title, a
 *     body and a review's summary are edited where they stand, and the issue
 *     or pull request is labelled while its edit history still holds the
 *     text. Reads TEXT_RULES, GITHUB_TOKEN and TEXT_CHECK_REPO, and
 *     TEXT_CHECK_ISSUE (the one issue or pull request to read),
 *     WINDOW_MINUTES, SCAN_ALL, APPLY and QUIET.
 */

import { pull, sweep } from './lib/text-check.mjs';

const [mode, argument] = process.argv.slice(2);

let run;
if (mode === 'pull') run = pull(process.env, Number(argument));
else if (mode === 'sweep') run = sweep(process.env);
else {
  console.error('usage: text-check.mjs pull <number> | sweep');
  process.exit(2);
}

process.exitCode = await run.catch((error) => {
  // The message of an API or settings error: a place and a status, never a text that was read
  console.log(`::error::the text check could not run: ${error.message}`);
  return 1;
});

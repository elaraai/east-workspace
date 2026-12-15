/**
 * The tarballs the lockfile resolves by URL, held to the SHA-512 this
 * repository pins for each.
 *
 * A package from the registry comes with the registry's integrity, which pnpm
 * writes into the lockfile and checks on every install. A dependency named by
 * a tarball's URL (SheetJS's xlsx, whose fixed releases are only on its own
 * CDN) comes with none: pnpm 10 writes its resolution as the URL alone, so an
 * install would take whatever the URL serves that day. pnpm does check an
 * integrity on such a resolution when one is there, and keeps it as it
 * rewrites the lockfile, so the hash is written in by hand; this module holds
 * the lockfile to the hash kept here, so neither can change, nor go, alone.
 */

/** The SHA-512 each tarball the lockfile resolves by URL must have, by its URL. */
export const PINNED_TARBALLS = {
  'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz':
    'sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==',
};

/** This module, as the messages name it. */
const PINS_FILE = 'scripts/lib/pinned-tarballs.mjs';

/** A value of the one-line YAML map pnpm writes a resolution as, unquoted. */
const unquote = (value) => value.replace(/^(['"])(.*)\1$/, '$2');

/**
 * The packages a pnpm lockfile resolves to a tarball: each `packages:` entry
 * whose `resolution:` names a `tarball`, with its integrity, if any.
 *
 * pnpm writes the entry's key at two spaces and its resolution at four, as a
 * one-line map (`resolution: {integrity: sha512-…, tarball: https://…}`).
 *
 * @param lockfile - The text of `pnpm-lock.yaml`
 * @returns Each tarball's entry key, the resolution's line (from 1), the URL
 *   and the integrity (`null` for none), in the lockfile's order
 */
export function lockfileTarballs(lockfile) {
  const tarballs = [];
  let section = null;
  let key = null;
  lockfile.split('\n').forEach((line, index) => {
    const top = /^([A-Za-z]+):/.exec(line);
    if (top !== null) { section = top[1]; key = null; return; }
    if (section !== 'packages') return;
    const entry = /^ {2}(\S.*):$/.exec(line);
    if (entry !== null) { key = unquote(entry[1]); return; }
    const resolution = /^ {4}resolution: \{(.*)\}\s*$/.exec(line);
    if (resolution === null || key === null) return;
    const fields = Object.fromEntries(resolution[1].split(/,\s+/).map((field) => {
      const colon = field.indexOf(': ');
      return colon < 0 ? [field, ''] : [field.slice(0, colon), unquote(field.slice(colon + 2))];
    }));
    if (fields.tarball === undefined) return;
    tarballs.push({ key, line: index + 1, tarball: fields.tarball, integrity: fields.integrity ?? null });
  });
  return tarballs;
}

/**
 * Where the lockfile parts from the pins: a tarball resolution with no
 * integrity, with another one than its pin, or not pinned at all, and a pin
 * the lockfile no longer resolves.
 *
 * @param lockfile - The text of `pnpm-lock.yaml`
 * @param pins - The SHA-512 each tarball must have, by its URL
 * @returns One line for each fault, saying what to do; none when they agree
 */
export function pinnedTarballErrors(lockfile, pins) {
  const errors = [];
  const tarballs = lockfileTarballs(lockfile);
  for (const { key, line, tarball, integrity } of tarballs) {
    const at = `pnpm-lock.yaml:${line} (${key})`;
    const pinned = pins[tarball];
    if (pinned === undefined) {
      errors.push(`${at}: the tarball ${tarball} is not pinned. Take its SHA-512 (curl -fsSL ${tarball} | openssl dgst -sha512 -binary | base64 -w0), `
        + `check it against a record that is not that host's, and add it to PINNED_TARBALLS in ${PINS_FILE} and, as integrity: sha512-…, to this resolution`);
    } else if (integrity === null) {
      errors.push(`${at}: the resolution has no integrity, so an install takes whatever ${tarball} serves. pnpm writes none for a tarball: `
        + `put back the one ${PINS_FILE} pins, as {integrity: ${pinned}, tarball: ${tarball}}`);
    } else if (integrity !== pinned) {
      errors.push(`${at}: the resolution's integrity is ${integrity}, and ${PINS_FILE} pins ${pinned}. A tarball's hash changes only with its URL: `
        + `restore the pinned one, or, for a new release, its own URL and SHA-512 in both`);
    }
  }
  const resolved = new Set(tarballs.map(({ tarball }) => tarball));
  for (const tarball of Object.keys(pins)) {
    if (!resolved.has(tarball)) {
      errors.push(`${PINS_FILE}: ${tarball} is pinned and pnpm-lock.yaml resolves no such tarball: drop its pin, or pin the release that replaced it`);
    }
  }
  return errors;
}

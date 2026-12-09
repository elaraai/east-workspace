# Security

## Reporting

Report a suspected security problem privately, through this repository's
**Security** tab → **Report a vulnerability** (GitHub's private vulnerability
reporting, also at
<https://github.com/elaraai/east-workspace/security/advisories/new>). Do not
open a public issue for it.

Include, as far as you can:

- the version of each package involved;
- the runtime and platform (Node.js, Python or native C; the operating system);
- a minimal reproduction;
- the impact, as you understand it.

## What happens next

The report is acknowledged, assessed and, when it is confirmed, fixed in a
release. You are told when the release that carries the fix ships. No time is
promised for any of these steps.

## Supported versions

Fixes go into the latest release. The `@elaraai/*` npm packages, the
`elaraai-east-py*` PyPI packages and the `ghcr.io/elaraai/*` images release
together, under one version; only the latest release of each is supported.

## Scope notes

- **East programs are code.** Platform functions — files, network, databases
  and the rest — do what the program's author wrote. Running someone else's
  East program or package is running their code, with the access the process
  running it has.
- **`e3-api-server` is a single-tenant server.** It speaks plain HTTP: run it
  on loopback, or behind a proxy that terminates TLS. Its built-in `--oidc`
  login is a development login, not one to expose.

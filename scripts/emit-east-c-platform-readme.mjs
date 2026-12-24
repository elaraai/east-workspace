#!/usr/bin/env node
// Generates the minimal README.md shipped inside each
// @elaraai/east-c-cli-<target> tarball. Users never see this directly —
// the per-platform package is an internal dependency of the launcher. It
// exists so the published artifact has a self-describing readme on
// npmjs.com instead of npm's "no README found" placeholder.

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = { package: 'cli' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--target')  out.target  = argv[++i];
    else if (a === '--version') out.version = argv[++i];
    else if (a === '--out')     out.out     = argv[++i];
    else if (a === '--package') out.package = argv[++i];
    else { console.error(`Unknown arg: ${a}`); process.exit(2); }
  }
  for (const k of ['target', 'version', 'out']) {
    if (!out[k]) { console.error(`Missing --${k}`); process.exit(2); }
  }
  return out;
}

const { target, version, out, package: which } = parseArgs(process.argv.slice(2));

const datascience = `# @elaraai/east-c-datascience-${target}

> east-c-datascience's libraries for \`${target}\` (version ${version}): OR-Tools, XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS (NOMAD 4), Optuna TPE, and the neural networks on libtorch, for the east-c runner.

This package holds \`lib/\`: \`libeast-c-datascience\`, which the \`east-c\` binary opens for \`-p east-c-datascience\`, \`libnomad\` (NOMAD 4, LGPL-3.0 shared library), \`libeast-c-nn\` (the libtorch-linked half, opened by the first \`nn_*\` call) and every library they load. It is published as an **optional dependency** of [\`@elaraai/east-c-datascience\`](https://www.npmjs.com/package/@elaraai/east-c-datascience), gated on the host's \`os\` / \`cpu\`. Install that package beside [\`@elaraai/east-c-cli\`](https://www.npmjs.com/package/@elaraai/east-c-cli) instead, and the \`east-c\` launcher points the binary here.

libtorch is not in the tarball: the package's postinstall fetches the pinned build into \`libtorch/\` (\`fetch-libtorch.mjs\`, verified by SHA-256; \`EAST_LIBTORCH=skip\` leaves it out), and \`east-c-datascience fetch-libtorch\` does the same later. The 9 CPU families need none of it.

## Source

Native source: [\`libs/east-c/packages/east-c-datascience\`](https://github.com/elaraai/east-workspace/tree/main/libs/east-c/packages/east-c-datascience).

## License

[Business Source License 1.1](LICENSE.md). Production use by for-profit entities requires a commercial license — contact support@elara.ai.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/).*
`;

const llm = `# @elaraai/east-c-llm-${target}

> east-c-llm's libraries for \`${target}\` (version ${version}): language models on llama.cpp, for the east-c runner.

This package holds \`lib/\`: \`libeast-c-llm\`, which the \`east-c\` binary opens for \`-p east-c-llm\`, llama.cpp's libraries, every library they load, and the third-party licences. It is published as an **optional dependency** of [\`@elaraai/east-c-llm\`](https://www.npmjs.com/package/@elaraai/east-c-llm), gated on the host's \`os\` / \`cpu\`. Install that package beside [\`@elaraai/east-c-cli\`](https://www.npmjs.com/package/@elaraai/east-c-cli) instead, and the \`east-c\` launcher points the binary here.

## Source

Native source: [\`libs/east-c/packages/east-c-llm\`](https://github.com/elaraai/east-workspace/tree/main/libs/east-c/packages/east-c-llm).

## License

[Business Source License 1.1](LICENSE.md). Production use by for-profit entities requires a commercial license — contact support@elara.ai. The third-party libraries it ships are named there, and their licences are in \`lib/THIRD_PARTY_LICENSES\`.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/).*
`;

const cli = `# @elaraai/east-c-cli-${target}

> Pre-built \`east-c\` native binary for \`${target}\` (version ${version}).

This package contains a single platform-specific binary plus a minimal manifest. It is published as an **optional dependency** of [\`@elaraai/east-c-cli\`](https://www.npmjs.com/package/@elaraai/east-c-cli) and gated on the host's \`os\` / \`cpu\` so npm installs only the matching one. There is no public API — install \`@elaraai/east-c-cli\` instead and let it resolve this package automatically.

The launcher script ([\`@elaraai/east-c-cli\`](https://www.npmjs.com/package/@elaraai/east-c-cli)'s \`bin/east-c.mjs\`) locates this package via \`require.resolve\` and spawns the binary with the original argv.

## Source

Native source: [\`libs/east-c\`](https://github.com/elaraai/east-workspace/tree/main/libs/east-c).

## License

[Business Source License 1.1](LICENSE.md). Production use by for-profit entities requires a commercial license — contact support@elara.ai.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/).*
`;

const body = { cli, datascience, llm }[which];
if (body === undefined) { console.error(`Unknown --package ${which} (cli | datascience | llm)`); process.exit(2); }
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, body);
console.log(`Wrote ${out} for @elaraai/east-c-${which}-${target}@${version}`);

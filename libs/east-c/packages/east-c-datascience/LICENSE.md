# Business Source License 1.1

Copyright (c) 2025 Elara AI Pty Ltd

## License

**Licensor:** Elara AI Pty Ltd

**Licensed Work:** east-c-datascience (native data-science platform package for east-c)

**Change Date:** Four years from the date of each release

**Change License:** AGPL-3.0

## Terms

The Licensed Work is provided under the terms of the Business Source License 1.1 as detailed below.

### Grant of Rights

The Licensor grants you the right to copy, modify, create derivative works, redistribute, and make non-production use of the Licensed Work.

### Production Use Limitation

**"Production Use"** means any use by or on behalf of a for-profit entity, other than for evaluation, testing, or development purposes.

Production Use requires a separate commercial license from the Licensor.

### Change Date

On the Change Date (four years after each release), the Licensed Work will be made available under the Change License (AGPL-3.0).

### No Warranty

THE LICENSED WORK IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND. THE LICENSOR DISCLAIMS ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE.

### Package-Specific Licenses

Individual packages within this repository may have different licensing terms. See the LICENSE.md file in each package directory for details.

### Third-Party Open-Source Components

This package ships and dynamically links the following third-party native libraries:

- **NOMAD 4** (`libnomad.so`, Polytechnique Montreal — GERAD): licensed under the **GNU Lesser General Public License v3.0 (LGPL-3.0)**. `libnomad.so` is built and distributed as a separate dynamically linked shared library so users may modify and relink it under LGPL-3.0 §4. The corresponding source archive is checked into the repository at `libs/east-c/packages/east-c-datascience/third_party/nomad-4.5.1.tar.gz`, and the full LGPL-3.0 license text is staged under `lib/THIRD_PARTY_LICENSES/NOMAD-LGPL-3.0.txt`.
- **Google OR-Tools** (Apache-2.0), **XGBoost** (Apache-2.0), **LightGBM** (MIT), **LBFGSpp** (MIT), **Eigen3** (MPL-2.0), **Boost.Math** (BSL-1.0), and optional **libtorch** (BSD-3-Clause, fetched separately at install time).

## Commercial Licensing

To obtain a commercial license for Production Use, contact:

**Email:** support@elara.ai
**Website:** https://elaraai.com

## Governing Law

This license is governed by the laws of New South Wales, Australia.

---

*Elara AI Pty Ltd*

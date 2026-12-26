#!/usr/bin/env bash
# Builds the Linux runner as it is published: inside AlmaLinux 8, whose glibc,
# 2.28, is the one Node 22's own builds need, so east-c starts wherever Node
# does. A binary needs a glibc no older than the one it was linked against, so
# the machine it is built on decides the machines it runs on.
#
# Run from the workspace root, as test-east-c.yml and release.yml do:
#
#   docker run --rm -v "$PWD:/src" -w /src almalinux:8 \
#     libs/east-c/scripts/build-linux.sh [<cmake target>...]
#
# The compiler is the toolset's GCC 13, the version the other Linux builds have
# (Ubuntu 24.04's): AlmaLinux 8's own is GCC 8. With no targets named, the
# runner and the two libraries the release's tarball holds. The build is in
# libs/east-c/build, given to whoever owns the checkout.
set -euo pipefail

targets=("$@")
if [ ${#targets[@]} -eq 0 ]; then targets=(east-c-cli east-c east-c-std); fi

dnf install -y -q --setopt=install_weak_deps=False \
    gcc-toolset-13-gcc gcc-toolset-13-binutils cmake make tar gzip xz

# The toolset's script reads variables that may not be set
set +u
source /opt/rh/gcc-toolset-13/enable
set -u

cd libs/east-c
trap 'chown -R --reference=CMakeLists.txt build' EXIT
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j"$(nproc)" --target "${targets[@]}"

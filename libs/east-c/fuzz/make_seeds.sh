#!/bin/bash
# Writes the generated part of the seed corpus (README.md): one value of every
# kind for each target, as the runtime's codecs write it and the CLI writes
# beast2 and beast v1, and the CLI's program fixtures as IR blobs the CLI
# wrote. The inputs kept in corpus/ by name, not generated, are left as they
# are.
#
#   make_seeds.sh <east-c CLI> <fuzz_seed_values> [corpus dir]
set -euo pipefail

CLI=$1
SEEDS=$2
HERE="$(cd "$(dirname "$0")" && pwd)"
CORPUS=${3:-$HERE/corpus}
FIXTURES="$HERE/../packages/east-c-cli/tests/fixtures"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/text" "$WORK/json" "$WORK/csv" "$WORK/blobs" "$WORK/cli"
"$SEEDS" "$WORK"

for target in text json csv beast2_typed beast_v1 beast2_auto beast2_ir; do
    mkdir -p "$CORPUS/$target"
done
cp "$WORK"/text/* "$CORPUS/text/"
cp "$WORK"/json/* "$CORPUS/json/"
cp "$WORK"/csv/* "$CORPUS/csv/"

# Each value as the CLI writes it — beast2 (a collection segmented and
# indexed, as every output is) and beast v1 — read from the blob with its type
# the seed tool wrote; and as beast2 v4 and uncompressed v5. Each typed input
# has its type line first.
typed() { # type line file, payload file, output
    { cat "$1"; printf '\n'; cat "$2"; } > "$3"
}
for blob in "$WORK"/*.beast2; do
    name=$(basename "$blob" .beast2)
    "$CLI" convert "$blob" -o "$WORK/cli/$name.beast2"
    "$CLI" convert "$blob" -o "$WORK/cli/$name.beast"
    cp "$WORK/cli/$name.beast2" "$CORPUS/beast2_auto/$name.beast2"
    cp "$WORK/blobs/$name.v4" "$CORPUS/beast2_auto/$name.v4.beast2"
    cp "$WORK/blobs/$name.v5" "$CORPUS/beast2_auto/$name.v5.beast2"
    typed "$WORK/$name.type" "$WORK/cli/$name.beast2" "$CORPUS/beast2_typed/$name"
    typed "$WORK/$name.type" "$WORK/blobs/$name.v4" "$CORPUS/beast2_typed/$name.v4"
    typed "$WORK/$name.type" "$WORK/cli/$name.beast" "$CORPUS/beast_v1/$name"
done

# Programs, as the CLI writes IR with its source map.
for program in zero_param emit_producer emit_spin platform_call profile_calls profile_platform \
               paged_has paged_scatter; do
    "$CLI" ir convert "$FIXTURES/$program.beast2" -o "$WORK/$program.json"
    "$CLI" ir convert "$WORK/$program.json" -o "$CORPUS/beast2_ir/$program.beast2"
done
echo "seeds written to $CORPUS"

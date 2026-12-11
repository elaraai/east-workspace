#!/bin/bash
# Writes the generated part of the seed corpus (README.md): one value of every
# kind for each target, as the runtime's codecs write it and the CLI writes
# beast2 and beast v1 (for the values whose type beast v1 carries), and the
# CLI's program fixtures as IR blobs the CLI wrote. The inputs kept in corpus/
# by name, not generated, are left as they are. Any step that fails stops it.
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

# beast v1 has no Vector, Matrix, Ref or Recursive type: TypeScript's codec
# (libs/east/src/serialization/beast.ts) refuses each, and so does the CLI's.
# The values whose type holds one have no beast v1 seed, and this list is the
# one place that says which: the CLI must refuse each of them in those words,
# and must write every other value.
NO_BEAST_V1=(matrix_boolean matrix_float vector_float vector_integer ref ref_array
             shared_ref_content recursive_tree recursive_ref_cycle)
has_no_beast_v1() { # value name
    local n
    for n in "${NO_BEAST_V1[@]}"; do
        [ "$n" = "$1" ] && return 0
    done
    return 1
}
for name in "${NO_BEAST_V1[@]}"; do
    [ -f "$WORK/$name.beast2" ] || {
        echo "make_seeds.sh: NO_BEAST_V1 names $name, a value the seed tool does not write" >&2
        exit 1
    }
done

for blob in "$WORK"/*.beast2; do
    name=$(basename "$blob" .beast2)
    "$CLI" convert "$blob" -o "$WORK/cli/$name.beast2"
    cp "$WORK/cli/$name.beast2" "$CORPUS/beast2_auto/$name.beast2"
    cp "$WORK/blobs/$name.v4" "$CORPUS/beast2_auto/$name.v4.beast2"
    cp "$WORK/blobs/$name.v5" "$CORPUS/beast2_auto/$name.v5.beast2"
    typed "$WORK/$name.type" "$WORK/cli/$name.beast2" "$CORPUS/beast2_typed/$name"
    typed "$WORK/$name.type" "$WORK/blobs/$name.v4" "$CORPUS/beast2_typed/$name.v4"
    if has_no_beast_v1 "$name"; then
        refusal=$("$CLI" convert "$blob" -o "$WORK/cli/$name.beast" 2>&1) && {
            echo "make_seeds.sh: the CLI writes $name as beast v1, which NO_BEAST_V1 says it cannot" >&2
            exit 1
        }
        [ "$refusal" = "Error: Beast encode failed" ] || {
            echo "make_seeds.sh: the CLI refuses $name as beast v1 otherwise than expected:" >&2
            echo "$refusal" >&2
            exit 1
        }
    else
        "$CLI" convert "$blob" -o "$WORK/cli/$name.beast"
        typed "$WORK/$name.type" "$WORK/cli/$name.beast" "$CORPUS/beast_v1/$name"
    fi
done

# Programs, as the CLI writes IR with its source map.
for program in zero_param emit_producer emit_spin platform_call profile_calls profile_platform \
               paged_has paged_scatter; do
    "$CLI" ir convert "$FIXTURES/$program.beast2" -o "$WORK/$program.json"
    "$CLI" ir convert "$WORK/$program.json" -o "$CORPUS/beast2_ir/$program.beast2"
done
echo "seeds written to $CORPUS"

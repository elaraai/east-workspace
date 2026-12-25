#!/usr/bin/env bash
# What stage-datascience.sh and stage-llm.sh share: copying into a package's
# lib/ every library its own load, so the directory is complete on any machine
# the runner's glibc floor admits. Sourced, never run. The caller sets:
#   LIB              the directory staged
#   STAGE_NAME       the script's name, for its errors
#   STAGE_FROM       the directories a library is taken from, in order; after
#                    them the compiler's runtime, then the system's cache
#   STAGE_ELSEWHERE  a directory whose libraries are installed another way and
#                    left out where stage_deps is told to; empty for none

# The system's, present wherever the runner itself runs.
system_lib() {
    case "$1" in
        libc.so.*|libm.so.*|libdl.so.*|libpthread.so.*|librt.so.*|libresolv.so.*|libutil.so.*|\
        libstdc++.so.*|libgcc_s.so.*|ld-linux-*) return 0 ;;
    esac
    return 1
}

# A soname to the file that provides it.
resolve() {
    local n="$1" d p
    for d in "${STAGE_FROM[@]}"; do
        if [ -e "$d/$n" ]; then readlink -f "$d/$n"; return; fi
    done
    p="$(gcc -print-file-name="$n" 2>/dev/null || true)"
    if [ -n "$p" ] && [ "$p" != "$n" ] && [ -e "$p" ]; then readlink -f "$p"; return; fi
    p="$(ldconfig -p 2>/dev/null | awk -v n="$n" '$1 == n { print $NF; exit }')"
    if [ -n "$p" ] && [ -e "$p" ]; then readlink -f "$p"; return; fi
    echo "$STAGE_NAME: no library provides $n" >&2
    exit 1
}
needed() { readelf -d "$1" | awk '/NEEDED/ { gsub(/[][]/, "", $NF); print $NF }'; }

# stage_deps <1 to leave out STAGE_ELSEWHERE's, 0 to take them> <file>...
# copies what the files load, and what that loads, under the name it is loaded
# by (its soname).
seen=" "
stage_deps() {
    local skip_elsewhere="$1"
    shift
    local queue=("$@")
    while [ ${#queue[@]} -gt 0 ]; do
        local f="${queue[0]}"
        queue=("${queue[@]:1}")
        for n in $(needed "$f"); do
            system_lib "$n" && continue
            if [ "$skip_elsewhere" = "1" ] && [ -e "$STAGE_ELSEWHERE/$n" ]; then continue; fi
            case "$seen" in *" $n "*) continue ;; esac
            seen="$seen$n "
            if [ ! -e "$LIB/$n" ]; then
                cp -L "$(resolve "$n")" "$LIB/$n"
                chmod 755 "$LIB/$n"
            fi
            queue+=("$LIB/$n")
        done
    done
}

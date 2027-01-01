set(EAST_C_SOURCES
    src/arena.c
    src/checked.c
    src/cgroup_quota.c
    src/cpu_count.c
    src/resident.c
    src/gc.c
    src/hashmap.c
    src/types.c
    src/values.c
    src/key_bound.c
    src/value_slab.c
    src/ir.c
    src/ir_resolve.c
    src/env.c
    src/compiler.c
    src/platform.c
    src/emit_writer.c
    src/merge.c
    src/unit.c
    src/unit_delta.c
    src/unit_fold.c
    src/unit_patch.c
    src/file_map.c
    src/file_create.c
    src/exit_with_parent.c
    src/stack_guard.c
    src/decode_utf8.c
    src/pair_walk.c
    src/builtins/registry.c
    src/builtins/integer.c
    src/builtins/float_ops.c
    src/builtins/boolean.c
    src/builtins/string.c
    src/builtins/case_map.c
    src/builtins/regex.c
    src/builtins/regex_js.c
    src/builtins/comparison.c
    src/builtins/datetime_ops.c
    src/builtins/blob.c
    src/builtins/array.c
    src/builtins/set_ops.c
    src/builtins/dict_ops.c
    src/builtins/ref_ops.c
    src/builtins/vector.c
    src/builtins/matrix.c
    src/builtins/patch.c
    src/builtins/query.c
    src/builtins/key_range.c
    src/builtins/tree.c
    src/serialization/json.c
    src/serialization/json_schema.c
    src/serialization/beast.c
    src/serialization/beast2/tags.c
    src/serialization/beast2/type_table.c
    src/serialization/beast2/full.c
    src/serialization/beast2/v4/string_table.c
    src/serialization/beast2/v4/backref.c
    src/serialization/beast2/v4/dedup.c
    src/serialization/beast2/v4/value_encode.c
    src/serialization/beast2/v4/value_decode.c
    src/serialization/beast2/v4/container.c
    src/serialization/beast2/v4/sourcemap_table.c
    src/serialization/beast2/v4/value_table.c
    src/serialization/beast2/v5/deflate.c
    src/serialization/beast2/v5/codec.c
    src/serialization/beast2/v5/container.c
    src/serialization/beast2/v5/boundary.c
    src/serialization/beast2/v5/stream.c
    src/serialization/beast2/v5/runs.c
    src/serialization/beast2/v5/manifest.c
    src/serialization/beast2/v5/canonical.c
    src/serialization/beast2/v5/intake.c
    src/serialization/beast2/v5/recut.c
    src/serialization/beast2/v5/segment_patch.c
    src/serialization/beast2/v5/project.c
    src/serialization/csv.c
    src/serialization/east_parser.c
    src/serialization/east_printer.c
    src/serialization/binary_utils.c
    src/type_of_type.c
    src/source_map.c
    src/ir_normalize.c
    src/ir_same.c
    src/sha256.c
)

add_library(east-c ${EAST_C_SOURCES})

# Hardening, on the targets themselves, so a parent that add_subdirectory()s
# this package (east-py) builds libeast-c with them too. EAST_HARDENING=OFF
# leaves them out — for a benchmark against the toolchain's defaults — and the
# fuzz build (EAST_BUILD_FUZZERS) leaves them to its sanitizers.
#
#   GCC / Clang: -fstack-protector-strong, -fstack-clash-protection and
#     -fcf-protection where the compiler takes them, _FORTIFY_SOURCE=2 in the
#     optimised builds (undefined first, so a toolchain default of another
#     level is replaced rather than redefined), position-independent code
#     (PIC for libraries, PIE for executables) and, on ELF, a read-only,
#     eagerly bound GOT (-z relro -z now) and a stack that is not executable;
#   MSVC: the stack protector is the compiler's default (/GS), and ASLR and
#     DEP the linker's (/DYNAMICBASE /NXCOMPAT), stated here. Control Flow
#     Guard (/guard:cf) is not added: no build here has shown it builds.
#
# The cost, in the instructions the interpreter benchmark (bench_755) and the
# beast2 decode profile execute (Release, GCC 14), against a build with none
# of it: the stack protector 4.8% and 2.1%; -fcf-protection 2.4% and 0.7% (an
# endbr64 at each function's entry); stack-clash protection and
# _FORTIFY_SOURCE nothing measurable. PIC alone added 3.4% and 1.3%: it lets
# any global function be interposed, so none is inlined or bound directly.
# Nothing interposes east-c's functions, so its targets say so
# (-fno-semantic-interposition), which brings PIC to 0.3% and 0.2%.
#
# The compiler the release is built with (Ubuntu's GCC) turns the stack
# protector, PIE, full RELRO, CET and _FORTIFY_SOURCE on by default; stating
# them gives the library the same wherever else it is built (east-py's
# wheels). scripts/check-hardening.mjs holds a built binary to them.
#
# Clang takes a flag its target has no use for and only warns that it is unused
# (-fstack-clash-protection and -fno-semantic-interposition on macOS), a
# warning on every file and, under EAST_C_WERROR, a failed build: each flag is
# tried with that warning an error, so one that does nothing is left out.
option(EAST_HARDENING "Build east-c with a stack protector, fortified libc calls, CET, PIE and full RELRO" ON)
if(EAST_HARDENING AND CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
    include(CheckCCompilerFlag)
    set(_east_used "")
    if(CMAKE_C_COMPILER_ID MATCHES "Clang")
        set(_east_used "-Werror=unused-command-line-argument ")
    endif()
    check_c_compiler_flag("${_east_used}-fstack-protector-strong" EAST_CC_STACK_PROTECTOR_STRONG)
    check_c_compiler_flag("${_east_used}-fstack-clash-protection" EAST_CC_STACK_CLASH_PROTECTION)
    check_c_compiler_flag("${_east_used}-fcf-protection" EAST_CC_CF_PROTECTION)
    check_c_compiler_flag("${_east_used}-fno-semantic-interposition" EAST_CC_NO_SEMANTIC_INTERPOSITION)
endif()
# A build that compiles C++ as well (east-c-datascience, EAST_C_DATASCIENCE=ON)
# holds its C++ compiler to the same flags, each given to the sources of the
# language whose compiler takes it.
get_property(_east_languages GLOBAL PROPERTY ENABLED_LANGUAGES)
if(EAST_HARDENING AND "CXX" IN_LIST _east_languages AND CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    include(CheckCXXCompilerFlag)
    set(_east_used "")
    if(CMAKE_CXX_COMPILER_ID MATCHES "Clang")
        set(_east_used "-Werror=unused-command-line-argument ")
    endif()
    check_cxx_compiler_flag("${_east_used}-fstack-protector-strong" EAST_CXX_STACK_PROTECTOR_STRONG)
    check_cxx_compiler_flag("${_east_used}-fstack-clash-protection" EAST_CXX_STACK_CLASH_PROTECTION)
    check_cxx_compiler_flag("${_east_used}-fcf-protection" EAST_CXX_CF_PROTECTION)
    check_cxx_compiler_flag("${_east_used}-fno-semantic-interposition" EAST_CXX_NO_SEMANTIC_INTERPOSITION)
endif()
if(EAST_HARDENING AND NOT MSVC)
    include(CheckPIESupported)
    if("CXX" IN_LIST _east_languages)
        check_pie_supported(OUTPUT_VARIABLE _east_pie_output LANGUAGES C CXX)
    else()
        check_pie_supported(OUTPUT_VARIABLE _east_pie_output LANGUAGES C)
    endif()
endif()

# Gives `target` the compile flag `flag` for its C sources when `c_ok`, and for
# its C++ sources when `cxx_ok`.
function(east_c_harden_flag target flag c_ok cxx_ok)
    if(c_ok)
        target_compile_options(${target} PRIVATE "$<$<COMPILE_LANGUAGE:C>:${flag}>")
    endif()
    if(cxx_ok)
        target_compile_options(${target} PRIVATE "$<$<COMPILE_LANGUAGE:CXX>:${flag}>")
    endif()
endfunction()

# Applies the hardening above to each named target that compiles or links C
# or C++.
function(east_c_harden)
    if(NOT EAST_HARDENING OR EAST_BUILD_FUZZERS)
        return()
    endif()
    set(_optimised "$<OR:$<CONFIG:Release>,$<CONFIG:RelWithDebInfo>,$<CONFIG:MinSizeRel>>")
    foreach(_target IN LISTS ARGN)
        get_target_property(_type ${_target} TYPE)
        if(NOT _type MATCHES "^(STATIC_LIBRARY|SHARED_LIBRARY|MODULE_LIBRARY|OBJECT_LIBRARY|EXECUTABLE)$")
            continue()
        endif()
        set_target_properties(${_target} PROPERTIES POSITION_INDEPENDENT_CODE ON)
        if(MSVC)
            if(_type STREQUAL "EXECUTABLE" OR _type STREQUAL "SHARED_LIBRARY")
                target_link_options(${_target} PRIVATE /DYNAMICBASE /NXCOMPAT)
            endif()
        elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
            east_c_harden_flag(${_target} -fstack-protector-strong
                "${EAST_CC_STACK_PROTECTOR_STRONG}" "${EAST_CXX_STACK_PROTECTOR_STRONG}")
            # Where the C library has no __stack_chk_fail (MinGW), the driver
            # links libssp only when the link names the flag too.
            if((EAST_CC_STACK_PROTECTOR_STRONG OR EAST_CXX_STACK_PROTECTOR_STRONG) AND
               _type MATCHES "^(EXECUTABLE|SHARED_LIBRARY|MODULE_LIBRARY)$")
                target_link_options(${_target} PRIVATE -fstack-protector-strong)
            endif()
            east_c_harden_flag(${_target} -fstack-clash-protection
                "${EAST_CC_STACK_CLASH_PROTECTION}" "${EAST_CXX_STACK_CLASH_PROTECTION}")
            east_c_harden_flag(${_target} -fcf-protection
                "${EAST_CC_CF_PROTECTION}" "${EAST_CXX_CF_PROTECTION}")
            east_c_harden_flag(${_target} -fno-semantic-interposition
                "${EAST_CC_NO_SEMANTIC_INTERPOSITION}" "${EAST_CXX_NO_SEMANTIC_INTERPOSITION}")
            target_compile_options(${_target} PRIVATE
                "$<${_optimised}:-U_FORTIFY_SOURCE>" "$<${_optimised}:-D_FORTIFY_SOURCE=2>")
            if(CMAKE_EXECUTABLE_FORMAT STREQUAL "ELF" AND
               (_type STREQUAL "EXECUTABLE" OR _type STREQUAL "SHARED_LIBRARY"))
                target_link_options(${_target} PRIVATE
                    "LINKER:-z,relro" "LINKER:-z,now" "LINKER:-z,noexecstack")
            endif()
        endif()
    endforeach()
endfunction()

# Keep FP contraction off: a fused multiply-add rounds once where the
# reference TypeScript runtime always rounds twice, so a contracted a*b+c
# (VectorAddScaled, VectorDot, SparseAxpy, ...) diverges from east-node in
# the last bit. GCC and Clang contract by default wherever hardware FMA is
# baseline (arm64). Set on the target so it also applies when east-py builds
# east-c via add_subdirectory (which bypasses the root CMakeLists options).
# MSVC has no -ffp-contract; it needs /fp:strict or `#pragma fp_contract`
# when the MSVC build lands.
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
    target_compile_options(east-c PRIVATE -ffp-contract=off)
endif()

target_include_directories(east-c PUBLIC include)
target_link_libraries(east-c PRIVATE pcre2-8)
# The beast2 v5 writer deflates frames on a worker pool (issue #763). PUBLIC:
# compat.h's thread shim is header-inline, so every consumer of the library
# links the platform thread library too (a no-op on Windows).
find_package(Threads REQUIRED)
target_link_libraries(east-c PUBLIC Threads::Threads)
# values.c backs Set/Dict with tidwall/btree.c. Parents that add_subdirectory()
# this package (standalone east-c, east-py, and each downstream east-py package)
# may already provide the btreec target; declare it here when they haven't so
# every consumer resolves btree.h without re-stating the dependency. btreec
# carries btree.h's include dir + BTREE_NOATOMICS as PUBLIC usage requirements.
if(NOT TARGET btreec)
    include(FetchContent)
    FetchContent_Declare(
        btreec
        URL "${CMAKE_CURRENT_SOURCE_DIR}/third_party/btree.c-0.6.4.tar.gz"
        URL_HASH SHA256=6a7635c52d8ce632712f9eb6ae485c3cc05a4514f780e990b4f25116fb65f9d4
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    )
    FetchContent_GetProperties(btreec)
    if(NOT btreec_POPULATED)
        FetchContent_Populate(btreec)
    endif()
    add_library(btreec STATIC ${btreec_SOURCE_DIR}/btree.c)
    target_include_directories(btreec PUBLIC ${btreec_SOURCE_DIR})
    target_compile_definitions(btreec PUBLIC BTREE_NOATOMICS)
    if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
        target_compile_options(btreec PRIVATE -w)
    endif()
endif()
target_link_libraries(east-c PRIVATE btreec)
# beast2 v5's baseline frame codec is raw DEFLATE, provided by the vendored
# single-file miniz (zlib-compatible streams, no system dependency — builds
# under MSVC/Ninja on windows-latest unchanged). Declared with the same
# defensive if(NOT TARGET) shape as btreec so east-py's direct
# add_subdirectory of this package resolves it too.
if(NOT TARGET miniz)
    include(FetchContent)
    FetchContent_Declare(
        miniz
        URL "${CMAKE_CURRENT_SOURCE_DIR}/third_party/miniz-3.0.2.zip"
        URL_HASH SHA256=ada38db0b703a56d3dd6d57bf84a9c5d664921d870d8fea4db153979fb5332c5
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    )
    FetchContent_GetProperties(miniz)
    if(NOT miniz_POPULATED)
        FetchContent_Populate(miniz)
    endif()
    add_library(miniz STATIC ${miniz_SOURCE_DIR}/miniz.c)
    target_include_directories(miniz PUBLIC ${miniz_SOURCE_DIR})
    if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
        target_compile_options(miniz PRIVATE -w)
    endif()
endif()
target_link_libraries(east-c PRIVATE miniz)
# Whole frames inflate through libdeflate, several times faster than miniz's
# tinfl on the decode direction — the paged read path's largest fixed cost.
# Decompression only (its compression, zlib and gzip halves stay out); the
# deterministic encoder is beast2's own (v5/deflate.c), and the fence probes'
# bounded prefix inflate stays on tinfl, which streams. Built from its
# sources like btreec and miniz above, with the same defensive guard.
if(NOT TARGET libdeflate)
    include(FetchContent)
    FetchContent_Declare(
        libdeflate
        URL "${CMAKE_CURRENT_SOURCE_DIR}/third_party/libdeflate-1.26.tar.gz"
        URL_HASH SHA256=bba03fffc5538576213675ce6968fcff6ce2e67d82e4d5febea2d05f9f13cf85
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    )
    FetchContent_GetProperties(libdeflate)
    if(NOT libdeflate_POPULATED)
        FetchContent_Populate(libdeflate)
    endif()
    add_library(libdeflate STATIC
        ${libdeflate_SOURCE_DIR}/lib/deflate_decompress.c
        ${libdeflate_SOURCE_DIR}/lib/utils.c
        ${libdeflate_SOURCE_DIR}/lib/arm/cpu_features.c
        ${libdeflate_SOURCE_DIR}/lib/x86/cpu_features.c)
    set_target_properties(libdeflate PROPERTIES OUTPUT_NAME deflate)
    target_include_directories(libdeflate PUBLIC ${libdeflate_SOURCE_DIR})
    if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
        target_compile_options(libdeflate PRIVATE -w)
    endif()
endif()
target_link_libraries(east-c PRIVATE libdeflate)
# libm is part of the CRT on Windows/MSVC; only link the separate libm elsewhere.
if(NOT WIN32)
    target_link_libraries(east-c PRIVATE m)
endif()
target_compile_definitions(east-c PRIVATE PCRE2_CODE_UNIT_WIDTH=8)
# Build east-c with the POSIX CRT names (strdup, ...) without C4996 deprecation
# warnings. Set on the target so it also applies when east-py builds east-c via
# add_subdirectory (which bypasses the root CMakeLists force-include below).
if(WIN32)
    target_compile_definitions(east-c PRIVATE _CRT_NONSTDC_NO_WARNINGS _CRT_SECURE_NO_WARNINGS)
    # Force-include the compat shim so the POSIX / atomic / __thread mappings
    # reach every core TU even when east-py builds east-c via add_subdirectory
    # (which bypasses the root CMakeLists force-include). MSVC: /FI; else -include.
    if(MSVC)
        target_compile_options(east-c PRIVATE /FI "${CMAKE_CURRENT_SOURCE_DIR}/include/east/compat.h")
    else()
        target_compile_options(east-c PRIVATE -include "${CMAKE_CURRENT_SOURCE_DIR}/include/east/compat.h")
    endif()
endif()

if(EAST_USE_MIMALLOC AND TARGET mimalloc-static)
    target_link_libraries(east-c PUBLIC mimalloc-static)
    target_compile_definitions(east-c PUBLIC EAST_USE_MIMALLOC=1)
endif()

# Opt-in OBJECT-library twin of east-c, requested by east-py via EAST_C_BUILD_OBJECT.
# east-py links east-c as ONE shared library so the whole process has a single
# value slab. On Windows that shared library is a DLL whose export table is
# auto-generated (WINDOWS_EXPORT_ALL_SYMBOLS) by scanning the target's OWN object
# files — it never scans a static-archive dependency's members, even one pulled in
# with /WHOLEARCHIVE. So the DLL must own east-c's objects directly: build them
# here as an OBJECT library and splice $<TARGET_OBJECTS:east-c-obj> into the SHARED
# target in east-py's CMakeLists. The STATIC east-c above is untouched (the
# standalone CLI + test/profile executables keep linking it). Opt-in so a plain CLI
# build doesn't compile every TU twice; the source list is shared so they can't drift.
if(EAST_C_BUILD_OBJECT)
    add_library(east-c-obj OBJECT ${EAST_C_SOURCES})
    target_include_directories(east-c-obj PUBLIC include)
    # Threads: the frame pool's thread shim, as on the static target above.
    target_link_libraries(east-c-obj PRIVATE pcre2-8 btreec miniz libdeflate Threads::Threads)
    if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
        target_compile_options(east-c-obj PRIVATE -ffp-contract=off)
    endif()
    # Mark east-c's extern DATA singletons (the type/value globals) dllexport so
    # they're in the DLL's export table; consumers see them as dllimport. Functions
    # auto-export via WINDOWS_EXPORT_ALL_SYMBOLS and need no marker. (EAST_DATA is a
    # no-op off Windows, so this define is harmless on the non-Windows object build.)
    target_compile_definitions(east-c-obj PRIVATE EAST_C_DLL_EXPORTS)
    target_compile_definitions(east-c-obj PRIVATE PCRE2_CODE_UNIT_WIDTH=8)
    if(WIN32)
        target_compile_definitions(east-c-obj PRIVATE _CRT_NONSTDC_NO_WARNINGS _CRT_SECURE_NO_WARNINGS)
        if(MSVC)
            target_compile_options(east-c-obj PRIVATE /FI "${CMAKE_CURRENT_SOURCE_DIR}/include/east/compat.h")
        else()
            target_compile_options(east-c-obj PRIVATE -include "${CMAKE_CURRENT_SOURCE_DIR}/include/east/compat.h")
        endif()
    endif()
    if(EAST_USE_MIMALLOC AND TARGET mimalloc-static)
        target_link_libraries(east-c-obj PUBLIC mimalloc-static)
        target_compile_definitions(east-c-obj PUBLIC EAST_USE_MIMALLOC=1)
    endif()
endif()

# Compliance test runner (run via: make test-east-c). Built when cross-compiling
# too, so the suite can run against the Windows binary; on Windows it needs
# winpthreads for clock_gettime (east-c alone doesn't pull it in).
add_executable(test_compliance tests/test_compliance.c)
target_link_libraries(test_compliance east-c)
if(WIN32)
    find_package(Threads REQUIRED)
    target_link_libraries(test_compliance Threads::Threads)
endif()

# B-tree gate: tidwall/btree.c, which backs a Set or Dict past its small
# arrays, holds east-c's refcounted values through east-c's allocator,
# east_value_compare and a release on teardown, delete and replace. Run under
# ASan/LSan (run_leak_check.sh's build-asan config): a missed release is a
# leak there, and a second one a double free.
if(TARGET btreec)
    add_executable(test_btree_gate tests/test_btree_gate.c)
    target_link_libraries(test_btree_gate east-c btreec)
    add_test(NAME btree_gate COMMAND test_btree_gate)
endif()

# Recursive-type lifecycle gate: proves EAST_TYPE_RECURSIVE wrappers follow
# the arena-immortal ownership model — build + intern + type_of_type and
# beast2 type-table decode of a self-referential type, then registry clear.
# Run under ASan/LSan (run_leak_check.sh's build-asan config): a leak or a
# free() of an arena-interior pointer fails the gate.
add_executable(test_recursive_type_lifecycle tests/test_recursive_type_lifecycle.c)
target_link_libraries(test_recursive_type_lifecycle east-c)
add_test(NAME recursive_type_lifecycle COMMAND test_recursive_type_lifecycle)

# Hashmap churn gate: insert/delete past the table's capacity used to fill it
# with tombstones and spin find_index forever, because only live entries counted
# toward the load factor. The failure mode is a hang, not an assertion, so this
# one carries a timeout.
add_executable(test_hashmap_churn tests/test_hashmap_churn.c)
target_link_libraries(test_hashmap_churn east-c)
add_test(NAME hashmap_churn COMMAND test_hashmap_churn)
set_tests_properties(hashmap_churn PROPERTIES TIMEOUT 60)

# Checked sizes gate: the helpers every allocation size, growth and formatted
# write goes through (checked.h) — products and sums that do not fit, a zero
# count, growth that leaves the old block whole, a heap string sized to its
# text, an append that never passes its buffer — and the atomic operations
# at the widths the runtime uses them on (compat.h's MSVC mappings, which the
# Windows job runs).
add_executable(test_checked tests/test_checked.c)
target_link_libraries(test_checked east-c)
add_test(NAME checked COMMAND test_checked)

# Value limits gate: constructors refuse sizes they cannot represent; vectors
# and matrices of two element kinds or lengths compare from both sides; a
# Boolean byte that is neither 0 nor 1 orders as true; a typed variant takes
# only its type's cases; a wrapper chain that closes on itself is no type; the
# printers never write past their buffers; and a paged range held by more
# than 255 others stays held. Some shapes hang rather than fail without their
# fix, so it carries a timeout. Run under ASan/LSan for the reads it bounds.
add_executable(test_value_limits tests/test_value_limits.c)
target_link_libraries(test_value_limits east-c)
add_test(NAME value_limits COMMAND test_value_limits)
set_tests_properties(value_limits PROPERTIES TIMEOUT 60)

# type_of_type interning gate (issue #83): east_type_to_value must memoize the
# type->value conversion so two struct fields sharing one interned EastType*
# share one EastValue* sub-tree — otherwise the beast2 type-of-type encoding
# bloats (302 bytes vs the TS-canonical 293). Mirrors the TS
# toEastTypeValueCache. Run under ASan/LSan to validate the memo refcounting.
add_executable(test_type_to_value_interning tests/test_type_to_value_interning.c)
target_link_libraries(test_type_to_value_interning east-c)
add_test(NAME type_to_value_interning COMMAND test_type_to_value_interning)
add_executable(test_type_to_value_recursive_scope tests/test_type_to_value_recursive_scope.c)
target_link_libraries(test_type_to_value_recursive_scope east-c)
add_test(NAME type_to_value_recursive_scope COMMAND test_type_to_value_recursive_scope)

# Value representation gate (issue #423): a node is sized by its kind, short
# strings live inside it, `none` is shared per VariantType, and struct field
# names are borrowed from the type. Asserts the size classes and the per-shape
# slab footprint. Run under ASan/LSan (run_leak_check.sh's build-asan config)
# for the shared-none cache and borrowed-name lifetimes.
add_executable(test_value_layout tests/test_value_layout.c)
target_link_libraries(test_value_layout east-c)
add_test(NAME value_layout COMMAND test_value_layout)

# Small collections gate (issue #1005): a Set or Dict of up to
# EAST_SMALL_COLLECTION_MAX elements keeps them in its sorted arrays, not a
# B-tree whose first leaf is allocated whole. Pins the representation, every
# operation against a reference model across the move into a tree and back
# after a clear, and the references each element holds. Run under ASan/LSan
# (run_leak_check.sh's build-asan config): the small store owns its references.
add_executable(test_small_collections tests/test_small_collections.c)
target_link_libraries(test_small_collections east-c)
add_test(NAME small_collections COMMAND test_small_collections)

# Gate: a walk of a Set or a Dict in order costs what it reads.
add_executable(test_order_walk tests/test_order_walk.c)
target_link_libraries(test_order_walk east-c)
add_test(NAME order_walk COMMAND test_order_walk)

# Gate: an Array is as cheap at its front as at its end.
add_executable(test_array_ends tests/test_array_ends.c)
target_link_libraries(test_array_ends east-c)
add_test(NAME array_ends COMMAND test_array_ends)

# east_dict_load gate: a dict loaded in key order (the tree's bulk load past
# the small collection) is the dict set pair by pair, in any order.
add_executable(test_dict_load tests/test_dict_load.c)
target_link_libraries(test_dict_load east-c)
add_test(NAME dict_load COMMAND test_dict_load)

# GC pacing + pure-data untracking gate (issue #437): full collections must be
# paced on old-generation growth (a fixed interval is quadratic while building
# a large live structure — CPython bpo-4074), and containers whose type cannot
# participate in a cycle (no Function/Ref reachable) must never be tracked.
# Also asserts a real ref cycle is still collected. Run under ASan/LSan
# (run_leak_check.sh's build-asan config): unsound untracking shows as a leak.
add_executable(test_gc_pacing tests/test_gc_pacing.c)
target_link_libraries(test_gc_pacing east-c)
add_test(NAME gc_pacing COMMAND test_gc_pacing)

# Deep values gate (#2106): a value nested 300,000 levels, through each kind of
# container, is let go, compared, ordered, diffed and patched with the right
# answer, and refused by the beast2 encoders, none of it recursing past the
# stack — an 8 MiB one, and a small thread's; and the deepest value an encoder
# takes reads back. Run under ASan/LSan: a release that puts part of a value
# off must still let all of it go.
add_executable(test_deep_values tests/test_deep_values.c)
target_link_libraries(test_deep_values east-c)
add_test(NAME deep_values COMMAND test_deep_values)
set_tests_properties(deep_values PROPERTIES TIMEOUT 300)

# Frame-pool gate (issue #763): the v5 writer deflates frames on worker
# threads and appends them in order. A pooled paged encode must be
# byte-identical to the same elements through an element writer that never
# pools; in-flight frames must stay within the ring bound; and an abandoned
# writer must free its workers' buffers. Run under ASan/LSan
# (run_leak_check.sh) for the pool's lifetimes.
add_executable(test_beast2_frame_pool tests/test_beast2_frame_pool.c)
target_link_libraries(test_beast2_frame_pool east-c)
add_test(NAME beast2_frame_pool COMMAND test_beast2_frame_pool)
set_tests_properties(beast2_frame_pool PROPERTIES TIMEOUT 300)

# CPU-count gate (#763): worker pools are sized like Node's
# os.availableParallelism() — the affinity mask, capped by the cgroup v2 CPU
# quota. Pins the quota reader against fabricated cgroup trees (nested limits,
# sub-CPU quotas, "max", v1, malformed files) and, on Linux, that a process
# pinned to one CPU counts one.
add_executable(test_cpu_count tests/test_cpu_count.c)
target_link_libraries(test_cpu_count east-c)
add_test(NAME cpu_count COMMAND test_cpu_count)

# Deterministic-deflate equivalence gate (issue #762): the beast2 v5 encoder's
# bytes ARE the wire format (e3 content-addresses them), so the word-packed
# rewrite is held to a copy of the bit-at-a-time original kept in the test,
# over degenerate lengths, byte runs, window-edge matches and bulk row-shaped
# and random input. Throughput is printed, never asserted.
add_executable(test_deflate_equivalence tests/test_deflate_equivalence.c)
target_link_libraries(test_deflate_equivalence east-c)
add_test(NAME deflate_equivalence COMMAND test_deflate_equivalence)

# Beast2 decoder hardening gate (issue #34): truncation/corruption sweeps,
# crafted out-of-bounds type tables, and allocation-overflow guards. The
# beast2 decoders are an untrusted-input boundary — run under ASan
# (run_leak_check.sh's build-asan config) for the full OOB oracle.
add_executable(test_beast2_hardening tests/test_beast2_hardening.c)
target_link_libraries(test_beast2_hardening east-c)
add_test(NAME beast2_hardening COMMAND test_beast2_hardening)

# Variant case order gate (#1574, #1578): a variant's cases are in East's
# order — by name, as strings by code point — wherever a listed type comes in:
# a type value or a beast2 type table listing them otherwise, as a TypeScript
# East before #1574 wrote one, is refused rather than sorted into a type whose
# tags name other cases; and the segment reader and the pages check a header's
# type against the type asked for, as the whole decode does. Held to bytes
# v1.0.105 wrote.
add_executable(test_variant_case_order tests/test_variant_case_order.c)
target_link_libraries(test_variant_case_order east-c)
add_test(NAME variant_case_order COMMAND test_variant_case_order)

# The content-defined cut rule and the element writer, pinned against the
# TypeScript writer: the hashes, the threshold, and where three 50,000-element
# collections are cut.
add_executable(test_beast2_boundary tests/test_beast2_boundary.c)
target_link_libraries(test_beast2_boundary east-c)
add_test(NAME beast2_boundary COMMAND test_beast2_boundary)

# SHA-256, the name of every object a manifest directory holds: the FIPS 180-4
# vectors TypeScript's sha256.spec.ts pins too, and a digest fed in pieces
# equal to one fed whole at every length across the padding boundaries.
add_executable(test_sha256 tests/test_sha256.c)
target_link_libraries(test_sha256 east-c)
add_test(NAME sha256 COMMAND test_sha256)

# Recursive type ids: a recursive type is written under the first 62 bits of
# the SHA-256 of its type table, so a type built here gets the id TypeScript's
# type_of_type.recursive_id.spec.ts and east-py's tests pin for it.
add_executable(test_recursive_type_id tests/test_recursive_type_id.c)
target_link_libraries(test_recursive_type_id east-c)
add_test(NAME recursive_type_id COMMAND test_recursive_type_id)

# Aliasing scoped per root element, pinned against the TypeScript encoder:
# sharing between elements encodes as copies, sharing inside one is kept, and
# the reset forgets every container even after the identity table grows. Run
# under ASan/LSan for the reset's slot bookkeeping.
add_executable(test_beast2_aliasing tests/test_beast2_aliasing.c)
target_link_libraries(test_beast2_aliasing east-c)
add_test(NAME beast2_aliasing COMMAND test_beast2_aliasing)

# Sorted runs, pinned against the TypeScript sorter: each run is the canonical
# blob of its sorted, folded value, runs close at the element and byte caps,
# the runs of two 300,000-element sequences are TypeScript's to the byte, and
# merging the runs back is the canonical blob of the whole value. Run under
# ASan/LSan for the sorter's lifetimes, its error paths included.
add_executable(test_beast2_runs tests/test_beast2_runs.c)
target_link_libraries(test_beast2_runs east-c)
add_test(NAME beast2_runs COMMAND test_beast2_runs)
set_tests_properties(beast2_runs PROPERTIES WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# Segment manifests, pinned against the TypeScript manifest writer: three
# 50,000-element collections and an empty one are written as TypeScript's
# directories to the byte, every object is named by its SHA-256, and a directory
# reads back through the manifest pager — lazily, a keyed read opening one
# segment — or whole; and the merge reads manifest directories and writes one.
# Run under ASan/LSan for the segment source's mappings and the writer's
# lifetimes, a refused segment included.
add_executable(test_beast2_manifest tests/test_beast2_manifest.c)
target_link_libraries(test_beast2_manifest east-c)
add_test(NAME beast2_manifest COMMAND test_beast2_manifest)
set_tests_properties(beast2_manifest PROPERTIES WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# Beast2 v5 column-projection gate (issue #599): plan validation (subset by
# name, Dict-key/Set-element/variant-case/function-skip refusals with errors
# naming the field), projected vs whole segment equality, skipped-definition
# REF alias detection, open-time pager projection + keyed reads, and the
# sequential reader's projection; skipped fields of a type that branches, and
# nested deeply on a small stack. Run under ASan/LSan for the skip walker and
# narrow-construction allocation paths.
add_executable(test_beast2_projection tests/test_beast2_projection.c)
target_link_libraries(test_beast2_projection east-c)
add_test(NAME beast2_projection COMMAND test_beast2_projection)
set_tests_properties(beast2_projection PROPERTIES TIMEOUT 120)

# What a beast2 reader takes a container reference to — in v4 a row only as
# the type it is, in v5 a back-reference only to a container of its own type,
# neither as a Set's element or Dict's key another position holds — and what a
# function value's IR must be; a closure written with each capture as its
# variable holds it. Run under ASan/LSan: the v4 decoders release their value
# table on every path.
add_executable(test_beast2_references tests/test_beast2_references.c)
target_link_libraries(test_beast2_references east-c)
add_test(NAME beast2_references COMMAND test_beast2_references)

# How far a beast2 reader goes before it refuses: zero-width elements bounded
# across a container and refused having built nothing (peak resident memory,
# never a clock), type tables nested no deeper than a decode goes, shared
# structs and wrapper chains read in time in proportion to the table, intake
# walking no deeper than a decode, and the bytes a reader holds an input to.
# Some shapes hang rather than fail without their fix, so it carries a timeout.
# Run under ASan/LSan for a source-map stack cut short.
add_executable(test_beast2_bounds tests/test_beast2_bounds.c)
target_link_libraries(test_beast2_bounds east-c)
add_test(NAME beast2_bounds COMMAND test_beast2_bounds)
set_tests_properties(beast2_bounds PROPERTIES TIMEOUT 300
                     WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# Nested-loop projection gate: the paged for-loop inference follows an
# inner loop into a nested Array<Struct> or a Dict's values, narrowing the
# items to the fields the inner body reads (a sized array's items to an
# empty struct), while an item used whole keeps only its subtree whole, the
# row used whole still declines, and a shadowing binder declines. A
# projected decode of a small paged blob must agree with the whole decode
# on every field read. Run under ASan/LSan for the mask and plan lifetimes.
add_executable(test_projection_nested tests/test_projection_nested.c)
target_link_libraries(test_projection_nested east-c)
add_test(NAME projection_nested COMMAND test_projection_nested)

# Lazy paged collection value gate (issue #505): EAST_VAL_PAGED construction,
# pager-served size/keyed reads, hydrate-on-demand equivalence with the eager
# decode, and release of every lifetime state. Run under ASan/LSan
# (run_leak_check.sh's build-asan config): the wrapper owns the pager, the
# blob bytes and the hydrated child — the lifetimes this gate exists to feed
# the sanitizer.
add_executable(test_paged_value tests/test_paged_value.c)
target_link_libraries(test_paged_value east-c)
add_test(NAME paged_value COMMAND test_paged_value)

# The pager's cache gate (#1129): the decoded weight a cached segment counts,
# held to the shared fixture every runtime reads
# (libs/east/test/fixtures/paged-weights.beast2) and, on a 64-bit build, to the
# value slab's own accounting of what a read built; least recently used within
# a budget of that weight; and the segments dropped behind reads in key order.
# Run under ASan/LSan for the cache's entry pool and recency list.
add_executable(test_beast2_pages_cache tests/test_beast2_pages_cache.c)
target_link_libraries(test_beast2_pages_cache east-c)
target_compile_definitions(test_beast2_pages_cache PRIVATE
    EAST_TEST_FIXTURES_DIR="${CMAKE_CURRENT_SOURCE_DIR}/../../../east/test/fixtures")
add_test(NAME beast2_pages_cache COMMAND test_beast2_pages_cache)

# Stack guard budget gate (#986): a thread with a stack larger than
# EAST_STACK_BUDGET gives East calls only what an 8 MiB stack does, so a
# runaway recursion is refused at the same depth on every platform — before
# the budget, the 1 GiB stack Windows executables reserve let one run a
# gigabyte deep (17 minutes on the CI runner). Probes the guard on an 8 MiB and
# a 256 MiB thread (the 1 GiB main thread on Windows).
add_executable(test_stack_guard tests/test_stack_guard.c)
target_link_libraries(test_stack_guard east-c)
add_test(NAME stack_guard COMMAND test_stack_guard)

# Translated queries over paged datasets (#925): the query corpus's
# translations (libs/east/test/fixtures, checked in) run over the shared
# fixture's datasets written in small segments and opened paged, each held to
# the corpus's output, to the segments east_paged_stats says it decoded, and
# to never hydrating. Queries reach east-c as ordinary IR, so nothing here is
# query-specific. Run under ASan/LSan for the paged values' lifetimes.
add_executable(test_query_paged tests/test_query_paged.c)
target_link_libraries(test_query_paged east-c)
target_compile_definitions(test_query_paged PRIVATE
    EAST_QUERY_FIXTURES_DIR="${CMAKE_CURRENT_SOURCE_DIR}/../../../east/test/fixtures")
add_test(NAME query_paged COMMAND test_query_paged)

# IR normalization gate (#627): east_ir_normalize is the round-trip equality
# contract — loc_ids stripped, variables/labels renamed in the TypeScript
# lowering's order, captures recomputed, recursive type ids renumbered. Pins
# that a TypeScript-shaped program normalizes to itself, that a python-shaped
# twin (its own names, unlisted captures) normalizes to the same value, and
# the first-difference path east_value_diff_path reports. Run under ASan/LSan
# for the rebuild-every-node allocation paths.
add_executable(test_ir_normalize tests/test_ir_normalize.c)
target_link_libraries(test_ir_normalize east-c)
add_test(NAME ir_normalize COMMAND test_ir_normalize)

# IR and type value structure gate: a matrix literal holds rows x cols items,
# an IR value or type value that holds itself is refused at load, a type value
# of shared arrays converts each array once, east_type_to_value leaves no value
# behind. The timeout catches a walk of the 2^64-node shared type value.
add_executable(test_ir_structure tests/test_ir_structure.c)
target_link_libraries(test_ir_structure east-c)
add_test(NAME ir_structure COMMAND test_ir_structure)
set_tests_properties(ir_structure PROPERTIES TIMEOUT 60)

# Compile checks gate: a Builtin node's argument count against the table
# generated from builtins.ts, a typed Platform node's signature and a Function
# node's type are checked once per compile — and on a decoded closure's first
# call — and a paged loop that fails lets go of what it bound.
add_executable(test_compile_checks tests/test_compile_checks.c)
target_link_libraries(test_compile_checks east-c)
add_test(NAME compile_checks COMMAND test_compile_checks)

# Source-map lifetime gate (#626): a closure — created while a map was current,
# or decoded from a blob's source-map section — holds its own reference to the
# map it resolves loc_ids against, so an error raised through it after the
# compile/decode that produced the map is torn down still resolves. Run under
# ASan/LSan (run_leak_check.sh's build-asan config): the retain/release balance
# across compile, v4/v5 encode, decode and free is the leak oracle.
add_executable(test_source_map_lifetime tests/test_source_map_lifetime.c)
target_link_libraries(test_source_map_lifetime east-c)
add_test(NAME source_map_lifetime COMMAND test_source_map_lifetime)

# Scope + datetime gate (#675, #676): two east-c defects that produced a wrong
# ANSWER rather than an error, and where the TypeScript runner was already
# right — so the same IR gave different results per runtime. A block must
# SCOPE what it binds (two closures over same-named block constants read their
# own), and the epoch-millisecond split must FLOOR (every pre-1970 datetime
# decomposed one second late). Run under ASan/LSan: the block's environment is
# allocated per evaluation and outlives the block only through a closure.
add_executable(test_scope_and_datetime tests/test_scope_and_datetime.c)
target_link_libraries(test_scope_and_datetime east-c)
add_test(NAME scope_and_datetime COMMAND test_scope_and_datetime)

# Scope resolution gate: variables read their frame cell by index once the
# resolver has annotated the tree, and the answer must be what the by-name
# walk gives — a use before its Let seeing the outer binding, shadowing in
# nested blocks, a closure per loop iteration, an Assign visible through a
# closure both ways, match and catch binders, captures bound from outside by
# name, a scoped frame receiving a by-name set, and a function compiled from
# a bare body. Every case runs with resolution on and off
# (EAST_C_NO_SLOT_RESOLVE). Run under ASan/LSan: frames retain their scope
# and the scope outlives the IR through a closure.
add_executable(test_scope_resolution tests/test_scope_resolution.c)
target_link_libraries(test_scope_resolution east-c)
add_test(NAME scope_resolution COMMAND test_scope_resolution)

# Closure-frame gate (#1002): a closure bound in the frame it was made in —
# `$.const(East.function(...))`, the Let linkImports embeds an import under —
# must not keep that frame alive once the body is done. A closed function
# holds no frame, and a frame only its own closures hold goes when the
# evaluator lets go of it. Each shape runs its body many times with
# resolution on and off and must leave no tracked value behind; the closures
# that escape their block must still read it. Run under ASan/LSan: unbinding
# a frame a live closure reads is a use-after-free there.
add_executable(test_closure_frames tests/test_closure_frames.c)
target_link_libraries(test_closure_frames east-c)
add_test(NAME closure_frames COMMAND test_closure_frames)

# Field-read inline cache gate: a GetField node remembers the struct type it
# last read and the field's index, so a value that borrows its names from
# that type is read by index. A coerced struct carrying its own field order
# must never hit the cache (its layout disagrees with the type's), and a
# value stamped with a recursive wrapper must. Run under ASan/LSan for the
# type and value lifetimes it exercises.
add_executable(test_field_cache tests/test_field_cache.c)
target_link_libraries(test_field_cache east-c)
add_test(NAME field_cache COMMAND test_field_cache)

# Value ordering gate: east_value_compare orders Set elements and Dict keys,
# and its order is the canonical wire order every runtime pins. The struct
# case skips the field-name compare when both values borrow their names from
# one interned type; this gate pins that borrowed, copied and mixed-name
# structs still order exactly as a name-then-value compare, that kinds still
# rank in the documented order, and that east_dict_find answers as
# has-then-get did.
add_executable(test_value_compare tests/test_value_compare.c)
target_link_libraries(test_value_compare east-c)
add_test(NAME value_compare COMMAND test_value_compare)

# Distance gate (#2029): east_value_distance_for is TypeScript's distanceFor to
# the same float. Each measure of each kind of value, the floats that are no
# number and the largest integers among them; a string's and an array's
# alignment within the budget and past it; a pair of containers met again and
# one met inside itself; and the distance from a to b the one from b to a, bit
# for bit. Run under ASan/LSan for the alignment's rows and the pairs it keeps.
add_executable(test_distance tests/test_distance.c)
target_link_libraries(test_distance east-c)
if(NOT WIN32)
    target_link_libraries(test_distance m)
endif()
add_test(NAME distance COMMAND test_distance)

# A bound of a key range (#1616): the types that are a key's type cut short,
# the words a bound of any other type is refused in — TypeScript's, to the
# letter — and how a key stands to a bound, over the orders that are easy to
# get wrong.
add_executable(test_key_bound tests/test_key_bound.c)
target_link_libraries(test_key_bound east-c)
add_test(NAME key_bound COMMAND test_key_bound)

# A key range of a Set and of a Dict (#1616): what a range holds against a walk
# of the whole, across the size a tree takes over at; that it is a new
# collection, never frozen; that it is found by a search — of the cache, or of
# the tree itself when the collection has changed — counted in tests of a key
# over 100,000 keys, never in time; and the range builtins' refusals, in
# TypeScript's words.
add_executable(test_key_range tests/test_key_range.c)
target_link_libraries(test_key_range east-c)
add_test(NAME key_range COMMAND test_key_range)

# A key range of a lazily opened Set or Dict is a view the pager serves
# (#1616, D4 and D5): what each read of one costs, in segments decoded on its
# source's pager — a count, never a clock — its end segments through the cache
# and the rest fresh; that it decodes its own rows alone into a collection that
# is never frozen and leaves its source lazy; that it is exact against a walk
# of the whole, the host's row range with it; and the refusals.
add_executable(test_paged_range tests/test_paged_range.c)
target_link_libraries(test_paged_range east-c)
add_test(NAME paged_range COMMAND test_paged_range)

# The same range read by a function's body (#1616, D4): each row of the
# design's table run through the interpreter over a lazily opened input, with
# the segments it decodes — a size, a keyed read, a loop; a range handed on,
# which reads nothing; every other read, which decodes the range's own rows
# and leaves the input lazy; a source that changes after a range is taken;
# loops inside loops, and one whose segment the cache drops; and a range whose
# ends cannot be placed, refused in a keyed read's words.
add_executable(test_paged_range_body tests/test_paged_range_body.c)
target_link_libraries(test_paged_range_body east-c)
add_test(NAME paged_range_body COMMAND test_paged_range_body)

# Array diff gate (#1425): an Array's diff trims the common start and end, and
# searches the middle for a shortest edit script by Myers' algorithm, to a
# bound past which it pairs the middle by position. Its work is pinned by the
# element comparisons it makes (east_diff_array_compares), never by a clock,
# and each case's patch operation by operation: the patches the compliance
# corpus pins on every runtime. Run under ASan/LSan for the search's trace and
# the alignment's lifetimes.
add_executable(test_patch_diff tests/test_patch_diff.c)
target_link_libraries(test_patch_diff east-c)
add_test(NAME patch_diff COMMAND test_patch_diff)

# East text gate (#964): what no IR reaches, the host entry points over East
# text. The plain parse refuses what the one that says why refuses — an escape
# the grammar has no meaning for, once read with its backslash dropped — and a
# string holding every control character and a NUL, and field and case names
# holding backslashes and backticks, print as TypeScript prints them and parse
# back at their length.
add_executable(test_east_text tests/test_east_text.c)
target_link_libraries(test_east_text east-c)
add_test(NAME east_text COMMAND test_east_text)

# Beast v1 gate: a schema refused past BEAST2_MAX_DEPTH levels, the format held
# as TypeScript reads it (continuation bytes, list ends, no data after the
# value, a blob's length against what is left), the encoder reading each
# container as its type's kind and a variant by its case's name; the byte
# buffer's failed state; and varints ended at their tenth byte. Run under
# ASan/LSan for the reads it bounds.
add_executable(test_beast_v1 tests/test_beast_v1.c)
target_link_libraries(test_beast_v1 east-c)
add_test(NAME beast_v1 COMMAND test_beast_v1)

# JSON codec gate: messages sized for their whole text; a matrix's rows all as
# wide as its first; a reference naming only a container read as its place's
# type, never a key; one acceptance for both decoders; \u escapes and raw
# bytes read as TypeScript reads them; and a value written as the kind its
# type says, a variant under its case's name, a container held twice or by
# itself as TypeScript's reference, and no deeper than the decoders read. Run
# under ASan/LSan for the writes, frees and leaks it bounds.
add_executable(test_json_codec tests/test_json_codec.c)
target_link_libraries(test_json_codec east-c)
add_test(NAME json_codec COMMAND test_json_codec)

# Builtin callbacks gate: Array, Set and Dict builtins whose callback deletes
# from, clears, appends to or replaces entries of the collection being walked
# give what TypeScript gives — the error a locked walk raises, or the result an
# unlocked one does. The callbacks are host functions, which hold no reference
# to their arguments, so a builtin keeping an element past a call without one
# reads freed memory: run under ASan/LSan. A shape that loops without its fix
# carries a timeout.
add_executable(test_builtin_callbacks tests/test_builtin_callbacks.c)
target_link_libraries(test_builtin_callbacks east-c)
add_test(NAME builtin_callbacks COMMAND test_builtin_callbacks)
set_tests_properties(builtin_callbacks PROPERTIES TIMEOUT 60)

# Builtin data gate: strings that are not valid UTF-8, regular expressions
# that fail to match, matrices and vectors of every shape and size, ragged
# rows, and the other inputs a decoder or a program can hand a builtin — each
# refused in the words TypeScript uses, or answered as TypeScript answers. Run
# under ASan/LSan for the reads and writes it bounds.
add_executable(test_builtin_data tests/test_builtin_data.c)
target_link_libraries(test_builtin_data east-c)
add_test(NAME builtin_data COMMAND test_builtin_data)
set_tests_properties(builtin_data PROPERTIES TIMEOUT 60)

# Regex gate: a pattern means what it means in JavaScript (regex_js.c), or is
# refused in JavaScript's words, or with the reason east-c cannot match it. What
# the exported suite does not reach: refusals, emoji, the patterns a thread
# keeps, and that replacing goes through its text once. Run under ASan/LSan for
# the memory the kept patterns are made in and what a thread leaves behind.
add_executable(test_regex_js tests/test_regex_js.c)
target_link_libraries(test_regex_js east-c)
add_test(NAME regex_js COMMAND test_regex_js)
set_tests_properties(regex_js PROPERTIES TIMEOUT 120)

# Error text gate: an error's message is whole, a NUL in it and all, wherever it
# is carried as C text (eval_result.h), and in a unit's result file.
add_executable(test_error_text tests/test_error_text.c)
target_link_libraries(test_error_text east-c)
add_test(NAME error_text COMMAND test_error_text)
set_tests_properties(error_text PROPERTIES TIMEOUT 60)

# JSON decode-error gate: east_json_decode_with_error quotes the object it
# refuses, and names the field, each as long as the document or the type made
# it. Each refusal is held to its whole message at several hundred bytes: two
# were once written into buffers sized for less. Run under ASan/LSan, which is
# what holds each to no write out of bounds.
add_executable(test_json_decode_error tests/test_json_decode_error.c)
target_link_libraries(test_json_decode_error east-c)
add_test(NAME json_decode_error COMMAND test_json_decode_error)

# JSON Schema emission gate: holds east_json_schema_for to the exact 84-case
# cross-language SHA-256 digest shared with TypeScript and Python.
add_executable(test_json_schema tests/test_json_schema.c)
target_link_libraries(test_json_schema east-c)
add_test(NAME json_schema COMMAND test_json_schema)

# Profiler bridge-note gate (#1357): a host running a platform function in its
# own runtime reports what a call spent on the bridge (converting arguments and
# results, the element crossings its body made); the note lands on the platform
# function's entry, prints under its line, and is nothing while the profiler
# is off.
add_executable(test_profile_note tests/test_profile_note.c)
target_link_libraries(test_profile_note east-c)
add_test(NAME profile_note COMMAND test_profile_note)

# Platform-signature check parity gate (#62): compiles TS-exported IR against
# drifted typed platform registrations and asserts east_compile_checked's
# error text is byte-identical to the TS analyzer's. Skips (exit 77) unless
# `make test-export` has produced $EAST_TEST_IR_DIR/platform_check — the root
# paths.mk sets EAST_TEST_IR_DIR when ctest runs through make (`make unit`).
add_executable(test_platform_check tests/test_platform_check.c)
target_link_libraries(test_platform_check east-c)
add_test(NAME platform_check COMMAND test_platform_check)
set_tests_properties(platform_check PROPERTIES SKIP_RETURN_CODE 77)

# The beast2 conformance corpus TypeScript exports beside the compliance IR
# (east/test/beast2_corpus.spec.ts): every value's whole-value blob, paged
# blob and manifest directory, every emission sequence's runs and their merge,
# and every merge as a blob and a manifest directory, written here to
# TypeScript's bytes. Skips (exit 77) unless `make test-export` has produced
# $EAST_TEST_IR_DIR/beast2_corpus (set by the root paths.mk through make). Run
# under ASan/LSan for the sorter's, the merge's and the manifest writer's
# lifetimes.
add_executable(test_beast2_corpus tests/test_beast2_corpus.c)
target_link_libraries(test_beast2_corpus east-c)
add_test(NAME beast2_corpus COMMAND test_beast2_corpus)
set_tests_properties(beast2_corpus PROPERTIES SKIP_RETURN_CODE 77 TIMEOUT 600
                     WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# Re-cutting and patching a stored collection (v5/recut.c, v5/segment_patch.c),
# held to the Writer over every value of the beast2 conformance corpus: a
# re-cut of pieces cut at every element, each as the Writer's segments of its
# part or as its elements, and a patch of every shape (no operation, one, every
# key, the first and last key of every segment, whole segments deleted, the
# same through a fold) are the segments the Writer writes for the whole value,
# which are first held to the manifest TypeScript wrote for it. Every conflict
# is ApplyPatch's, in its words; every refusal is in TypeScript's; and a
# segment cut short or changed at every byte is refused with a message or read
# as the segment its bytes then are. The refusals and the changed segment run
# without the corpus; the test then skips (exit 77) unless `make test-export`
# has produced $EAST_TEST_IR_DIR/beast2_corpus. Run under ASan/LSan: it is what
# holds a hostile segment to no read out of bounds, and every error path to
# its lifetimes.
add_executable(test_beast2_recut tests/test_beast2_recut.c)
target_link_libraries(test_beast2_recut east-c)
add_test(NAME beast2_recut COMMAND test_beast2_recut)
set_tests_properties(beast2_recut PROPERTIES SKIP_RETURN_CODE 77 TIMEOUT 1200
                     WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# How long an element of a collection may be (EAST_BEAST2_ELEMENT_MAX_BYTES),
# wherever one is made: the element writer, the run sorter's open run and its
# fold table, a run's and a merge's fold, a re-cut and a patch each take one of
# the limit and refuse one a byte longer by its key, in TypeScript's words, the
# writer and the sorter going on as if they had not been given it; one that is
# stored already is moved, removed and made short; and an intake reads a segment
# as long as the cut rule makes one of such elements, and no longer.
add_executable(test_beast2_element_limit tests/test_beast2_element_limit.c)
target_link_libraries(test_beast2_element_limit east-c)
add_test(NAME beast2_element_limit COMMAND test_beast2_element_limit)
set_tests_properties(beast2_element_limit PROPERTIES TIMEOUT 600
                     WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# A patch unit's memory (east_unit_patch): the same few megabytes whatever the
# collection holds and however many operations it applies. Collections of a
# thousand rows to a million, a hundred operations to a hundred thousand over
# the million — and those as two arms of one delta, for two jobs — and rows of a
# megabyte are each staged a row at a time and
# patched, the result's manifest held to the rows it must name, and the
# process's peak resident memory to the smallest case's plus a fixed
# allowance. EAST_SCALE_TESTS takes it to ten million rows and a million
# operations. Under ASan the cases run and the memory is not held.
add_executable(test_unit_patch_memory tests/test_unit_patch_memory.c)
target_link_libraries(test_unit_patch_memory east-c)
add_test(NAME unit_patch_memory COMMAND test_unit_patch_memory)
set_tests_properties(unit_patch_memory PROPERTIES TIMEOUT 1800
                     WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# What a patch unit reads, fuzzed (fuzz/fuzz_patch.c): a segment, a patch's
# operations, a delta, a fence and a manifest are data, staged wherever a unit's
# host put them, and one input drives the segment reader, the patcher and a
# re-cut, a whole patch unit over files, or a delta's reader and a patch unit
# that reads one, across a Dict, a Set, a Dict of structs, a Dict of a recursive
# type, an Array and a delta. Whatever the bytes, each must end in
# an answer with nothing left held. fuzz_patch_replay replays inputs with any
# compiler, and its --self-test is a gate: the seeds a fuzzer starts from and
# a fixed, seeded set of inputs made from them. Run under ASan/LSan, which is
# what holds each to no read or write out of bounds. fuzz_patch is the
# coverage-guided target, built with clang's libFuzzer on request
# (EAST_C_FUZZ=ON, as `make fuzz` in libs/east-c configures it). The harness
# stages a unit's files with POSIX calls, and the fuzzer runs on Linux and
# macOS: neither target is built on Windows.
option(EAST_C_FUZZ "Build the libFuzzer targets (needs clang)" OFF)
if(NOT WIN32)
    add_executable(fuzz_patch_replay fuzz/fuzz_patch.c)
    target_compile_definitions(fuzz_patch_replay PRIVATE EAST_FUZZ_STANDALONE)
    target_link_libraries(fuzz_patch_replay east-c)
    add_test(NAME fuzz_patch_replay COMMAND fuzz_patch_replay --self-test)
    set_tests_properties(fuzz_patch_replay PROPERTIES TIMEOUT 600)
    if(EAST_C_FUZZ)
        if(NOT CMAKE_C_COMPILER_ID MATCHES "Clang")
            message(FATAL_ERROR "EAST_C_FUZZ needs clang: libFuzzer is its runtime")
        endif()
        add_executable(fuzz_patch fuzz/fuzz_patch.c)
        target_compile_options(fuzz_patch PRIVATE -fsanitize=fuzzer)
        target_link_options(fuzz_patch PRIVATE -fsanitize=fuzzer)
        target_link_libraries(fuzz_patch east-c)
    endif()
endif()

# The loop projection corpus TypeScript exports beside the compliance IR
# (east/test/loop_projection_corpus.spec.ts): loops over a paged input, each
# with the projection its body admits, and the piece programs of #1093's
# benchmark queries. east_beast2_projection_for_loop must infer each loop's
# projection as TypeScript did, and every case must give TypeScript's answer
# and decode as many segments projected and whole (#1112). Skips (exit 77)
# unless `make test-export` has produced $EAST_TEST_IR_DIR/loop_projection (set
# by the root paths.mk through make). Run under ASan/LSan for the plans' and
# the paged values' lifetimes.
add_executable(test_loop_projection_corpus tests/test_loop_projection_corpus.c)
target_link_libraries(test_loop_projection_corpus east-c)
add_test(NAME loop_projection_corpus COMMAND test_loop_projection_corpus)
set_tests_properties(loop_projection_corpus PROPERTIES SKIP_RETURN_CODE 77)

# Beast2 encode/decode timing harnesses (dev profiling — build Release for real
# numbers). profile_collections builds large Dict/Set values in C and times
# encode + decode per call; profile_beast2_decode times a given .beast2 file.
add_executable(profile_collections scripts/profile_collections.c)
target_link_libraries(profile_collections east-c)
add_executable(profile_beast2_decode scripts/profile_beast2_decode.c)
target_link_libraries(profile_beast2_decode east-c)

# Live-footprint profiler (issue #423): bytes per element for the value shapes
# that issue measured, from both the slab's own accounting and process RSS.
add_executable(profile_value_memory scripts/profile_value_memory.c)
target_link_libraries(profile_value_memory east-c)

# beast2 v4-vs-v5 benchmark (issue #416/#417). Reads the shared corpus written
# by libs/east/contrib/beast2-bench/generate-corpus.ts and emits JSON; see that
# directory's README.md for the three-runtime pipeline. Build Release for real
# numbers.
add_executable(bench_beast2_versions scripts/bench_beast2_versions.c)
target_link_libraries(bench_beast2_versions east-c)

# Beast2 encoders and a buffer that cannot grow: every encode looks at its
# buffers once, at its finish, and fails rather than hand back an encoding with
# bytes missing — the whole-value encoders, a fence, a collection's cut and a
# run sorter. Run under ASan/LSan for the failure paths' frees.
add_executable(test_beast2_short_buffer tests/test_beast2_short_buffer.c)
target_link_libraries(test_beast2_short_buffer east-c)
add_test(NAME beast2_short_buffer COMMAND test_beast2_short_buffer)

# Type construction gate: interning a recursive type and ordering a variant's
# cases, counted in comparisons (east_type_compares), never in time — many
# distinct recursive types intern in proportion to how many, a variant's cases
# sort in count log count, and the answers are the ones a scan and a stable
# sort give.
add_executable(test_type_construction tests/test_type_construction.c)
target_link_libraries(test_type_construction east-c)
add_test(NAME type_construction COMMAND test_type_construction)

# Vector and Matrix element types read from data: a beast2 v4 type table, a v5
# type section and a type value naming any element but Float, Integer or
# Boolean are refused in the words of TypeScript's VectorType and MatrixType.
add_executable(test_vector_element_types tests/test_vector_element_types.c)
target_link_libraries(test_vector_element_types east-c)
add_test(NAME vector_element_types COMMAND test_vector_element_types)

# A decode that runs out of memory fails, never handing back less than it
# read: each codec's decode of an Array, a Set, a Dict and an Array of rows is
# run with each allocation refused in turn, through the linker's --wrap of the
# allocators, which the GNU linker on Linux provides. Run under ASan/LSan for
# every failure path's frees.
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    add_executable(test_decode_out_of_memory tests/test_decode_out_of_memory.c)
    target_link_libraries(test_decode_out_of_memory east-c)
    target_link_options(test_decode_out_of_memory PRIVATE
        "LINKER:--wrap=malloc" "LINKER:--wrap=calloc" "LINKER:--wrap=realloc")
    add_test(NAME decode_out_of_memory COMMAND test_decode_out_of_memory)
    set_tests_properties(decode_out_of_memory PROPERTIES TIMEOUT 300)

    # So does a program: one that runs out of memory fails and says so, and
    # never answers as if an element it could not hold had not been there.
    add_executable(test_out_of_memory tests/test_out_of_memory.c)
    target_link_libraries(test_out_of_memory east-c)
    target_link_options(test_out_of_memory PRIVATE
        "LINKER:--wrap=malloc" "LINKER:--wrap=calloc" "LINKER:--wrap=realloc"
        "LINKER:--wrap=posix_memalign")
    add_test(NAME out_of_memory COMMAND test_out_of_memory)
    set_tests_properties(out_of_memory PROPERTIES TIMEOUT 300)

    # The language's builtins, which the first function from an input makes, are
    # made whole or not at all, and a call that has no memory for them says so.
    add_executable(test_builtins_out_of_memory tests/test_builtins_out_of_memory.c)
    target_link_libraries(test_builtins_out_of_memory east-c)
    target_link_options(test_builtins_out_of_memory PRIVATE
        "LINKER:--wrap=malloc" "LINKER:--wrap=calloc" "LINKER:--wrap=realloc"
        "LINKER:--wrap=strdup")
    add_test(NAME builtins_out_of_memory COMMAND test_builtins_out_of_memory)
    set_tests_properties(builtins_out_of_memory PROPERTIES TIMEOUT 300)
endif()

# A function that is read, by a runner or by the program itself, has the
# language's builtins and no platform, whatever the thread has: it computes, and
# is refused a platform function in the words of every runtime. Four threads at
# once make the builtins.
add_executable(test_function_input tests/test_function_input.c)
target_link_libraries(test_function_input east-c)
add_test(NAME function_input COMMAND test_function_input)

# A beast2 section is read to its length exactly: a type table whose entries
# leave bytes of its section unread is refused in TypeScript's words by every
# reader of one (the v4 decoders, the IR decoder, the type extractor, the v5
# container), and nothing after it is read; the v4 string table, source map
# and value table are held to theirs the same way, and one that does not read
# fails the decode, a Null root's included; a decoder refuses with the refusal
# posted, never with words on stderr.
add_executable(test_beast2_section_sizes tests/test_beast2_section_sizes.c)
target_link_libraries(test_beast2_section_sizes east-c)
add_test(NAME beast2_section_sizes COMMAND test_beast2_section_sizes)

# Files east-c creates (east_fopen_write, compat.h): opened as fopen opens
# them for writing — "w" truncates, "a" appends, any other mode is refused —
# and on POSIX created with mode 0644 under any umask, a file already there
# keeping its mode, and a path in a missing directory refused with ENOENT and
# no descriptor left open.
add_executable(test_fopen_write tests/test_fopen_write.c)
target_link_libraries(test_fopen_write east-c)
add_test(NAME fopen_write COMMAND test_fopen_write)
set_tests_properties(fopen_write PROPERTIES WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# Every target this directory defines — the library, its object twin, the
# vendored libraries declared here and the gates and tools — is hardened.
get_property(_east_c_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
east_c_harden(${_east_c_targets})

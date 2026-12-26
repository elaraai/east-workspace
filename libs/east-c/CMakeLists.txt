cmake_minimum_required(VERSION 3.16)

# Read version from VERSION file
file(READ "${CMAKE_SOURCE_DIR}/VERSION" EAST_VERSION)
string(STRIP "${EAST_VERSION}" EAST_VERSION)

# Strip prerelease suffix (e.g. "-beta.0") for CMake project() which only accepts numeric versions
string(REGEX REPLACE "-.*" "" EAST_CMAKE_VERSION "${EAST_VERSION}")

project(east-c VERSION ${EAST_CMAKE_VERSION} LANGUAGES C)

# A build that names no type is an optimised one. CMake's default is no type at
# all — no -O flag, so -O0 — and the release's Linux and macOS builds named
# none, so every east-c CLI they published ran unoptimised, about 1.6x slower
# than east-py's libeast-c (a Release build) on the same IR. A Debug build, as
# the leak check and the profiler scripts make, still says so.
if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type: Debug, Release, RelWithDebInfo or MinSizeRel" FORCE)
endif()

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

# Compiler warnings
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
    add_compile_options(-Wall -Wextra -Wpedantic -Wno-unused-parameter)
    # A fused multiply-add rounds once where the reference TypeScript runtime
    # always rounds twice, so contraction breaks cross-runtime float
    # bit-identity (full rationale in packages/east-c/CMakeLists.txt).
    add_compile_options(-ffp-contract=off)
endif()

# The fuzz targets (packages/east-c-fuzz/README.md): clang only, built with
# -fsanitize=fuzzer,address,undefined over a library built for coverage. Every
# target below, the vendored libraries' included, is then instrumented — ASan,
# UBSan and libFuzzer's coverage — and east_c_harden leaves the hardening
# flags to the sanitizers.
option(EAST_BUILD_FUZZERS "Build the libFuzzer targets in packages/east-c-fuzz (clang)" OFF)
if(EAST_BUILD_FUZZERS)
    add_compile_options(-fsanitize=address,undefined -fsanitize=fuzzer-no-link
                        -fno-omit-frame-pointer -g)
    add_link_options(-fsanitize=address,undefined)
endif()

# The C runtime linked in on Windows, as e3's job launcher has it: a program
# that takes it from the Visual C++ redistributable does not start on a machine
# without one. The policy's default has the vendored projects below, which ask
# for an older CMake than the setting, take it too.
set(CMAKE_POLICY_DEFAULT_CMP0091 NEW)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# PCRE2 for JavaScript-compatible regex. Every third-party source builds from
# its upstream release archive, checked in under packages/east-c/third_party/
# or third_party/ and pinned by its SHA-256, so no build downloads anything.
include(FetchContent)
FetchContent_Declare(
    pcre2
    URL "${CMAKE_CURRENT_LIST_DIR}/packages/east-c/third_party/pcre2-10.44.tar.gz"
    URL_HASH SHA256=86b9cb0aa3bcb7994faa88018292bc704cdbb708e785f7c74352ff6ea7d3175b
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
set(PCRE2_BUILD_PCRE2_8 ON CACHE BOOL "" FORCE)
set(PCRE2_BUILD_PCRE2_16 OFF CACHE BOOL "" FORCE)
set(PCRE2_BUILD_PCRE2_32 OFF CACHE BOOL "" FORCE)
set(PCRE2_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(PCRE2_BUILD_PCRE2GREP OFF CACHE BOOL "" FORCE)
set(PCRE2_SUPPORT_UNICODE ON CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(pcre2)

# Silence pedantic warnings from 3rd-party PCRE2 sources (GNU/Clang only; the
# bare -w flag is not understood by MSVC).
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
    if(TARGET pcre2-8-static)
        target_compile_options(pcre2-8-static PRIVATE -w)
    endif()
    if(TARGET pcre2-posix-static)
        target_compile_options(pcre2-posix-static PRIVATE -w)
    endif()
endif()

# tidwall/btree.c — the ordered B-tree that backs the Set/Dict in-memory
# representation. It ships btree.c + btree.h with a Makefile but no CMake
# project, so we build its source ourselves.
# BTREE_NOATOMICS drops its copy-on-write <stdatomic.h> dependency: east-c never
# shares tree nodes across threads (GC tracking lists are thread-local), so the
# atomic refcount the library uses only for btree_clone is pure overhead here.
FetchContent_Declare(
    btreec
    URL "${CMAKE_CURRENT_LIST_DIR}/packages/east-c/third_party/btree.c-0.6.4.tar.gz"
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

# libcurl, for east-c-std's fetch (see packages/east-c-std/CMakeLists.txt). On
# Windows there is none in the system, so vendor a static curl built against
# Schannel (Windows-native TLS — no OpenSSL); HTTP(S)-only keeps it small. On
# Linux a program's first request opens the machine's, and the build takes the
# headers alone: no CMakeLists.txt is in the folder named, so nothing is built.
# macOS links its system's.
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    FetchContent_Declare(
        curl
        URL "${CMAKE_CURRENT_LIST_DIR}/third_party/curl-8.11.1.tar.xz"
        URL_HASH SHA256=c7ca7db48b0909743eaef34250da02c19bc61d4f1dcedd6603f109409536ab56
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE
        SOURCE_SUBDIR include
    )
    FetchContent_MakeAvailable(curl)
elseif(WIN32)
    set(CURL_USE_SCHANNEL ON  CACHE BOOL "" FORCE)
    set(CURL_USE_OPENSSL  OFF CACHE BOOL "" FORCE)
    set(CURL_USE_LIBPSL   OFF CACHE BOOL "" FORCE)
    set(USE_LIBIDN2       OFF CACHE BOOL "" FORCE)
    set(CURL_ZLIB         OFF CACHE BOOL "" FORCE)
    set(CURL_BROTLI       OFF CACHE BOOL "" FORCE)
    set(CURL_ZSTD         OFF CACHE BOOL "" FORCE)
    set(HTTP_ONLY         ON  CACHE BOOL "" FORCE)
    set(BUILD_CURL_EXE    OFF CACHE BOOL "" FORCE)
    set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
    set(BUILD_STATIC_LIBS ON  CACHE BOOL "" FORCE)
    set(BUILD_TESTING     OFF CACHE BOOL "" FORCE)
    FetchContent_Declare(
        curl
        URL "${CMAKE_CURRENT_LIST_DIR}/third_party/curl-8.11.1.tar.xz"
        URL_HASH SHA256=c7ca7db48b0909743eaef34250da02c19bc61d4f1dcedd6603f109409536ab56
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    )
    FetchContent_MakeAvailable(curl)
endif()

# Optional: mimalloc for faster small allocations
option(EAST_USE_MIMALLOC "Use mimalloc allocator" OFF)
if(EAST_USE_MIMALLOC)
    FetchContent_Declare(
        mimalloc
        URL "${CMAKE_CURRENT_LIST_DIR}/third_party/mimalloc-2.1.7.tar.gz"
        URL_HASH SHA256=0eed39319f139afde8515010ff59baf24de9e47ea316a315398e8027d198202d
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    )
    set(MI_BUILD_TESTS OFF CACHE BOOL "" FORCE)
    set(MI_BUILD_SHARED OFF CACHE BOOL "" FORCE)
    set(MI_OVERRIDE ON CACHE BOOL "" FORCE)
    FetchContent_MakeAvailable(mimalloc)
endif()

# Windows executables default to a ~1 MB stack and the deeply-recursive
# patch/diff suites (and real East programs) overflow it. The link-time stack
# reserve is the one mechanism Windows honors reliably (a worker thread with a
# runtime reservation did not), so reserve 1 GiB up front. It is reserved
# address space, not committed memory, so the cost until used is just address
# space — trivial on 64-bit. Must precede the add_subdirectory() target
# definitions. Linker syntax differs: /STACK for MSVC link.exe, -Wl,--stack for
# the GNU driver.
if(WIN32)
    if(MSVC)
        add_link_options(/STACK:1073741824)
    else()
        add_link_options(-Wl,--stack,1073741824)
    endif()

    # Force-include the compat shim into every east-c/std/cli TU so the
    # POSIX->Win32 mappings (clock_gettime, dirent, stat, strdup, ...) apply
    # without editing each source. Placed after the third-party FetchContent
    # above so it affects only our targets (added below), not pcre2/curl.
    set(_east_c_compat "${CMAKE_CURRENT_LIST_DIR}/packages/east-c/include/east/compat.h")
    if(MSVC)
        add_compile_options(/FI "${_east_c_compat}")
    else()
        add_compile_options(-include "${_east_c_compat}")
    endif()
endif()

# A warning fails the build where this is ON: `make build` and CI turn it on,
# so no warning is left to scroll past. It is OFF for anyone else building the
# sources (east-py's wheels, a release, a packager), whose compiler may be newer
# than any this repository has met and warn of something new. It comes after
# the third-party sources above, so it holds this repository's own targets
# (added below) alone. GNU and Clang; MSVC's warnings are not held yet.
option(EAST_C_WERROR "Fail the build on a compiler warning in east-c's own sources" OFF)
if(EAST_C_WERROR AND CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
    add_compile_options(-Werror)
endif()

# east-c-datascience: east-py-datascience's platform functions on this runtime
# (OR-Tools, XGBoost, the neural networks on libtorch), a C++ package built on
# request as shared libraries the CLI opens at run time for
# `-p east-c-datascience` (packages/east-c-cli/src/package_loader.c). It links
# a prebuilt OR-Tools install (scripts/fetch-ortools.sh), a prebuilt libtorch
# (scripts/fetch-libtorch.sh) and builds XGBoost from its checked-in release
# archive. The CLI itself is built the same with or without it.
option(EAST_C_DATASCIENCE "Build east-c-datascience (the OR-Tools, XGBoost and neural-network platform functions, as loadable libraries)" OFF)
# east-c-llm: @elaraai/east-llm's inference functions on this runtime, a C++
# package built on request in the same way, for `-p east-c-llm`. It links a
# prebuilt llama.cpp (scripts/fetch-llama.sh) and needs none of the above.
option(EAST_C_LLM "Build east-c-llm (the language-model platform functions on llama.cpp, as a loadable library)" OFF)
if(EAST_C_DATASCIENCE OR EAST_C_LLM)
    enable_language(CXX)
endif()

enable_testing()

add_subdirectory(packages/east-c)
add_subdirectory(packages/east-c-std)
if(EAST_C_DATASCIENCE)
    add_subdirectory(packages/east-c-datascience)
endif()
if(EAST_C_LLM)
    add_subdirectory(packages/east-c-llm)
endif()
add_subdirectory(packages/east-c-cli)

# The vendored libraries declared above, linked into every east-c binary,
# hardened as east-c is (east_c_harden, packages/east-c/CMakeLists.txt).
foreach(_vendored btreec pcre2-8-static pcre2-posix-static)
    if(TARGET ${_vendored})
        east_c_harden(${_vendored})
    endif()
endforeach()

if(EAST_BUILD_FUZZERS)
    add_subdirectory(packages/east-c-fuzz)
endif()

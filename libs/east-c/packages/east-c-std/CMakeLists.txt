add_library(east-c-std
    src/console.c
    src/env.c
    src/fs.c
    src/json.c
    src/csv.c
    src/path.c
    src/crypto.c
    src/time_ops.c
    src/tzfile.c
    src/random.c
    src/fetch.c
    src/http_message.c
    src/test.c
    src/std_support.c
    src/register_all.c
)

target_include_directories(east-c-std PUBLIC include)
find_package(Threads REQUIRED)
# miniz (east-c's own, see its CMakeLists) unpacks a response sent in gzip or
# deflate, on every platform alike: libcurl's own unpacking depends on what each
# build of it was given.
target_link_libraries(east-c-std PUBLIC east-c PRIVATE Threads::Threads miniz)
# No fused multiply-add: the normal draw's logarithm (src/random.c) must round
# as the other runtimes round, one operation at a time; see east-c's own flag.
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
    target_compile_options(east-c-std PRIVATE -ffp-contract=off)
endif()
# libm is part of the CRT on Windows/MSVC; link the separate libm elsewhere.
if(NOT WIN32)
    target_link_libraries(east-c-std PRIVATE m)
endif()

# On Windows there is no system tz database and the CRT can't resolve IANA zone
# names, so embed the vendored zoneinfo (tzdata.blob) into the binary as a
# generated C byte array and read it directly (see tzfile.c). Linux/macOS use
# their system tz. (A generated C array is portable across MSVC/GCC/Clang; it
# replaced a GNU-assembler .incbin that MSVC's MASM cannot consume.)
if(WIN32)
    set(_tzdata_blob "${CMAKE_CURRENT_SOURCE_DIR}/src/tzdata.blob")
    set(_tzdata_c "${CMAKE_CURRENT_BINARY_DIR}/tzdata_embed.c")
    add_custom_command(
        OUTPUT "${_tzdata_c}"
        COMMAND ${CMAKE_COMMAND}
                -DBLOB=${_tzdata_blob} -DOUT=${_tzdata_c}
                -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/embed_tzdata.cmake"
        DEPENDS "${_tzdata_blob}" "${CMAKE_CURRENT_SOURCE_DIR}/cmake/embed_tzdata.cmake"
        COMMENT "Embedding tzdata.blob -> tzdata_embed.c"
        VERBATIM)
    target_sources(east-c-std PRIVATE "${_tzdata_c}")
    target_compile_definitions(east-c-std PRIVATE EAST_TZDATA_EMBEDDED=1)
    # bcrypt for BCryptGenRandom (the Windows system RNG; no /dev/urandom).
    target_link_libraries(east-c-std PRIVATE bcrypt)
endif()

# libcurl for fetch. On Windows it's vendored statically (Schannel) via the
# top-level CMakeLists FetchContent; elsewhere it is the system's. macOS always
# has one, and links it. On Linux a machine may have none (a slim Docker image),
# and a program linked to it would not start there: it is built with libcurl's
# headers alone, and the first request opens the library (src/fetch.c).
if(WIN32 AND TARGET CURL::libcurl)
    target_link_libraries(east-c-std PRIVATE CURL::libcurl)
    target_compile_definitions(east-c-std PRIVATE EAST_HAS_CURL=1)
else()
    find_package(CURL QUIET)
    if(CURL_FOUND)
        target_compile_definitions(east-c-std PRIVATE EAST_HAS_CURL=1)
        if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
            target_compile_definitions(east-c-std PRIVATE EAST_CURL_AT_FETCH=1)
            target_include_directories(east-c-std PRIVATE
                $<TARGET_PROPERTY:CURL::libcurl,INTERFACE_INCLUDE_DIRECTORIES>)
            target_link_libraries(east-c-std PRIVATE ${CMAKE_DL_LIBS})
        else()
            target_link_libraries(east-c-std PRIVATE CURL::libcurl)
        endif()
    endif()
endif()

# Compliance test runner (run via: make test-east-c-std). Built on every
# platform and run natively, including the Windows (MSVC) CI leg.
add_executable(test_std_compliance tests/test_compliance.c)
target_link_libraries(test_std_compliance east-c-std)

# fs_open_beast gate: the file maps and opens as a frozen paged value served
# from the mapping, a header of another type is refused, an index-less file
# decodes whole, and the mapping dies with the value. Run under ASan/LSan via
# make leak-check (ctest in the build-asan tree).
add_executable(test_fs_open_beast tests/test_fs_open_beast.c)
target_link_libraries(test_fs_open_beast east-c-std)
add_test(NAME std_fs_open_beast COMMAND test_fs_open_beast)

add_executable(test_json_reader tests/test_json_reader.c)
target_link_libraries(test_json_reader east-c-std)
add_test(NAME std_json_reader COMMAND test_json_reader)

add_executable(test_csv_reader tests/test_csv_reader.c)
target_link_libraries(test_csv_reader east-c-std)
add_test(NAME std_csv_reader COMMAND test_csv_reader)

# Signatures gate: every function east_std_register_all registers carries the
# signature the Node platform declares (only the generics whose output is
# their type parameter cannot), and calls with too few arguments or arguments
# of another type are refused at compile.
add_executable(test_std_signatures tests/test_std_signatures.c)
target_link_libraries(test_std_signatures east-c-std)
add_test(NAME std_signatures COMMAND test_std_signatures)

# Suite gate: test and describe run what they are given, and a failing suite
# ends with an error.
add_executable(test_std_suite tests/test_std_suite.c)
target_link_libraries(test_std_suite east-c-std)
add_test(NAME std_suite COMMAND test_std_suite)

# Platform functions gate: text from outside decoded as Node decodes UTF-8,
# fs failures reported, crypto and random refusals, zone names refused before
# any lookup, the TZif reader held to a file's bytes, and fetch refusals made
# before any request. Run under ASan/LSan for the decoders and the reader.
add_executable(test_std_platform tests/test_std_platform.c)
target_link_libraries(test_std_platform east-c-std)
if(NOT WIN32)
    target_link_libraries(test_std_platform m)
endif()
add_test(NAME std_platform COMMAND test_std_platform)
set_tests_properties(std_platform PROPERTIES WORKING_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR})

# Fetch gate, against an HTTP server the test runs on the loopback address:
# bodies and headers read as Node's fetch reads them, non-2xx answers, at most
# 20 redirects and only to http or https, credentials kept to their origin,
# and the method a 303 or a 301 is followed with. Where east-c-std has
# libcurl, on POSIX; run under ASan/LSan for each request's allocations.
if(NOT WIN32 AND CURL_FOUND)
    add_executable(test_fetch tests/test_fetch.c)
    target_link_libraries(test_fetch east-c-std Threads::Threads)
    add_test(NAME std_fetch COMMAND test_fetch)
    set_tests_properties(std_fetch PROPERTIES TIMEOUT 120)
endif()

# Fetch gate where libcurl does not open: the program starts all the same, and
# a request says what to install. The loader takes the empty libcurl.so.4 of
# this folder before the system's.
if(CMAKE_SYSTEM_NAME STREQUAL "Linux" AND CURL_FOUND)
    add_executable(test_fetch_no_curl tests/test_fetch_no_curl.c)
    target_link_libraries(test_fetch_no_curl east-c-std)
    set(_no_curl "${CMAKE_CURRENT_BINARY_DIR}/no-curl")
    file(WRITE "${_no_curl}/libcurl.so.4" "")
    add_test(NAME std_fetch_no_curl COMMAND test_fetch_no_curl)
    set_tests_properties(std_fetch_no_curl PROPERTIES ENVIRONMENT "LD_LIBRARY_PATH=${_no_curl}")
endif()

# Hardened as east-c is (east_c_harden, packages/east-c/CMakeLists.txt).
get_property(_east_c_std_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
east_c_harden(${_east_c_std_targets})

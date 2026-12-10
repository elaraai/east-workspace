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
    src/test.c
    src/register_all.c
)

target_include_directories(east-c-std PUBLIC include)
find_package(Threads REQUIRED)
target_link_libraries(east-c-std PUBLIC east-c PRIVATE Threads::Threads)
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
# top-level CMakeLists FetchContent; elsewhere use the system libcurl.
if(WIN32 AND TARGET CURL::libcurl)
    target_link_libraries(east-c-std PRIVATE CURL::libcurl)
    target_compile_definitions(east-c-std PRIVATE EAST_HAS_CURL=1)
else()
    find_package(CURL QUIET)
    if(CURL_FOUND)
        target_link_libraries(east-c-std PRIVATE CURL::libcurl)
        target_compile_definitions(east-c-std PRIVATE EAST_HAS_CURL=1)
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

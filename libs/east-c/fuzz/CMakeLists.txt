# The libFuzzer targets (README.md), built when EAST_BUILD_FUZZERS is ON. The
# root CMakeLists builds every east-c target for coverage under ASan and UBSan
# in that mode; each target here adds libFuzzer's driver.
if(NOT CMAKE_C_COMPILER_ID MATCHES "Clang")
    message(FATAL_ERROR "EAST_BUILD_FUZZERS needs clang (libFuzzer): configure with -DCMAKE_C_COMPILER=clang")
endif()

# fuzz_<name>: `source` built with FUZZ_MODE=`mode`.
function(east_fuzz_target name source mode)
    add_executable(fuzz_${name} ${source})
    target_compile_definitions(fuzz_${name} PRIVATE FUZZ_MODE=${mode})
    target_compile_options(fuzz_${name} PRIVATE -fsanitize=fuzzer)
    target_link_options(fuzz_${name} PRIVATE -fsanitize=fuzzer)
    target_link_libraries(fuzz_${name} east-c)
endfunction()

east_fuzz_target(beast2_auto fuzz_beast2.c 0)
east_fuzz_target(beast2_ir fuzz_beast2.c 1)
east_fuzz_target(text fuzz_typed.c 0)
east_fuzz_target(json fuzz_typed.c 1)
east_fuzz_target(csv fuzz_typed.c 2)
east_fuzz_target(beast2_typed fuzz_typed.c 3)
east_fuzz_target(beast_v1 fuzz_typed.c 4)

# Writes the typed targets' seeds (make_seeds.sh): one value of every kind,
# through the runtime's own codecs.
add_executable(fuzz_seed_values seed_values.c)
target_link_libraries(fuzz_seed_values east-c)

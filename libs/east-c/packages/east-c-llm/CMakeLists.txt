# east-c-llm — @elaraai/east-llm's inference functions on the C runtime, on
# llama.cpp.
#
# Built when the root CMakeLists is configured with -DEAST_C_LLM=ON, as a shared
# library the runner opens at run time for `-p east-c-llm`
# (packages/east-c-cli/src/package_loader.c). It does not link east-c: its
# east_* calls bind to the runtime the binary exports, so one runtime lives in
# the process. The implementation is C++17; the surface the CLI and the
# compliance runner resolve by name is C (include/).
#
# llama.cpp is linked from a prebuilt install, which scripts/fetch-llama.sh
# makes from the pinned release at build-deps/llama.cpp, with its CPU and CUDA
# backends as libraries it opens itself. Nothing downloads here.
cmake_minimum_required(VERSION 3.24)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(EAST_LLAMA_PREFIX "${CMAKE_CURRENT_SOURCE_DIR}/../../build-deps/llama.cpp" CACHE PATH
    "Where llama.cpp is installed (scripts/fetch-llama.sh)")
if(NOT EXISTS "${EAST_LLAMA_PREFIX}/include/llama.h")
    message(FATAL_ERROR "east-c-llm: no llama.cpp at ${EAST_LLAMA_PREFIX}: run "
                        "`make -C libs/east-c fetch-llama`, or name an install with "
                        "-DEAST_LLAMA_PREFIX")
endif()
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../../scripts/llama-pins.json" _llama_pins)
string(JSON EAST_LLAMA_VERSION GET "${_llama_pins}" tag)
message(STATUS "east-c-llm: llama.cpp ${EAST_LLAMA_VERSION} (${EAST_LLAMA_PREFIX})")
foreach(_name llama llama-common ggml ggml-base)
    find_library(_east_llm_${_name} ${_name} PATHS "${EAST_LLAMA_PREFIX}/lib" NO_DEFAULT_PATH REQUIRED)
    list(APPEND _llama_libs "${_east_llm_${_name}}")
endforeach()

add_library(east-c-llm SHARED
    src/llm_infer.cc
    src/register_all.cc
)
target_include_directories(east-c-llm PUBLIC include)
target_include_directories(east-c-llm PRIVATE
    # blob_codec.h and value_util.h, which the two packages share
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-datascience/src
    $<TARGET_PROPERTY:east-c,INTERFACE_INCLUDE_DIRECTORIES>)
target_include_directories(east-c-llm SYSTEM PRIVATE
    "${EAST_LLAMA_PREFIX}/include"
    "${EAST_LLAMA_PREFIX}/include/llama-common")
target_compile_definitions(east-c-llm PRIVATE
    EAST_LLM_VERSION="${EAST_VERSION}"
    EAST_LLM_LLAMA_VERSION="${EAST_LLAMA_VERSION}"
    EAST_LLAMA_LIB_DIR="${EAST_LLAMA_PREFIX}/lib")
target_link_libraries(east-c-llm PRIVATE ${_llama_libs} ${CMAKE_DL_LIBS})
# In the build tree llama.cpp is where the fetch script put it; installed, its
# libraries sit beside this one.
set_target_properties(east-c-llm PROPERTIES
    CXX_VISIBILITY_PRESET hidden
    VISIBILITY_INLINES_HIDDEN ON
    BUILD_RPATH "${EAST_LLAMA_PREFIX}/lib"
    INSTALL_RPATH "$ORIGIN")
if(APPLE)
    # The runtime's symbols come from the executable that opens the library.
    target_link_options(east-c-llm PRIVATE "LINKER:-undefined,dynamic_lookup")
elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    target_link_options(east-c-llm PRIVATE "LINKER:--exclude-libs,ALL")
endif()

# `cmake --install <build> --component east-c-llm --prefix <dir>` puts the
# library at <dir>/lib with its installed rpath; scripts/stage-llm.sh completes
# the directory with llama.cpp's.
install(TARGETS east-c-llm LIBRARY DESTINATION lib COMPONENT east-c-llm)

# The compliance runner: east-c-std's, opening this package as the CLI does —
# the build tree's library, or the one EAST_C_PACKAGE_PATH names — and
# registering it beside std (`make test-east-c-llm` runs it over
# @elaraai/east-llm's inference suite). As the CLI, it links the whole runtime
# and exports it for the library, and only the runtime.
add_executable(test_llm_compliance
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-std/tests/test_compliance.c
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-cli/src/package_loader.c)
target_include_directories(test_llm_compliance PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-cli/src)
target_compile_definitions(test_llm_compliance PRIVATE
    EAST_COMPLIANCE_PACKAGE="east-c-llm"
    EAST_RUNTIME_VERSION="${EAST_VERSION}")
target_link_libraries(test_llm_compliance east-c-std ${CMAKE_DL_LIBS})
set_property(TARGET test_llm_compliance PROPERTY
    LINK_LIBRARY_OVERRIDE "WHOLE_ARCHIVE,east-c-std,east-c")
set_target_properties(test_llm_compliance PROPERTIES ENABLE_EXPORTS ON)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    target_link_options(test_llm_compliance PRIVATE
        "LINKER:--exclude-libs,libpcre2-8.a:libpcre2-posix.a:libbtreec.a:libminiz.a:libdeflate.a")
endif()
add_dependencies(test_llm_compliance east-c-llm)

# What llm_common.h makes of a model's text, with no model (ctest)
add_executable(test_llm_common tests/test_llm_common.cc)
target_include_directories(test_llm_common PRIVATE
    src
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-datascience/src)
target_include_directories(test_llm_common SYSTEM PRIVATE
    "${EAST_LLAMA_PREFIX}/include"
    "${EAST_LLAMA_PREFIX}/include/llama-common")
target_link_libraries(test_llm_common PRIVATE east-c ${_llama_libs} ${CMAKE_DL_LIBS})
set_target_properties(test_llm_common PROPERTIES BUILD_RPATH "${EAST_LLAMA_PREFIX}/lib")
add_test(NAME llm_common COMMAND test_llm_common)

# Hardened as east-c is (east_c_harden, packages/east-c/CMakeLists.txt). The
# libraries it links prebuilt are as their own build made them.
get_property(_east_c_llm_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
east_c_harden(${_east_c_llm_targets})

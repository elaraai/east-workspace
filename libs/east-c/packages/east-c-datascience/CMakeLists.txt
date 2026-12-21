# east-c-datascience — east-py-datascience's platform functions on the C
# runtime, family by family (the Google OR-Tools solvers, XGBoost, the neural
# networks on libtorch), under one compliance suite: the IR
# east-py-datascience's specs export runs here too.
#
# Built when the root CMakeLists is configured with -DEAST_C_DATASCIENCE=ON, as
# two shared libraries the runner opens at run time
# (packages/east-c-cli/src/package_loader.c): libeast-c-datascience (OR-Tools,
# XGBoost, and the neural-network stubs) and libeast-c-nn (the libtorch half,
# opened by the first nn_* call). Neither links east-c: their east_* calls bind
# to the runtime the binary exports, so one runtime lives in the process. The
# implementations are C++17 (all three libraries are C++); the surface the CLI
# and the compliance runner resolve by name is C (include/).
#
# OR-Tools is linked from a prebuilt install — its release archives run to
# 55 MB per platform and its source build to most of an hour — as east-c-std
# links the system libcurl: scripts/fetch-ortools.sh puts the pinned release at
# build-deps/or-tools, which is looked in first, and any other install is named
# through CMAKE_PREFIX_PATH or ortools_DIR. XGBoost builds from its release
# archive under third_party/, CPU only, as a static library, so no build
# downloads anything.
cmake_minimum_required(VERSION 3.24)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(POLICY CMP0169)
    cmake_policy(SET CMP0169 OLD)
endif()

# ── OR-Tools ──────────────────────────────────────────────────────────
set(EAST_ORTOOLS_PREFIX "${CMAKE_CURRENT_SOURCE_DIR}/../../build-deps/or-tools"
    CACHE PATH "Where scripts/fetch-ortools.sh installs the pinned OR-Tools release")
# The archive's libraries sit under lib64/ (AlmaLinux) or lib/ (Debian,
# Ubuntu); the package's own config and its dependencies' (abseil, protobuf,
# re2, SCIP, HiGHS, Coin-OR, Boost) are found under the same directory.
foreach(_ortools_libdir lib64 lib)
    if(EXISTS "${EAST_ORTOOLS_PREFIX}/${_ortools_libdir}/cmake/ortools/ortoolsConfig.cmake")
        set(ortools_DIR "${EAST_ORTOOLS_PREFIX}/${_ortools_libdir}/cmake/ortools")
        list(APPEND CMAKE_PREFIX_PATH "${EAST_ORTOOLS_PREFIX}" "${EAST_ORTOOLS_PREFIX}/${_ortools_libdir}/cmake")
        # Debian's CMake does not search a prefix's lib64 (its multiarch has
        # none), and the config finds zlib and bzip2 through find_library.
        list(APPEND CMAKE_LIBRARY_PATH "${EAST_ORTOOLS_PREFIX}/${_ortools_libdir}")
        break()
    endif()
endforeach()
find_package(ortools CONFIG REQUIRED)

# libtorch (PyTorch's C++ distribution): the neural-network family runs on its
# kernels, CPU or CUDA by the build linked, from an install scripts/fetch-libtorch.sh
# pins by SHA-256 (nothing downloads here).
set(EAST_LIBTORCH_PREFIX "${CMAKE_CURRENT_SOURCE_DIR}/../../build-deps/libtorch" CACHE PATH
    "Where libtorch is installed (scripts/fetch-libtorch.sh)")
list(APPEND CMAKE_PREFIX_PATH "${EAST_LIBTORCH_PREFIX}")
find_package(Torch CONFIG REQUIRED)

# llama.cpp (optional companion libeast-c-llm.so): installed by scripts/fetch-llama.sh
# with dynamic CPU/CUDA ggml backends (nothing downloads inside CMake).
set(EAST_LLAMA_PREFIX "${CMAKE_CURRENT_SOURCE_DIR}/../../build-deps/llama.cpp" CACHE PATH
    "Where llama.cpp is installed (scripts/fetch-llama.sh)")
set(EAST_HAVE_LLAMA OFF)
if(EXISTS "${EAST_LLAMA_PREFIX}/include/llama.h" AND EXISTS "${EAST_LLAMA_PREFIX}/lib/libllama.so")
    set(EAST_HAVE_LLAMA ON)
    message(STATUS "east-c-datascience: llama.cpp found at ${EAST_LLAMA_PREFIX}")
elseif(EXISTS "${EAST_LLAMA_PREFIX}/include/llama.h" AND EXISTS "${EAST_LLAMA_PREFIX}/lib/libllama.dylib")
    set(EAST_HAVE_LLAMA ON)
    message(STATUS "east-c-datascience: llama.cpp found at ${EAST_LLAMA_PREFIX}")
else()
    message(STATUS "east-c-datascience: llama.cpp not staged at ${EAST_LLAMA_PREFIX} (libeast-c-llm skipped; run scripts/fetch-llama.sh)")
endif()
message(STATUS "east-c-datascience: OR-Tools ${ORTOOLS_VERSION} (${ortools_DIR})")

# ── XGBoost ───────────────────────────────────────────────────────────
# Static, and position independent: it goes into a shared library.
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(EAST_XGBOOST_VERSION 3.4.1)
include(FetchContent)
FetchContent_Declare(
    xgboost
    URL "${CMAKE_CURRENT_SOURCE_DIR}/third_party/xgboost-src-${EAST_XGBOOST_VERSION}.tar.gz"
    URL_HASH SHA256=34a5cb99a67bb98b44f204767eeeae642b65a86b2ecfca60082e4d74fd4d169a
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
set(BUILD_STATIC_LIB ON CACHE BOOL "" FORCE)
set(USE_OPENMP ON CACHE BOOL "" FORCE)
set(USE_CUDA OFF CACHE BOOL "" FORCE)
set(ADD_PKGCONFIG OFF CACHE BOOL "" FORCE)
set(BUILD_DEPRECATED_CLI OFF CACHE BOOL "" FORCE)
set(GOOGLE_TEST OFF CACHE BOOL "" FORCE)
set(USE_DMLC_GTEST OFF CACHE BOOL "" FORCE)
set(KEEP_BUILD_ARTIFACTS_IN_BINARY_DIR ON CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(xgboost)
# Third-party sources build with their own warning set, not east-c's.
foreach(_xgb_target objxgboost dmlc)
    if(TARGET ${_xgb_target} AND CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
        target_compile_options(${_xgb_target} PRIVATE -w)
    endif()
endforeach()

# ── LightGBM ──────────────────────────────────────────────────────────
# Static, position independent, built directly from the pinned PyPI sdist
# archive under third_party/ (which bundles fast_double_parser, fmt and eigen).
# Declaring the static target here avoids LightGBM's own CMakeLists.txt
# cmake_minimum_required(3.28) so the AlmaLinux 9 glibc-floor builder (CMake
# 3.26) compiles cleanly without downloading anything.
set(EAST_LIGHTGBM_VERSION 4.6.0)
FetchContent_Declare(
    lightgbm
    URL "${CMAKE_CURRENT_SOURCE_DIR}/third_party/lightgbm-${EAST_LIGHTGBM_VERSION}.tar.gz"
    URL_HASH SHA256=cb1c59720eb569389c0ba74d14f52351b573af489f230032a1c9f314f8bab7fe
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_GetProperties(lightgbm)
if(NOT lightgbm_POPULATED)
    FetchContent_Populate(lightgbm)
endif()
find_package(OpenMP REQUIRED)
find_package(Threads REQUIRED)
add_library(lightgbm STATIC
    ${lightgbm_SOURCE_DIR}/src/c_api.cpp
    ${lightgbm_SOURCE_DIR}/src/boosting/boosting.cpp
    ${lightgbm_SOURCE_DIR}/src/boosting/gbdt.cpp
    ${lightgbm_SOURCE_DIR}/src/boosting/gbdt_model_text.cpp
    ${lightgbm_SOURCE_DIR}/src/boosting/gbdt_prediction.cpp
    ${lightgbm_SOURCE_DIR}/src/boosting/prediction_early_stop.cpp
    ${lightgbm_SOURCE_DIR}/src/boosting/sample_strategy.cpp
    ${lightgbm_SOURCE_DIR}/src/io/bin.cpp
    ${lightgbm_SOURCE_DIR}/src/io/config.cpp
    ${lightgbm_SOURCE_DIR}/src/io/config_auto.cpp
    ${lightgbm_SOURCE_DIR}/src/io/dataset.cpp
    ${lightgbm_SOURCE_DIR}/src/io/dataset_loader.cpp
    ${lightgbm_SOURCE_DIR}/src/io/file_io.cpp
    ${lightgbm_SOURCE_DIR}/src/io/json11.cpp
    ${lightgbm_SOURCE_DIR}/src/io/metadata.cpp
    ${lightgbm_SOURCE_DIR}/src/io/parser.cpp
    ${lightgbm_SOURCE_DIR}/src/io/train_share_states.cpp
    ${lightgbm_SOURCE_DIR}/src/io/tree.cpp
    ${lightgbm_SOURCE_DIR}/src/metric/dcg_calculator.cpp
    ${lightgbm_SOURCE_DIR}/src/metric/metric.cpp
    ${lightgbm_SOURCE_DIR}/src/network/linker_topo.cpp
    ${lightgbm_SOURCE_DIR}/src/network/linkers_mpi.cpp
    ${lightgbm_SOURCE_DIR}/src/network/linkers_socket.cpp
    ${lightgbm_SOURCE_DIR}/src/network/network.cpp
    ${lightgbm_SOURCE_DIR}/src/objective/objective_function.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/data_parallel_tree_learner.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/feature_histogram.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/feature_parallel_tree_learner.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/gpu_tree_learner.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/gradient_discretizer.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/linear_tree_learner.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/serial_tree_learner.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/tree_learner.cpp
    ${lightgbm_SOURCE_DIR}/src/treelearner/voting_parallel_tree_learner.cpp
    ${lightgbm_SOURCE_DIR}/src/utils/openmp_wrapper.cpp
)
target_include_directories(lightgbm SYSTEM PUBLIC ${lightgbm_SOURCE_DIR}/include)
target_include_directories(lightgbm SYSTEM PRIVATE
    ${lightgbm_SOURCE_DIR}/external_libs/fast_double_parser/include
    ${lightgbm_SOURCE_DIR}/external_libs/fmt/include
    ${lightgbm_SOURCE_DIR}/external_libs/eigen)
target_compile_definitions(lightgbm PRIVATE
    EIGEN_MPL2_ONLY
    EIGEN_DONT_PARALLELIZE
    USE_SOCKET)
include(CheckCXXSourceCompiles)
check_cxx_source_compiles("#include <xmmintrin.h>\nint main(){int a=0;_mm_prefetch(&a,_MM_HINT_NTA);return 0;}" EAST_LGBM_MM_PREFETCH)
if(EAST_LGBM_MM_PREFETCH)
    target_compile_definitions(lightgbm PRIVATE MM_PREFETCH)
endif()
check_cxx_source_compiles("#include <mm_malloc.h>\nint main(){char *a=(char*)_mm_malloc(8,16);_mm_free(a);return 0;}" EAST_LGBM_MM_MALLOC)
if(EAST_LGBM_MM_MALLOC)
    target_compile_definitions(lightgbm PRIVATE MM_MALLOC)
endif()
target_link_libraries(lightgbm PUBLIC OpenMP::OpenMP_CXX Threads::Threads)
if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    target_compile_options(lightgbm PRIVATE -w)
endif()

# ── LBFGSpp (header-only L-BFGS / L-BFGS-B on Eigen3, MIT) ────────────
set(EAST_LBFGSPP_VERSION 0.4.0)
FetchContent_Declare(
    lbfgspp
    URL "${CMAKE_CURRENT_SOURCE_DIR}/third_party/LBFGSpp-${EAST_LBFGSPP_VERSION}.tar.gz"
    URL_HASH SHA256=39c4aaebd8b94ccdc98191d51913a31cddd618cc0869d99f07a4b6da83ca6254
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_GetProperties(lbfgspp)
if(NOT lbfgspp_POPULATED)
    FetchContent_Populate(lbfgspp)
endif()

# ── NOMAD 4 (MADS blackbox optimizer, LGPL-3.0) ────────────────────────
# Built as its own SHARED library (`libnomad.so`) installed beside
# `libeast-c-datascience.so` so LGPL-3.0 dynamic-relinking obligations are
# preserved cleanly. Upstream NOMAD compiles with OpenMP (linked PUBLIC so
# `mads.cc` sees the exact same `_OPENMP` layout of `NOMAD::EvaluatorControl`),
# and `mads.cc` pins `NB_THREADS_PARALLEL_EVAL 1` at runtime so East callbacks
# always run sequentially on the evaluator thread. Declaring the shared target
# here avoids upstream's `cmake_minimum_required(VERSION 3.15...3.15)` (which
# CMake 4 rejects) and uses the pre-generated Attribute headers in the tarball.
set(EAST_NOMAD_VERSION 4.5.1)
FetchContent_Declare(
    nomad
    URL "${CMAKE_CURRENT_SOURCE_DIR}/third_party/nomad-${EAST_NOMAD_VERSION}.tar.gz"
    URL_HASH SHA256=ce5db6f0db0a410fd80ed251557272472a49efd911274d8a52959f24ed95368c
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_GetProperties(nomad)
if(NOT nomad_POPULATED)
    FetchContent_Populate(nomad)
endif()
file(GLOB _nomad_sgtelib_srcs CONFIGURE_DEPENDS "${nomad_SOURCE_DIR}/ext/sgtelib/src/*.cpp")
list(FILTER _nomad_sgtelib_srcs EXCLUDE REGEX "/(sgtelib|sgtelib_predict)\\.cpp$")
file(GLOB_RECURSE _nomad_core_srcs CONFIGURE_DEPENDS "${nomad_SOURCE_DIR}/src/*.cpp")
list(FILTER _nomad_core_srcs EXCLUDE REGEX "/(Attribute/WriteAttributeDefinitionFile|Nomad/nomad|Algos/PSDMads/PSDMadsMegaIteration_prev|Algos/Projection)\\.cpp$")
add_library(nomad SHARED ${_nomad_sgtelib_srcs} ${_nomad_core_srcs})
target_compile_definitions(nomad PUBLIC USE_SGTELIB)
target_include_directories(nomad SYSTEM PUBLIC
    ${nomad_SOURCE_DIR}/src
    ${nomad_SOURCE_DIR}/src/Attribute
    ${nomad_SOURCE_DIR}/src/Math
    ${nomad_SOURCE_DIR}/src/Output
    ${nomad_SOURCE_DIR}/src/Param
    ${nomad_SOURCE_DIR}/src/Type
    ${nomad_SOURCE_DIR}/src/Util
    ${nomad_SOURCE_DIR}/src/Cache
    ${nomad_SOURCE_DIR}/src/Eval
    ${nomad_SOURCE_DIR}/src/Algos
    ${nomad_SOURCE_DIR}/src/Algos/COOPMads
    ${nomad_SOURCE_DIR}/src/Algos/CoordinateSearch
    ${nomad_SOURCE_DIR}/src/Algos/DMultiMads
    ${nomad_SOURCE_DIR}/src/Algos/DiscoMads
    ${nomad_SOURCE_DIR}/src/Algos/LatinHypercubeSampling
    ${nomad_SOURCE_DIR}/src/Algos/Mads
    ${nomad_SOURCE_DIR}/src/Algos/SimpleMads
    ${nomad_SOURCE_DIR}/src/Algos/NelderMead
    ${nomad_SOURCE_DIR}/src/Algos/PhaseOne
    ${nomad_SOURCE_DIR}/src/Algos/PSDMads
    ${nomad_SOURCE_DIR}/src/Algos/QPSolverAlgo
    ${nomad_SOURCE_DIR}/src/Algos/QuadModel
    ${nomad_SOURCE_DIR}/src/Algos/SgtelibModel
    ${nomad_SOURCE_DIR}/src/Algos/TemplateAlgo
    ${nomad_SOURCE_DIR}/src/Algos/SimpleLineSearch
    ${nomad_SOURCE_DIR}/src/Algos/VNSMads
    ${nomad_SOURCE_DIR}/ext/sgtelib/src)
set_target_properties(nomad PROPERTIES
    OUTPUT_NAME nomad
    BUILD_RPATH "$ORIGIN"
    INSTALL_RPATH "$ORIGIN")
target_link_libraries(nomad PUBLIC OpenMP::OpenMP_CXX)
if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    target_compile_options(nomad PRIVATE -w)
endif()

# ── The libraries ─────────────────────────────────────────────────────
# libeast-c-datascience is what `-p east-c-datascience` opens. Everything but
# the C surface (include/) is hidden; east-c's headers are used, its library is
# not. libeast-c-nn is the libtorch-linked half (src/nn/nn_entry.h), beside it
# — so OR-Tools and XGBoost work without libtorch installed, and an nn_* call
# without it says how to fetch it.
add_library(east-c-datascience SHARED
    src/google_or_linear.cc
    src/google_or_linear_lex.cc
    src/google_or_cpsat.cc
    src/google_or_routing.cc
    src/google_or_graph.cc
    src/xgboost.cc
    src/lightgbm.cc
    src/gp.cc
    src/scipy.cc
    src/sklearn.cc
    src/sklearn_models.cc
    src/pymc.cc
    src/mads.cc
    src/optuna.cc
    src/nn/nn_stub.cc
    src/llm/llm_stub.cc
    src/register_all.cc
)
add_library(east-c-nn SHARED
    src/nn/cuda_splitmix.cc
    src/nn/plan.cc
    src/nn/torch_interp.cc
    src/nn/nn.cc
)
set(_ds_libs east-c-datascience east-c-nn)
if(EAST_HAVE_LLAMA)
    add_library(east-c-llm SHARED
        src/llm/llm_infer.cc
        src/llm/llm_entry.cc
    )
    list(APPEND _ds_libs east-c-llm)
endif()
foreach(_lib ${_ds_libs})
    target_include_directories(${_lib} PUBLIC include)
    target_include_directories(${_lib} PRIVATE
        $<TARGET_PROPERTY:east-c,INTERFACE_INCLUDE_DIRECTORIES>)
    set_target_properties(${_lib} PROPERTIES
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
        INSTALL_RPATH "$ORIGIN")
    target_compile_definitions(${_lib} PRIVATE
        EAST_DATASCIENCE_VERSION="${EAST_VERSION}"
        EAST_DATASCIENCE_ORTOOLS_VERSION="${ORTOOLS_VERSION}"
        EAST_DATASCIENCE_XGBOOST_VERSION="${EAST_XGBOOST_VERSION}"
        EAST_DATASCIENCE_LIGHTGBM_VERSION="${EAST_LIGHTGBM_VERSION}"
        EAST_DATASCIENCE_NOMAD_VERSION="${EAST_NOMAD_VERSION}")
    if(APPLE)
        # The runtime's symbols come from the executable that opens the library.
        target_link_options(${_lib} PRIVATE "LINKER:-undefined,dynamic_lookup")
    elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
        # What the static archives linked in export (XGBoost's C API) stays
        # inside: only the C surface above is this library's.
        target_link_options(${_lib} PRIVATE "LINKER:--exclude-libs,ALL")
    endif()
endforeach()
# Derive the OR-Tools install root from `ortools_DIR` (`<root>/<lib>/cmake/ortools`)
# so builds pointing CMAKE_PREFIX_PATH or ortools_DIR elsewhere still find the
# bundled Eigen3 and Boost headers.
get_filename_component(_ortools_cmake_parent "${ortools_DIR}/../../.." ABSOLUTE)
if(EXISTS "${_ortools_cmake_parent}/include")
    set(_east_ortools_include "${_ortools_cmake_parent}/include")
else()
    set(_east_ortools_include "${EAST_ORTOOLS_PREFIX}/include")
endif()
target_include_directories(east-c-datascience SYSTEM PRIVATE
    ${xgboost_SOURCE_DIR}/include
    ${xgboost_SOURCE_DIR}/dmlc-core/include
    ${lightgbm_SOURCE_DIR}/include
    ${lbfgspp_SOURCE_DIR}/include
    ${_east_ortools_include}/eigen3
    ${_east_ortools_include})
target_link_libraries(east-c-datascience PRIVATE ortools::ortools xgboost lightgbm nomad ${CMAKE_DL_LIBS})
target_link_libraries(east-c-nn PRIVATE ${TORCH_LIBRARIES} ${CMAKE_DL_LIBS})
separate_arguments(EAST_TORCH_CXX_FLAGS UNIX_COMMAND "${TORCH_CXX_FLAGS}")
target_compile_options(east-c-nn PRIVATE ${EAST_TORCH_CXX_FLAGS})
# In the build tree libtorch is where the fetch script put it; installed, it is
# the package's own libtorch/ directory, beside lib/ (fetched at install).
set_target_properties(east-c-nn PROPERTIES
    BUILD_RPATH "${EAST_LIBTORCH_PREFIX}/lib"
    INSTALL_RPATH "$ORIGIN;$ORIGIN/../libtorch/lib")

if(EAST_HAVE_LLAMA)
    target_include_directories(east-c-llm SYSTEM PRIVATE
        "${EAST_LLAMA_PREFIX}/include"
        "${EAST_LLAMA_PREFIX}/include/llama-common")
    target_compile_definitions(east-c-llm PRIVATE
        EAST_LLAMA_LIB_DIR="${EAST_LLAMA_PREFIX}/lib")
    find_library(_EAST_LLAMA_LIB llama PATHS "${EAST_LLAMA_PREFIX}/lib" NO_DEFAULT_PATH REQUIRED)
    find_library(_EAST_LLAMA_COMMON_LIB llama-common PATHS "${EAST_LLAMA_PREFIX}/lib" NO_DEFAULT_PATH REQUIRED)
    find_library(_EAST_GGML_LIB ggml PATHS "${EAST_LLAMA_PREFIX}/lib" NO_DEFAULT_PATH REQUIRED)
    find_library(_EAST_GGML_BASE_LIB ggml-base PATHS "${EAST_LLAMA_PREFIX}/lib" NO_DEFAULT_PATH REQUIRED)
    target_link_libraries(east-c-llm PRIVATE
        "${_EAST_LLAMA_LIB}"
        "${_EAST_LLAMA_COMMON_LIB}"
        "${_EAST_GGML_LIB}"
        "${_EAST_GGML_BASE_LIB}"
        ${CMAKE_DL_LIBS})
    set_target_properties(east-c-llm PROPERTIES
        BUILD_RPATH "${EAST_LLAMA_PREFIX}/lib"
        INSTALL_RPATH "$ORIGIN;$ORIGIN/../llama.cpp/lib")
endif()

# `cmake --install <build> --component east-c-datascience --prefix <dir>` puts
# the libraries at <dir>/lib with their installed rpaths;
# scripts/stage-datascience.sh completes the directory with the OR-Tools
# libraries they load.
install(TARGETS ${_ds_libs} nomad
        LIBRARY DESTINATION lib
        COMPONENT east-c-datascience)

# The compliance runner: east-c-std's, opening this package as the CLI does —
# the build tree's library, or the one EAST_C_PACKAGE_PATH names (how the
# installed package is held to the suites) — and registering it beside std
# (`make test-east-c-datascience` runs it over the suites this package
# implements, exported by `make -C libs/east-py test-export`). As the CLI, it
# links the whole runtime and exports it for the library, and only the runtime.
add_executable(test_datascience_compliance
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-std/tests/test_compliance.c
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-cli/src/package_loader.c)
target_include_directories(test_datascience_compliance PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/../east-c-cli/src)
target_compile_definitions(test_datascience_compliance PRIVATE
    EAST_COMPLIANCE_DATASCIENCE=1
    EAST_RUNTIME_VERSION="${EAST_VERSION}")
target_link_libraries(test_datascience_compliance east-c-std ${CMAKE_DL_LIBS})
set_property(TARGET test_datascience_compliance PROPERTY
    LINK_LIBRARY_OVERRIDE "WHOLE_ARCHIVE,east-c-std,east-c")
set_target_properties(test_datascience_compliance PROPERTIES ENABLE_EXPORTS ON)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    # As the CLI: the runtime's third-party archives stay private, so nothing
    # of theirs interposes on the packages' own copies — libtorch's archive
    # reader carries a miniz of its own, which must bind to it, not to the
    # runtime's.
    target_link_options(test_datascience_compliance PRIVATE
        "LINKER:--exclude-libs,libpcre2-8.a:libpcre2-posix.a:libbtreec.a:libminiz.a:libdeflate.a")
endif()
add_dependencies(test_datascience_compliance ${_ds_libs})

# Hardened as east-c is (east_c_harden, packages/east-c/CMakeLists.txt): the
# two libraries that are published above all, with the archives built into
# them (LightGBM here, XGBoost and its dmlc-core in their own directory) and
# the compliance runner. The libraries a release links prebuilt — OR-Tools,
# libtorch — are as their own builds made them.
get_property(_east_c_datascience_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
east_c_harden(${_east_c_datascience_targets})
foreach(_vendored objxgboost dmlc xgboost)
    if(TARGET ${_vendored})
        east_c_harden(${_vendored})
    endif()
endforeach()

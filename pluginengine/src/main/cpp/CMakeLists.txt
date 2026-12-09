cmake_minimum_required(VERSION 3.10)
project(plugin_runtime C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_C_STANDARD 11)

add_definitions(
    "-DLOG_DOMAIN=0xd0d1"
    "-DLOG_TAG=\"plugin_runtime\""
    "-DPK_ENABLE_THREAD=1"
    "-DPK_ENABLE_OS=0"
    "-DPK_NO_EXPORT_C_API=1"
)

set(QJS_ROOT ${CMAKE_CURRENT_SOURCE_DIR}/../../../../harmony-book-source-engine/quickjs)
set(TOYWASM_DIR ${CMAKE_CURRENT_SOURCE_DIR}/third_party/toywasm)

add_library(toywasm_core STATIC
    ${TOYWASM_DIR}/bitmap.c
    ${TOYWASM_DIR}/cconv.c
    ${TOYWASM_DIR}/cell.c
    ${TOYWASM_DIR}/context.c
    ${TOYWASM_DIR}/decode.c
    ${TOYWASM_DIR}/dummy_host_func.c
    ${TOYWASM_DIR}/endian.c
    ${TOYWASM_DIR}/escape.c
    ${TOYWASM_DIR}/exec.c
    ${TOYWASM_DIR}/exec_debug.c
    ${TOYWASM_DIR}/exec_insn_subr.c
    ${TOYWASM_DIR}/expr.c
    ${TOYWASM_DIR}/expr_parser.c
    ${TOYWASM_DIR}/fileio.c
    ${TOYWASM_DIR}/host_instance.c
    ${TOYWASM_DIR}/idalloc.c
    ${TOYWASM_DIR}/import_object.c
    ${TOYWASM_DIR}/insn.c
    ${TOYWASM_DIR}/instance.c
    ${TOYWASM_DIR}/leb128.c
    ${TOYWASM_DIR}/list.c
    ${TOYWASM_DIR}/load_context.c
    ${TOYWASM_DIR}/mem.c
    ${TOYWASM_DIR}/module.c
    ${TOYWASM_DIR}/module_writer.c
    ${TOYWASM_DIR}/name.c
    ${TOYWASM_DIR}/nbio.c
    ${TOYWASM_DIR}/options.c
    ${TOYWASM_DIR}/report.c
    ${TOYWASM_DIR}/restart.c
    ${TOYWASM_DIR}/shared_memory.c
    ${TOYWASM_DIR}/slist.c
    ${TOYWASM_DIR}/timeutil.c
    ${TOYWASM_DIR}/toywasm_config.c
    ${TOYWASM_DIR}/type.c
    ${TOYWASM_DIR}/util.c
    ${TOYWASM_DIR}/validation.c
    ${TOYWASM_DIR}/vec.c
    ${TOYWASM_DIR}/xlog.c
    ${CMAKE_CURRENT_SOURCE_DIR}/wasm_toywasm_c.c
)
target_include_directories(toywasm_core PRIVATE ${TOYWASM_DIR} ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(toywasm_core PRIVATE _POSIX_C_SOURCE=199506L)
target_compile_options(toywasm_core PRIVATE
    -O2
    -fvisibility=hidden
    -Wno-unused-parameter
    -Wno-unused-variable
    -Wno-unused-but-set-variable
    -Wno-unknown-warning-option
)

include_directories(
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/pocketpy
    ${QJS_ROOT}/src/main/cpp/include
)

add_library(plugin_runtime SHARED
    napi_init.cpp
    plugin_session.cpp
    path_sandbox.cpp
    wasm_runtime.cpp
    qjs_wasm.cpp
    qjs_guest.cpp
    py_guest.cpp
)

target_compile_options(plugin_runtime PRIVATE -O2 -fvisibility=hidden -Wno-unused-parameter)

target_link_libraries(plugin_runtime PUBLIC
    toywasm_core
    libace_napi.z.so
    libhilog_ndk.z.so
    ${QJS_ROOT}/libs/${OHOS_ARCH}/libquickjs.a
    m
)

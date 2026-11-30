// CENC (AES-128-CTR) MP4 / fMP4 原生异步解密 NAPI 模块。
// 所有文件 I/O 与 AES-128-CTR 解密均通过 napi_create_async_work 在后台原生线程执行，绝不阻塞 UI 主线程。
#include <napi/native_api.h>

#include <exception>
#include <string>

#include "mp4_cenc_core.h"

namespace {

struct DecryptAsyncContext {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    std::string path;
    std::string keyHex;
    mp4cenc::DecryptResult result;
    bool ok = false;
    std::string errorMessage;
};

bool ReadStringArg(napi_env env, napi_value value, std::string &out)
{
    napi_valuetype type = napi_undefined;
    if (napi_typeof(env, value, &type) != napi_ok || type != napi_string) {
        return false;
    }
    size_t length = 0;
    if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
        return false;
    }
    out.resize(length);
    if (length > 0) {
        size_t copied = 0;
        if (napi_get_value_string_utf8(env, value, out.data(), length + 1, &copied) != napi_ok) {
            return false;
        }
        out.resize(copied);
    }
    return true;
}

napi_value CreateRejectedPromise(napi_env env, const char *message)
{
    napi_deferred deferred = nullptr;
    napi_value promise = nullptr;
    if (napi_create_promise(env, &deferred, &promise) != napi_ok) {
        napi_throw_error(env, nullptr, message);
        return nullptr;
    }
    napi_value msg = nullptr;
    napi_value err = nullptr;
    napi_create_string_utf8(env, message, NAPI_AUTO_LENGTH, &msg);
    napi_create_error(env, nullptr, msg, &err);
    napi_reject_deferred(env, deferred, err);
    return promise;
}

void ExecuteDecrypt(napi_env /*env*/, void *data)
{
    auto *ctx = static_cast<DecryptAsyncContext *>(data);
    try {
        ctx->result = mp4cenc::DecryptFileInPlace(ctx->path, ctx->keyHex);
        ctx->ok = true;
    } catch (const std::exception &error) {
        ctx->ok = false;
        ctx->errorMessage = error.what();
    } catch (...) {
        ctx->ok = false;
        ctx->errorMessage = "MP4 CENC 原生解密发生未知错误";
    }
}

void CompleteDecrypt(napi_env env, napi_status status, void *data)
{
    auto *ctx = static_cast<DecryptAsyncContext *>(data);
    if (status != napi_ok) {
        napi_value msg = nullptr;
        napi_value err = nullptr;
        napi_create_string_utf8(env, "MP4 CENC 后台解密任务被取消", NAPI_AUTO_LENGTH, &msg);
        napi_create_error(env, nullptr, msg, &err);
        napi_reject_deferred(env, ctx->deferred, err);
    } else if (!ctx->ok) {
        napi_value msg = nullptr;
        napi_value err = nullptr;
        const char *text = ctx->errorMessage.empty() ? "MP4 CENC 解密失败" : ctx->errorMessage.c_str();
        napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &msg);
        napi_create_error(env, nullptr, msg, &err);
        napi_reject_deferred(env, ctx->deferred, err);
    } else {
        napi_value obj = nullptr;
        napi_value decryptedVal = nullptr;
        napi_value trackCountVal = nullptr;
        napi_value sampleCountVal = nullptr;
        napi_create_object(env, &obj);
        napi_get_boolean(env, ctx->result.decrypted, &decryptedVal);
        napi_create_uint32(env, ctx->result.trackCount, &trackCountVal);
        napi_create_uint32(env, ctx->result.sampleCount, &sampleCountVal);
        napi_set_named_property(env, obj, "decrypted", decryptedVal);
        napi_set_named_property(env, obj, "trackCount", trackCountVal);
        napi_set_named_property(env, obj, "sampleCount", sampleCountVal);
        napi_resolve_deferred(env, ctx->deferred, obj);
    }
    napi_delete_async_work(env, ctx->work);
    delete ctx;
}

/** decryptFile(path: string, keyHex: string): Promise<Mp4CencDecryptResult> */
napi_value DecryptFileApi(napi_env env, napi_callback_info info)
{
    size_t argc = 2;
    napi_value args[2] = {nullptr, nullptr};
    if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 2) {
        return CreateRejectedPromise(env, "MP4 CENC 解密参数不足");
    }

    std::string path;
    std::string keyHex;
    if (!ReadStringArg(env, args[0], path) || path.empty() || path[0] != '/') {
        return CreateRejectedPromise(env, "待解密媒体路径无效");
    }
    if (!ReadStringArg(env, args[1], keyHex)) {
        return CreateRejectedPromise(env, "CENC AES-128 密钥无效");
    }

    auto *ctx = new DecryptAsyncContext();
    ctx->path = std::move(path);
    ctx->keyHex = std::move(keyHex);

    napi_value promise = nullptr;
    if (napi_create_promise(env, &ctx->deferred, &promise) != napi_ok) {
        delete ctx;
        napi_throw_error(env, nullptr, "创建 MP4 CENC 解密 Promise 失败");
        return nullptr;
    }

    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, "mp4_cenc_decrypt_file", NAPI_AUTO_LENGTH, &resourceName);
    if (napi_create_async_work(env, nullptr, resourceName, ExecuteDecrypt, CompleteDecrypt, ctx, &ctx->work) != napi_ok) {
        napi_value msg = nullptr;
        napi_value err = nullptr;
        napi_create_string_utf8(env, "创建 MP4 CENC 后台解密任务失败", NAPI_AUTO_LENGTH, &msg);
        napi_create_error(env, nullptr, msg, &err);
        napi_reject_deferred(env, ctx->deferred, err);
        delete ctx;
        return promise;
    }

    if (napi_queue_async_work_with_qos(env, ctx->work, napi_qos_user_initiated) != napi_ok) {
        napi_delete_async_work(env, ctx->work);
        napi_value msg = nullptr;
        napi_value err = nullptr;
        napi_create_string_utf8(env, "提交 MP4 CENC 后台解密任务失败", NAPI_AUTO_LENGTH, &msg);
        napi_create_error(env, nullptr, msg, &err);
        napi_reject_deferred(env, ctx->deferred, err);
        delete ctx;
        return promise;
    }

    return promise;
}

napi_value Init(napi_env env, napi_value exports)
{
    napi_property_descriptor descriptors[] = {
        {"decryptFile", nullptr, DecryptFileApi, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, sizeof(descriptors) / sizeof(descriptors[0]), descriptors);
    return exports;
}

napi_module g_module = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "mp4_cenc",
    .nm_priv = nullptr,
    .reserved = {0},
};

}  // namespace

extern "C" __attribute__((constructor)) void RegisterMp4CencModule(void)
{
    napi_module_register(&g_module);
}

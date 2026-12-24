// Thin JNI bridge between com.aerogenin.retroindiamaps.LlamaBridge and llama.cpp (b7536, MIT).
// Built into a single libllama.so (llama + ggml statically linked) loaded only inside the isolated :llm process.
// Every entry point is guarded: null handles, bad arguments, allocation failures and exceptions return an
// error value instead of crashing the process.

#include <jni.h>
#include <android/log.h>

#include <algorithm>
#include <atomic>
#include <memory>
#include <mutex>
#include <new>
#include <string>
#include <vector>

#include "llama.h"

#define TAG "RimLlama"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, TAG, __VA_ARGS__)

namespace {

struct RimModel {
    llama_model * model = nullptr;
    llama_context * ctx = nullptr;
    const llama_vocab * vocab = nullptr;
    int n_threads = 4;
    std::atomic<bool> cancel{false};
    std::mutex gen_mutex;  // one generation at a time per handle
};

std::once_flag g_backend_once;

void silent_log(ggml_log_level, const char *, void *) {}

bool abort_cb(void * data) {
    auto * flag = static_cast<std::atomic<bool> *>(data);
    return flag && flag->load();
}

// Convert a Java string to UTF-8 via String.getBytes("UTF-8") (avoids modified UTF-8).
std::string jstr(JNIEnv * env, jstring s) {
    if (!s) return {};
    jclass cls = env->FindClass("java/lang/String");
    jmethodID mid = env->GetMethodID(cls, "getBytes", "(Ljava/lang/String;)[B");
    jstring cs = env->NewStringUTF("UTF-8");
    auto arr = static_cast<jbyteArray>(env->CallObjectMethod(s, mid, cs));
    env->DeleteLocalRef(cs);
    env->DeleteLocalRef(cls);
    if (env->ExceptionCheck()) { env->ExceptionClear(); return {}; }
    if (!arr) return {};
    jsize n = env->GetArrayLength(arr);
    std::string out(static_cast<size_t>(n), '\0');
    if (n > 0) env->GetByteArrayRegion(arr, 0, n, reinterpret_cast<jbyte *>(&out[0]));
    env->DeleteLocalRef(arr);
    return out;
}

// Build a Java string from bytes, replacing invalid UTF-8 (e.g. a token cut mid-character) with U+FFFD.
jstring jfrom_utf8(JNIEnv * env, const std::string & in) {
    std::string clean;
    clean.reserve(in.size());
    size_t i = 0;
    while (i < in.size()) {
        unsigned char c = static_cast<unsigned char>(in[i]);
        size_t len = c < 0x80 ? 1 : (c >> 5) == 0x6 ? 2 : (c >> 4) == 0xE ? 3 : (c >> 3) == 0x1E ? 4 : 0;
        bool ok = len > 0 && i + len <= in.size();
        for (size_t k = 1; ok && k < len; k++) ok = (static_cast<unsigned char>(in[i + k]) >> 6) == 0x2;
        if (ok && len == 2 && c < 0xC2) ok = false;
        if (ok) { clean.append(in, i, len); i += len; }
        else { clean.append("\xEF\xBF\xBD"); i += 1; }
    }
    jclass cls = env->FindClass("java/lang/String");
    jmethodID ctor = env->GetMethodID(cls, "<init>", "([BLjava/lang/String;)V");
    jbyteArray arr = env->NewByteArray(static_cast<jsize>(clean.size()));
    if (!arr) return nullptr;
    if (!clean.empty()) env->SetByteArrayRegion(arr, 0, static_cast<jsize>(clean.size()), reinterpret_cast<const jbyte *>(clean.data()));
    jstring cs = env->NewStringUTF("UTF-8");
    auto res = static_cast<jstring>(env->NewObject(cls, ctor, arr, cs));
    env->DeleteLocalRef(arr);
    env->DeleteLocalRef(cs);
    env->DeleteLocalRef(cls);
    return res;
}

std::vector<llama_token> tokenize(const llama_vocab * vocab, const std::string & text) {
    int n = -llama_tokenize(vocab, text.c_str(), static_cast<int32_t>(text.size()), nullptr, 0, false, true);
    if (n <= 0) return {};
    std::vector<llama_token> toks(static_cast<size_t>(n));
    int m = llama_tokenize(vocab, text.c_str(), static_cast<int32_t>(text.size()), toks.data(), n, false, true);
    if (m < 0) return {};
    toks.resize(static_cast<size_t>(m));
    return toks;
}

std::string piece(const llama_vocab * vocab, llama_token t) {
    char buf[256];
    int n = llama_token_to_piece(vocab, t, buf, sizeof(buf), 0, false);
    if (n >= 0) return std::string(buf, static_cast<size_t>(n));
    std::vector<char> big(static_cast<size_t>(-n));
    n = llama_token_to_piece(vocab, t, big.data(), static_cast<int32_t>(big.size()), 0, false);
    return n > 0 ? std::string(big.data(), static_cast<size_t>(n)) : std::string();
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_aerogenin_retroindiamaps_LlamaBridge_nativeLoadModel(
        JNIEnv * env, jclass, jstring jpath, jint nCtx, jint nThreads) {
    try {
        std::call_once(g_backend_once, [] {
            llama_log_set(silent_log, nullptr);
            llama_backend_init();
        });
        std::string path = jstr(env, jpath);
        if (path.empty()) return 0;
        llama_model_params mp = llama_model_default_params();
        mp.n_gpu_layers = 0;
        llama_model * model = llama_model_load_from_file(path.c_str(), mp);
        if (!model) { LOGW("model load failed"); return 0; }

        int threads = nThreads > 0 ? nThreads : 4;
        if (threads > 6) threads = 6;
        llama_context_params cp = llama_context_default_params();
        cp.n_ctx = static_cast<uint32_t>(nCtx >= 512 ? (nCtx <= 8192 ? nCtx : 8192) : 2048);
        cp.n_batch = 512;
        cp.n_threads = threads;
        cp.n_threads_batch = threads;
        llama_context * ctx = llama_init_from_model(model, cp);
        if (!ctx) { llama_model_free(model); LOGW("context init failed"); return 0; }

        auto * h = new (std::nothrow) RimModel();
        if (!h) { llama_free(ctx); llama_model_free(model); return 0; }
        h->model = model;
        h->ctx = ctx;
        h->vocab = llama_model_get_vocab(model);
        h->n_threads = threads;
        llama_set_abort_callback(ctx, abort_cb, &h->cancel);
        LOGI("model loaded (n_ctx=%u, threads=%d)", cp.n_ctx, threads);
        return reinterpret_cast<jlong>(h);
    } catch (...) {
        return 0;
    }
}

JNIEXPORT void JNICALL Java_com_aerogenin_retroindiamaps_LlamaBridge_nativeFreeModel(
        JNIEnv *, jclass, jlong handle) {
    if (!handle) return;
    try {
        auto * h = reinterpret_cast<RimModel *>(handle);
        h->cancel.store(true);
        std::lock_guard<std::mutex> lk(h->gen_mutex);  // wait for an in-flight generation to stop
        if (h->ctx) llama_free(h->ctx);
        if (h->model) llama_model_free(h->model);
        delete h;
    } catch (...) {}
}

JNIEXPORT void JNICALL Java_com_aerogenin_retroindiamaps_LlamaBridge_nativeCancel(
        JNIEnv *, jclass, jlong handle) {
    if (!handle) return;
    try { reinterpret_cast<RimModel *>(handle)->cancel.store(true); } catch (...) {}
}

// Returns generated text, or a string starting with "\x01ERR:" on failure (never throws / crashes).
JNIEXPORT jstring JNICALL Java_com_aerogenin_retroindiamaps_LlamaBridge_nativeGenerate(
        JNIEnv * env, jclass, jlong handle, jstring jprompt, jint maxTokens, jfloat temperature) {
    auto err = [&](const char * m) { return jfrom_utf8(env, std::string("\x01" "ERR:") + m); };
    if (!handle) return err("no model loaded");
    RimModel * h = reinterpret_cast<RimModel *>(handle);
    try {
        std::lock_guard<std::mutex> lk(h->gen_mutex);
        h->cancel.store(false);
        std::string prompt = jstr(env, jprompt);
        if (prompt.empty()) return err("empty prompt");
        int max_new = maxTokens > 0 ? (maxTokens <= 1024 ? maxTokens : 1024) : 160;

        std::vector<llama_token> toks = tokenize(h->vocab, prompt);
        if (toks.empty()) return err("tokenization failed");
        const int n_ctx = static_cast<int>(llama_n_ctx(h->ctx));
        if (static_cast<int>(toks.size()) + max_new + 8 > n_ctx) {
            int keep = n_ctx - max_new - 8;
            if (keep < 64) { max_new = n_ctx - static_cast<int>(toks.size()) - 8; keep = static_cast<int>(toks.size()); }
            if (keep < static_cast<int>(toks.size())) {
                // Drop from the middle-front: keep the system prompt head (first 160 tokens) and the tail.
                int head = std::min(160, keep / 2);
                int tail = keep - head;
                std::vector<llama_token> cut(toks.begin(), toks.begin() + head);
                cut.insert(cut.end(), toks.end() - tail, toks.end());
                toks.swap(cut);
            }
        }
        if (max_new <= 0) return err("prompt too long");

        llama_memory_clear(llama_get_memory(h->ctx), true);

        const int n_batch = 512;
        for (size_t i = 0; i < toks.size(); i += n_batch) {
            int n = static_cast<int>(std::min(static_cast<size_t>(n_batch), toks.size() - i));
            int rc = llama_decode(h->ctx, llama_batch_get_one(toks.data() + i, n));
            if (rc != 0) return h->cancel.load() ? err("cancelled") : err("prompt decode failed");
        }

        llama_sampler * smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
        if (!smpl) return err("sampler init failed");
        if (temperature <= 0.01f) {
            llama_sampler_chain_add(smpl, llama_sampler_init_greedy());
        } else {
            llama_sampler_chain_add(smpl, llama_sampler_init_top_k(40));
            llama_sampler_chain_add(smpl, llama_sampler_init_top_p(0.9f, 1));
            llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
            llama_sampler_chain_add(smpl, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
        }

        std::string out;
        for (int i = 0; i < max_new; i++) {
            if (h->cancel.load()) break;
            llama_token t = llama_sampler_sample(smpl, h->ctx, -1);
            if (llama_vocab_is_eog(h->vocab, t)) break;
            out += piece(h->vocab, t);
            size_t e = out.find("<|im_end|>");
            if (e != std::string::npos) { out.resize(e); break; }
            if (llama_decode(h->ctx, llama_batch_get_one(&t, 1)) != 0) break;
        }
        llama_sampler_free(smpl);
        return jfrom_utf8(env, out);
    } catch (const std::bad_alloc &) {
        return err("out of memory");
    } catch (...) {
        return err("native generation failed");
    }
}

JNIEXPORT jstring JNICALL Java_com_aerogenin_retroindiamaps_LlamaBridge_nativeSystemInfo(JNIEnv * env, jclass) {
    try { return jfrom_utf8(env, std::string("llama.cpp b7536 arm64-v8a")); } catch (...) { return nullptr; }
}

}  // extern "C"

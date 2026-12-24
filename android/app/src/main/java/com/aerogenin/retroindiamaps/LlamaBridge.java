package com.aerogenin.retroindiamaps;

/**
 * Java side of the llama.cpp JNI bridge (2.0.0-beta, MIT). libllama.so bundles llama.cpp b7536 + ggml
 * statically and is loaded only inside the isolated :llm process (LlmService).
 */
public final class LlamaBridge {
    public static final int N_CTX = 2048;
    public static final int MAX_TOKENS_DEFAULT = 160;

    private static volatile boolean loaded = false;
    private static volatile String loadError = null;

    private LlamaBridge() {}

    public static synchronized boolean ensureLoaded() {
        if (loaded) return true;
        try {
            System.loadLibrary("llama");
            loaded = true;
            loadError = null;
        } catch (Throwable t) {
            loaded = false;
            loadError = t.getClass().getSimpleName() + (t.getMessage() != null ? ": " + t.getMessage() : "");
        }
        return loaded;
    }

    public static boolean isLoaded() { return loaded; }
    public static String getLoadError() { return loadError; }

    public static int defaultThreads() {
        try { return Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors())); } catch (Throwable t) { return 2; }
    }

    public static native long nativeLoadModel(String modelPath, int nCtx, int nThreads);
    public static native void nativeFreeModel(long handle);
    public static native String nativeGenerate(long handle, String prompt, int maxTokens, float temperature);
    public static native void nativeCancel(long handle);
    public static native String nativeSystemInfo();

    /** ChatML prompt for Qwen2.5-Instruct. */
    public static String chatMl(String system, String user) {
        return "<|im_start|>system\n" + (system == null ? "" : system) + "<|im_end|>\n"
                + "<|im_start|>user\n" + (user == null ? "" : user) + "<|im_end|>\n"
                + "<|im_start|>assistant\n";
    }
}

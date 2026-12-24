fn main() {
    // Only the app's own commands exist, each with its own permission (see capabilities/main.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["download", "stat", "remove", "file_url", "tiles", "save_export", "show_exports", "open_map_link", "lookup", "llm_local", "model_list", "model_download", "model_cancel", "model_delete", "model_verify", "llm_status", "llm_start", "llm_stop", "llm_chat", "ocr_status", "ocr_cancel", "ocr_scan_sheet", "ocr_scan_area", "ocr_search", "ocr_export_bundle", "ocr_import_bundle"]),
    ))
    .expect("failed to run tauri-build");
}

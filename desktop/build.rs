fn main() {
    // Only the app's own commands exist, each with its own permission (see capabilities/main.json).
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new()
                .commands(&["download", "stat", "remove", "file_url", "tiles"]),
        ),
    )
    .expect("failed to run tauri-build");
}

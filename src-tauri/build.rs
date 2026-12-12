fn main() {
    // Tauri embeds Info.plist into the binary only in dev builds. Without it a
    // bare macOS binary has no NSCameraUsageDescription and the webview hides
    // navigator.mediaDevices. Embed it ourselves for non-dev builds so the
    // release binary works on its own, outside a .app bundle.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "macos" && !tauri_build::is_dev() {
        let plist = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("Info.plist");
        println!("cargo:rerun-if-changed={}", plist.display());
        println!(
            "cargo:rustc-link-arg-bins=-Wl,-sectcreate,__TEXT,__info_plist,{}",
            plist.display()
        );
    }
    tauri_build::build()
}

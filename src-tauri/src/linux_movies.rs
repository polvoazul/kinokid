use std::{env, io, path::Path};

use tempfile::{NamedTempFile, TempDir};
use tauri::utils::{config::BundleType, platform::bundle_type};

const PLUGIN: &str = "libgstkinokidmovie.so";
const MANIFEST: &str = "movies.json";

pub struct MovieManifest(TempDir);

impl MovieManifest {
    /// Set the environment before Tauri starts GTK and spawns any web processes.
    pub fn configure() -> io::Result<Self> {
        let directory = tempfile::Builder::new().prefix("kinokid-movies-").tempdir()?;
        env::set_var("KINOKID_MOVIE_ALLOWLIST", directory.path().join(MANIFEST));

        let mut protocols = env::var("WEBKIT_GST_ALLOWED_URI_PROTOCOLS").unwrap_or_default();
        if !protocols.split(',').any(|p| p.trim().eq_ignore_ascii_case("movie")) {
            if !protocols.trim().is_empty() {
                protocols.push(',');
            }
            protocols.push_str("movie");
            env::set_var("WEBKIT_GST_ALLOWED_URI_PROTOCOLS", protocols);
        }

        let exe = env::current_exe()?;
        let bin = exe.parent().expect("executable has a parent directory");
        let mut candidates = vec![bin.join("gstreamer-1.0")];
        if matches!(bundle_type(), Some(BundleType::Deb | BundleType::Rpm | BundleType::AppImage)) {
            candidates.insert(0, bin.join("../lib/Kinokid/gstreamer-1.0"));
        }
        if cfg!(debug_assertions) {
            candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../gst-movie/target/release"));
        }
        if let Some(directory) = candidates.into_iter().find(|p| p.join(PLUGIN).is_file()) {
            let existing = env::var_os("GST_PLUGIN_PATH").unwrap_or_default();
            let paths = std::iter::once(directory)
                .chain(env::split_paths(&existing).filter(|p| !p.as_os_str().is_empty()));
            env::set_var("GST_PLUGIN_PATH", env::join_paths(paths).map_err(io::Error::other)?);
        }

        Ok(Self(directory))
    }

    pub fn replace<'a>(&self, files: impl Iterator<Item = &'a String>) -> Result<(), String> {
        let mut file = NamedTempFile::new_in(self.0.path()).map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut file, &files.collect::<Vec<_>>()).map_err(|e| e.to_string())?;
        file.persist(self.0.path().join(MANIFEST)).map_err(|e| e.to_string())?;
        Ok(())
    }
}

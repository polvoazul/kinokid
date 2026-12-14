//! First run at the default config path: write a demo config and download three
//! public-domain cartoons next to it, so a fresh install has something to play.
//!
//! The download is retried on every load (Ctrl+R) while the config is still the untouched
//! demo, so an offline first run fixes itself later; once the config is edited it's left alone.

use std::{fs, io, path::Path, time::Duration};

pub const DEMO_CONFIG: &str = include_str!("../../config.demo.toml");

/// The clips live in this repo's samples/ folder (480p HEVC re-encodes, see samples/README.md),
/// so the download depends only on GitHub. Each build fetches from its own release tag, so
/// later changes to samples/ on main can't break it; main is the fallback for untagged builds.
const REPO: &str = "https://raw.githubusercontent.com/polvoazul/kinokid/";
const TAG: &str = concat!("v", env!("CARGO_PKG_VERSION"));

/// Where to try fetching `file` from, in order.
fn urls(file: &str) -> [String; 2] {
    [format!("{REPO}{TAG}/{file}"), format!("{REPO}main/{file}")]
}

/// Repo paths, and also where they go relative to the config, as DEMO_CONFIG names them.
pub const SAMPLES: &[&str] = &[
    "samples/steamboat-willie-1928.mp4",
    "samples/felix-goes-a-hunting-1923.mp4",
    "samples/popeye-floor-flusher-1954.mp4",
];

/// Refuse anything bigger than this per sample.
const MAX_BYTES: u64 = 20 * 1024 * 1024;

/// Writes the demo config if `config` doesn't exist, then fetches missing samples while it's
/// still the demo. Problems become warnings: the app still starts, offline or not.
pub fn prepare(config: &Path, warnings: &mut Vec<String>) {
    prepare_with(config, warnings, download)
}

fn prepare_with(config: &Path, warnings: &mut Vec<String>, fetch: impl Fn(&str, &Path) -> Result<(), String>) {
    let Some(dir) = config.parent() else { return };
    if !config.exists() {
        if let Err(e) = fs::create_dir_all(dir).and_then(|_| fs::write(config, DEMO_CONFIG)) {
            warnings.push(format!("can't write the demo config {}: {e}", config.display()));
            return;
        }
        warnings.push(format!(
            "Created a demo config at {} with three sample cartoons. Edit it to add your movies, then press Ctrl+R.",
            config.display()
        ));
    }
    if fs::read_to_string(config).ok().as_deref() != Some(DEMO_CONFIG) {
        return;
    }
    for file in SAMPLES {
        let dest = dir.join(file);
        if dest.is_file() {
            continue;
        }
        let mut err = String::new();
        for url in urls(file) {
            println!("[kinokid] downloading sample {url}");
            match fetch(&url, &dest) {
                Ok(()) => {
                    err.clear();
                    break;
                }
                Err(e) => err = e,
            }
        }
        if !err.is_empty() {
            warnings.push(format!("couldn't download the sample {file}: {err} (Ctrl+R retries)"));
        }
    }
}

/// Downloads to `<dest>.part`, then renames, so an interrupted download is never played.
fn download(url: &str, dest: &Path) -> Result<(), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(60)))
        .user_agent(concat!("Kinokid/", env!("CARGO_PKG_VERSION"), " (first-run sample download)"))
        .build()
        .into();
    let mut resp = agent.get(url).call().map_err(|e| e.to_string())?;
    if let Some(d) = dest.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let part = dest.with_extension("part");
    let result = (|| {
        let mut out = fs::File::create(&part)?;
        let mut body = resp.body_mut().with_config().limit(MAX_BYTES).reader();
        io::copy(&mut body, &mut out)?;
        out.sync_all()?;
        fs::rename(&part, dest)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("kinokid-samples-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn first_run_writes_demo_and_fetches_every_sample() {
        let dir = tmp("first");
        let cfg = dir.join("config.toml");
        let fetched = RefCell::new(Vec::new());
        let mut warnings = Vec::new();
        prepare_with(&cfg, &mut warnings, |url, dest| {
            fetched.borrow_mut().push(url.to_string());
            fs::create_dir_all(dest.parent().unwrap()).unwrap();
            fs::write(dest, b"x").map_err(|e| e.to_string())
        });
        assert_eq!(fs::read_to_string(&cfg).unwrap(), DEMO_CONFIG);
        // one fetch per sample, from this version's tag
        assert_eq!(fetched.borrow().len(), SAMPLES.len());
        let tag = format!("/kinokid/v{}/samples/", env!("CARGO_PKG_VERSION"));
        assert!(fetched.borrow().iter().all(|u| u.contains(&tag)), "{:?}", fetched.borrow());
        assert_eq!(warnings.len(), 1, "{warnings:?}"); // just "created"

        // the demo config resolves every sample, with no warnings
        let loaded = crate::config::load(&cfg, &dir).unwrap();
        assert_eq!(loaded.movies.len(), SAMPLES.len());
        assert!(loaded.warnings.is_empty(), "{:?}", loaded.warnings);

        // second run: everything is there, nothing to fetch
        fetched.borrow_mut().clear();
        prepare_with(&cfg, &mut Vec::new(), |u, _| {
            fetched.borrow_mut().push(u.into());
            Ok(())
        });
        assert!(fetched.borrow().is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn failed_download_warns_and_retries_only_while_untouched() {
        let dir = tmp("retry");
        let cfg = dir.join("config.toml");
        let mut warnings = Vec::new();
        prepare_with(&cfg, &mut warnings, |_, _| Err("offline".into()));
        assert_eq!(warnings.len(), 1 + SAMPLES.len());

        let calls = RefCell::new(0);
        prepare_with(&cfg, &mut Vec::new(), |_, _| {
            *calls.borrow_mut() += 1;
            Err("offline".into())
        });
        assert_eq!(*calls.borrow(), 2 * SAMPLES.len(), "still the demo: retries, tag then main");

        fs::write(&cfg, format!("{DEMO_CONFIG}\n# edited\n")).unwrap();
        *calls.borrow_mut() = 0;
        prepare_with(&cfg, &mut Vec::new(), |_, _| {
            *calls.borrow_mut() += 1;
            Ok(())
        });
        assert_eq!(*calls.borrow(), 0, "edited config: left alone");
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Hits the network, and needs this version tagged and pushed: `cargo test -- --ignored samples_download`.
    #[test]
    fn tag_first_then_main() {
        let [tag, main] = urls("samples/x.mp4");
        assert_eq!(tag, format!("https://raw.githubusercontent.com/polvoazul/kinokid/v{}/samples/x.mp4", env!("CARGO_PKG_VERSION")));
        assert_eq!(main, "https://raw.githubusercontent.com/polvoazul/kinokid/main/samples/x.mp4");
    }

    #[test]
    #[ignore]
    fn samples_download() {
        let dir = tmp("net");
        for file in SAMPLES {
            let dest = dir.join(file);
            download(&urls(file)[0], &dest).unwrap(); // the tag: run after the release is tagged
            // byte-identical to the repo copy
            let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(file);
            assert!(fs::read(&dest).unwrap() == fs::read(repo).unwrap(), "{file} differs");
        }
        fs::remove_dir_all(&dir).unwrap();
    }
}

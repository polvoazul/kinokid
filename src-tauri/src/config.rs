//! Config file loading: card id -> movie (one file, several files, or folders).
//!
//! Config path: first CLI arg (`movie-cards path/to/config.toml`), else
//! `~/MovieCards/config.toml` (created from the example if missing).

use serde::{Deserialize, Serialize};
use std::{
    cmp::Ordering,
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

pub const EXAMPLE_CONFIG: &str = include_str!("../../config.example.toml");
const VIDEO_EXT: &[&str] = &["mp4", "m4v", "mov", "webm", "mkv", "ogv"];

// Unknown keys are errors, so a typo in the config is reported instead of ignored.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    movies_dir: Option<String>,
    #[serde(default)]
    settings: Settings,
    #[serde(default)]
    movies: BTreeMap<String, RawMovie>,
}

/// snake_case in the TOML file, camelCase towards the JS frontend.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all(deserialize = "snake_case", serialize = "camelCase"), default, deny_unknown_fields)]
pub struct Settings {
    /// js-aruco2 dictionary name. ARUCO_4X4_1000 == OpenCV DICT_4X4_50/100/250/1000 ids.
    pub dictionary: String,
    /// How many full turns of the card launch the movie.
    pub spin_turns: f64,
    pub fullscreen: bool,
    /// Remember playback position / playlist index per movie.
    pub resume: bool,
    #[serde(deserialize_with = "de_duration")]
    pub seek_seconds: f64,
    /// 0 = stay on "The End" until a key is pressed.
    #[serde(deserialize_with = "de_duration_u32")]
    pub end_screen_seconds: u32,
    /// Typed (silently) on "The End" to go back to the card screen before the timeout.
    pub end_screen_password: String,
    pub countdown: bool,
    pub mirror_camera: bool,
    /// Binarise camera frames before detection (public/sanitize.js). Helps hand-drawn
    /// cards; printed cards read fine either way.
    pub clean_up_frames: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            dictionary: "ARUCO_4X4_1000".into(),
            spin_turns: 1.0,
            fullscreen: true,
            resume: true,
            seek_seconds: 10.0,
            end_screen_seconds: 20,
            end_screen_password: "pass".into(),
            countdown: true,
            mirror_camera: true,
            clean_up_frames: false,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawMovie {
    title: String,
    poster: Option<String>,
    /// Shorthand for a single file.
    file: Option<String>,
    #[serde(default)]
    files: Vec<String>,
    #[serde(default)]
    shuffle: bool,
    emoji: Option<String>,
    color: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Movie {
    pub id: u32,
    pub title: String,
    pub poster: Option<String>,
    pub files: Vec<String>,
    pub shuffle: bool,
    pub emoji: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedConfig {
    /// Set from MOVIE_CARDS_SIM=<card id>: fake a card spin at startup (demo/testing).
    pub debug_sim: Option<u32>,
    pub config_path: String,
    pub movies_dir: String,
    pub settings: Settings,
    pub movies: Vec<Movie>,
    pub warnings: Vec<String>,
}

/// Where the config lives: the first non-flag CLI arg, else `~/MovieCards/config.toml`.
pub fn config_path(home: &Path, args: &[String]) -> PathBuf {
    match args.iter().find(|a| !a.starts_with('-') && !a.trim().is_empty()) {
        Some(p) => expand(p, home, &std::env::current_dir().unwrap_or_default()),
        None => home.join("MovieCards").join("config.toml"),
    }
}

/// `~/x` -> home/x, absolute stays, relative is joined onto `base`.
pub fn expand(p: &str, home: &Path, base: &Path) -> PathBuf {
    let p = p.trim();
    if p == "~" {
        return home.to_path_buf();
    }
    if let Some(rest) = p.strip_prefix("~/") {
        return home.join(rest);
    }
    let pb = PathBuf::from(p);
    if pb.is_absolute() {
        pb
    } else {
        base.join(pb)
    }
}

/// Loads (creating an example if needed) and resolves every path to an absolute one.
pub fn load(path: &Path, home: &Path) -> Result<LoadedConfig, String> {
    let mut warnings = Vec::new();
    if !path.exists() {
        let dir = path.parent().ok_or("bad config path")?;
        fs::create_dir_all(dir).map_err(|e| format!("can't create {}: {e}", dir.display()))?;
        fs::write(path, EXAMPLE_CONFIG)
            .map_err(|e| format!("can't write {}: {e}", path.display()))?;
        warnings.push(format!(
            "Created an example config at {}. Edit it to add your movies, then press Ctrl+R.",
            path.display()
        ));
    }
    let text =
        fs::read_to_string(path).map_err(|e| format!("can't read {}: {e}", path.display()))?;
    let raw: RawConfig =
        toml::from_str(&text).map_err(|e| format!("{} is not valid: {e}", path.display()))?;

    let config_dir = path.parent().unwrap_or(Path::new(".")).to_path_buf();
    let movies_dir = match raw.movies_dir.as_deref() {
        Some(d) => normalize(&expand(d, home, &config_dir)),
        None => config_dir.clone(),
    };
    if !movies_dir.is_dir() {
        warnings.push(format!("movies_dir {} does not exist", movies_dir.display()));
    }

    let mut movies = Vec::new();
    for (key, m) in raw.movies {
        let Ok(id) = key.trim().parse::<u32>() else {
            warnings.push(format!("\"{key}\": card ids must be numbers"));
            continue;
        };
        let mut files = Vec::new();
        let entries = m.file.iter().chain(m.files.iter());
        for entry in entries {
            let p = normalize(&expand(entry, home, &movies_dir));
            if p.is_dir() {
                let mut found = list_videos(&p);
                if found.is_empty() {
                    warnings.push(format!("#{id} {}: no videos in {}", m.title, p.display()));
                }
                files.append(&mut found);
            } else if p.is_file() {
                files.push(p);
            } else {
                warnings.push(format!("#{id} {}: not found: {}", m.title, p.display()));
            }
        }
        if files.is_empty() {
            warnings.push(format!("#{id} {}: nothing to play", m.title));
        }
        let poster = m.poster.as_deref().and_then(|p| {
            let pp = normalize(&expand(p, home, &movies_dir));
            if pp.is_file() {
                Some(pp.to_string_lossy().into_owned())
            } else {
                warnings.push(format!("#{id} {}: poster not found: {}", m.title, pp.display()));
                None
            }
        });
        movies.push(Movie {
            id,
            title: m.title,
            poster,
            files: files.iter().map(|f| f.to_string_lossy().into_owned()).collect(),
            shuffle: m.shuffle,
            emoji: m.emoji,
            color: m.color,
        });
    }
    movies.sort_by_key(|m| m.id);

    Ok(LoadedConfig {
        debug_sim: None,
        config_path: path.to_string_lossy().into_owned(),
        movies_dir: movies_dir.to_string_lossy().into_owned(),
        settings: raw.settings,
        movies,
        warnings,
    })
}

/// Drop `.` components so `movies_dir = "."` gives clean paths (no canonicalize: keeps symlinks).
fn normalize(p: &Path) -> PathBuf {
    p.components()
        .filter(|c| !matches!(c, std::path::Component::CurDir))
        .collect()
}

fn list_videos(dir: &Path) -> Vec<PathBuf> {
    let Ok(rd) = fs::read_dir(dir) else { return vec![] };
    let mut v: Vec<PathBuf> = rd
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.is_file()
                && !p
                    .file_name()
                    .map(|n| n.to_string_lossy().starts_with('.'))
                    .unwrap_or(true)
                && p.extension()
                    .map(|e| VIDEO_EXT.contains(&e.to_string_lossy().to_lowercase().as_str()))
                    .unwrap_or(false)
        })
        .collect();
    v.sort_by(|a, b| natural_cmp(&a.to_string_lossy(), &b.to_string_lossy()));
    v
}

/// "Episode 2" < "Episode 10".
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    fn chunks(s: &str) -> Vec<(bool, String)> {
        let mut out: Vec<(bool, String)> = Vec::new();
        for c in s.chars() {
            let d = c.is_ascii_digit();
            match out.last_mut() {
                Some((ld, buf)) if *ld == d => buf.push(c),
                _ => out.push((d, c.to_string())),
            }
        }
        out
    }
    let (ca, cb) = (chunks(a), chunks(b));
    for (x, y) in ca.iter().zip(cb.iter()) {
        let ord = match (x, y) {
            ((true, xs), (true, ys)) => {
                let (xt, yt) = (xs.trim_start_matches('0'), ys.trim_start_matches('0'));
                xt.len().cmp(&yt.len()).then_with(|| xt.cmp(yt))
            }
            ((_, xs), (_, ys)) => xs.to_lowercase().cmp(&ys.to_lowercase()),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    ca.len().cmp(&cb.len())
}

/// A duration in seconds: a plain number, or a string with an `s`/`m`/`h` suffix
/// ("90", 90, "90s", "5m", "1.5h").
pub fn parse_duration(s: &str) -> Result<f64, String> {
    let s = s.trim();
    let (num, mult) = match s.char_indices().last() {
        Some((i, 's')) => (&s[..i], 1.0),
        Some((i, 'm')) => (&s[..i], 60.0),
        Some((i, 'h')) => (&s[..i], 3600.0),
        _ => (s, 1.0),
    };
    match num.trim().parse::<f64>() {
        Ok(v) if v.is_finite() && v >= 0.0 => Ok(v * mult),
        _ => Err(format!("invalid duration {s:?}: use seconds (90) or a number with s/m/h (\"90s\", \"5m\", \"1h\")")),
    }
}

fn de_duration<'de, D: serde::Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Raw {
        Num(f64),
        Str(String),
    }
    match Raw::deserialize(d)? {
        Raw::Num(v) if v >= 0.0 => Ok(v),
        Raw::Num(v) => Err(serde::de::Error::custom(format!("invalid duration {v}: must be >= 0"))),
        Raw::Str(s) => parse_duration(&s).map_err(serde::de::Error::custom),
    }
}

fn de_duration_u32<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    de_duration(d).map(|v| v.round() as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn natural_sort() {
        let mut v = vec!["ep10.mp4", "ep2.mp4", "Ep1.mp4", "ep02b.mp4"];
        v.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(v, vec!["Ep1.mp4", "ep2.mp4", "ep02b.mp4", "ep10.mp4"]);
    }

    #[test]
    fn expands_paths() {
        let home = Path::new("/home/kid");
        let base = Path::new("/movies");
        assert_eq!(expand("~/a.mp4", home, base), PathBuf::from("/home/kid/a.mp4"));
        assert_eq!(expand("/x/a.mp4", home, base), PathBuf::from("/x/a.mp4"));
        assert_eq!(expand("sub/a.mp4", home, base), PathBuf::from("/movies/sub/a.mp4"));
    }

    #[test]
    fn config_path_precedence() {
        let home = Path::new("/h");
        let args = vec!["-psn_0_123".to_string(), "/c/x.toml".into()];
        assert_eq!(config_path(home, &args), PathBuf::from("/c/x.toml"));
        assert_eq!(config_path(home, &["~/m.toml".into()]), PathBuf::from("/h/m.toml"));
        assert_eq!(config_path(home, &[]), PathBuf::from("/h/MovieCards/config.toml"));
    }

    #[test]
    fn loads_and_resolves() {
        let dir = std::env::temp_dir().join(format!("movie-cards-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("show")).unwrap();
        fs::write(dir.join("a.mp4"), b"").unwrap();
        fs::write(dir.join("show/ep10.mp4"), b"").unwrap();
        fs::write(dir.join("show/ep2.mp4"), b"").unwrap();
        fs::write(dir.join("show/notes.txt"), b"").unwrap();
        fs::write(
            dir.join("config.toml"),
            r#"
[settings]
end_screen_seconds = 0

[movies.1]
title = "A"
file = "a.mp4"

[movies.2]
title = "Show"
files = ["show/"]

[movies.x]
title = "bad"

[movies.3]
title = "Gone"
files = ["nope.mp4"]
"#,
        )
        .unwrap();
        let c = load(&dir.join("config.toml"), Path::new("/h")).unwrap();
        assert_eq!(c.movies.len(), 3);
        assert_eq!(c.movies[0].files, vec![dir.join("a.mp4").to_string_lossy()]);
        let show: Vec<_> = c.movies[1].files.iter().map(|f| f.rsplit('/').next().unwrap()).collect();
        assert_eq!(show, vec!["ep2.mp4", "ep10.mp4"]);
        assert!(c.movies[2].files.is_empty());
        assert_eq!(c.warnings.len(), 3, "{:?}", c.warnings); // bad id, not found, nothing to play
        assert_eq!(c.settings.dictionary, "ARUCO_4X4_1000");
        assert_eq!(c.settings.end_screen_seconds, 0);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn example_config_parses() {
        let raw: RawConfig = toml::from_str(EXAMPLE_CONFIG).unwrap();
        assert_eq!(raw.movies.len(), 2);
        assert_eq!(raw.settings.end_screen_seconds, 20);
    }

    #[test]
    fn typos_are_errors() {
        assert!(toml::from_str::<RawConfig>("[settings]\nendscreen_seconds = 5").is_err());
        assert!(toml::from_str::<RawConfig>("[movies.1]\ntitle = \"A\"\nfiel = \"a.mp4\"").is_err());
    }

    #[test]
    fn settings_reach_js_as_camel_case() {
        let v = serde_json::to_value(Settings::default()).unwrap();
        assert!(v.get("endScreenSeconds").is_some() && v.get("mirrorCamera").is_some());
    }

    #[test]
    fn durations_accept_units() {
        assert_eq!(parse_duration("90").unwrap(), 90.0);
        assert_eq!(parse_duration("90s").unwrap(), 90.0);
        assert_eq!(parse_duration("5m").unwrap(), 300.0);
        assert_eq!(parse_duration("1.5h").unwrap(), 5400.0);
        assert!(parse_duration("5x").is_err() && parse_duration("m").is_err() && parse_duration("-1").is_err());
        let st = |t: &str| toml::from_str::<RawConfig>(&format!("[settings]\n{t}")).map(|r| r.settings);
        let s = st("end_screen_seconds = \"5m\"\nseek_seconds = \"30s\"").unwrap();
        assert_eq!((s.end_screen_seconds, s.seek_seconds), (300, 30.0));
        assert_eq!(st("end_screen_seconds = 45").unwrap().end_screen_seconds, 45);
        assert!(st("end_screen_seconds = \"5 minutes\"").is_err());
    }
}

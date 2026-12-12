//! `movie://` — serves the configured video files to the webview's <video>, in byte ranges.
//!
//! In-process (no port): the webview calls this handler for each request. It does what
//! Tauri's `asset://` does for videos, plus one fix: HEVC tracks tagged `hev1` are served as
//! `hvc1` (4 bytes in the header), because Apple's players refuse `hev1`. Files on disk are
//! never modified. Only files named by the loaded config are served.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::http::{header, Request, Response, StatusCode};

/// Longest single response for an open-ended range (`bytes=N-`): the player asks again for more.
const CHUNK: u64 = 4 * 1024 * 1024;

#[derive(Default)]
pub struct Library {
    allowed: Mutex<HashSet<PathBuf>>,
    /// per file: where its `hev1` tags are (empty = nothing to patch)
    tags: Mutex<HashMap<PathBuf, Vec<u64>>>,
}

impl Library {
    /// Replaces the set of servable files (called on every config load).
    pub fn allow(&self, files: impl IntoIterator<Item = PathBuf>) {
        *self.allowed.lock().unwrap() = files.into_iter().collect();
        self.tags.lock().unwrap().clear();
    }

    fn tags_for(&self, path: &Path) -> Vec<u64> {
        if let Some(t) = self.tags.lock().unwrap().get(path) {
            return t.clone();
        }
        let t = crate::media::hev1_tag_offsets(path).unwrap_or_default();
        if !t.is_empty() {
            println!("[movie-cards] {} is tagged hev1: serving it as hvc1", path.display());
        }
        self.tags.lock().unwrap().insert(path.to_path_buf(), t.clone());
        t
    }

    pub fn handle(&self, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        let path = PathBuf::from(percent_decode(req.uri().path().strip_prefix('/').unwrap_or("")));
        if !self.allowed.lock().unwrap().contains(&path) {
            println!("[movie-cards] movie:// refused (not in the config): {}", path.display());
            return status(StatusCode::FORBIDDEN);
        }
        let range = req.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_owned);
        match serve(&path, range.as_deref(), &self.tags_for(&path)) {
            Ok(r) => r,
            Err(e) => {
                println!("[movie-cards] movie:// {}: {e}", path.display());
                status(StatusCode::INTERNAL_SERVER_ERROR)
            }
        }
    }
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(code).header("Access-Control-Allow-Origin", "*").body(vec![]).unwrap()
}

/// Reads the requested range of `path`, patching `hev1` tags inside it.
pub fn serve(path: &Path, range: Option<&str>, tags: &[u64]) -> Result<Response<Vec<u8>>, String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let Some((start, end)) = parse_range(range, len) else {
        return Ok(Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{len}"))
            .body(vec![])
            .unwrap());
    };
    let mut buf = vec![0u8; (end + 1 - start) as usize];
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    f.read_exact(&mut buf).map_err(|e| e.to_string())?;
    crate::media::patch_tags(&mut buf, start, tags);
    Ok(Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, mime(path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"))
        .header(header::CONTENT_LENGTH, buf.len().to_string())
        .header("Access-Control-Allow-Origin", "*")
        .body(buf)
        .unwrap())
}

/// `bytes=a-b`, `bytes=a-`, `bytes=-n` (suffix) or no header → inclusive (start, end), capped at CHUNK.
/// None when it can't be satisfied.
pub fn parse_range(h: Option<&str>, len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    let spec = match h {
        None => "0-",
        Some(h) => h.trim().strip_prefix("bytes=")?.split(',').next()?.trim(),
    };
    let (a, b) = spec.split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() { start.saturating_add(CHUNK - 1) } else { b.parse().ok()? };
        (start, end.min(len - 1).min(start.saturating_add(CHUNK - 1)))
    };
    (start <= end && start < len).then_some((start, end))
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(str::to_lowercase).as_deref() {
        Some("mov") => "video/quicktime",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        Some("ogv") => "video/ogg",
        _ => "video/mp4",
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range(Some("bytes=0-1"), 100), Some((0, 1)));
        assert_eq!(parse_range(Some("bytes=10-"), 100), Some((10, 99)));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Some((90, 99)));
        assert_eq!(parse_range(Some("bytes=50-500"), 100), Some((50, 99)));
        assert_eq!(parse_range(None, 100), Some((0, 99)));
        assert_eq!(parse_range(Some("bytes=100-"), 100), None);
        assert_eq!(parse_range(Some("nonsense"), 100), None);
        // open-ended requests on a big file come back in chunks
        assert_eq!(parse_range(Some("bytes=0-"), 1 << 32), Some((0, CHUNK - 1)));
    }

    #[test]
    fn decodes_paths() {
        assert_eq!(
            percent_decode("home/kid/Movies/The%20Rainbow%20Test%20%5B1080p%5D.mp4"),
            "home/kid/Movies/The Rainbow Test [1080p].mp4"
        );
        assert_eq!(percent_decode("caf%C3%A9%2"), "café%2");
    }

    #[test]
    fn serves_ranges_with_the_tag_patched() {
        let p = std::env::temp_dir().join(format!("mc-stream-{}.mp4", std::process::id()));
        let mut bytes = vec![0u8; 64];
        bytes[20..24].copy_from_slice(b"hev1");
        std::fs::write(&p, &bytes).unwrap();
        let r = serve(&p, Some("bytes=18-25"), &[20]).unwrap();
        assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(r.headers()[header::CONTENT_RANGE], "bytes 18-25/64");
        assert_eq!(&r.body()[2..6], b"hvc1");
        assert_eq!(std::fs::read(&p).unwrap()[20..24], *b"hev1", "file on disk untouched");
        let r = serve(&p, Some("bytes=70-"), &[20]).unwrap();
        assert_eq!(r.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    }
}

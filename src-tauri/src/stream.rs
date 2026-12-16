//! Serves the configured video files to the webview's <video>, over HTTP on this machine only.
//!
//! HTTP because every player behind a webview speaks it natively. On Linux a custom scheme
//! can't work: GStreamer opens the URL itself and never asks Tauri. Bytes are fixed on the
//! way out where a player is picky (`media::fixes`); files on disk are never modified.
//!
//! Any local process can reach the port, so the URL carries a random token, and only files
//! named by the loaded config are served.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::{BuildHasher, RandomState};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use crate::media::{apply, fixes, Patch};

const CHUNK: usize = 256 * 1024;
const MAX_HEAD: u64 = 32 * 1024;

pub struct Library {
    base: String,
    shared: Arc<Shared>,
}

struct Shared {
    /// Request paths start with this: "/<token>/"
    prefix: String,
    allowed: Mutex<HashSet<PathBuf>>,
    /// per file: what to change while serving it (empty = nothing)
    fixes: Mutex<HashMap<PathBuf, Arc<Vec<Patch>>>>,
}

impl Library {
    /// Starts serving on a free loopback port.
    pub fn start() -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        // std seeds RandomState from the OS; two make a 128-bit token
        let token = format!("{:016x}{:016x}", RandomState::new().hash_one(0), RandomState::new().hash_one(1));
        let base = format!("http://{}/{token}/", listener.local_addr()?);
        let shared = Arc::new(Shared {
            prefix: format!("/{token}/"),
            allowed: Mutex::default(),
            fixes: Mutex::default(),
        });
        let s = shared.clone();
        std::thread::spawn(move || {
            for conn in listener.incoming().flatten() {
                let s = s.clone();
                // one thread per request: a player has a couple open at most
                std::thread::spawn(move || {
                    let _ = s.handle(&conn); // an error here is the player hanging up (it seeked or stopped)
                });
            }
        });
        Ok(Self { base, shared })
    }

    /// A file's URL is this + its percent-encoded absolute path.
    pub fn base(&self) -> &str {
        &self.base
    }

    /// Replaces the set of servable files (called on every config load).
    pub fn allow(&self, files: impl IntoIterator<Item = PathBuf>) {
        *self.shared.allowed.lock().unwrap() = files.into_iter().collect();
        self.shared.fixes.lock().unwrap().clear();
    }
}

impl Shared {
    fn handle(&self, conn: &TcpStream) -> io::Result<()> {
        let Some(req) = Request::read(conn)? else { return status(conn, "400 Bad Request", "") };
        let Some(path) = req.target.strip_prefix(&self.prefix).map(|p| PathBuf::from(percent_decode(p))) else {
            return status(conn, "404 Not Found", "");
        };
        if !self.allowed.lock().unwrap().contains(&path) {
            println!("[kinokid] video refused (not in the config): {}", path.display());
            return status(conn, "403 Forbidden", "");
        }
        if req.method != "GET" && req.method != "HEAD" {
            return status(conn, "405 Method Not Allowed", "");
        }
        match File::open(&path).and_then(|f| f.metadata().map(|m| (f, m.len()))) {
            Ok((file, len)) => send(conn, &req, &path, file, len, &self.fixes_for(&path)),
            Err(e) => {
                println!("[kinokid] can't read {}: {e}", path.display());
                status(conn, "404 Not Found", "")
            }
        }
    }

    fn fixes_for(&self, path: &Path) -> Arc<Vec<Patch>> {
        if let Some(f) = self.fixes.lock().unwrap().get(path) {
            return f.clone();
        }
        let found = Arc::new(fixes(path));
        self.fixes.lock().unwrap().insert(path.to_path_buf(), found.clone());
        found
    }
}

struct Request {
    method: String,
    target: String,
    range: Option<String>,
}

impl Request {
    /// None if it isn't an HTTP request.
    fn read(conn: &TcpStream) -> io::Result<Option<Self>> {
        let mut lines = BufReader::new(conn.take(MAX_HEAD)).lines();
        let first = lines.next().transpose()?.unwrap_or_default();
        let mut words = first.split(' ');
        let (Some(method), Some(target), Some(_)) = (words.next(), words.next(), words.next()) else { return Ok(None) };
        let mut range = None;
        for line in lines {
            let line = line?;
            if line.is_empty() {
                return Ok(Some(Self { method: method.into(), target: target.into(), range }));
            }
            if let Some((name, value)) = line.split_once(':') {
                if name.eq_ignore_ascii_case("range") {
                    range = Some(value.trim().to_string());
                }
            }
        }
        Ok(None)
    }
}

fn status(mut conn: &TcpStream, code: &str, headers: &str) -> io::Result<()> {
    write!(conn, "HTTP/1.1 {code}\r\n{headers}Content-Length: 0\r\nConnection: close\r\n\r\n")
}

fn send(mut conn: &TcpStream, req: &Request, path: &Path, mut file: File, len: u64, fixes: &[Patch]) -> io::Result<()> {
    let (code, start, end) = match &req.range {
        None => ("200 OK", 0, len),
        Some(r) => match parse_range(r, len) {
            Some((start, end)) => ("206 Partial Content", start, end),
            None => return status(conn, "416 Range Not Satisfiable", &format!("Content-Range: bytes */{len}\r\n")),
        },
    };
    let mut head = format!(
        "HTTP/1.1 {code}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n",
        mime(path),
        end - start
    );
    if req.range.is_some() {
        head += &format!("Content-Range: bytes {start}-{}/{len}\r\n", end - 1);
    }
    conn.write_all((head + "\r\n").as_bytes())?;
    if req.method == "HEAD" {
        return Ok(());
    }
    file.seek(SeekFrom::Start(start))?;
    let mut buf = vec![0u8; CHUNK];
    let mut pos = start;
    while pos < end {
        let n = file.read(&mut buf[..CHUNK.min((end - pos) as usize)])?;
        if n == 0 {
            break; // the file shrank
        }
        apply(fixes, &mut buf[..n], pos);
        conn.write_all(&buf[..n])?;
        pos += n as u64;
    }
    Ok(())
}

/// `bytes=a-b`, `bytes=a-` or `bytes=-n` (suffix) → [start, end). None when it can't be satisfied.
fn parse_range(h: &str, len: u64) -> Option<(u64, u64)> {
    let (a, b) = h.strip_prefix("bytes=")?.split(',').next()?.trim().split_once('-')?;
    let (start, end) = if a.is_empty() {
        (len.saturating_sub(b.parse().ok()?), len)
    } else {
        let end = if b.is_empty() { len } else { b.parse::<u64>().ok()?.saturating_add(1).min(len) };
        (a.parse().ok()?, end)
    };
    (start < end).then_some((start, end))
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
        let hex = (b[i] == b'%').then(|| b.get(i + 1..i + 3)).flatten();
        match hex.and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()) {
            Some(v) => {
                out.push(v);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-1", 100), Some((0, 2)));
        assert_eq!(parse_range("bytes=10-", 100), Some((10, 100)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 100)));
        assert_eq!(parse_range("bytes=50-500", 100), Some((50, 100)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
        assert_eq!(parse_range("nonsense", 100), None);
    }

    #[test]
    fn decodes_paths() {
        assert_eq!(percent_decode("%2Fkid%2FThe%20Test%20%5B1080p%5D.mp4"), "/kid/The Test [1080p].mp4");
        assert_eq!(percent_decode("caf%C3%A9%2"), "café%2");
        assert_eq!(percent_decode("100%é"), "100%é");
    }

    fn get(lib: &Library, path: &str, headers: &str) -> (String, Vec<u8>) {
        let host = lib.base.strip_prefix("http://").unwrap().split('/').next().unwrap();
        let mut c = TcpStream::connect(host).unwrap();
        write!(c, "GET {path} HTTP/1.1\r\nHost: {host}\r\n{headers}\r\n").unwrap();
        let mut all = vec![];
        c.read_to_end(&mut all).unwrap();
        let at = all.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        (String::from_utf8(all[..at].to_vec()).unwrap(), all[at + 4..].to_vec())
    }

    #[test]
    fn serves_only_configured_files_with_fixes_applied() {
        let clip = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/playback/clips/hevc-hev1.mp4");
        let disk = std::fs::read(&clip).unwrap();
        let tag = disk.windows(4).position(|w| w == b"hev1").unwrap();
        let lib = Library::start().unwrap();
        let url = format!("{}{}", lib.shared.prefix, clip.display().to_string().replace('/', "%2F"));

        assert!(get(&lib, &url, "").0.starts_with("HTTP/1.1 403"), "not in the config yet");
        lib.allow([clip.clone()]);
        assert!(get(&lib, &url.replace(&lib.shared.prefix, "/guess/"), "").0.starts_with("HTTP/1.1 404"));

        let (head, body) = get(&lib, &url, "");
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        assert_eq!(body.len(), disk.len());
        assert_eq!(&body[tag..tag + 4], b"hvc1");
        assert_eq!(body.iter().zip(&disk).filter(|(a, b)| a != b).count(), 2);

        let (head, body) = get(&lib, &url, &format!("Range: bytes={}-{}\r\n", tag + 2, tag + 9));
        assert!(head.starts_with("HTTP/1.1 206"), "{head}");
        assert!(head.contains(&format!("Content-Range: bytes {}-{}/{}", tag + 2, tag + 9, disk.len())), "{head}");
        assert_eq!((body.len(), &body[..2]), (8, &b"c1"[..]));
        assert!(get(&lib, &url, "Range: bytes=99999999-\r\n").0.starts_with("HTTP/1.1 416"));
        assert_eq!(std::fs::read(&clip).unwrap(), disk, "file on disk untouched");
    }
}

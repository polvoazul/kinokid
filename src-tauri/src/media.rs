//! Reads a video's duration straight from its container header, without decoding.
//! MP4 / M4V / MOV only (ISO base media): the `moov/mvhd` box holds timescale + duration.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Duration in seconds of an MP4/M4V/MOV file.
pub fn mp4_duration(path: &Path) -> Result<f64, String> {
    let mut f = File::open(path).map_err(|e| format!("can't open: {e}"))?;
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let moov = find_box(&mut f, 0, len, b"moov")?.ok_or("not an MP4/MOV file (no moov box)")?;
    let mvhd = find_box(&mut f, moov.0, moov.1, b"mvhd")?.ok_or("no mvhd box")?;
    f.seek(SeekFrom::Start(mvhd.0)).map_err(|e| e.to_string())?;
    let mut vf = [0u8; 4];
    f.read_exact(&mut vf).map_err(|e| e.to_string())?;
    let (timescale, duration) = if vf[0] == 1 {
        let mut b = [0u8; 28]; // created(8) modified(8) timescale(4) duration(8)
        f.read_exact(&mut b).map_err(|e| e.to_string())?;
        (u32::from_be_bytes(b[16..20].try_into().unwrap()) as f64, u64::from_be_bytes(b[20..28].try_into().unwrap()) as f64)
    } else {
        let mut b = [0u8; 16]; // created(4) modified(4) timescale(4) duration(4)
        f.read_exact(&mut b).map_err(|e| e.to_string())?;
        (u32::from_be_bytes(b[8..12].try_into().unwrap()) as f64, u32::from_be_bytes(b[12..16].try_into().unwrap()) as f64)
    };
    if timescale <= 0.0 || duration <= 0.0 {
        return Err("no duration in the header".into());
    }
    Ok(duration / timescale)
}

/// Finds a child box of `kind` within [start, end): returns (payload start, payload end).
fn find_box(f: &mut File, start: u64, end: u64, kind: &[u8; 4]) -> Result<Option<(u64, u64)>, String> {
    let mut pos = start;
    while pos + 8 <= end {
        f.seek(SeekFrom::Start(pos)).map_err(|e| e.to_string())?;
        let mut h = [0u8; 8];
        f.read_exact(&mut h).map_err(|e| e.to_string())?;
        let mut size = u32::from_be_bytes(h[0..4].try_into().unwrap()) as u64;
        let mut header = 8;
        if size == 1 {
            let mut big = [0u8; 8];
            f.read_exact(&mut big).map_err(|e| e.to_string())?;
            size = u64::from_be_bytes(big);
            header = 16;
        } else if size == 0 {
            size = end - pos; // box runs to the end
        }
        if size < header || pos + size > end {
            return Err("damaged MP4 header".into());
        }
        if &h[4..8] == kind {
            return Ok(Some((pos + header, pos + size)));
        }
        pos += size;
    }
    Ok(None)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    fn mp4_box(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut v = ((payload.len() + 8) as u32).to_be_bytes().to_vec();
        v.extend_from_slice(kind);
        v.extend_from_slice(payload);
        v
    }

    /// Minimal file: ftyp, a big mdat before moov (moov at the end, like many encoders), mvhd v0.
    pub fn fake_mp4(timescale: u32, duration: u32) -> Vec<u8> {
        let mut mvhd = vec![0u8; 4 + 8];
        mvhd.extend_from_slice(&timescale.to_be_bytes());
        mvhd.extend_from_slice(&duration.to_be_bytes());
        mvhd.extend_from_slice(&[0u8; 80]);
        let mut f = mp4_box(b"ftyp", b"isomiso2");
        f.extend(mp4_box(b"mdat", &vec![7u8; 5000]));
        f.extend(mp4_box(b"moov", &mp4_box(b"mvhd", &mvhd)));
        f
    }

    fn write(name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("mc-media-{}-{name}", std::process::id()));
        std::fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn reads_mvhd_v0_after_mdat() {
        let p = write("a.mp4", &fake_mp4(1000, 90_500));
        assert_eq!(mp4_duration(&p).unwrap(), 90.5);
    }

    #[test]
    fn reads_mvhd_v1() {
        let mut mvhd = vec![1u8, 0, 0, 0];
        mvhd.extend_from_slice(&[0u8; 16]);
        mvhd.extend_from_slice(&600u32.to_be_bytes());
        mvhd.extend_from_slice(&(600u64 * 7200).to_be_bytes());
        let p = write("b.mp4", &mp4_box(b"moov", &mp4_box(b"mvhd", &mvhd)));
        assert_eq!(mp4_duration(&p).unwrap(), 7200.0);
    }

    #[test]
    fn rejects_non_mp4() {
        let p = write("c.mp4", b"definitely not a video file");
        assert!(mp4_duration(&p).is_err());
    }

    #[test]
    fn reads_real_demo_movie_if_present() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo/movie1.mp4");
        if p.exists() {
            let d = mp4_duration(&p).unwrap();
            assert!((d - 60.0).abs() < 0.5, "{d}");
        }
    }

    #[test]
    fn reads_real_mov_episodes_if_present() {
        // QuickTime .mov shares the box layout (moov/mvhd); used for MP3 audio, which macOS won't play from .mp4
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo/tom_and_jerry");
        let Ok(entries) = std::fs::read_dir(&dir) else { return };
        for e in entries.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "mov")) {
            let d = mp4_duration(&e.path()).unwrap();
            assert!(d > 60.0 && d < 1200.0, "{}: {d}", e.path().display());
        }
    }
}

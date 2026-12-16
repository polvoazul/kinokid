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

/// Bytes to overwrite while serving a file, for players that are picky about how it is labelled.
/// Same length in, same length out: nothing else in the file moves.
#[derive(Debug, PartialEq)]
pub struct Patch {
    pub at: u64,
    pub bytes: &'static [u8],
}

/// Everything to fix in `path` on the way to the player. New fixes go here.
pub fn fixes(path: &Path) -> Vec<Patch> {
    // Apple's players refuse HEVC tagged `hev1` but play the same stream tagged `hvc1`;
    // the parameter sets are in the `hvcC` box either way.
    let hev1 = hev1_tag_offsets(path).unwrap_or_default();
    if !hev1.is_empty() {
        println!("[kinokid] {} is tagged hev1: serving it as hvc1", path.display());
    }
    hev1.into_iter().map(|at| Patch { at, bytes: b"hvc1" }).collect()
}

/// Applies the patches that fall inside `buf` (which holds the file from `buf_start`),
/// including one cut off at either edge of the buffer.
pub fn apply(patches: &[Patch], buf: &mut [u8], buf_start: u64) {
    for p in patches {
        for (at, &b) in (p.at..).zip(p.bytes) {
            if let Some(i) = at.checked_sub(buf_start).filter(|&i| i < buf.len() as u64) {
                buf[i as usize] = b;
            }
        }
    }
}

/// File offsets of every `hev1` sample-entry tag (moov/trak/mdia/minf/stbl/stsd). Empty for anything else.
fn hev1_tag_offsets(path: &Path) -> Result<Vec<u64>, String> {
    let mut f = File::open(path).map_err(|e| format!("can't open: {e}"))?;
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let Some(moov) = find_box(&mut f, 0, len, b"moov")? else { return Ok(vec![]) };
    let mut out = vec![];
    for trak in children(&mut f, moov.0, moov.1, b"trak")? {
        let Some(mdia) = find_box(&mut f, trak.0, trak.1, b"mdia")? else { continue };
        let Some(minf) = find_box(&mut f, mdia.0, mdia.1, b"minf")? else { continue };
        let Some(stbl) = find_box(&mut f, minf.0, minf.1, b"stbl")? else { continue };
        let Some(stsd) = find_box(&mut f, stbl.0, stbl.1, b"stsd")? else { continue };
        // stsd payload: version/flags(4) entry_count(4), then sample entries (size, type, ...)
        let mut pos = stsd.0 + 8;
        while pos + 8 <= stsd.1 {
            f.seek(SeekFrom::Start(pos)).map_err(|e| e.to_string())?;
            let mut h = [0u8; 8];
            f.read_exact(&mut h).map_err(|e| e.to_string())?;
            let size = u32::from_be_bytes(h[0..4].try_into().unwrap()) as u64;
            if &h[4..8] == b"hev1" {
                out.push(pos + 4);
            }
            if size < 8 {
                break;
            }
            pos += size;
        }
    }
    Ok(out)
}

/// All child boxes of `kind` within [start, end).
fn children(f: &mut File, start: u64, end: u64, kind: &[u8; 4]) -> Result<Vec<(u64, u64)>, String> {
    let mut out = vec![];
    let mut pos = start;
    while let Some(b) = find_box(f, pos, end, kind)? {
        out.push(b);
        pos = b.1;
    }
    Ok(out)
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
        if size < header || size > end - pos {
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
        let p = std::env::temp_dir().join(format!("kinokid-media-{}-{name}", std::process::id()));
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

    /// moov with a sound trak (mp4a) and a video trak tagged `tag`.
    fn fake_av(tag: &[u8; 4]) -> Vec<u8> {
        let trak = |entry: &[u8; 4]| {
            let mut stsd = vec![0u8, 0, 0, 0, 0, 0, 0, 1];
            stsd.extend(mp4_box(entry, &[0u8; 30]));
            mp4_box(b"trak", &mp4_box(b"mdia", &mp4_box(b"minf", &mp4_box(b"stbl", &mp4_box(b"stsd", &stsd)))))
        };
        let mut moov = mp4_box(b"mvhd", &[0u8; 100]);
        moov.extend(trak(b"mp4a"));
        moov.extend(trak(tag));
        let mut f = mp4_box(b"ftyp", b"isomiso2");
        f.extend(mp4_box(b"moov", &moov));
        f.extend(mp4_box(b"mdat", &vec![7u8; 3000]));
        f
    }

    #[test]
    fn finds_hev1_tags_and_patches_them_across_chunk_edges() {
        let bytes = fake_av(b"hev1");
        let p = write("hev1.mp4", &bytes);
        let found = fixes(&p);
        assert_eq!(found.len(), 1);
        let at = found[0].at as usize;
        assert_eq!(&bytes[at..at + 4], b"hev1");
        // whole file, then a range that cuts the tag in half, then one that misses it
        let mut all = bytes.clone();
        apply(&found, &mut all, 0);
        assert_eq!(&all[at..at + 4], b"hvc1");
        assert_eq!(all.iter().zip(&bytes).filter(|(a, b)| a != b).count(), 2, "only e→v, 1→c change");
        let mut half = bytes[at + 2..at + 10].to_vec();
        apply(&found, &mut half, (at + 2) as u64);
        assert_eq!(&half[..2], b"c1");
        let mut miss = bytes[..at].to_vec();
        apply(&found, &mut miss, 0);
        assert_eq!(miss, bytes[..at]);
    }

    #[test]
    fn leaves_other_files_alone() {
        assert!(hev1_tag_offsets(&write("hvc1.mp4", &fake_av(b"hvc1"))).unwrap().is_empty());
        assert!(hev1_tag_offsets(&write("avc1.mp4", &fake_av(b"avc1"))).unwrap().is_empty());
        assert!(hev1_tag_offsets(&write("junk.mp4", b"not a video at all")).unwrap_or_default().is_empty());
    }

    /// KINOKID_HEV1_FILE=/path/to/a/hev1/movie.mp4 npm run test:rust — checks a real download
    #[test]
    fn finds_hev1_in_a_real_file_if_given() {
        let Ok(p) = std::env::var("KINOKID_HEV1_FILE") else { return };
        let tags = hev1_tag_offsets(Path::new(&p)).unwrap();
        assert!(!tags.is_empty(), "no hev1 tag found in {p}");
        let mut f = File::open(&p).unwrap();
        for t in tags {
            let mut b = [0u8; 4];
            f.seek(SeekFrom::Start(t)).unwrap();
            f.read_exact(&mut b).unwrap();
            assert_eq!(&b, b"hev1");
        }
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

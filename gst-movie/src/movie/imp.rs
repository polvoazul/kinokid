// Copyright 2026-2026 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::sync::{LazyLock, Mutex, MutexGuard};

use gst::glib;
use gst::subclass::prelude::*;
use gst_base::prelude::*;
use gst_base::subclass::prelude::*;
use gstreamer as gst;
use gstreamer_base as gst_base;
use percent_encoding::NON_ALPHANUMERIC;

// for debugging
// GST_DEBUG=kinokid_movie:5 <your-binary-using-the-plugin>
static CAT: LazyLock<gst::DebugCategory> = LazyLock::new(|| {
    gst::DebugCategory::new(
        "kinokid_movie",
        gst::DebugColorFlags::empty(),
        Some("Kinokid Movie Element"),
    )
});

const MOVIE_URI_SCHEME: &str = "movie";

#[derive(Default)]
struct State {
    location: Option<String>,
    /// The open file, while the element is started.
    file: Option<OpenFile>,
}

struct OpenFile {
    file: File,
    hev1_offsets: Vec<u64>,
    /// Offset the file cursor is at, `None` when unknown (after an error).
    position: Option<u64>,
    /// Only known for regular files, which are also the only seekable ones.
    size: Option<u64>,
}

impl OpenFile {
    /// Fills `data` from `offset`, returning how many bytes were read.
    ///
    /// Only stops short at the end of the file, downstream expects full blocks.
    fn read_at(&mut self, offset: u64, data: &mut [u8]) -> Result<usize, gst::ErrorMessage> {
        if self.position != Some(offset) {
            self.position = None;
            self.file.seek(SeekFrom::Start(offset)).map_err(|err| {
                gst::error_msg!(
                    gst::ResourceError::Seek,
                    ["Failed to seek to {offset}: {err}"]
                )
            })?;
            self.position = Some(offset);
        }

        let mut read = 0;
        while read < data.len() {
            match self.file.read(&mut data[read..]) {
                Ok(0) => break,
                Ok(n) => {
                    read += n;
                    self.position = Some(offset + read as u64);
                }
                Err(err) if err.kind() == std::io::ErrorKind::Interrupted => {}
                Err(err) => {
                    self.position = None;
                    return Err(gst::error_msg!(
                        gst::ResourceError::Read,
                        ["Failed to read at {}: {err}", offset + read as u64]
                    ));
                }
            }
        }
        crate::media::patch_tags(&mut data[..read], offset, &self.hev1_offsets);
        Ok(read)
    }
}

/// Source element reading the file an `movie://` URI points to.
///
/// This is a source element of its own rather than a bin around `filesrc`:
/// a ghost pad proxying `filesrc` fails to activate in pull mode inside
/// `uridecodebin`/`urisourcebin` on GStreamer < 1.24.
#[derive(Default)]
pub struct KinokidMovie {
    state: Mutex<State>,
}

impl KinokidMovie {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[glib::object_subclass]
impl ObjectSubclass for KinokidMovie {
    const NAME: &'static str = "GstKinokidMovie";
    type Type = super::KinokidMovie;
    type ParentType = gst_base::BaseSrc;
    type Interfaces = (gst::URIHandler,);
}

impl ObjectImpl for KinokidMovie {
    fn constructed(&self) {
        self.parent_constructed();
        self.obj().set_format(gst::Format::Bytes);
    }
}

impl GstObjectImpl for KinokidMovie {}

impl ElementImpl for KinokidMovie {
    fn metadata() -> Option<&'static gst::subclass::ElementMetadata> {
        static METADATA: LazyLock<gst::subclass::ElementMetadata> = LazyLock::new(|| {
            gst::subclass::ElementMetadata::new(
                "Kinokid Movie Source",
                "Source/File",
                "Reads files requested through Kinokid's movie protocol",
                "Tauri Programme within The Commons Conservancy",
            )
        });
        Some(&*METADATA)
    }

    fn pad_templates() -> &'static [gst::PadTemplate] {
        static PAD_TEMPLATES: LazyLock<Vec<gst::PadTemplate>> = LazyLock::new(|| {
            vec![
                gst::PadTemplate::new(
                    "src",
                    gst::PadDirection::Src,
                    gst::PadPresence::Always,
                    &gst::Caps::new_any(),
                )
                .unwrap(),
            ]
        });
        PAD_TEMPLATES.as_ref()
    }
}

impl BaseSrcImpl for KinokidMovie {
    fn is_seekable(&self) -> bool {
        self.state()
            .file
            .as_ref()
            .is_some_and(|file| file.size.is_some())
    }

    fn size(&self) -> Option<u64> {
        self.state().file.as_ref()?.size
    }

    fn start(&self) -> Result<(), gst::ErrorMessage> {
        let mut state = self.state();
        let location = state.location.clone().ok_or_else(|| {
            gst::error_msg!(gst::ResourceError::NotFound, ["No URI set to read from"])
        })?;

        let allowed = std::env::var_os("KINOKID_MOVIE_ALLOWLIST")
            .and_then(|manifest| std::fs::read(manifest).ok())
            .and_then(|json| serde_json::from_slice::<Vec<String>>(&json).ok())
            .is_some_and(|files| files.contains(&location));
        if !allowed {
            return Err(gst::error_msg!(
                gst::ResourceError::NotAuthorized,
                ["File is not in Kinokid's movie config: {location}"]
            ));
        }

        let mut file = File::open(&location).map_err(|err| {
            let code = if err.kind() == std::io::ErrorKind::NotFound {
                gst::ResourceError::NotFound
            } else {
                gst::ResourceError::OpenRead
            };
            gst::error_msg!(code, ["Could not open file {location} for reading: {err}"])
        })?;
        let metadata = file.metadata().map_err(|err| {
            gst::error_msg!(
                gst::ResourceError::OpenRead,
                ["Could not read metadata of {location}: {err}"]
            )
        })?;
        if !metadata.is_file() {
            return Err(gst::error_msg!(
                gst::ResourceError::OpenRead,
                ["{location} is not a regular file"]
            ));
        }

        let size = Some(metadata.len());
        let hev1_offsets = crate::media::hev1_offsets_in(&mut file).unwrap_or_default();
        if !hev1_offsets.is_empty() {
            gst::info!(CAT, imp = self, "Serving HEVC as hvc1: {location}");
        }

        gst::debug!(CAT, imp = self, "Opened {location}, size {size:?}");
        state.file = Some(OpenFile {
            file,
            hev1_offsets,
            position: None,
            size,
        });

        Ok(())
    }

    fn stop(&self) -> Result<(), gst::ErrorMessage> {
        self.state().file = None;
        Ok(())
    }

    fn fill(
        &self,
        offset: u64,
        _length: u32,
        buffer: &mut gst::BufferRef,
    ) -> Result<gst::FlowSuccess, gst::FlowError> {
        let mut state = self.state();
        let Some(file) = state.file.as_mut() else {
            gst::element_imp_error!(self, gst::CoreError::Failed, ["Not started yet"]);
            return Err(gst::FlowError::Error);
        };

        let wanted = buffer.size();
        let read = {
            let mut map = buffer.map_writable().map_err(|_| {
                gst::element_imp_error!(self, gst::CoreError::Failed, ["Failed to map buffer"]);
                gst::FlowError::Error
            })?;
            file.read_at(offset, map.as_mut_slice()).map_err(|msg| {
                self.post_error_message(msg);
                gst::FlowError::Error
            })?
        };

        if read == 0 && wanted > 0 {
            return Err(gst::FlowError::Eos);
        }
        buffer.set_size(read);

        Ok(gst::FlowSuccess::Ok)
    }
}

impl URIHandlerImpl for KinokidMovie {
    const URI_TYPE: gst::URIType = gst::URIType::Src;

    fn protocols() -> &'static [&'static str] {
        &[MOVIE_URI_SCHEME]
    }

    fn uri(&self) -> Option<String> {
        self.state().location.as_ref().map(|location| {
            let location = percent_encoding::utf8_percent_encode(location, NON_ALPHANUMERIC);
            format!("{MOVIE_URI_SCHEME}://localhost/{location}")
        })
    }

    fn set_uri(&self, uri: &str) -> Result<(), glib::Error> {
        let bad_uri = |msg: String| {
            gst::error!(CAT, imp = self, "{msg}");
            glib::Error::new(gst::URIError::BadUri, &msg)
        };

        let location = uri.strip_prefix("movie://localhost/")
            .ok_or_else(|| bad_uri(format!("Expected a Kinokid movie URI: {uri}")))?;

        // Uri could be percent-encoded
        let location = percent_encoding::percent_decode_str(location)
            .decode_utf8()
            .map_err(|_| bad_uri(format!("Failed to decode percent-encoded URI: {uri}")))?
            .into_owned();
        if !std::path::Path::new(&location).is_absolute() {
            return Err(bad_uri(format!("URI does not contain an absolute path: {uri}")));
        }

        let mut state = self.state();
        if state.file.is_some() {
            let msg = "Changing the URI while the file is open is not supported";
            gst::error!(CAT, imp = self, "{msg}");
            return Err(glib::Error::new(gst::URIError::BadState, msg));
        }

        gst::debug!(CAT, imp = self, "URI from \"{}\" to \"{}\"", uri, &location);
        state.location = Some(location);

        Ok(())
    }
}

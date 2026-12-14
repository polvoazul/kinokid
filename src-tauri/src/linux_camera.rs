use gstreamer as gst;
use gstreamer::prelude::*;
use gstreamer_app::AppSink;
use serde::Serialize;
use std::{path::PathBuf, sync::Mutex, time::Instant};
use tauri::{ipc::Response, AppHandle, Manager};

const WIDTH: i32 = 640;
const HEIGHT: i32 = 480;

#[derive(Default)]
pub struct Camera(Mutex<CameraState>);

#[derive(Default)]
struct CameraState {
    device: Option<String>,
    next_id: u64,
    active: Option<Capture>,
}

struct Capture {
    id: u64,
    pipeline: gst::Pipeline,
    sink: AppSink,
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.pipeline.set_state(gst::State::Null);
    }
}

/// What the camera is asked for. MJPEG first: the camera compresses, so frames go straight
/// to the webview with no encoder. Raw is the fallback for cameras without MJPEG at VGA.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Format {
    Mjpeg,
    Raw,
}

impl Format {
    fn caps(self) -> gst::Caps {
        let name = match self {
            Format::Mjpeg => "image/jpeg",
            Format::Raw => "video/x-raw",
        };
        gst::Caps::builder(name).field("width", WIDTH).field("height", HEIGHT).build()
    }
}

/// Which camera was opened, how, and how long it took: logged by the frontend.
#[derive(Debug, Serialize)]
pub struct Started {
    id: u64,
    device: String,
    format: String,
    ms: u64,
}

impl Camera {
    /// Only records the device. A running capture keeps going until the frontend restarts
    /// the camera, so reloading the config doesn't flash a camera error.
    pub fn configure(&self, device: Option<String>) {
        self.0.lock().unwrap().device = device;
    }

    fn start(&self) -> Result<Started, String> {
        let clock = Instant::now();
        // Release the old capture first (V4L2 devices are exclusive), then open the new one
        // without holding the lock: opening a camera can take seconds.
        let (setting, id) = {
            let mut state = self.0.lock().unwrap();
            let setting = state.device.clone().ok_or("Native Linux camera is disabled")?;
            state.active = None;
            state.next_id += 1;
            (setting, state.next_id)
        };
        gst::init().map_err(|e| e.to_string())?;

        let mut errors = Vec::new();
        for (device, formats) in candidates(&setting)? {
            for format in formats {
                match open(&device, format, id) {
                    Ok(capture) => {
                        let mut state = self.0.lock().unwrap();
                        if state.next_id != id {
                            return Err("Camera was restarted".into());
                        }
                        state.active = Some(capture);
                        return Ok(Started {
                            id,
                            device,
                            format: format!("{format:?}"),
                            ms: clock.elapsed().as_millis() as u64,
                        });
                    }
                    Err(e) => errors.push(format!("{device} {format:?}: {e}")),
                }
            }
        }
        Err(errors.join("; "))
    }

    fn frame(&self, id: u64) -> Result<Response, String> {
        let (sink, pipeline) = {
            let state = self.0.lock().unwrap();
            let capture = state.active.as_ref().filter(|capture| capture.id == id)
                .ok_or("Camera is no longer running")?;
            (capture.sink.clone(), capture.pipeline.clone())
        };
        let sample = sink.try_pull_sample(gst::ClockTime::from_seconds(2)).ok_or_else(|| {
            camera_error(&pipeline).unwrap_or_else(|| "No camera frame received within two seconds".into())
        })?;
        let buffer = sample.buffer().ok_or("Camera returned an empty frame")?;
        let frame = buffer.map_readable().map_err(|e| e.to_string())?;
        Ok(Response::new(frame.as_slice().to_vec()))
    }

    fn stop(&self, id: u64) {
        let mut state = self.0.lock().unwrap();
        if state.active.as_ref().is_some_and(|capture| capture.id == id) {
            state.active = None;
        }
    }
}

/// The capture devices the V4L2 provider lists (metadata-only nodes are left out), with
/// the formats each one reports. Listing reads capabilities; it doesn't start a stream.
fn v4l2_devices() -> Vec<(String, gst::Caps)> {
    let Some(provider) = gst::DeviceProviderFactory::find("v4l2deviceprovider").and_then(|f| f.get())
    else {
        return Vec::new();
    };
    provider.devices().into_iter().filter_map(|device| {
        let properties = device.properties()?;
        let path = properties.get::<String>("api.v4l2.path")
            .or_else(|_| properties.get::<String>("device.path")).ok()?;
        Some((path, device.caps()?))
    }).collect()
}

/// The formats, best first, that the camera reports at 640x480.
fn usable(caps: &gst::Caps) -> Vec<Format> {
    [Format::Mjpeg, Format::Raw].into_iter().filter(|f| caps.can_intersect(&f.caps())).collect()
}

/// What to try, in order. "auto": every listed camera that offers 640x480. A path: that
/// device, with the formats it reports; an existing device the provider doesn't list gets
/// both tried.
fn candidates(setting: &str) -> Result<Vec<(String, Vec<Format>)>, String> {
    let devices = v4l2_devices();
    if setting == "auto" {
        let found: Vec<_> = devices.iter()
            .map(|(path, caps)| (path.clone(), usable(caps)))
            .filter(|(_, formats)| !formats.is_empty())
            .collect();
        if found.is_empty() {
            let seen: Vec<_> = devices.iter().map(|(path, _)| path.as_str()).collect();
            return Err(if seen.is_empty() {
                "No camera found".into()
            } else {
                format!("No camera offers 640x480 (found {})", seen.join(", "))
            });
        }
        return Ok(found);
    }
    let real = |path: &str| std::fs::canonicalize(path).ok();
    let wanted: PathBuf = real(setting).ok_or_else(|| format!("{setting}: no such device"))?;
    let listed = devices.iter().find(|(path, _)| real(path).as_ref() == Some(&wanted));
    match listed {
        Some((_, caps)) => match usable(caps) {
            formats if formats.is_empty() => Err(format!("{setting} doesn't offer 640x480")),
            formats => Ok(vec![(setting.into(), formats)]),
        },
        None => Ok(vec![(setting.into(), vec![Format::Mjpeg, Format::Raw])]),
    }
}

/// Builds v4l2src ! caps ! [videoconvert ! jpegenc] ! appsink element by element, so the
/// device path is a property value, never pipeline syntax: any path works, /dev/v4l/by-id/ too.
/// Succeeds only once a first frame arrives.
fn open(device: &str, format: Format, id: u64) -> Result<Capture, String> {
    let make = |name: &str| gst::ElementFactory::make(name).build().map_err(|e| e.to_string());
    let source = gst::ElementFactory::make("v4l2src").property("device", device).build()
        .map_err(|e| e.to_string())?;
    let filter = gst::ElementFactory::make("capsfilter").property("caps", format.caps()).build()
        .map_err(|e| e.to_string())?;
    let sink = AppSink::builder().sync(false).max_buffers(1).drop(true).build();

    let mut elements = vec![source, filter];
    if let Format::Raw = format {
        let encoder = make("jpegenc")?;
        encoder.set_property("quality", 82i32);
        elements.extend([make("videoconvert")?, encoder]);
    }
    elements.push(sink.clone().upcast());

    let pipeline = gst::Pipeline::new();
    pipeline.add_many(&elements).map_err(|e| e.to_string())?;
    let capture = Capture { id, pipeline, sink };
    gst::Element::link_many(&elements).map_err(|e| e.to_string())?;
    capture.pipeline.set_state(gst::State::Playing).map_err(|e| {
        camera_error(&capture.pipeline).unwrap_or_else(|| e.to_string())
    })?;
    capture.sink.try_pull_sample(gst::ClockTime::from_seconds(3)).ok_or_else(|| {
        camera_error(&capture.pipeline).unwrap_or_else(|| "no frame within three seconds".into())
    })?;
    Ok(capture)
}

fn camera_error(pipeline: &gst::Pipeline) -> Option<String> {
    let message = pipeline.bus()?.pop_filtered(&[gst::MessageType::Error])?;
    match message.view() {
        gst::MessageView::Error(error) => Some(error.error().to_string()),
        _ => None,
    }
}

#[tauri::command]
pub async fn native_camera_start(app: AppHandle) -> Result<Started, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Camera>().start())
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn native_camera_frame(app: AppHandle, id: u64) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Camera>().frame(id))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn native_camera_stop(app: AppHandle, id: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Camera>().stop(id))
        .await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_until_configured() {
        let camera = Camera::default();
        assert!(camera.start().unwrap_err().contains("disabled"));
        camera.configure(Some("/dev/video0".into()));
        camera.configure(None);
        assert!(camera.start().unwrap_err().contains("disabled"));
    }

    #[test]
    fn missing_device_is_named_and_leaves_nothing_running() {
        let camera = Camera::default();
        camera.configure(Some("/dev/v4l/by-id/no-such-camera".into()));
        assert_eq!(camera.start().unwrap_err(), "/dev/v4l/by-id/no-such-camera: no such device");
        assert!(camera.0.lock().unwrap().active.is_none());
    }

    #[test]
    fn a_non_camera_device_reports_both_attempts() {
        let camera = Camera::default();
        camera.configure(Some("/dev/null".into()));
        let error = camera.start().unwrap_err();
        assert!(error.contains("/dev/null Mjpeg:") && error.contains("/dev/null Raw:"), "{error}");
        assert!(camera.0.lock().unwrap().active.is_none());
    }

    #[test]
    fn formats_come_from_what_the_camera_reports() {
        gst::init().unwrap();
        let caps = |s: &str| s.parse::<gst::Caps>().unwrap();
        let both = caps("image/jpeg, width=640, height=480, framerate=30/1; \
                         video/x-raw, format=YUY2, width=[ 160, 1280 ], height=[ 120, 720 ]");
        assert_eq!(usable(&both), [Format::Mjpeg, Format::Raw]);
        assert_eq!(usable(&caps("video/x-raw, format=YUY2, width=640, height=480")), [Format::Raw]);
        assert!(usable(&caps("image/jpeg, width=1920, height=1080")).is_empty());
    }

    #[test]
    fn stale_ids_are_ignored() {
        let camera = Camera::default();
        camera.stop(7);
        assert!(camera.frame(7).err().unwrap().contains("no longer running"));
    }
}

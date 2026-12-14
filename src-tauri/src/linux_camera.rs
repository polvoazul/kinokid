use gstreamer as gst;
use gstreamer::prelude::*;
use gstreamer_app::AppSink;
use std::sync::Mutex;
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
#[derive(Clone, Copy, Debug)]
enum Format {
    Mjpeg,
    Raw,
}

impl Camera {
    /// Only records the device. A running capture keeps going until the frontend restarts
    /// the camera, so reloading the config doesn't flash a camera error.
    pub fn configure(&self, device: Option<String>) {
        self.0.lock().unwrap().device = device;
    }

    fn start(&self) -> Result<u64, String> {
        // Release the old capture first (V4L2 devices are exclusive), then open the new one
        // without holding the lock: probing a camera can take seconds.
        let (device, id) = {
            let mut state = self.0.lock().unwrap();
            let device = state.device.clone().ok_or("Native Linux camera is disabled")?;
            state.active = None;
            state.next_id += 1;
            (device, state.next_id)
        };
        gst::init().map_err(|e| e.to_string())?;

        let mut errors = Vec::new();
        for format in [Format::Mjpeg, Format::Raw] {
            match open(&device, format, id) {
                Ok(capture) => {
                    let mut state = self.0.lock().unwrap();
                    if state.next_id != id {
                        return Err("Camera was restarted".into());
                    }
                    state.active = Some(capture);
                    return Ok(id);
                }
                Err(e) => errors.push(format!("{format:?}: {e}")),
            }
        }
        Err(format!("{device}: {}", errors.join("; ")))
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

/// Builds v4l2src ! caps ! [videoconvert ! jpegenc] ! appsink element by element, so the
/// device path is a property value, never pipeline syntax: any path works, /dev/v4l/by-id/ too.
/// Succeeds only once a first frame arrives, since caps that don't fit fail while streaming.
fn open(device: &str, format: Format, id: u64) -> Result<Capture, String> {
    let make = |name: &str| gst::ElementFactory::make(name).build().map_err(|e| e.to_string());
    let source = gst::ElementFactory::make("v4l2src").property("device", device).build()
        .map_err(|e| e.to_string())?;
    let caps = match format {
        Format::Mjpeg => "image/jpeg",
        Format::Raw => "video/x-raw",
    };
    let caps = gst::Caps::builder(caps).field("width", WIDTH).field("height", HEIGHT).build();
    let filter = gst::ElementFactory::make("capsfilter").property("caps", &caps).build()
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
pub async fn native_camera_start(app: AppHandle) -> Result<u64, String> {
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
    fn missing_device_reports_both_attempts_and_leaves_nothing_running() {
        let camera = Camera::default();
        camera.configure(Some("/dev/v4l/by-id/no-such-camera".into()));
        let error = camera.start().unwrap_err();
        assert!(error.starts_with("/dev/v4l/by-id/no-such-camera:"), "{error}");
        assert!(error.contains("Mjpeg:") && error.contains("Raw:"), "{error}");
        assert!(camera.0.lock().unwrap().active.is_none());
    }

    #[test]
    fn stale_ids_are_ignored() {
        let camera = Camera::default();
        camera.stop(7);
        assert!(camera.frame(7).err().unwrap().contains("no longer running"));
    }
}

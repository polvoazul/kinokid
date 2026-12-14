use gstreamer as gst;
use gstreamer::prelude::*;
use gstreamer_app::AppSink;
use std::sync::Mutex;
use tauri::{ipc::Response, AppHandle, Manager};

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

impl Camera {
    pub fn configure(&self, device: Option<String>) {
        let mut state = self.0.lock().unwrap();
        if state.device != device {
            state.active = None;
            state.device = device;
        }
    }

    fn start(&self) -> Result<u64, String> {
        let mut state = self.0.lock().unwrap();
        let device = state.device.clone().ok_or("Native Linux camera is disabled")?;
        // Accept only the kernel's numbered camera nodes before using the path in pipeline syntax.
        if !device.strip_prefix("/dev/video").is_some_and(|n| {
            !n.is_empty() && n.bytes().all(|byte| byte.is_ascii_digit())
        }) {
            return Err("linux_camera_device must name a numbered /dev/video device".into());
        }

        state.active = None;
        gst::init().map_err(|e| e.to_string())?;
        let pipeline = gst::parse::launch(&format!(
            "v4l2src device={device} ! video/x-raw,width=640,height=480 \
             ! videoconvert ! jpegenc quality=82 \
             ! appsink name=frames sync=false max-buffers=1 drop=true"
        ))
        .map_err(|e| e.to_string())?
        .downcast::<gst::Pipeline>()
        .map_err(|_| "Could not create the camera pipeline")?;
        let sink = pipeline
            .by_name("frames")
            .and_then(|element| element.downcast::<AppSink>().ok())
            .ok_or("Could not find the camera frame sink")?;

        state.next_id += 1;
        let capture = Capture { id: state.next_id, pipeline, sink };
        capture.pipeline.set_state(gst::State::Playing).map_err(|e| {
            camera_error(&capture.pipeline).unwrap_or_else(|| e.to_string())
        })?;
        let id = capture.id;
        state.active = Some(capture);
        Ok(id)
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

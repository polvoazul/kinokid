import { invoke } from "@tauri-apps/api/core";

let pendingStart = Promise.resolve();

// JPEG is transferred as a binary IPC response. Only the previews need a MediaStream;
// the detector can read the canvas directly, without opening another video player.
export async function openNativeCamera(signal, onError) {
  const starting = pendingStart.then(() => {
    signal.throwIfAborted();
    return invoke("native_camera_start");
  });
  pendingStart = starting.catch(() => {});
  // {id, device, format, ms}: which camera "auto" picked, and how long opening it took.
  const started = await starting;
  const { id } = started;
  let stopping;
  const stop = () => stopping ??= invoke("native_camera_stop", { id }).catch(console.error);
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d");

    // Cameras sometimes send a corrupt MJPEG frame (often the first few): skip those,
    // and only give up when they keep coming.
    let badFrames = 0;
    const drawNext = async () => {
      const jpeg = await invoke("native_camera_frame", { id });
      signal.throwIfAborted();
      let bitmap;
      try {
        bitmap = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
        badFrames = 0;
      } catch (error) {
        if (++badFrames > 10) throw error;
        return;
      }
      try {
        signal.throwIfAborted();
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } finally {
        bitmap.close();
      }
    };

    await drawNext();
    const stream = canvas.captureStream(30);
    const update = async () => {
      if (signal.aborted) return;
      try {
        await drawNext();
        if (!signal.aborted) setTimeout(update, 0);
      } catch (error) {
        await stop();
        if (!signal.aborted) onError(error);
      }
    };
    void update();
    return { canvas, stream, started };
  } catch (error) {
    await stop();
    throw error;
  }
}

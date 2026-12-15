// Copyright 2026-2026 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

use gst::glib;
use gstreamer as gst;

mod movie;
#[allow(dead_code)]
#[path = "../../src-tauri/src/media.rs"]
mod media;

fn plugin_init(plugin: &gst::Plugin) -> Result<(), glib::BoolError> {
    movie::register(plugin)
}

gst::plugin_define!(
    kinokidmovie,
    env!("CARGO_PKG_DESCRIPTION"),
    plugin_init,
    env!("CARGO_PKG_VERSION"),
    "MIT/X11", // Not quite what we want, but only a few hard-coded strings are allowed: https://gstreamer.freedesktop.org/documentation/gstreamer/gstplugin.html?gi-language=c#GstPluginDesc
    env!("CARGO_PKG_NAME"),
    env!("CARGO_PKG_NAME"),
    env!("CARGO_PKG_REPOSITORY"),
    "2026-12-15"
);

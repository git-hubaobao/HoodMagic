// SPDX-License-Identifier: GPL-3.0-or-later
//! One isolated modeling request per instance. Only memory is shared with the host.
use geometry::Scene;
use language::{eval_script_with_unit, Dialect};
use std::cell::RefCell;

#[derive(Default)]
struct Job {
    input: Vec<u8>,
    name: String,
    assets: Vec<(String, Vec<u8>)>,
    output: Vec<u8>,
    report: String,
    colors: Vec<u32>,
}
thread_local! { static JOB: RefCell<Job> = RefCell::new(Job::default()); }

#[no_mangle]
pub extern "C" fn reserve(size: usize) -> *mut u8 {
    JOB.with_borrow_mut(|j| {
        j.input.resize(size, 0);
        j.input.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn attach(name: bool) {
    JOB.with_borrow_mut(|j| {
        let bytes = std::mem::take(&mut j.input);
        if name {
            j.name = String::from_utf8(bytes).unwrap();
        } else {
            j.assets.push((std::mem::take(&mut j.name), bytes));
        }
    })
}

fn model(j: &mut Job, format: usize) -> Result<(), String> {
    let mut scene = Scene::new();
    scene.allow_fs_import = false;
    for (name, bytes) in j.assets.drain(..) {
        scene.insert_asset(name, bytes);
    }
    let source = std::str::from_utf8(&j.input).map_err(|e| e.to_string())?;
    let (dialect, program) = match source.trim_start().strip_prefix("#compact") {
        Some(text) => (Dialect::Compact, text),
        None => (Dialect::Pipe, source),
    };
    let observation = eval_script_with_unit(&mut scene, dialect, program, None)?;
    if !observation.ok {
        return Err(observation.text);
    }
    j.report = observation.text;
    if format != 0 {
        let ext = ["", "glb", "stl", "obj", "step", "3mf", "svg", "png"][format];
        j.output = scene.export_scene_bytes(ext).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let mesh = scene.merged_scene_mesh().map_err(|e| e.to_string())?;
    let scale = scene.unit.meters_per_unit();
    for face in 0..mesh.faces.len() {
        let polygon = &mesh.faces[face];
        let material = mesh.materials.get(polygon.mat_id as usize);
        for tri in mesh.triangulate_face_corners(face) {
            if j.output.len() >= 100_000 * 36 {
                return Err("模型超过 10 万个三角面，请降低分段数或直接导出。".into());
            }
            for i in tri {
                let v = mesh.verts[polygon.verts[i]];
                let color = polygon.colors.get(i).copied().or_else(|| material.map(|m| m.color));
                let packed = color.map(|c| {
                    let byte = |x: f32| (x.clamp(0.0, 1.0) * 255.0).round() as u32;
                    (byte(c[0]) << 16) | (byte(c[1]) << 8) | byte(c[2])
                }).unwrap_or(0x1000000);
                j.colors.push(packed);
                for coord in [v.x, v.z, -v.y] {
                    j.output.extend_from_slice(&((coord * scale) as f32).to_le_bytes());
                }
            }
        }
    }
    if j.colors.iter().all(|c| *c == 0x1000000) { j.colors.clear(); }
    let lint = scene.lint(Default::default());
    j.report.push('\n');
    j.report.push_str(&lint.full_text());
    Ok(())
}

#[no_mangle]
pub extern "C" fn run(format: usize) -> bool {
    JOB.with_borrow_mut(|j| match model(j, format) {
        Ok(()) => true,
        Err(message) => { j.report = message; false }
    })
}
#[no_mangle]
pub extern "C" fn data() -> *const u8 { JOB.with_borrow(|j| j.output.as_ptr()) }
#[no_mangle]
pub extern "C" fn size() -> usize { JOB.with_borrow(|j| j.output.len()) }
#[no_mangle]
pub extern "C" fn report() -> *const u8 { JOB.with_borrow(|j| j.report.as_ptr()) }
#[no_mangle]
pub extern "C" fn length() -> usize { JOB.with_borrow(|j| j.report.len()) }

#[no_mangle]
pub extern "C" fn colors() -> *const u32 { JOB.with_borrow(|j| j.colors.as_ptr()) }
#[no_mangle]
pub extern "C" fn count() -> usize { JOB.with_borrow(|j| j.colors.len()) }

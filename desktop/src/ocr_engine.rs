//! Isolated PP-OCRv5 ONNX worker mode (--ocr-worker <models_dir>, MIT).
//! Communicates strictly over stdin/stdout JSON-lines (no network socket).
//! Loads ONNX Runtime dynamically from <models_dir>/bin/{libonnxruntime.so,onnxruntime.dll}
//! and PP-OCRv5 ONNX models from <models_dir>/ocr-ppocrv5/. Zero unsafe code.

use crate::ocr_index::{OcrLineInput, TileSpec};
use crate::ocr_worker::{WorkerRequest, WorkerResponse, ENGINE_VERSION};
use ort::session::Session;
use ort::value::Tensor;
use std::collections::VecDeque;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use zune_core::colorspace::ColorSpace;
use zune_core::options::DecoderOptions;
use zune_jpeg::JpegDecoder;

const DET_MAX_SIDE: usize = 1280;
const DET_THRESH: f32 = 0.30;
const DET_BOX_THRESH: f32 = 0.45;
const DET_MIN_AREA: usize = 12;
const REC_HEIGHT: usize = 48;
const REC_MAX_WIDTH: usize = 640;
const REC_MIN_CONF: f64 = 0.45;
const MAX_BOXES_PER_TILE: usize = 512;

struct LoadedModels {
    det: Session,
    rec: Session,
    dict: Vec<String>,
}

struct DecodedScan {
    path: String,
    w: usize,
    h: usize,
    rgb: Vec<u8>,
}

pub fn runtime_lib_path(models_dir: &Path) -> PathBuf {
    let name = if cfg!(windows) {
        "onnxruntime.dll"
    } else {
        "libonnxruntime.so"
    };
    models_dir.join("bin").join(name)
}

fn load_models(models_dir: &Path) -> Result<LoadedModels, String> {
    let lib = runtime_lib_path(models_dir);
    if !lib.is_file() {
        return Err(format!(
            "ONNX Runtime library not found at {}. Download the OCR runtime in Settings.",
            lib.display()
        ));
    }
    let pack = models_dir.join("ocr-ppocrv5");
    let det_path = pack.join("ch_PP-OCRv5_det_mobile.onnx");
    let rec_path = pack.join("en_PP-OCRv5_rec_mobile.onnx");
    let dict_path = pack.join("ppocrv5_en_dict.txt");
    for p in [&det_path, &rec_path, &dict_path] {
        if !p.is_file() {
            return Err(format!(
                "PP-OCRv5 model file missing: {}. Download the OCR pack in Settings.",
                p.display()
            ));
        }
    }
    let env = ort::init_from(&lib)
        .map_err(|e| format!("failed to load ONNX Runtime {}: {e}", lib.display()))?
        .build()
        .map_err(|e| format!("failed to initialize ONNX Runtime: {e}"))?;
    let det = Session::builder(&env)
        .map_err(|e| e.to_string())?
        .commit_from_file(&det_path)
        .map_err(|e| format!("failed to load PP-OCRv5 detector: {e}"))?;
    let rec = Session::builder(&env)
        .map_err(|e| e.to_string())?
        .commit_from_file(&rec_path)
        .map_err(|e| format!("failed to load PP-OCRv5 recogniser: {e}"))?;
    let dict_text = std::fs::read_to_string(&dict_path)
        .map_err(|e| format!("failed to read PP-OCRv5 dictionary: {e}"))?;
    let dict: Vec<String> = dict_text
        .lines()
        .map(|l| l.trim_end_matches('\r').to_string())
        .collect();
    Ok(LoadedModels { det, rec, dict })
}

fn decode_jpeg_rgb(path: &str) -> Result<DecodedScan, String> {
    let data = std::fs::read(path).map_err(|e| format!("failed to read scan {path}: {e}"))?;
    let opts = DecoderOptions::default()
        .jpeg_set_out_colorspace(ColorSpace::RGB)
        .set_max_width(32_768)
        .set_max_height(32_768);
    let mut dec = JpegDecoder::new_with_options(std::io::Cursor::new(&data), opts);
    let rgb = dec
        .decode()
        .map_err(|e| format!("JPEG decode failed for {path}: {e:?}"))?;
    let info = dec
        .info()
        .ok_or_else(|| format!("missing JPEG dimensions for {path}"))?;
    let w = info.width as usize;
    let h = info.height as usize;
    if rgb.len() < w.saturating_mul(h).saturating_mul(3) {
        return Err(format!("truncated RGB buffer for {path}"));
    }
    Ok(DecodedScan {
        path: path.to_string(),
        w,
        h,
        rgb,
    })
}

fn crop_rgb(src: &[u8], src_w: usize, src_h: usize, x: usize, y: usize, w: usize, h: usize) -> (Vec<u8>, usize, usize) {
    let x0 = x.min(src_w);
    let y0 = y.min(src_h);
    let x1 = x.saturating_add(w).min(src_w);
    let y1 = y.saturating_add(h).min(src_h);
    let cw = x1.saturating_sub(x0);
    let ch = y1.saturating_sub(y0);
    let mut out = vec![0u8; cw * ch * 3];
    for row in 0..ch {
        let src_off = ((y0 + row) * src_w + x0) * 3;
        let dst_off = row * cw * 3;
        out[dst_off..dst_off + cw * 3].copy_from_slice(&src[src_off..src_off + cw * 3]);
    }
    (out, cw, ch)
}

fn resize_rgb_bilinear(src: &[u8], sw: usize, sh: usize, dw: usize, dh: usize) -> Vec<u8> {
    if sw == 0 || sh == 0 || dw == 0 || dh == 0 {
        return vec![0u8; dw * dh * 3];
    }
    if sw == dw && sh == dh {
        return src[..sw * sh * 3].to_vec();
    }
    let mut dst = vec![0u8; dw * dh * 3];
    let sx_scale = sw as f32 / dw as f32;
    let sy_scale = sh as f32 / dh as f32;
    for dy in 0..dh {
        let fy = ((dy as f32 + 0.5) * sy_scale - 0.5).clamp(0.0, (sh - 1) as f32);
        let y0 = fy.floor() as usize;
        let y1 = (y0 + 1).min(sh - 1);
        let wy = fy - y0 as f32;
        for dx in 0..dw {
            let fx = ((dx as f32 + 0.5) * sx_scale - 0.5).clamp(0.0, (sw - 1) as f32);
            let x0 = fx.floor() as usize;
            let x1 = (x0 + 1).min(sw - 1);
            let wx = fx - x0 as f32;
            let i00 = (y0 * sw + x0) * 3;
            let i10 = (y0 * sw + x1) * 3;
            let i01 = (y1 * sw + x0) * 3;
            let i11 = (y1 * sw + x1) * 3;
            let o = (dy * dw + dx) * 3;
            for c in 0..3 {
                let top = src[i00 + c] as f32 * (1.0 - wx) + src[i10 + c] as f32 * wx;
                let bot = src[i01 + c] as f32 * (1.0 - wx) + src[i11 + c] as f32 * wx;
                dst[o + c] = (top * (1.0 - wy) + bot * wy).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    dst
}

fn round_mult_32(v: usize) -> usize {
    let r = ((v + 16) / 32) * 32;
    r.max(32)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Box2d {
    x0: usize,
    y0: usize,
    x1: usize,
    y1: usize,
}

fn extract_boxes_from_probmap(prob: &[f32], pw: usize, ph: usize, tile_w: usize, tile_h: usize) -> Vec<Box2d> {
    let mut visited = vec![false; pw * ph];
    let mut q = VecDeque::new();
    let mut boxes = Vec::new();
    let sx = tile_w as f32 / pw as f32;
    let sy = tile_h as f32 / ph as f32;

    for y in 0..ph {
        for x in 0..pw {
            let idx = y * pw + x;
            if visited[idx] || prob[idx] < DET_THRESH {
                continue;
            }
            visited[idx] = true;
            q.clear();
            q.push_back((x, y));
            let (mut min_x, mut max_x, mut min_y, mut max_y) = (x, x, y, y);
            let mut count = 0usize;
            let mut sum_p = 0.0f32;

            while let Some((cx, cy)) = q.pop_front() {
                let ci = cy * pw + cx;
                count += 1;
                sum_p += prob[ci];
                if cx < min_x { min_x = cx; }
                if cx > max_x { max_x = cx; }
                if cy < min_y { min_y = cy; }
                if cy > max_y { max_y = cy; }
                for (dx, dy) in [(-1isize, 0), (1, 0), (0, -1), (0, 1)] {
                    let nx = cx as isize + dx;
                    let ny = cy as isize + dy;
                    if nx >= 0 && ny >= 0 && (nx as usize) < pw && (ny as usize) < ph {
                        let ni = ny as usize * pw + nx as usize;
                        if !visited[ni] && prob[ni] >= DET_THRESH {
                            visited[ni] = true;
                            q.push_back((nx as usize, ny as usize));
                        }
                    }
                }
            }

            if count < DET_MIN_AREA {
                continue;
            }
            let mean_p = sum_p / count as f32;
            if mean_p < DET_BOX_THRESH {
                continue;
            }
            let raw_x0 = min_x as f32 * sx;
            let raw_y0 = min_y as f32 * sy;
            let raw_x1 = (max_x + 1) as f32 * sx;
            let raw_y1 = (max_y + 1) as f32 * sy;
            let bh = (raw_y1 - raw_y0).max(4.0);
            let pad_y = (bh * 0.25).max(4.0);
            let pad_x = (bh * 0.35).max(6.0);
            let bx0 = (raw_x0 - pad_x).max(0.0).floor() as usize;
            let by0 = (raw_y0 - pad_y).max(0.0).floor() as usize;
            let bx1 = (raw_x1 + pad_x).min(tile_w as f32).ceil() as usize;
            let by1 = (raw_y1 + pad_y).min(tile_h as f32).ceil() as usize;
            if bx1 > bx0 + 4 && by1 > by0 + 4 {
                boxes.push(Box2d { x0: bx0, y0: by0, x1: bx1, y1: by1 });
            }
        }
    }

    boxes.sort_by_key(|b| (b.y0 / 16, b.x0));
    boxes.truncate(MAX_BOXES_PER_TILE);
    boxes
}

fn ctc_decode(data: &[f32], steps: usize, classes: usize, dict: &[String]) -> (String, f64) {
    if steps == 0 || classes < 2 || data.len() < steps * classes {
        return (String::new(), 0.0);
    }
    let mut out = String::new();
    let mut prev_idx: usize = 0;
    let mut conf_sum = 0.0f64;
    let mut conf_cnt = 0usize;
    for t in 0..steps {
        let row = &data[t * classes..(t + 1) * classes];
        let mut best_i = 0usize;
        let mut best_v = f32::NEG_INFINITY;
        for (i, &v) in row.iter().enumerate() {
            if v > best_v {
                best_v = v;
                best_i = i;
            }
        }
        if best_i != 0 && best_i != prev_idx {
            let prob = if (0.0..=1.0001).contains(&best_v) {
                best_v as f64
            } else {
                // Softmax fallback if model outputs raw logits.
                let sum_exp: f64 = row.iter().map(|&v| ((v - best_v) as f64).exp()).sum();
                if sum_exp > 0.0 { 1.0 / sum_exp } else { 0.0 }
            };
            if best_i <= dict.len() {
                out.push_str(&dict[best_i - 1]);
                conf_sum += prob;
                conf_cnt += 1;
            } else if best_i == dict.len() + 1 {
                out.push(' ');
                conf_sum += prob;
                conf_cnt += 1;
            }
        }
        prev_idx = best_i;
    }
    let conf = if conf_cnt > 0 { conf_sum / conf_cnt as f64 } else { 0.0 };
    (out.trim().to_string(), conf)
}

fn normalize_ocr_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut last_space = true;
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_space = false;
        } else if !last_space {
            out.push(' ');
            last_space = true;
        }
    }
    out.trim().to_string()
}

fn phonetic_key(norm: &str) -> String {
    let mut out = String::with_capacity(norm.len());
    let mut prev = '\0';
    for ch in norm.chars() {
        let mapped = match ch {
            'a' | 'e' | 'i' | 'o' | 'u' | 'y' | 'h' | 'w' | ' ' => continue,
            'p' | 'f' | 'v' => 'b',
            'c' | 'k' | 'q' | 'x' => 'g',
            't' => 'd',
            'z' => 's',
            'n' => 'm',
            _ => ch,
        };
        if mapped != prev {
            out.push(mapped);
            prev = mapped;
        }
    }
    out
}

fn process_tile(
    models: &mut LoadedModels,
    scan: &DecodedScan,
    tile: &TileSpec,
) -> Result<Vec<OcrLineInput>, String> {
    let (tile_rgb, tw, th) = crop_rgb(
        &scan.rgb,
        scan.w,
        scan.h,
        tile.x as usize,
        tile.y as usize,
        tile.w as usize,
        tile.h as usize,
    );
    if tw < 8 || th < 8 {
        return Ok(Vec::new());
    }

    // 1. DBNet detection
    let scale = (DET_MAX_SIDE as f32 / tw.max(th) as f32).min(1.0);
    let dw = round_mult_32((tw as f32 * scale).round() as usize);
    let dh = round_mult_32((th as f32 * scale).round() as usize);
    let det_rgb = resize_rgb_bilinear(&tile_rgb, tw, th, dw, dh);
    let plane = dw * dh;
    let mut det_in = vec![0.0f32; 3 * plane];
    let mean = [0.485f32, 0.456, 0.406];
    let std = [0.229f32, 0.224, 0.225];
    for i in 0..plane {
        det_in[i] = (det_rgb[i * 3] as f32 / 255.0 - mean[0]) / std[0];
        det_in[plane + i] = (det_rgb[i * 3 + 1] as f32 / 255.0 - mean[1]) / std[1];
        det_in[2 * plane + i] = (det_rgb[i * 3 + 2] as f32 / 255.0 - mean[2]) / std[2];
    }
    let det_tensor = Tensor::from_array(([1usize, 3, dh, dw], det_in)).map_err(|e| e.to_string())?;
    let det_out = models
        .det
        .run(ort::inputs![det_tensor])
        .map_err(|e| format!("detector inference failed: {e}"))?;
    let (dshape, ddata) = det_out[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("detector output extract failed: {e}"))?;
    if dshape.len() < 4 {
        return Err(format!("unexpected detector output shape: {dshape:?}"));
    }
    let ph = dshape[2] as usize;
    let pw = dshape[3] as usize;
    let boxes = extract_boxes_from_probmap(ddata, pw, ph, tw, th);
    drop(det_out);

    // 2. SVTR/CTC recognition per box
    let mut lines = Vec::new();
    for b in boxes {
        let bw = b.x1 - b.x0;
        let bh = b.y1 - b.y0;
        let (crop, cw, ch) = crop_rgb(&tile_rgb, tw, th, b.x0, b.y0, bw, bh);
        if cw < 4 || ch < 4 {
            continue;
        }
        let rw = ((cw as f32 * REC_HEIGHT as f32 / ch as f32).round() as usize).clamp(16, REC_MAX_WIDTH);
        let rec_rgb = resize_rgb_bilinear(&crop, cw, ch, rw, REC_HEIGHT);
        let rplane = rw * REC_HEIGHT;
        let mut rec_in = vec![0.0f32; 3 * rplane];
        for i in 0..rplane {
            rec_in[i] = (rec_rgb[i * 3] as f32 / 255.0 - 0.5) / 0.5;
            rec_in[rplane + i] = (rec_rgb[i * 3 + 1] as f32 / 255.0 - 0.5) / 0.5;
            rec_in[2 * rplane + i] = (rec_rgb[i * 3 + 2] as f32 / 255.0 - 0.5) / 0.5;
        }
        let rec_tensor =
            Tensor::from_array(([1usize, 3, REC_HEIGHT, rw], rec_in)).map_err(|e| e.to_string())?;
        let rec_out = models
            .rec
            .run(ort::inputs![rec_tensor])
            .map_err(|e| format!("recogniser inference failed: {e}"))?;
        let (rshape, rdata) = rec_out[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("recogniser output extract failed: {e}"))?;
        if rshape.len() < 3 {
            continue;
        }
        let steps = rshape[1] as usize;
        let classes = rshape[2] as usize;
        let (text, conf) = ctc_decode(rdata, steps, classes, &models.dict);
        if text.is_empty() || conf < REC_MIN_CONF {
            continue;
        }
        let norm = normalize_ocr_text(&text);
        if norm.is_empty() {
            continue;
        }
        lines.push(OcrLineInput {
            text,
            variant_key: norm.clone(),
            phonetic_key: phonetic_key(&norm),
            normalized_text: norm,
            bbox_px: [
                (tile.x as usize + b.x0) as f64,
                (tile.y as usize + b.y0) as f64,
                (tile.x as usize + b.x1) as f64,
                (tile.y as usize + b.y1) as f64,
            ],
            angle: 0.0,
            confidence: conf,
            engine_version: ENGINE_VERSION.into(),
            kind: "map".into(),
            tile_no: tile.tile_no,
            lat: None,
            lon: None,
        });
    }
    Ok(lines)
}

pub fn run_worker_loop(models_dir: &Path) {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    let mut models: Option<LoadedModels> = None;
    let mut cached_scan: Option<DecodedScan> = None;

    for line in stdin.lock().lines() {
        let raw = match line {
            Ok(s) => s,
            Err(_) => break,
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: WorkerRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                let _ = write_resp(&mut stdout, &WorkerResponse { ok: false, lines: Vec::new(), error: Some(format!("bad request: {e}")) });
                continue;
            }
        };
        match req.op.as_str() {
            "ping" => {
                let _ = write_resp(&mut stdout, &WorkerResponse { ok: true, lines: Vec::new(), error: None });
            }
            "cancel" => {
                let _ = write_resp(&mut stdout, &WorkerResponse { ok: true, lines: Vec::new(), error: None });
                break;
            }
            "tile" => {
                let resp = (|| -> Result<Vec<OcrLineInput>, String> {
                    if models.is_none() {
                        models = Some(load_models(models_dir)?);
                    }
                    let scan_path = req.scan_path.as_deref().ok_or("missing scan_path")?;
                    let tile = req.tile.as_ref().ok_or("missing tile")?;
                    let need_decode = cached_scan.as_ref().map(|s| s.path != scan_path).unwrap_or(true);
                    if need_decode {
                        cached_scan = Some(decode_jpeg_rgb(scan_path)?);
                    }
                    process_tile(models.as_mut().unwrap(), cached_scan.as_ref().unwrap(), tile)
                })();
                let msg = match resp {
                    Ok(lines) => WorkerResponse { ok: true, lines, error: None },
                    Err(e) => WorkerResponse { ok: false, lines: Vec::new(), error: Some(e) },
                };
                if write_resp(&mut stdout, &msg).is_err() {
                    break;
                }
            }
            other => {
                let _ = write_resp(&mut stdout, &WorkerResponse { ok: false, lines: Vec::new(), error: Some(format!("unknown op: {other}")) });
            }
        }
    }
}

fn write_resp(out: &mut io::Stdout, resp: &WorkerResponse) -> io::Result<()> {
    let s = serde_json::to_string(resp).unwrap_or_else(|_| "{\"ok\":false}".into());
    out.write_all(s.as_bytes())?;
    out.write_all(b"\n")?;
    out.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ctc_decode_collapses_blanks_and_repeats() {
        let dict: Vec<String> = ["A", "B", "C"].into_iter().map(String::from).collect();
        // 5 classes: 0=blank, 1=A, 2=B, 3=C, 4=space
        let steps = [
            [0.1, 0.9, 0.0, 0.0, 0.0], // A
            [0.1, 0.8, 0.0, 0.0, 0.0], // A (repeat -> skipped)
            [0.9, 0.0, 0.0, 0.0, 0.0], // blank
            [0.0, 0.0, 0.85, 0.0, 0.0], // B
            [0.0, 0.0, 0.0, 0.0, 0.9], // space
            [0.0, 0.0, 0.0, 0.95, 0.0], // C
        ];
        let flat: Vec<f32> = steps.iter().flatten().copied().collect();
        let (txt, conf) = ctc_decode(&flat, steps.len(), 5, &dict);
        assert_eq!(txt, "AB C");
        assert!(conf > 0.85 && conf <= 0.95);
    }

    #[test]
    fn probmap_extracts_connected_box() {
        let (pw, ph) = (32, 32);
        let mut prob = vec![0.0f32; pw * ph];
        for y in 10..15 {
            for x in 6..18 {
                prob[y * pw + x] = 0.85;
            }
        }
        let boxes = extract_boxes_from_probmap(&prob, pw, ph, 320, 320);
        assert_eq!(boxes.len(), 1);
        assert!(boxes[0].x0 <= 60 && boxes[0].x1 >= 180);
        assert!(boxes[0].y0 <= 100 && boxes[0].y1 >= 150);
    }

    #[test]
    fn normalize_and_phonetic_helpers() {
        let n = normalize_ocr_text("  Siliguri-Jn. (Old) ");
        assert_eq!(n, "siliguri jn old");
        assert!(!phonetic_key(&n).is_empty());
    }
}

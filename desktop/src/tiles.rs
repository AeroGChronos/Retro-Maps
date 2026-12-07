//! Zoom pyramid for saved scans (MIT). A scan is decoded once here, in Rust, and cut into 256 px JPEG tiles,
//! so the web view only ever decodes the few tiles on screen instead of a full-size (or 4096 px) bitmap.
//! Layout under the data root: tiles/<sheets|view>/<stem>/<z>/<x>_<y>.jpg plus info.json; Leaflet's CRS.Simple
//! zoom z shows the scan scaled by 2^(z - max_zoom). Written into <stem>.part first and renamed when complete.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use zune_core::bytestream::ZCursor;
use zune_core::colorspace::ColorSpace;
use zune_core::options::DecoderOptions;
use zune_jpeg::JpegDecoder;

pub const TILE: usize = 256;
pub const QUALITY: u8 = 80;
/// Largest scan accepted (pixels). The biggest catalogued scans are about 80 MP.
pub const MAX_PIXELS: usize = 250_000_000;
const MAX_EDGE: usize = 60_000;
/// The viewer background (#2b2015), used to pad the right and bottom edge tiles.
pub const PAD: [u8; 3] = [0x2b, 0x20, 0x15];
const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub v: u32,
    pub width: usize,
    pub height: usize,
    pub tile_size: usize,
    pub max_zoom: u32,
    pub src_size: u64,
    pub src_mtime: u128,
}

/// Smallest zoom at which the whole scan is one tile: max(w, h) <= 256 * 2^z.
pub fn max_zoom(w: usize, h: usize) -> u32 {
    let mut z = 0;
    while TILE << z < w.max(h) {
        z += 1;
    }
    z
}

/// Size of pyramid level z (ceil-halving from the full size at max_zoom); documents the layout for the tests.
#[cfg(test)]
pub fn level_size(w: usize, h: usize, z: u32, zmax: u32) -> (usize, usize) {
    let s = zmax - z;
    (w.div_ceil(1 << s), h.div_ceil(1 << s))
}

/// An image held as rows of `c` interleaved 8-bit channels (1 = grey, 3 = RGB).
pub struct Img {
    pub w: usize,
    pub h: usize,
    pub c: usize,
    pub px: Vec<u8>,
}

impl Img {
    /// Half size, each pixel the mean of up to 2x2 source pixels (edges clamp).
    pub fn half(&self) -> Img {
        let (w, h, c) = (self.w.div_ceil(2), self.h.div_ceil(2), self.c);
        let mut px = vec![0u8; w * h * c];
        let row = self.w * c;
        for y in 0..h {
            let y0 = 2 * y;
            let y1 = (y0 + 1).min(self.h - 1);
            for x in 0..w {
                let x0 = 2 * x;
                let x1 = (x0 + 1).min(self.w - 1);
                for k in 0..c {
                    let s = self.px[y0 * row + x0 * c + k] as u32
                        + self.px[y0 * row + x1 * c + k] as u32
                        + self.px[y1 * row + x0 * c + k] as u32
                        + self.px[y1 * row + x1 * c + k] as u32;
                    px[(y * w + x) * c + k] = ((s + 2) / 4) as u8;
                }
            }
        }
        Img { w, h, c, px }
    }

    /// The 256x256 tile at (tx, ty), padded with the viewer background past the right/bottom edge.
    pub fn tile(&self, tx: usize, ty: usize) -> Vec<u8> {
        let c = self.c;
        let pad: Vec<u8> = if c == 1 { vec![PAD[0]] } else { PAD.to_vec() };
        let mut out = Vec::with_capacity(TILE * TILE * c);
        for y in ty * TILE..(ty + 1) * TILE {
            for x in tx * TILE..(tx + 1) * TILE {
                if x < self.w && y < self.h {
                    let i = (y * self.w + x) * c;
                    out.extend_from_slice(&self.px[i..i + c]);
                } else {
                    out.extend_from_slice(&pad);
                }
            }
        }
        out
    }
}

/// Decodes a JPEG into grey (if the scan is grey) or RGB, refusing absurd sizes before allocating.
pub fn decode(data: &[u8]) -> Result<Img, String> {
    let opts = DecoderOptions::default()
        .set_max_width(MAX_EDGE)
        .set_max_height(MAX_EDGE);
    let mut d = JpegDecoder::new_with_options(ZCursor::new(data), opts);
    d.decode_headers()
        .map_err(|e| format!("not a readable JPEG: {e:?}"))?;
    let (w, h) = d.dimensions().ok_or("not a readable JPEG")?;
    if w == 0 || h == 0 || w.saturating_mul(h) > MAX_PIXELS {
        return Err("the scan is too large to open".into());
    }
    let grey = d.input_colorspace() == Some(ColorSpace::Luma);
    let out = if grey {
        ColorSpace::Luma
    } else {
        ColorSpace::RGB
    };
    let opts = DecoderOptions::default()
        .set_max_width(MAX_EDGE)
        .set_max_height(MAX_EDGE)
        .jpeg_set_out_colorspace(out);
    let mut d = JpegDecoder::new_with_options(ZCursor::new(data), opts);
    let px = d
        .decode()
        .map_err(|e| format!("could not decode the scan: {e:?}"))?;
    let c = if grey { 1 } else { 3 };
    if px.len() < w * h * c {
        return Err("could not decode the scan".into());
    }
    Ok(Img { w, h, c, px })
}

fn encode(tile: &[u8], c: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(16 * 1024);
    let ct = if c == 1 {
        jpeg_encoder::ColorType::Luma
    } else {
        jpeg_encoder::ColorType::Rgb
    };
    jpeg_encoder::Encoder::new(&mut out, QUALITY)
        .encode(tile, TILE as u16, TILE as u16, ct)
        .map_err(|e| format!("could not write a tile: {e}"))?;
    Ok(out)
}

/// Writes every tile of one level, rows spread over a few threads.
fn write_level(img: &Img, dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let (cols, rows) = (img.w.div_ceil(TILE), img.h.div_ceil(TILE));
    let threads = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .clamp(1, 4)
        .min(rows);
    std::thread::scope(|s| {
        let jobs: Vec<_> = (0..threads)
            .map(|t| {
                s.spawn(move || -> Result<(), String> {
                    for ty in (t..rows).step_by(threads) {
                        for tx in 0..cols {
                            let jpg = encode(&img.tile(tx, ty), img.c)?;
                            std::fs::write(dir.join(format!("{tx}_{ty}.jpg")), jpg)
                                .map_err(|e| e.to_string())?;
                        }
                    }
                    Ok(())
                })
            })
            .collect();
        jobs.into_iter()
            .try_for_each(|j| j.join().map_err(|_| "tiling failed".to_string())?)
    })
}

/// Builds the whole pyramid for `img` into `out` (which must not exist yet) and returns its info.
pub fn build(img: Img, out: &Path, src_size: u64, src_mtime: u128) -> Result<Info, String> {
    let zmax = max_zoom(img.w, img.h);
    let info = Info {
        v: VERSION,
        width: img.w,
        height: img.h,
        tile_size: TILE,
        max_zoom: zmax,
        src_size,
        src_mtime,
    };
    let mut cur = img;
    for z in (0..=zmax).rev() {
        write_level(&cur, &out.join(z.to_string()))?;
        if z > 0 {
            cur = cur.half(); // the larger level is dropped here
        }
    }
    drop(cur);
    let json = serde_json::to_vec(&info).map_err(|e| e.to_string())?;
    std::fs::write(out.join("info.json"), json).map_err(|e| e.to_string())?;
    Ok(info)
}

/// Pyramid info if `dir` holds a complete, current pyramid for a source of this size and mtime.
pub fn current(dir: &Path, src_size: u64, src_mtime: u128) -> Option<Info> {
    let info: Info = serde_json::from_slice(&std::fs::read(dir.join("info.json")).ok()?).ok()?;
    (info.v == VERSION
        && info.src_size == src_size
        && info.src_mtime == src_mtime
        && info.tile_size == TILE)
        .then_some(info)
}

/// Makes sure `dir` holds the pyramid for `src` (tiling it if missing or stale) and returns its info.
/// Blocking; run it off the async runtime.
pub fn ensure(src: &Path, dir: &Path) -> Result<Info, String> {
    let meta = std::fs::metadata(src).map_err(|_| "File does not exist")?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis());
    if let Some(info) = current(dir, meta.len(), mtime) {
        return Ok(info);
    }
    let part = part_dir(dir);
    let _ = std::fs::remove_dir_all(&part);
    let _ = std::fs::remove_dir_all(dir);
    let data = std::fs::read(src).map_err(|e| e.to_string())?;
    let img = decode(&data)?;
    drop(data);
    let r = build(img, &part, meta.len(), mtime).and_then(|info| {
        std::fs::rename(&part, dir).map_err(|e| e.to_string())?;
        Ok(info)
    });
    if r.is_err() {
        let _ = std::fs::remove_dir_all(&part);
    }
    r
}

pub fn part_dir(dir: &Path) -> PathBuf {
    let mut p = dir.as_os_str().to_owned();
    p.push(".part");
    PathBuf::from(p)
}

/// Removes a pyramid (and any half-written one).
pub fn remove(dir: &Path) {
    let _ = std::fs::remove_dir_all(part_dir(dir));
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jpeg(w: u16, h: u16, c: usize) -> Vec<u8> {
        let px: Vec<u8> = (0..w as usize * h as usize * c)
            .map(|i| (i * 7 % 251) as u8)
            .collect();
        let mut out = Vec::new();
        let ct = if c == 1 {
            jpeg_encoder::ColorType::Luma
        } else {
            jpeg_encoder::ColorType::Rgb
        };
        jpeg_encoder::Encoder::new(&mut out, 90)
            .encode(&px, w, h, ct)
            .unwrap();
        out
    }

    #[test]
    fn zoom_levels() {
        assert_eq!(max_zoom(1, 1), 0);
        assert_eq!(max_zoom(256, 100), 0);
        assert_eq!(max_zoom(257, 100), 1);
        assert_eq!(max_zoom(8000, 10000), 6); // 256 * 64 = 16384 >= 10000 > 8192
        assert_eq!(level_size(1000, 600, 2, 2), (1000, 600));
        assert_eq!(level_size(1000, 600, 1, 2), (500, 300));
        assert_eq!(level_size(1001, 601, 0, 2), (251, 151));
    }

    #[test]
    fn half_averages_and_clamps() {
        let img = Img {
            w: 3,
            h: 1,
            c: 1,
            px: vec![10, 20, 200],
        };
        let h = img.half();
        assert_eq!((h.w, h.h), (2, 1));
        assert_eq!(h.px, vec![15, 200]);
    }

    #[test]
    fn edge_tiles_are_padded() {
        let img = Img {
            w: 300,
            h: 10,
            c: 3,
            px: vec![255; 300 * 10 * 3],
        };
        let t = img.tile(1, 0);
        assert_eq!(t.len(), TILE * TILE * 3);
        assert_eq!(&t[..3], &[255, 255, 255]); // x = 256, y = 0 is inside
        assert_eq!(&t[44 * 3..45 * 3], &PAD); // x = 300 is outside
        assert_eq!(&t[TILE * 10 * 3..TILE * 10 * 3 + 3], &PAD); // y = 10 is outside
    }

    #[test]
    fn builds_a_complete_pyramid_and_reuses_it() {
        let tmp = std::env::temp_dir().join(format!("rim-tiles-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let src = tmp.join("s_ab12.jpg");
        std::fs::write(&src, jpeg(600, 300, 3)).unwrap();
        let dir = tmp.join("tiles").join("s_ab12");
        let info = ensure(&src, &dir).unwrap();
        assert_eq!(
            (info.width, info.height, info.max_zoom, info.tile_size),
            (600, 300, 2, 256)
        );
        // level 2: 3x2 tiles, level 1: 2x1 (300x150), level 0: 1x1 (150x75)
        for (z, cols, rows) in [(2, 3, 2), (1, 2, 1), (0, 1, 1)] {
            for x in 0..cols {
                for y in 0..rows {
                    let t = std::fs::read(dir.join(format!("{z}/{x}_{y}.jpg"))).unwrap();
                    let d = decode(&t).unwrap();
                    assert_eq!((d.w, d.h, d.c), (256, 256, 3), "tile {z}/{x}_{y}");
                }
            }
            assert!(!dir.join(format!("{z}/{cols}_0.jpg")).exists());
        }
        assert!(!part_dir(&dir).exists());
        // unchanged source: the same pyramid is reused without re-tiling
        let stamp = std::fs::metadata(dir.join("info.json"))
            .unwrap()
            .modified()
            .unwrap();
        assert_eq!(ensure(&src, &dir).unwrap(), info);
        assert_eq!(
            std::fs::metadata(dir.join("info.json"))
                .unwrap()
                .modified()
                .unwrap(),
            stamp
        );
        // a changed source is tiled again
        std::fs::write(&src, jpeg(100, 50, 1)).unwrap();
        let info2 = ensure(&src, &dir).unwrap();
        assert_eq!((info2.width, info2.height, info2.max_zoom), (100, 50, 0));
        assert!(!dir.join("1").exists());
        assert_eq!(
            decode(&std::fs::read(dir.join("0/0_0.jpg")).unwrap())
                .unwrap()
                .c,
            1
        );
        remove(&dir);
        assert!(!dir.exists());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn refuses_non_jpeg_and_leaves_nothing() {
        let tmp = std::env::temp_dir().join(format!("rim-tiles-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let src = tmp.join("s_1.jpg");
        std::fs::write(&src, b"<html>bot check</html>").unwrap();
        let dir = tmp.join("t");
        assert!(ensure(&src, &dir).is_err());
        assert!(!dir.exists() && !part_dir(&dir).exists());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}

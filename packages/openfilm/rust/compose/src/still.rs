//! Photos as a browser shows them: upright, in the stage's sRGB, their colours multiplied by how much they cover. And the
//! film's pages, which are pictures of the browser's own.
use crate::list::Result;
use image::{AnimationDecoder, DynamicImage, ImageDecoder, ImageFormat, metadata::Orientation};
use moxcms::{ColorProfile, DataColorSpace, Layout, TransformOptions};
use std::{io::Cursor, path::Path};

/// Rows of RGBA.
pub struct Bitmap {
    pub size: [u32; 2],
    pub bytes: Vec<u8>,
}

/// Any other photo stays with the browser: one that moves, one for a printer, one whose colours are said in words this
/// program does not read.
pub fn read(file: &Path, size: [u32; 2]) -> Result<Bitmap> {
    let said = |e: &dyn std::fmt::Display| format!("{}: {e}", file.display());
    let bytes = std::fs::read(file).map_err(|e| said(&e))?;
    let format = image::guess_format(&bytes).map_err(|e| said(&e))?;
    if !usual(&bytes, format) {
        return Err(said(&"an unsupported photo"));
    }
    let mut decoder = image::ImageReader::with_format(Cursor::new(&bytes), format).into_decoder().map_err(|e| said(&e))?;
    let icc = decoder.icc_profile().map_err(|e| said(&e))?;
    let turn = decoder.orientation().map_err(|e| said(&e))?;
    // Only a camera's own files are turned for sure.
    if format != ImageFormat::Jpeg && turn != Orientation::NoTransforms {
        return Err(said(&"unsupported turn"));
    }
    let mut picture = DynamicImage::ImageRgba8(DynamicImage::from_decoder(decoder).map_err(|e| said(&e))?.into_rgba8());
    picture.apply_orientation(turn);
    let picture = picture.into_rgba8();
    if [picture.width(), picture.height()] != size {
        return Err(said(&"another size than the page has"));
    }
    let mut bytes = picture.into_raw();
    if let Some(icc) = icc {
        bytes = in_srgb(bytes, &icc).map_err(|e| said(&e))?;
    }
    multiply(&mut bytes);
    Ok(Bitmap { size, bytes })
}

/// A page the browser drew.
pub fn page(base64: &str, size: [u32; 2]) -> Result<Bitmap> {
    let png = decode(base64).ok_or("a page that is no picture")?;
    let picture = image::load_from_memory_with_format(&png, ImageFormat::Png).map_err(|e| e.to_string())?.into_rgba8();
    if [picture.width(), picture.height()] != size {
        return Err("a page of another size".into());
    }
    let mut bytes = picture.into_raw();
    multiply(&mut bytes);
    Ok(Bitmap { size, bytes })
}

fn multiply(rgba: &mut [u8]) {
    for pixel in rgba.chunks_exact_mut(4) {
        let a = u16::from(pixel[3]);
        if a < 255 {
            for c in &mut pixel[..3] {
                *c = ((u16::from(*c) * a + 127) / 255) as u8;
            }
        }
    }
}

fn in_srgb(rgba: Vec<u8>, icc: &[u8]) -> Result<Vec<u8>> {
    let from = ColorProfile::new_from_slice(icc).map_err(|e| e.to_string())?;
    if from.color_space != DataColorSpace::Rgb {
        return Err("colours of another kind".into());
    }
    let options = TransformOptions { prefer_fixed_point: false, ..Default::default() };
    let way = from.create_transform_8bit(Layout::Rgba, &ColorProfile::new_srgb(), Layout::Rgba, options).map_err(|e| e.to_string())?;
    // Most say sRGB in their own words: such a photo is as it should be, and going there and back would only wear it.
    let mut some = Vec::new();
    for i in 0..=16u32 {
        let v = (i * 255 / 16) as u8;
        for (r, g, b) in [(v, v, v), (v, 0, 0), (0, v, 0), (0, 0, v), (255, v, v), (v, 255, v), (v, v, 255)] {
            some.extend([r, g, b, 255]);
        }
    }
    let mut there = vec![0; some.len()];
    way.transform(&some, &mut there).map_err(|e| e.to_string())?;
    if some.iter().zip(&there).all(|(a, b)| a.abs_diff(*b) <= 1) {
        return Ok(rgba);
    }
    let mut out = vec![0; rgba.len()];
    way.transform(&rgba, &mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

fn usual(bytes: &[u8], format: ImageFormat) -> bool {
    match format {
        ImageFormat::Png => usual_png(bytes),
        // Three colours or one: four are a printer's.
        ImageFormat::Jpeg => components(bytes).is_some_and(|n| n == 1 || n == 3),
        ImageFormat::Gif => image::codecs::gif::GifDecoder::new(Cursor::new(bytes)).is_ok_and(|d| d.into_frames().take(2).count() == 1),
        ImageFormat::WebP => image::codecs::webp::WebPDecoder::new(Cursor::new(bytes)).is_ok_and(|d| !d.has_animation()),
        _ => false,
    }
}

/// Before its first pixels: nothing that moves, and no colours said by numbers other than sRGB's own.
fn usual_png(bytes: &[u8]) -> bool {
    let (mut at, mut named, mut other) = (8, false, false);
    while let Some(head) = bytes.get(at..at + 8) {
        let long = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let Some(body) = bytes.get(at + 8..).and_then(|rest| rest.get(..long)) else { return false };
        let near = |numbers: &[u32]| {
            body.len() == 4 * numbers.len() && body.chunks_exact(4).zip(numbers).all(|(b, n)| u32::from_be_bytes([b[0], b[1], b[2], b[3]]).abs_diff(*n) <= 10)
        };
        match &head[4..8] {
            b"IDAT" => return named || !other,
            b"acTL" | b"cICP" | b"mDCV" | b"cLLI" => return false,
            b"sRGB" | b"iCCP" => named = true,
            b"gAMA" => other |= !near(&[45455]),
            b"cHRM" => other |= !near(&[31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000]),
            _ => {}
        }
        at += long + 12;
    }
    false
}

/// How many colours a JPEG's pixels are made of, by the header of its frame.
fn components(bytes: &[u8]) -> Option<u8> {
    let mut at = 2;
    loop {
        while *bytes.get(at)? == 0xff && *bytes.get(at + 1)? == 0xff {
            at += 1;
        }
        let [0xff, kind, high, low] = *bytes.get(at..at + 4)? else { return None };
        match kind {
            0xc0..=0xc2 => return bytes.get(at + 9).copied(),
            0xc3 | 0xc5..=0xc7 | 0xc9..=0xcf | 0xd8..=0xda => return None,
            _ => at += 2 + usize::from(u16::from_be_bytes([high, low])),
        }
    }
}

fn decode(base64: &str) -> Option<Vec<u8>> {
    let (mut out, mut held, mut bits) = (Vec::with_capacity(base64.len() / 4 * 3), 0u32, 0);
    for byte in base64.trim_end_matches('=').bytes() {
        let six = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        held = held << 6 | u32::from(six);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((held >> bits) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_is_read_back() {
        assert_eq!(decode("b3BlbmZpbG0=").unwrap(), b"openfilm");
        assert_eq!(decode("+/8=").unwrap(), [0xfb, 0xff]);
        assert!(decode("a b").is_none());
    }

    #[test]
    fn colours_are_multiplied_by_their_coverage() {
        let mut one = [255, 128, 1, 128, 9, 8, 7, 255, 200, 100, 50, 0];
        multiply(&mut one);
        assert_eq!(one, [128, 64, 1, 128, 9, 8, 7, 255, 0, 0, 0, 0]);
    }

    fn chunk(name: &[u8; 4], body: &[u8]) -> Vec<u8> {
        [&(body.len() as u32).to_be_bytes()[..], name, body, &[0; 4]].concat()
    }

    #[test]
    fn a_png_of_other_colours_stays_with_the_browser() {
        let png = |chunks: &[Vec<u8>]| [&[0; 8][..], &chunks.concat(), &chunk(b"IDAT", &[0])].concat();
        let gamma = |n: u32| chunk(b"gAMA", &n.to_be_bytes());
        assert!(usual_png(&png(&[])));
        assert!(usual_png(&png(&[gamma(45455)])));
        assert!(!usual_png(&png(&[gamma(100000)])));
        assert!(usual_png(&png(&[gamma(100000), chunk(b"sRGB", &[0])])));
        assert!(!usual_png(&png(&[chunk(b"acTL", &[0; 8])])));
        assert!(!usual_png(&[0; 30]));
    }

    #[test]
    fn a_jpeg_says_how_many_colours_it_has() {
        let frame = |n: u8| vec![0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8, 0, 9, 0, 9, n, 0, 0, 0, 0];
        assert_eq!(components(&frame(3)), Some(3));
        assert_eq!(components(&frame(4)), Some(4));
        assert_eq!(components(&[0xff, 0xd8, 0xff, 0xda, 0, 2]), None);
    }
}

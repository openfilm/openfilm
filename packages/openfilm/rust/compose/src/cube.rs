//! The tables a clip's colours go through: .cube files, one after another in one buffer.
use crate::list::Result;
use std::path::{Path, PathBuf};

pub struct Cubes {
    /// How many colours each table has along an edge; nought for none.
    pub edges: [u32; 4],
    pub values: Vec<f32>,
}

pub fn read(files: &[PathBuf]) -> Result<Cubes> {
    let mut cubes = Cubes { edges: [0; 4], values: Vec::new() };
    for (i, file) in files.iter().enumerate() {
        cubes.edges[i] = one(file, &mut cubes.values).ok_or_else(|| format!("no table in {}", file.display()))?;
    }
    Ok(cubes)
}

/// A line of words, then three numbers a line. The planner has looked at the words.
fn one(file: &Path, values: &mut Vec<f32>) -> Option<u32> {
    let text = std::fs::read_to_string(file).ok()?;
    let (begins, mut edge) = (values.len(), 0u32);
    for line in text.split(['\n', '\r']) {
        let line = line.trim();
        match line.as_bytes().first() {
            None | Some(b'#') => {}
            Some(b'A'..=b'Z') => {
                if let Some(n) = line.strip_prefix("LUT_3D_SIZE") {
                    edge = n.trim().parse().ok().filter(|n| (2..=129).contains(n) && values.len() == begins)?;
                    values.reserve(edge.pow(3) as usize * 3);
                }
            }
            Some(_) => {
                for word in line.split_ascii_whitespace() {
                    values.push(word.parse::<f32>().ok().filter(|v| v.is_finite())?);
                }
                if values.len() - begins > edge.pow(3) as usize * 3 {
                    return None;
                }
            }
        }
    }
    (edge > 0 && values.len() - begins == edge.pow(3) as usize * 3).then_some(edge)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_has_a_colour_for_every_corner() {
        let dir = std::env::temp_dir().join(format!("openfilm-compose-cube-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("two.cube");
        let corners: String = (0..8).map(|i| format!("{} {} {}\n", i & 1, i >> 1 & 1, i >> 2)).collect();
        std::fs::write(&file, format!("# made here\nTITLE \"two\"\nLUT_3D_SIZE 2\r\nDOMAIN_MIN 0 0 0\n{corners}")).unwrap();
        let cubes = read(&[file.clone(), file.clone()]).unwrap();
        assert_eq!(cubes.edges, [2, 2, 0, 0]);
        assert_eq!(cubes.values.len(), 48);
        assert_eq!(&cubes.values[21..27], &[1.0, 1.0, 1.0, 0.0, 0.0, 0.0]);
        std::fs::write(&file, "LUT_3D_SIZE 2\n0 0 0\n").unwrap();
        assert!(read(&[file]).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

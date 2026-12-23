//! Fonts and colors that come from files: the fixed-width fonts of the system,
//! those in the `fonts` folder next to the other MobaRust data, and color
//! schemes the user imports.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

use fontdb::{Database, FaceInfo, Style};
use serde::Serialize;
use tauri::{State, ipc::Response};

use crate::{external, session_log::create_private_folder};

const MAX_FONT_FILES: usize = 64;
const MAX_FONT_BYTES: u64 = 32 * 1024 * 1024;
const MAX_SCHEME_BYTES: u64 = 4 * 1024 * 1024;

pub struct FontsFolder(pub PathBuf);

#[derive(Serialize)]
pub struct TerminalFonts {
    installed: Vec<String>,
    folder: Vec<FontFile>,
    /// Why files in the folder cannot be used.
    problems: Vec<String>,
}

/// One face of a family, for a style sheet.
#[derive(Debug, PartialEq, Serialize)]
pub struct FontFile {
    file: String,
    family: String,
    weight: String,
    style: &'static str,
}

#[tauri::command]
pub async fn terminal_fonts(folder: State<'_, FontsFolder>) -> Result<TerminalFonts, String> {
    let path = folder.0.clone();
    background(move || {
        let (folder, problems) = font_files(&path);
        TerminalFonts {
            installed: installed_fonts(),
            folder,
            problems,
        }
    })
    .await
}

/// The faces of one family in the `fonts` folder.
#[tauri::command]
pub async fn terminal_font_faces(
    folder: State<'_, FontsFolder>,
    family: String,
) -> Result<Vec<FontFile>, String> {
    let path = folder.0.clone();
    let mut files = background(move || font_files(&path).0).await?;
    files.retain(|file| file.family == family);
    Ok(files)
}

/// The content of one font file. The web view cannot read files by itself.
#[tauri::command]
pub async fn terminal_font_data(
    folder: State<'_, FontsFolder>,
    file: String,
) -> Result<Response, String> {
    let path = folder.0.clone();
    background(move || read_font(&path, &file).map(|(data, _)| Response::new(data))).await?
}

#[tauri::command]
pub fn terminal_fonts_open_folder(folder: State<'_, FontsFolder>) -> Result<(), String> {
    create_private_folder(&folder.0)
        .map_err(|error| format!("The fonts folder could not be created: {error}."))?;
    external::open_folder(&folder.0)
}

/// Asks for a file with colors and gives its name and text to the interface.
#[tauri::command]
pub async fn color_scheme_open(window: tauri::Window) -> Result<Option<(String, String)>, String> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Import terminal colors")
        .add_filter("Color schemes", &["itermcolors", "json"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    background(move || {
        let size = fs::metadata(&path).map_or(0, |metadata| metadata.len());
        if size > MAX_SCHEME_BYTES {
            return Err("The file is larger than 4 MB.".to_owned());
        }
        let text = fs::read_to_string(&path)
            .map_err(|error| format!("The file could not be read: {error}."))?;
        let name = path.file_stem().unwrap_or_default().to_string_lossy();
        Ok(Some((name.into_owned(), text)))
    })
    .await?
}

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())
}

fn installed_fonts() -> Vec<String> {
    let mut database = Database::new();
    database.load_system_fonts();
    let mut families = BTreeMap::new();
    for face in database.faces() {
        // macOS hides the names that begin with a dot.
        if let Some(name) = family(face).filter(|name| !name.starts_with('.')) {
            families.entry(name).or_insert(face.id);
        }
    }
    families
        .into_iter()
        .filter(|(_, id)| {
            database
                .with_face_data(*id, |data, index| fixed_width_face(data, index).is_some())
                .unwrap_or(false)
        })
        .map(|(name, _)| name.to_owned())
        .collect()
}

fn font_files(folder: &Path) -> (Vec<FontFile>, Vec<String>) {
    let mut names: Vec<String> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| is_font_name(name))
        .collect();
    names.sort_unstable();
    let (mut files, mut problems) = (Vec::new(), Vec::new());
    if names.len() > MAX_FONT_FILES {
        problems.push(format!("Only the first {MAX_FONT_FILES} files are used."));
        names.truncate(MAX_FONT_FILES);
    }
    for name in names {
        match read_font(folder, &name) {
            Ok((_, file)) => files.push(file),
            Err(problem) => problems.push(problem),
        }
    }
    (files, problems)
}

fn is_font_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    // macOS writes ._files next to the real ones on some drives.
    !name.starts_with('.')
        && !name.contains(['/', '\\', ':'])
        && (name.ends_with(".ttf") || name.ends_with(".otf"))
}

fn read_font(folder: &Path, name: &str) -> Result<(Vec<u8>, FontFile), String> {
    if !is_font_name(name) {
        return Err("This is not a font file.".into());
    }
    let path = folder.join(name);
    let unreadable = |error| format!("{name} could not be read: {error}.");
    let metadata = fs::metadata(&path).map_err(unreadable)?;
    if !metadata.is_file() {
        return Err(format!("{name} is not a font file."));
    }
    if metadata.len() > MAX_FONT_BYTES {
        return Err(format!("{name} is larger than 32 MB."));
    }
    let data = fs::read(&path).map_err(unreadable)?;
    let mut database = Database::new();
    database.load_font_data(data.clone());
    let mut faces = database.faces();
    let (Some(face), None) = (faces.next(), faces.next()) else {
        return Err(format!("{name} is not a font file."));
    };
    let family = family(face).ok_or_else(|| format!("{name} has no usable name."))?;
    let weights = fixed_width_face(&data, face.index)
        .ok_or_else(|| format!("{name} is not a fixed-width font."))?;
    let file = FontFile {
        file: name.to_owned(),
        family: family.to_owned(),
        weight: weights.unwrap_or_else(|| face.weight.0.to_string()),
        style: match face.style {
            Style::Normal => "normal",
            Style::Italic => "italic",
            Style::Oblique => "oblique",
        },
    };
    Ok((data, file))
}

/// The name a style sheet uses for the font.
fn family(face: &FaceInfo) -> Option<&str> {
    let (name, _) = face.families.first()?;
    let valid = !name.trim().is_empty() && name.len() <= 200 && !name.chars().any(char::is_control);
    valid.then_some(name)
}

/// Whether Latin characters are equally wide. The flag in the file is not
/// reliable, for example for fonts that also have wide characters. Holds the
/// range of weights for a font that has one.
fn fixed_width_face(data: &[u8], index: u32) -> Option<Option<String>> {
    let face = ttf_parser::Face::parse(data, index).ok()?;
    let width = |character| face.glyph_hor_advance(face.glyph_index(character)?);
    let first = width('i').filter(|width| *width > 0)?;
    "W0m. ".chars().all(|c| width(c) == Some(first)).then(|| {
        let weight = ttf_parser::Tag::from_bytes(b"wght");
        face.variation_axes()
            .into_iter()
            .find(|axis| axis.tag == weight)
            .map(|axis| format!("{} {}", axis.min_value, axis.max_value))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The smallest font that can be read: ASCII only, without outlines.
    fn font(name: &str, width_of_w: u16) -> Vec<u8> {
        let bytes = |values: &[u16]| values.iter().flat_map(|v| v.to_be_bytes()).collect();
        let text: Vec<u16> = name.encode_utf16().collect();
        let length = 2 * text.len() as u16;
        let widths: Vec<u16> = (0..128)
            .flat_map(|glyph| [if glyph == 'W' as u16 { width_of_w } else { 600 }, 0])
            .collect();
        let mut head = [0; 27];
        head[..10].copy_from_slice(&[1, 0, 0, 0, 0, 0, 0x5f0f, 0x3cf5, 0, 1000]);
        let mut hhea = [0; 18];
        hhea[..6].copy_from_slice(&[1, 0, 800, 200, 0, 1200]);
        hhea[17] = 128;
        // Each character has the glyph with its own number.
        let cmap = [
            0, 1, 3, 1, 0, 12, 4, 32, 0, 4, 4, 1, 0, 0x7f, 0xffff, 0, 0x20, 0xffff, 0, 1, 0, 0,
        ];
        let tables: [(&[u8; 4], Vec<u8>); 6] = [
            (b"cmap", bytes(&cmap)),
            (b"head", bytes(&head)),
            (b"hhea", bytes(&hhea)),
            (b"hmtx", bytes(&widths)),
            (b"maxp", bytes(&[0, 0x5000, 128])),
            (
                b"name",
                bytes(
                    &[
                        &[
                            0, 2, 30, 3, 1, 0x409, 1, length, 0, 3, 1, 0x409, 6, length, 0,
                        ],
                        &text[..],
                    ]
                    .concat(),
                ),
            ),
        ];
        let mut data: Vec<u8> = bytes(&[1, 0, 6, 64, 2, 32]);
        let mut offset = 12 + 16 * tables.len();
        for (tag, table) in &tables {
            data.extend(*tag);
            data.extend([0; 4]);
            data.extend((offset as u32).to_be_bytes());
            data.extend((table.len() as u32).to_be_bytes());
            offset += table.len().next_multiple_of(4);
        }
        for (_, table) in &tables {
            data.extend(table);
            data.resize(data.len().next_multiple_of(4), 0);
        }
        data
    }

    #[test]
    fn only_fixed_width_fonts_in_the_folder_are_used() {
        let folder = tempfile::tempdir().unwrap();
        let write = |name: &str, data: &[u8]| fs::write(folder.path().join(name), data).unwrap();
        write("b.TTF", &font("Lab Mono", 600));
        write("a.otf", &font("Lab Text", 1200));
        write("c.ttf", b"no font");
        write("notes.txt", b"text");
        write("._b.ttf", b"");
        let (files, problems) = font_files(folder.path());
        assert_eq!(
            files,
            [FontFile {
                file: "b.TTF".into(),
                family: "Lab Mono".into(),
                weight: "400".into(),
                style: "normal"
            }]
        );
        assert_eq!(
            problems,
            [
                "a.otf is not a fixed-width font.",
                "c.ttf is not a font file."
            ]
        );
        for name in ["../b.ttf", "notes.txt", "/etc/passwd", "C:\\x.ttf", "d.ttf"] {
            assert!(read_font(folder.path(), name).is_err(), "{name}");
        }
        for index in 0..70 {
            write(&format!("m{index}.ttf"), b"");
        }
        assert!(font_files(folder.path()).1[0].contains("first 64"));
        assert!(font_files(&folder.path().join("missing")).0.is_empty());
    }
}

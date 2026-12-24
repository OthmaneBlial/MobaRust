//! What a helper reports besides its state: parts of the screen, the pointer,
//! files, and why a connection stopped.

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::{HelperEvent, HelperProtocolError, MAX_FRAMEBUFFER_BYTES};

/// The largest pointer picture of the protocols.
pub const MAX_CURSOR_SIDE: u16 = 384;
/// How many names of files one event carries, and how many paths one command.
pub const MAX_OFFERED_FILES: usize = 1000;

/// A rectangle of the screen, in pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Area {
    pub x: u16,
    pub y: u16,
    pub width: u16,
    pub height: u16,
}

impl Area {
    pub fn whole(width: u16, height: u16) -> Self {
        Self {
            x: 0,
            y: 0,
            width,
            height,
        }
    }

    pub fn pixels(self) -> usize {
        usize::from(self.width) * usize::from(self.height)
    }

    pub fn fits(self, width: u16, height: u16) -> bool {
        self.width > 0
            && self.height > 0
            && u32::from(self.x) + u32::from(self.width) <= u32::from(width)
            && u32::from(self.y) + u32::from(self.height) <= u32::from(height)
    }

    /// The smallest rectangle around both.
    pub fn with(self, other: Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Self {
            x,
            y,
            width: (self.x + self.width).max(other.x + other.width) - x,
            height: (self.y + self.height).max(other.y + other.height) - y,
        }
    }
}

/// Cuts an area into events that fit the wire. `pixels` holds the RGBA of the area alone.
pub fn framebuffer_events(
    width: u16,
    height: u16,
    area: Area,
    pixels: Vec<u8>,
) -> Result<Vec<HelperEvent>, HelperProtocolError> {
    let row = usize::from(area.width) * 4;
    if !area.fits(width, height) || pixels.len() != area.pixels() * 4 {
        return Err(HelperProtocolError::InvalidFramebuffer {
            expected: area.pixels() * 4,
            actual: pixels.len(),
        });
    }
    if pixels.len() <= MAX_FRAMEBUFFER_BYTES {
        return Ok(vec![HelperEvent::Framebuffer {
            width,
            height,
            area,
            pixels,
        }]);
    }
    let rows = MAX_FRAMEBUFFER_BYTES / row;
    Ok(pixels
        .chunks(rows * row)
        .zip(0u16..)
        .map(|(part, index)| HelperEvent::Framebuffer {
            width,
            height,
            area: Area {
                x: area.x,
                y: area.y + index * rows as u16,
                width: area.width,
                height: (part.len() / row) as u16,
            },
            pixels: part.to_vec(),
        })
        .collect())
}

/// How the pointer looks on the remote side.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum CursorShape {
    Default,
    Hidden,
    #[serde(rename_all = "camelCase")]
    Picture {
        width: u16,
        height: u16,
        hotspot_x: u16,
        hotspot_y: u16,
        /// RGBA as hexadecimal digits.
        pixels: String,
    },
}

impl CursorShape {
    pub fn picture(
        width: u16,
        height: u16,
        hotspot_x: u16,
        hotspot_y: u16,
        rgba: &[u8],
    ) -> Option<Self> {
        const DIGITS: &[u8; 16] = b"0123456789abcdef";
        let shape = Self::Picture {
            width,
            height,
            hotspot_x: hotspot_x.min(width.saturating_sub(1)),
            hotspot_y: hotspot_y.min(height.saturating_sub(1)),
            pixels: rgba
                .iter()
                .flat_map(|byte| [byte >> 4, byte & 15])
                .map(|digit| char::from(DIGITS[usize::from(digit)]))
                .collect(),
        };
        shape.is_valid().then_some(shape)
    }

    pub(crate) fn is_valid(&self) -> bool {
        let Self::Picture {
            width,
            height,
            hotspot_x,
            hotspot_y,
            pixels,
        } = self
        else {
            return true;
        };
        (1..=MAX_CURSOR_SIDE).contains(width)
            && (1..=MAX_CURSOR_SIDE).contains(height)
            && hotspot_x < width
            && hotspot_y < height
            && pixels.len() == usize::from(*width) * usize::from(*height) * 8
            && pixels.bytes().all(|byte| byte.is_ascii_hexdigit())
    }
}

impl fmt::Debug for CursorShape {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Default => formatter.write_str("Default"),
            Self::Hidden => formatter.write_str("Hidden"),
            Self::Picture { width, height, .. } => write!(formatter, "Picture({width}x{height})"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Refusal {
    /// This computer does not trust the certificate. `changed`: another one was trusted before.
    Certificate {
        fingerprint: String,
        reason: String,
        changed: bool,
    },
    /// The server offers no encryption, and nothing else protects the way to it.
    Unencrypted,
    /// The server wants a password, or another one.
    #[serde(rename_all = "camelCase")]
    SignIn { again: bool, needs_name: bool },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileOffer {
    pub name: String,
    pub size: Option<u64>,
    pub folder: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{decode_event_frame, encode_event_frame};

    #[test]
    fn a_large_screen_travels_in_pieces_that_cover_it_exactly() {
        let (width, height) = (3840, 2160);
        let pixels: Vec<u8> = (0..usize::from(width) * usize::from(height))
            .flat_map(|index| (index as u32).to_be_bytes())
            .collect();
        let events =
            framebuffer_events(width, height, Area::whole(width, height), pixels.clone()).unwrap();
        assert_eq!(events.len(), 4);
        let mut whole = Vec::new();
        for event in &events {
            let frame = encode_event_frame(event).unwrap();
            let HelperEvent::Framebuffer { area, pixels, .. } = decode_event_frame(&frame).unwrap()
            else {
                panic!("a part of the screen")
            };
            assert_eq!(usize::from(area.y) * usize::from(width) * 4, whole.len());
            whole.extend_from_slice(&pixels);
        }
        assert!(whole == pixels);
    }

    #[test]
    fn a_part_outside_of_the_screen_is_refused() {
        let area = Area {
            x: 300,
            y: 0,
            width: 40,
            height: 10,
        };
        assert!(framebuffer_events(320, 200, area, vec![0; 1600]).is_err());
        assert!(framebuffer_events(340, 200, area, vec![0; 1600]).is_ok());
        assert!(framebuffer_events(340, 200, area, vec![0; 1596]).is_err());
        assert_eq!(
            area.with(Area::whole(10, 20)),
            Area {
                x: 0,
                y: 0,
                width: 340,
                height: 20
            }
        );
    }

    #[test]
    fn a_pointer_needs_a_whole_picture() {
        let shape = CursorShape::picture(2, 1, 9, 0, &[255, 0, 1, 2, 3, 4, 5, 6]).unwrap();
        let CursorShape::Picture {
            hotspot_x, pixels, ..
        } = &shape
        else {
            panic!("a picture")
        };
        assert_eq!((*hotspot_x, pixels.as_str()), (1, "ff00010203040506"));
        let event = HelperEvent::Cursor {
            shape: shape.clone(),
        };
        let frame = encode_event_frame(&event).unwrap();
        assert_eq!(decode_event_frame(&frame).unwrap(), event);
        assert_eq!(CursorShape::picture(2, 2, 0, 0, &[0; 8]), None);
        assert_eq!(CursorShape::picture(0, 0, 0, 0, &[]), None);
        assert_eq!(CursorShape::picture(385, 1, 0, 0, &[0; 385 * 4]), None);
    }
}

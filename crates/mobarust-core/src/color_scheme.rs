//! Terminal colors the user made or imported.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

const MAX_SCHEMES: usize = 200;
const MAX_NAME_LENGTH: usize = 80;

/// Every color is written as `#rrggbb`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColorScheme {
    /// Sessions refer to it, so the name can change.
    pub id: Uuid,
    pub name: String,
    pub foreground: String,
    pub background: String,
    pub cursor: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection: Option<String>,
    /// Black, red, green, yellow, blue, magenta, cyan and white, then the bright ones.
    pub colors: [String; 16],
}

impl ColorScheme {
    pub fn validate_all(schemes: &[Self]) -> Result<(), &'static str> {
        if schemes.len() > MAX_SCHEMES {
            return Err("only 200 color schemes can be saved");
        }
        let mut ids = HashSet::new();
        for scheme in schemes {
            if !valid_scheme_name(&scheme.name) {
                return Err("a color scheme needs a name of up to 80 characters");
            }
            if !ids.insert(scheme.id) {
                return Err("two color schemes have the same id");
            }
            let colors = [&scheme.foreground, &scheme.background, &scheme.cursor]
                .into_iter()
                .chain(&scheme.selection)
                .chain(&scheme.colors);
            for color in colors {
                let valid = color.strip_prefix('#').is_some_and(|digits| {
                    digits.len() == 6 && digits.bytes().all(|digit| digit.is_ascii_hexdigit())
                });
                if !valid {
                    return Err("a color must look like #1a2b3c");
                }
            }
        }
        Ok(())
    }
}

fn valid_scheme_name(name: &str) -> bool {
    !name.is_empty()
        && name.trim() == name
        && name.chars().count() <= MAX_NAME_LENGTH
        && !name.chars().any(char::is_control)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scheme(name: &str) -> ColorScheme {
        ColorScheme {
            id: Uuid::new_v4(),
            name: name.into(),
            foreground: "#ffffff".into(),
            background: "#000000".into(),
            cursor: "#FF8800".into(),
            selection: None,
            colors: std::array::from_fn(|_| "#123456".into()),
        }
    }

    #[test]
    fn color_schemes_need_a_name_and_plain_colors() {
        let valid = |schemes: &[ColorScheme]| ColorScheme::validate_all(schemes).is_ok();
        let night = scheme("Night");
        assert!(valid(&[
            night.clone(),
            scheme("Night"),
            scheme("Day \u{e9}")
        ]));
        assert!(!valid(&[night.clone(), night]));
        for name in ["", " Night", "Ni\nght", &"n".repeat(81)] {
            assert!(!valid(&[scheme(name)]), "{name:?}");
        }
        for color in [
            "",
            "#fff",
            "123456",
            "#12345g",
            "red",
            "#1234567",
            "#12345\u{e9}",
        ] {
            let mut wrong = scheme("Night");
            wrong.colors[15] = color.into();
            assert!(!valid(&[wrong]), "{color:?}");
        }
        let mut wrong = scheme("Night");
        wrong.selection = Some("url(x)".into());
        assert!(!valid(&[wrong]));
        let many: Vec<_> = (0..201).map(|n| scheme(&n.to_string())).collect();
        assert!(!valid(&many));
        assert!(valid(&many[..200]));
    }
}

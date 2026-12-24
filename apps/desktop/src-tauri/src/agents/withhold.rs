//! What a tool must not see in the output of a server, and what the user must
//! see in a command.

use std::sync::{Mutex, PoisonError};

use mobarust_vault::{CredentialId, CredentialLookup, SecretMaterial, VaultError};

const WITHHELD: &str = "[withheld by MobaRust]";

/// Hands out secrets and remembers them until the output was checked.
pub struct Remembering<'a> {
    pub inner: &'a dyn CredentialLookup,
    pub seen: Mutex<Vec<SecretMaterial>>,
}

impl CredentialLookup for Remembering<'_> {
    fn get(&self, credential_id: &CredentialId) -> Result<SecretMaterial, VaultError> {
        let secret = self.inner.get(credential_id)?;
        self.seen
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(SecretMaterial::new(secret.as_str()));
        Ok(secret)
    }
}

/// Plain text without the given secrets and without private keys.
pub fn withhold(text: &str, secrets: &[SecretMaterial]) -> String {
    let mut text: String = text
        .chars()
        .filter(|character| !character.is_control() || matches!(character, '\n' | '\t'))
        .collect();
    let mut known: Vec<&str> = secrets
        .iter()
        .map(|secret| secret.as_str().trim())
        // Shorter ones would also remove ordinary words.
        .filter(|secret| secret.len() >= 4)
        .collect();
    known.sort_unstable_by_key(|secret| std::cmp::Reverse(secret.len()));
    for secret in known {
        text = text.replace(secret, WITHHELD);
    }
    let mut inside = false;
    let mut kept = Vec::new();
    for line in text.split('\n') {
        let begins = line.contains("-----BEGIN ") && line.contains("PRIVATE KEY");
        if begins {
            kept.push(WITHHELD);
        } else if !inside {
            kept.push(line);
        }
        inside = (inside || begins) && !line.contains("-----END ");
    }
    kept.join("\n")
}

/// Characters that look like nothing or change the order of the text, so the
/// user would approve something else than what runs.
pub fn hides_something(command: &str) -> bool {
    command.chars().any(|character| {
        character.is_control() && !matches!(character, '\n' | '\t')
            || matches!(character, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}'
                | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'
                | '\u{fff9}'..='\u{fffb}' | '\u{e0000}'..='\u{e007f}')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_and_private_keys_stay_here() {
        let secrets = [
            SecretMaterial::new("hunter2"),
            SecretMaterial::new("hunter2-long"),
            SecretMaterial::new("ab"),
        ];
        assert_eq!(
            withhold("a hunter2-long b hunter2 ab\r\n\x1b[31mred", &secrets),
            format!("a {WITHHELD} b {WITHHELD} ab\n[31mred")
        );
        let begin = format!("-----BEGIN {} KEY-----", "OPENSSH PRIVATE");
        let end = format!("-----END {} KEY-----", "OPENSSH PRIVATE");
        assert_eq!(
            withhold(&format!("x\n{begin}\nabc\ndef\n{end}\ny"), &[]),
            format!("x\n{WITHHELD}\ny")
        );
        // Cut off by the output limit, or all on one line.
        assert_eq!(withhold(&format!("{begin}\nabc"), &[]), WITHHELD);
        assert_eq!(
            withhold(&format!("k={begin}abc{end}\ny"), &[]),
            format!("{WITHHELD}\ny")
        );
    }

    #[test]
    fn hidden_characters_are_found() {
        assert!(!hides_something("echo 'h\u{e9}llo' |\n\twc -l"));
        for text in ["ls\rrm x", "ls \u{202e}x", "ls\u{200b}", "\x1b[2K", "a\0"] {
            assert!(hides_something(text), "{text:?}");
        }
    }
}

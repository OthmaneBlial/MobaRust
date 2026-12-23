//! Runs the sign-in steps of a session. The secrets stay in this process.

use mobarust_core::SignInStep;
use mobarust_vault::{CredentialId, CredentialLookup};
use std::collections::VecDeque;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

const STEP_TIME: Duration = Duration::from_secs(30);
/// A prompt is at the end of the output, so a little of it is enough.
const TAIL: usize = 4096;

pub struct SignIn {
    /// What to wait for in lower case, and what to send then.
    steps: VecDeque<(String, Zeroizing<String>)>,
    total: usize,
    tail: Vec<u8>,
    pub deadline: Instant,
}

impl SignIn {
    pub fn new(steps: &[SignInStep], vault: &dyn CredentialLookup) -> Result<Option<Self>, String> {
        if steps.is_empty() {
            return Ok(None);
        }
        if !mobarust_core::sign_in_steps_are_valid(steps) {
            return Err("The sign-in steps of this session are not valid.".into());
        }
        let steps: VecDeque<_> = steps
            .iter()
            .map(|step| {
                let answer = match &step.credential_ref {
                    Some(id) => CredentialId::new(id)
                        .and_then(|id| vault.get(&id))
                        .map(|secret| secret.into_zeroizing())
                        .map_err(|error| format!("The sign-in steps did not start. {error}"))?,
                    None => Zeroizing::new(step.send.clone()),
                };
                Ok((step.wait_for.trim().to_lowercase(), answer))
            })
            .collect::<Result<_, String>>()?;
        Ok(Some(Self {
            total: steps.len(),
            steps,
            tail: Vec::new(),
            deadline: Instant::now() + STEP_TIME,
        }))
    }

    /// Takes output and returns the answer when its text appeared.
    pub fn answer(&mut self, output: &[u8]) -> Option<Vec<u8>> {
        self.tail.extend_from_slice(output);
        let extra = self.tail.len().saturating_sub(TAIL);
        self.tail.drain(..extra);
        let (wait_for, _) = self.steps.front()?;
        if !plain_text(&self.tail).to_lowercase().contains(wait_for) {
            return None;
        }
        self.tail.clear();
        self.deadline = Instant::now() + STEP_TIME;
        let (_, answer) = self.steps.pop_front()?;
        let mut line = answer.as_bytes().to_vec();
        line.push(b'\r');
        Some(line)
    }

    pub fn is_done(&self) -> bool {
        self.steps.is_empty()
    }

    /// Why the steps ended early.
    pub fn stopped(&self) -> String {
        let (wait_for, _) = self.steps.front().cloned().unwrap_or_default();
        format!(
            "MobaRust: sign-in step {} of {} stopped. “{wait_for}” did not appear within {} seconds.",
            self.total - self.steps.len() + 1,
            self.total,
            STEP_TIME.as_secs(),
        )
    }
}

/// The text without the escape sequences for colors and titles.
fn plain_text(bytes: &[u8]) -> String {
    let mut text = Vec::with_capacity(bytes.len());
    let mut rest = bytes.iter().copied().peekable();
    while let Some(byte) = rest.next() {
        if byte != 0x1b {
            text.push(byte);
            continue;
        }
        match rest.next() {
            Some(b'[') => {
                while rest
                    .next()
                    .is_some_and(|byte| !(0x40..=0x7e).contains(&byte))
                {}
            }
            Some(b']') => {
                while let Some(byte) = rest.next() {
                    if byte == 7 || (byte == 0x1b && rest.next_if_eq(&b'\\').is_some()) {
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    String::from_utf8_lossy(&text).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use mobarust_vault::{SecretMaterial, VaultError};

    struct Vault;
    impl CredentialLookup for Vault {
        fn get(&self, id: &CredentialId) -> Result<SecretMaterial, VaultError> {
            match id.as_str() {
                "enable" => Ok(SecretMaterial::new("fixture-secret")),
                _ => Err(VaultError::InvalidCredentialId),
            }
        }
    }

    fn step(wait_for: &str, send: &str, secret: Option<&str>) -> SignInStep {
        SignInStep {
            wait_for: wait_for.into(),
            send: send.into(),
            credential_ref: secret.map(Into::into),
        }
    }

    #[test]
    fn each_step_waits_for_its_own_text() {
        let steps = [
            step("router>", "enable", None),
            step("Password:", "", Some("enable")),
            step("password:", "", None),
        ];
        let mut run = SignIn::new(&steps, &Vault).unwrap().unwrap();
        assert_eq!(run.answer(b"Password: is not first. rou"), None);
        assert_eq!(
            run.answer(b"\x1b]0;title\x07\x1b[1mt\x1b[0mer>").as_deref(),
            Some(&b"enable\r"[..])
        );
        // The echo of the first answer has no prompt in it.
        assert_eq!(run.answer(b"enable\r\n"), None);
        assert_eq!(
            run.answer(b"PASSWORD: ").as_deref(),
            Some(&b"fixture-secret\r"[..])
        );
        // The text that was already answered does not count twice.
        assert_eq!(run.answer(b"\r\nrouter# "), None);
        assert!(run.stopped().contains("step 3 of 3"));
        assert!(!run.stopped().contains("fixture"));
        assert_eq!(run.answer(b"password:").as_deref(), Some(&b"\r"[..]));
        assert!(run.is_done());
    }

    #[test]
    fn a_missing_secret_or_a_broken_step_starts_nothing() {
        assert!(SignIn::new(&[], &Vault).unwrap().is_none());
        assert!(SignIn::new(&[step("a", "", Some("other"))], &Vault).is_err());
        assert!(SignIn::new(&[step(" ", "x", None)], &Vault).is_err());
        assert!(SignIn::new(&[step("a", "x\ry", None)], &Vault).is_err());
    }
}

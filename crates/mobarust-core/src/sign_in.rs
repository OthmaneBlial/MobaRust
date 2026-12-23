//! Steps that answer the questions of a server after the connection.

use serde::{Deserialize, Serialize};

pub const MAX_SIGN_IN_STEPS: usize = 20;

/// Waits for a text, then sends a line: `send`, or the saved secret named by
/// `credential_ref`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SignInStep {
    pub wait_for: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub send: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential_ref: Option<String>,
}

pub fn sign_in_steps_are_valid(steps: &[SignInStep]) -> bool {
    let line = |text: &str| text.len() <= 1000 && !text.chars().any(char::is_control);
    steps.len() <= MAX_SIGN_IN_STEPS
        && steps.iter().all(|step| {
            !step.wait_for.trim().is_empty()
                && line(&step.wait_for)
                && line(&step.send)
                && step
                    .credential_ref
                    .as_deref()
                    .is_none_or(|id| !id.is_empty() && line(id) && step.send.is_empty())
        })
}

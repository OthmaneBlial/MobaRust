//! SHA-256 of files on the server, read by the server itself.

use std::pin::Pin;
use std::sync::atomic::Ordering;
use std::task::{Context, Poll};
use std::time::Duration;

use russh::{Channel, ChannelMsg, client};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

use crate::{SshConnection, hex_digest};

/// Slowest reading speed a server gets before a check is given up.
const SLOWEST_BYTES_PER_SECOND: u64 = 5 * 1024 * 1024;
const ANSWER_LIMIT: usize = 64 * 1024;

/// Reads "length, path" line pairs and answers each with one marked line. It
/// holds no single quote, so every login shell passes it on unchanged. The
/// marks tell answers from text a login script prints.
const SCRIPT: &str = r#"t=; if command -v sha256sum >/dev/null 2>&1; then t="sha256sum"; elif command -v shasum >/dev/null 2>&1; then t="shasum -a 256"; fi; if [ -z "$t" ]; then echo mobarust-none; exit; fi; echo mobarust-ready; while IFS= read -r n && IFS= read -r f; do if [ -f "$f" ] && [ -r "$f" ]; then h=$(head -c "$n" < "$f" 2>/dev/null | $t); echo "mobarust-sum ${h%% *}"; else echo "mobarust-sum -"; fi; done"#;

/// A running helper on the server that hashes one file after another.
pub struct RemoteHasher {
    channel: Channel<client::Msg>,
    received: Vec<u8>,
}

impl SshConnection {
    /// `None` when the server has no SHA-256 program or runs no commands.
    pub async fn open_hasher(&self) -> Option<RemoteHasher> {
        if self.no_hasher.load(Ordering::Relaxed) {
            return None;
        }
        let limit = Duration::from_secs(8);
        let channel = tokio::time::timeout(limit, self.handle.channel_open_session())
            .await
            .ok()?
            .ok()?;
        let mut hasher = RemoteHasher {
            channel,
            received: Vec::new(),
        };
        let command = format!("sh -c '{SCRIPT}'").into_bytes();
        let ready = tokio::time::timeout(limit, async {
            hasher.channel.exec(true, command).await.ok()?;
            hasher.answer().await
        })
        .await;
        if matches!(ready, Ok(Some(answer)) if answer == "ready") {
            return Some(hasher);
        }
        self.no_hasher.store(true, Ordering::Relaxed);
        hasher.close().await;
        None
    }
}

/// The helper did not answer as expected and must be dropped.
#[derive(Debug)]
pub struct HasherOutOfStep;

impl RemoteHasher {
    /// The hash of the first `length` bytes, so a log that grew meanwhile still
    /// compares.
    pub async fn sha256(
        &mut self,
        path: &str,
        length: u64,
    ) -> Result<Option<String>, HasherOutOfStep> {
        if path.contains(['\n', '\r', '\0']) {
            return Ok(None);
        }
        let limit = Duration::from_secs(30 + length / SLOWEST_BYTES_PER_SECOND);
        tokio::time::timeout(limit, async {
            // A relative path starting with "-" is safe: it is only redirected.
            self.channel
                .data(format!("{length}\n{path}\n").as_bytes())
                .await
                .map_err(|_| HasherOutOfStep)?;
            let answer = self.answer().await.ok_or(HasherOutOfStep)?;
            let sum = answer.strip_prefix("sum ").ok_or(HasherOutOfStep)?;
            Ok(
                (sum.len() == 64 && sum.bytes().all(|byte| byte.is_ascii_hexdigit()))
                    .then(|| sum.to_ascii_lowercase()),
            )
        })
        .await
        .map_err(|_| HasherOutOfStep)?
    }

    async fn answer(&mut self) -> Option<String> {
        loop {
            while let Some(end) = self.received.iter().position(|byte| *byte == b'\n') {
                let line = self.received.drain(..=end).collect::<Vec<_>>();
                let line = String::from_utf8_lossy(&line);
                if let Some(answer) = line.trim_end().strip_prefix("mobarust-") {
                    return Some(answer.to_owned());
                }
            }
            match self.channel.wait().await? {
                ChannelMsg::Data { data } => {
                    if self.received.len().saturating_add(data.len()) > ANSWER_LIMIT {
                        return None;
                    }
                    self.received.extend_from_slice(&data);
                }
                ChannelMsg::Failure | ChannelMsg::Close => return None,
                _ => {}
            }
        }
    }

    pub async fn close(self) {
        let _ = self.channel.close().await;
    }
}

/// Hashes what passes through it in either direction.
pub struct Hashing<T> {
    inner: T,
    hasher: Sha256,
}

impl<T> Hashing<T> {
    pub fn new(inner: T) -> Self {
        Self {
            inner,
            hasher: Sha256::new(),
        }
    }

    pub fn finish(self) -> (T, String) {
        (self.inner, hex_digest(&self.hasher.finalize()))
    }
}

impl<T: AsyncRead + Unpin> AsyncRead for Hashing<T> {
    fn poll_read(
        self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let this = self.get_mut();
        let before = buffer.filled().len();
        let result = Pin::new(&mut this.inner).poll_read(context, buffer);
        if matches!(result, Poll::Ready(Ok(()))) {
            this.hasher.update(&buffer.filled()[before..]);
        }
        result
    }
}

impl<T: AsyncWrite + Unpin> AsyncWrite for Hashing<T> {
    fn poll_write(
        self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let this = self.get_mut();
        let result = Pin::new(&mut this.inner).poll_write(context, buffer);
        if let Poll::Ready(Ok(written)) = result {
            this.hasher.update(&buffer[..written]);
        }
        result
    }

    fn poll_flush(self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_flush(context)
    }

    fn poll_shutdown(self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_shutdown(context)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn both_directions_give_the_same_known_hash() {
        const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let mut reader = Hashing::new(&b"abc"[..]);
        let mut read = Vec::new();
        reader.read_to_end(&mut read).await.unwrap();
        assert_eq!(reader.finish().1, ABC);
        let mut writer = Hashing::new(Vec::new());
        writer.write_all(b"ab").await.unwrap();
        writer.write_all(b"c").await.unwrap();
        let (written, hash) = writer.finish();
        assert_eq!((written.as_slice(), hash.as_str()), (&b"abc"[..], ABC));
    }

    #[test]
    fn the_script_can_be_quoted_and_is_valid_shell() {
        assert!(!SCRIPT.contains('\''));
        #[cfg(unix)]
        {
            use std::io::Write as _;
            let mut child = std::process::Command::new("sh")
                .args(["-c", SCRIPT])
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            let folder = tempfile::tempdir().unwrap();
            let file = folder.path().join("it's a \"file\" $HOME");
            std::fs::write(&file, b"abcdef").unwrap();
            let input = format!("3\n{}\n5\n/does/not/exist\n", file.display());
            child
                .stdin
                .take()
                .unwrap()
                .write_all(input.as_bytes())
                .unwrap();
            let output = child.wait_with_output().unwrap();
            assert_eq!(
                String::from_utf8(output.stdout).unwrap(),
                "mobarust-ready\nmobarust-sum ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\nmobarust-sum -\n"
            );
        }
    }
}

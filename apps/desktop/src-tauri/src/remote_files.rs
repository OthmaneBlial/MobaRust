//! One way to reach files on a server, whatever protocol the server speaks.

use std::sync::Arc;

use mobarust_ssh::{
    RemoteEntry, RemoteFacts, RemoteHasher, SftpConnection, ShellFiles, SshConnection, SshError,
};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::oneshot;

use crate::ssh::TransferProtocol;

pub(crate) enum RemoteFiles {
    Sftp {
        connection: Arc<SshConnection>,
        sftp: Box<SftpConnection>,
    },
    /// For servers without SFTP: a shell and `scp`.
    Shell {
        connection: Arc<SshConnection>,
        files: ShellFiles,
    },
}

impl RemoteFiles {
    /// Takes the other way by itself when the server refuses the wanted one.
    pub(crate) async fn open(
        connection: Arc<SshConnection>,
        wanted: TransferProtocol,
    ) -> Result<Self, SshError> {
        if wanted == TransferProtocol::Scp {
            return match ShellFiles::open(Arc::clone(&connection)).await {
                Ok(files) => Ok(Self::Shell { connection, files }),
                Err(error) => match connection.open_sftp().await {
                    Ok(sftp) => Ok(Self::Sftp {
                        connection,
                        sftp: Box::new(sftp),
                    }),
                    Err(_) => Err(error),
                },
            };
        }
        match connection.open_sftp().await {
            Ok(sftp) => Ok(Self::Sftp {
                connection,
                sftp: Box::new(sftp),
            }),
            // A slow or lost line says nothing about SFTP.
            Err(error @ (SshError::Timeout | SshError::SftpConnectionLost)) => Err(error),
            Err(error) => match ShellFiles::open(Arc::clone(&connection)).await {
                Ok(files) => Ok(Self::Shell { connection, files }),
                Err(SshError::NoFileAccess) => Err(SshError::NoFileAccess),
                Err(_) => Err(error),
            },
        }
    }

    pub(crate) fn protocol(&self) -> TransferProtocol {
        match self {
            Self::Sftp { .. } => TransferProtocol::Sftp,
            Self::Shell { .. } => TransferProtocol::Scp,
        }
    }

    pub(crate) async fn read_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.read_dir(path).await,
            Self::Shell { files, .. } => files.read_dir(path).await,
        }
    }

    /// Where a relative folder is, so the user always sees a full path.
    pub(crate) async fn full_path(&self, path: &str) -> Result<String, SshError> {
        if path.starts_with('/') && !path.split('/').any(|part| matches!(part, "." | "..")) {
            return Ok(path.to_owned());
        }
        match self {
            Self::Sftp { sftp, .. } => sftp.canonicalize(path).await,
            Self::Shell { files, .. } => files.full_path(path).await,
        }
    }

    pub(crate) async fn finish_listing(&self) {
        if let Self::Sftp { sftp, .. } = self {
            sftp.finish_listing().await;
        }
    }

    pub(crate) async fn facts(
        &self,
        path: &str,
        follow_link: bool,
    ) -> Result<Option<RemoteFacts>, SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.facts(path, follow_link).await,
            Self::Shell { files, .. } => files.facts(path, follow_link).await,
        }
    }

    pub(crate) async fn open_hasher(&self) -> Option<RemoteHasher> {
        match self {
            Self::Sftp { connection, .. } | Self::Shell { connection, .. } => {
                connection.open_hasher().await
            }
        }
    }

    pub(crate) async fn create_dir(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.create_dir(path).await,
            Self::Shell { files, .. } => files.create_dir(path).await,
        }
    }

    pub(crate) async fn rename(&self, from: &str, to: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.rename(from, to).await,
            Self::Shell { files, .. } => files.rename(from, to).await,
        }
    }

    /// Removes a file, a link itself or an empty folder.
    pub(crate) async fn remove(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.remove_path(path).await,
            Self::Shell { files, .. } => files.remove(path).await,
        }
    }

    pub(crate) async fn set_permissions(
        &self,
        path: &str,
        permissions: u32,
    ) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.set_permissions(path, permissions).await,
            Self::Shell { files, .. } => files.set_attributes(path, None, Some(permissions)).await,
        }
    }

    pub(crate) async fn set_attributes(
        &self,
        path: &str,
        modified: Option<u32>,
        permissions: Option<u32>,
    ) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.set_attributes(path, modified, permissions).await,
            Self::Shell { files, .. } => files.set_attributes(path, modified, permissions).await,
        }
    }

    pub(crate) async fn download<W, F>(
        &self,
        path: &str,
        destination: &mut W,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        W: AsyncWrite + Unpin,
        F: FnMut(u64),
    {
        match self {
            Self::Sftp { sftp, .. } => {
                sftp.download_to_with_cancel(path, destination, cancel, on_progress)
                    .await
            }
            Self::Shell { files, .. } => {
                files.download(path, destination, cancel, on_progress).await
            }
        }
    }

    /// Writes into a new private file; after an error nothing is left of it.
    pub(crate) async fn upload<R, F>(
        &self,
        source: &mut R,
        size: u64,
        temporary: &str,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
        F: FnMut(u64),
    {
        match self {
            Self::Sftp { sftp, .. } => {
                sftp.upload_temporary_from_with_cancel(source, temporary, cancel, on_progress)
                    .await
            }
            Self::Shell { files, .. } => {
                files
                    .upload(source, size, temporary, cancel, on_progress)
                    .await
            }
        }
    }

    pub(crate) async fn cleanup_temporary(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.cleanup_temporary_file(path).await,
            Self::Shell { files, .. } => match files.remove(path).await {
                Ok(()) | Err(SshError::SftpPathMissing) => Ok(()),
                Err(_) => Err(SshError::RemoteTemporaryCleanupFailed),
            },
        }
    }

    /// Puts a finished copy in place, or removes it when that fails.
    pub(crate) async fn promote(
        &self,
        temporary: &str,
        destination: &str,
        overwrite: bool,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => {
                sftp.promote_uploaded_file_with_cancel(temporary, destination, overwrite, cancel)
                    .await
            }
            Self::Shell { files, .. } => {
                let placed = match cancel.try_recv() {
                    Err(oneshot::error::TryRecvError::Empty) => {
                        files.promote(temporary, destination, overwrite).await
                    }
                    _ => Err(SshError::Cancelled),
                };
                if placed.is_err() {
                    self.cleanup_temporary(temporary).await?;
                }
                placed
            }
        }
    }

    pub(crate) async fn close(&self) {
        if let Self::Sftp { sftp, .. } = self {
            let _ = sftp.close().await;
        }
    }
}

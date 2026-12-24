//! One way to reach files on a server, whatever protocol the server speaks.

use std::sync::Arc;

use mobarust_ftp::{FtpEntry, FtpError, FtpFiles, FtpKind, FtpServer};
use mobarust_ssh::{
    MAX_REMOTE_EDITOR_BYTES, RemoteEntry, RemoteFacts, RemoteHasher, RemoteKind,
    RemoteTextDocument, RemoteTextEncoding, SftpConnection, ShellFiles, SshConnection, SshError,
    decode_remote_text, encode_remote_text, text_revision,
};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::oneshot;

use crate::ssh::TransferProtocol;

/// What a session is connected to.
#[derive(Clone)]
pub(crate) enum FileServer {
    Ssh(Arc<SshConnection>),
    Ftp(Arc<FtpServer>),
}

impl From<Arc<SshConnection>> for FileServer {
    fn from(connection: Arc<SshConnection>) -> Self {
        Self::Ssh(connection)
    }
}

impl From<Arc<FtpServer>> for FileServer {
    fn from(server: Arc<FtpServer>) -> Self {
        Self::Ftp(server)
    }
}

pub(crate) fn ftp_error(error: FtpError) -> SshError {
    match error {
        FtpError::Missing => SshError::SftpPathMissing,
        FtpError::Exists => SshError::CopyDestinationExists,
        FtpError::Cancelled => SshError::Cancelled,
        FtpError::Local(error) => SshError::LocalIo(error),
        error => SshError::FileServer(error.to_string()),
    }
}

/// FTP dates before 2106, like the ones SFTP sends.
fn ftp_facts(entry: &FtpEntry) -> RemoteFacts {
    RemoteFacts {
        kind: match entry.kind {
            FtpKind::File => RemoteKind::File,
            FtpKind::Folder => RemoteKind::Directory,
            FtpKind::Link => RemoteKind::Symlink,
        },
        size: entry.size,
        modified: entry.modified.and_then(|time| u32::try_from(time).ok()),
        permissions: entry.permissions,
    }
}

fn ftp_entry(folder: &str, entry: FtpEntry) -> RemoteEntry {
    RemoteEntry {
        path: crate::ssh::remote_child_path(folder, &entry.name),
        size: entry.size,
        is_directory: entry.kind == FtpKind::Folder,
        is_regular: entry.kind == FtpKind::File,
        is_symlink: entry.kind == FtpKind::Link,
        modified_unix_seconds: entry.modified,
        uid: entry.uid,
        owner: None,
        gid: entry.gid,
        group: None,
        permissions: entry.permissions,
        name: entry.name,
    }
}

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
    Ftp(Box<FtpFiles>),
}

impl RemoteFiles {
    /// Takes the other way by itself when the server refuses the wanted one.
    pub(crate) async fn open(
        server: FileServer,
        wanted: TransferProtocol,
    ) -> Result<Self, SshError> {
        let connection = match server {
            FileServer::Ssh(connection) => connection,
            FileServer::Ftp(server) => {
                return server
                    .files()
                    .await
                    .map(|files| Self::Ftp(Box::new(files)))
                    .map_err(ftp_error);
            }
        };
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
            Self::Ftp(_) => TransferProtocol::Ftp,
        }
    }

    pub(crate) async fn read_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.read_dir(path).await,
            Self::Shell { files, .. } => files.read_dir(path).await,
            Self::Ftp(files) => Ok(files
                .read_dir(path)
                .await
                .map_err(ftp_error)?
                .into_iter()
                .map(|entry| ftp_entry(path, entry))
                .collect()),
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
            Self::Ftp(files) => files.full_path(path).await.map_err(ftp_error),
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
            Self::Ftp(files) => Ok(files
                .facts(path, follow_link)
                .await
                .map_err(ftp_error)?
                .as_ref()
                .map(ftp_facts)),
        }
    }

    pub(crate) async fn open_hasher(&self) -> Option<RemoteHasher> {
        match self {
            Self::Sftp { connection, .. } | Self::Shell { connection, .. } => {
                connection.open_hasher().await
            }
            Self::Ftp(_) => None,
        }
    }

    pub(crate) async fn create_dir(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.create_dir(path).await,
            Self::Shell { files, .. } => files.create_dir(path).await,
            Self::Ftp(files) => files.create_dir(path).await.map_err(ftp_error),
        }
    }

    pub(crate) async fn rename(&self, from: &str, to: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.rename(from, to).await,
            Self::Shell { files, .. } => files.rename(from, to).await,
            Self::Ftp(files) => files.rename(from, to).await.map_err(ftp_error),
        }
    }

    /// Removes a file, a link itself or an empty folder.
    pub(crate) async fn remove(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp { sftp, .. } => sftp.remove_path(path).await,
            Self::Shell { files, .. } => files.remove(path).await,
            Self::Ftp(files) => files.remove(path).await.map_err(ftp_error),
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
            Self::Ftp(files) => files
                .set_permissions(path, permissions)
                .await
                .map_err(ftp_error),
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
            Self::Ftp(files) => {
                // One that fails must not keep the other from working.
                let permissions = match permissions {
                    Some(permissions) => files.set_permissions(path, permissions).await,
                    None => Ok(()),
                };
                if let Some(modified) = modified {
                    files
                        .set_modified(path, modified)
                        .await
                        .map_err(ftp_error)?;
                }
                permissions.map_err(ftp_error)
            }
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
            Self::Ftp(files) => files
                .download(path, destination, cancel, on_progress)
                .await
                .map_err(ftp_error),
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
            Self::Ftp(files) => {
                let result = files.upload(source, temporary, cancel, on_progress).await;
                if result.is_err() {
                    self.cleanup_temporary(temporary).await?;
                }
                result.map_err(ftp_error)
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
            Self::Ftp(files) => {
                if files.remove(path).await.is_ok() {
                    return Ok(());
                }
                match files.facts(path, true).await {
                    Ok(None) => Ok(()),
                    _ => Err(SshError::RemoteTemporaryCleanupFailed),
                }
            }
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
            Self::Shell { .. } | Self::Ftp(_) => {
                let placed = match cancel.try_recv() {
                    Err(oneshot::error::TryRecvError::Empty) => match self {
                        Self::Ftp(files) => files
                            .promote(temporary, destination, overwrite)
                            .await
                            .map_err(ftp_error),
                        Self::Shell { files, .. } => {
                            files.promote(temporary, destination, overwrite).await
                        }
                        Self::Sftp { .. } => unreachable!("handled above"),
                    },
                    _ => Err(SshError::Cancelled),
                };
                if placed.is_err() {
                    self.cleanup_temporary(temporary).await?;
                }
                placed
            }
        }
    }

    pub(crate) async fn read_text(
        &self,
        path: String,
        encoding: RemoteTextEncoding,
    ) -> Result<RemoteTextDocument, SshError> {
        if let Self::Sftp { sftp, .. } = self {
            return sftp.read_text_document_with_encoding(path, encoding).await;
        }
        let (bytes, facts) = self.read_small_file(&path).await?;
        Ok(RemoteTextDocument {
            path,
            revision: text_revision(&bytes),
            size: bytes.len() as u64,
            modified_unix_seconds: facts.modified.map(u64::from),
            permissions: facts.permissions,
            content: decode_remote_text(&bytes, encoding)?,
            encoding,
            backup_cleanup_failed: false,
        })
    }

    /// Saves only over the version the editor opened.
    pub(crate) async fn save_text(
        &self,
        path: String,
        expected_revision: &str,
        content: &str,
        encoding: RemoteTextEncoding,
    ) -> Result<RemoteTextDocument, SshError> {
        if let Self::Sftp { sftp, .. } = self {
            return sftp
                .save_text_document_with_encoding(path, expected_revision, content, encoding)
                .await;
        }
        self.replace_text(path, Some(expected_revision), content, encoding, true)
            .await
    }

    pub(crate) async fn save_text_as(
        &self,
        path: String,
        content: &str,
        encoding: RemoteTextEncoding,
        overwrite: bool,
    ) -> Result<RemoteTextDocument, SshError> {
        if let Self::Sftp { sftp, .. } = self {
            return sftp
                .save_text_document_as(path, content, encoding, overwrite)
                .await;
        }
        self.replace_text(path, None, content, encoding, overwrite)
            .await
    }

    async fn read_small_file(&self, path: &str) -> Result<(Vec<u8>, RemoteFacts), SshError> {
        let facts = self
            .facts(path, false)
            .await?
            .ok_or(SshError::SftpPathMissing)?;
        match facts.kind {
            RemoteKind::File => {}
            RemoteKind::Symlink => return Err(SshError::RemoteFileSymlink),
            _ => return Err(SshError::RemoteFileNotRegular),
        }
        if facts
            .size
            .is_some_and(|size| size > MAX_REMOTE_EDITOR_BYTES as u64)
        {
            return Err(SshError::RemoteFileTooLarge);
        }
        let mut bytes = Vec::new();
        let (_keep, mut never) = oneshot::channel();
        self.download(path, &mut bytes, &mut never, |_| {}).await?;
        // It may have grown since.
        if bytes.len() > MAX_REMOTE_EDITOR_BYTES {
            return Err(SshError::RemoteFileTooLarge);
        }
        Ok((bytes, facts))
    }

    async fn replace_text(
        &self,
        path: String,
        expected_revision: Option<&str>,
        content: &str,
        encoding: RemoteTextEncoding,
        overwrite: bool,
    ) -> Result<RemoteTextDocument, SshError> {
        let encoded = encode_remote_text(content, encoding)?;
        if encoded.len() > MAX_REMOTE_EDITOR_BYTES {
            return Err(SshError::RemoteFileTooLarge);
        }
        let current = self.facts(&path, false).await?;
        if expected_revision.is_none() && current.is_some() && !overwrite {
            return Err(SshError::RemoteTargetExists);
        }
        let temporary = format!("{path}.mobarust-edit-{}", uuid::Uuid::new_v4());
        let (_keep, mut never) = oneshot::channel();
        let size = encoded.len() as u64;
        self.upload(
            &mut encoded.as_slice(),
            size,
            &temporary,
            &mut never,
            |_| {},
        )
        .await?;
        if let Some(permissions) = current.and_then(|facts| facts.permissions) {
            // Not every server can do this, and the text is worth more.
            let _ = self.set_permissions(&temporary, permissions).await;
        }
        // Checked last, so a change during the upload counts too.
        if let Some(expected) = expected_revision {
            let unchanged = self.read_small_file(&path).await.and_then(|(bytes, _)| {
                if text_revision(&bytes) == expected {
                    Ok(())
                } else {
                    Err(SshError::RemoteConflict)
                }
            });
            if let Err(error) = unchanged {
                self.cleanup_temporary(&temporary).await?;
                return Err(error);
            }
        }
        self.promote(&temporary, &path, overwrite, &mut never)
            .await
            .map_err(|error| match error {
                SshError::CopyDestinationExists => SshError::RemoteTargetExists,
                error => error,
            })?;
        self.read_text(path, encoding).await
    }

    pub(crate) async fn close(&self) {
        match self {
            Self::Sftp { sftp, .. } => {
                let _ = sftp.close().await;
            }
            Self::Shell { .. } => {}
            Self::Ftp(files) => files.close().await,
        }
    }
}

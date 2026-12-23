//! Copies files and folders between this computer and a server. Every file is
//! written under a private temporary name, checked, and only then put in place.

use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use mobarust_ssh::{Hashing, RemoteFacts, RemoteHasher, RemoteKind, SshConnection, SshError};
use serde::{Deserialize, Serialize};
use tokio::fs;
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::remote_files::RemoteFiles;
use crate::ssh::{
    LocalDownloadIdentity, MAX_RECURSIVE_ENTRIES, TransferProtocol, add_transfer_size,
    check_transfer_cancelled, collect_local_files, commit_local_file, create_local_download_file,
    ensure_local_download_directory, ensure_remote_directory, local_download_identity,
    local_part_path, local_upload_metadata, open_local_upload_file, remember_download_destination,
    remote_child_path, remote_part_path, remove_partial_download_path, validate_download_component,
};

/// What happens to a file whose name is already in use.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Conflict {
    #[default]
    Refuse,
    Overwrite,
    Skip,
    Rename,
    /// Replaces only an older file.
    Newer,
}

pub(crate) struct CopyOptions {
    pub conflict: Conflict,
    pub recursive: bool,
    /// Compare SHA-256 sums when the server can calculate them.
    pub verify: bool,
    pub keep_attributes: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct CopyPath {
    pub remote: String,
    pub local: PathBuf,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopyOutcome {
    pub files: u64,
    pub skipped: u64,
    /// Files whose SHA-256 sums were compared. The others: size only.
    pub verified: u64,
    /// Files that lost their date or permissions.
    pub plain: u64,
    /// The protocol really used, when the server refused the other one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol: Option<TransferProtocol>,
    #[serde(skip)]
    pub renamed: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
enum Decision {
    Replace,
    Skip,
    Rename,
}

fn decide(
    conflict: Conflict,
    source: Option<u64>,
    existing: Option<u64>,
) -> Result<Decision, SshError> {
    match conflict {
        Conflict::Refuse => Err(SshError::CopyDestinationExists),
        Conflict::Overwrite => Ok(Decision::Replace),
        Conflict::Skip => Ok(Decision::Skip),
        Conflict::Rename => Ok(Decision::Rename),
        // Without both dates nothing proves the source newer: nothing is lost.
        Conflict::Newer => Ok(match (source, existing) {
            (Some(source), Some(existing)) if source > existing => Decision::Replace,
            _ => Decision::Skip,
        }),
    }
}

/// `report.txt`, `report (1).txt`, `report (2).txt` …
fn numbered(name: &str, number: usize) -> String {
    let (stem, extension) = crate::zmodem::split_extension(name);
    format!("{stem} ({number}){extension}")
}

const MAX_NUMBER: usize = 10_000;

async fn free_local_path(taken: &Path) -> Result<PathBuf, SshError> {
    let name = taken
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(SshError::CopyDestinationExists)?;
    for number in 1..MAX_NUMBER {
        let path = taken.with_file_name(numbered(name, number));
        match fs::symlink_metadata(&path).await {
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(path),
            Err(error) => return Err(SshError::LocalIo(error)),
        }
    }
    Err(SshError::CopyDestinationExists)
}

async fn free_remote_path(remote: &RemoteFiles, taken: &str) -> Result<String, SshError> {
    let taken = taken.trim_end_matches('/');
    let (parent, name) = match taken.rfind('/') {
        Some(at) => taken.split_at(at + 1),
        None => ("", taken),
    };
    for number in 1..MAX_NUMBER {
        let path = format!("{parent}{}", numbered(name, number));
        if remote.facts(&path, false).await?.is_none() {
            return Ok(path);
        }
    }
    Err(SshError::CopyDestinationExists)
}

fn seconds(time: std::io::Result<SystemTime>) -> Option<u64> {
    time.ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|time| time.as_secs())
}

#[cfg(unix)]
fn mode(metadata: &std::fs::Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(metadata.permissions().mode() & 0o777)
}

/// Windows has no such permissions: a new file gets the usual ones.
#[cfg(not(unix))]
fn mode(_: &std::fs::Metadata) -> Option<u32> {
    Some(0o644)
}

/// Gives a local copy its date and permissions, without the special bits.
async fn set_local_attributes(
    file: fs::File,
    modified: Option<u32>,
    permissions: Option<u32>,
) -> std::io::Result<()> {
    let file = file.into_std().await;
    tokio::task::spawn_blocking(move || {
        #[cfg(unix)]
        if let Some(permissions) = permissions {
            use std::os::unix::fs::PermissionsExt;
            // Its owner can always read a downloaded file.
            file.set_permissions(std::fs::Permissions::from_mode(permissions & 0o777 | 0o400))?;
        }
        #[cfg(not(unix))]
        let _ = permissions;
        if let Some(modified) = modified {
            file.set_modified(UNIX_EPOCH + Duration::from_secs(modified.into()))?;
        }
        Ok(())
    })
    .await
    .map_err(std::io::Error::other)?
}

struct RemoteSource {
    remote: String,
    local: PathBuf,
    facts: RemoteFacts,
    /// Inside a folder that is copied as a whole.
    nested: bool,
}

/// One bad file does not stop the others.
#[derive(Default)]
struct Failures {
    count: usize,
    first: Option<(String, SshError)>,
}

impl Failures {
    fn add(&mut self, name: &str, error: SshError) -> Result<(), SshError> {
        if matches!(error, SshError::Cancelled | SshError::SftpConnectionLost) {
            return Err(error);
        }
        self.count += 1;
        let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
        self.first.get_or_insert_with(|| (name.to_owned(), error));
        Ok(())
    }

    fn finish(self, total: usize) -> Result<(), SshError> {
        match self.first {
            None => Ok(()),
            Some((_, error)) if total <= 1 => Err(error),
            Some((name, error)) => Err(SshError::CopyIncomplete {
                failed: self.count,
                total,
                name,
                reason: error.to_string(),
            }),
        }
    }
}

pub(crate) struct Copy<'a, F> {
    remote: RemoteFiles,
    options: &'a CopyOptions,
    cancel: &'a mut oneshot::Receiver<()>,
    on_progress: F,
    hasher: Option<RemoteHasher>,
    done: u64,
    total: Option<u64>,
    outcome: CopyOutcome,
}

impl<'a, F: FnMut(u64, Option<u64>)> Copy<'a, F> {
    pub(crate) async fn start(
        connection: &Arc<SshConnection>,
        protocol: TransferProtocol,
        options: &'a CopyOptions,
        cancel: &'a mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<Self, SshError> {
        let remote = RemoteFiles::open(Arc::clone(connection), protocol).await?;
        let used = remote.protocol();
        Ok(Self {
            remote,
            options,
            cancel,
            on_progress,
            hasher: None,
            done: 0,
            total: Some(0),
            outcome: CopyOutcome {
                protocol: (used != protocol).then_some(used),
                ..CopyOutcome::default()
            },
        })
    }

    pub(crate) async fn download(
        mut self,
        paths: &[CopyPath],
    ) -> (u64, CopyOutcome, Result<(), SshError>) {
        let result = self.download_all(paths).await;
        self.end(result).await
    }

    pub(crate) async fn upload(
        mut self,
        paths: &[CopyPath],
    ) -> (u64, CopyOutcome, Result<(), SshError>) {
        let result = self.upload_all(paths).await;
        self.end(result).await
    }

    /// Every file is in place or gone by now, so closing cannot fail the copy.
    async fn end(self, result: Result<(), SshError>) -> (u64, CopyOutcome, Result<(), SshError>) {
        if let Some(hasher) = self.hasher {
            hasher.close().await;
        }
        self.remote.close().await;
        (self.done, self.outcome, result)
    }

    async fn download_all(&mut self, paths: &[CopyPath]) -> Result<(), SshError> {
        let mut files = Vec::new();
        let mut used = HashSet::new();
        let mut failures = Failures::default();
        let mut seen = 0;
        for path in paths {
            check_transfer_cancelled(self.cancel)?;
            if let Err(error) = self
                .plan_download(path, &mut files, &mut used, &mut seen)
                .await
            {
                failures.add(&path.remote, error)?;
            }
        }
        self.remote.finish_listing().await;
        for file in &files {
            self.total = add_transfer_size(self.total, file.facts.size);
        }
        let count = files.len() + failures.count;
        self.prepare(!files.is_empty()).await?;
        for file in files {
            check_transfer_cancelled(self.cancel)?;
            if let Err(error) = self.download_file(&file, &mut used).await {
                failures.add(&file.remote, error)?;
            }
            (self.on_progress)(self.done, self.total);
        }
        check_transfer_cancelled(self.cancel)?;
        failures.finish(count)
    }

    async fn prepare(&mut self, files: bool) -> Result<(), SshError> {
        (self.on_progress)(0, self.total);
        if self.options.verify && files {
            self.hasher = tokio::select! {
                _ = &mut *self.cancel => return Err(SshError::Cancelled),
                hasher = self.remote.open_hasher() => hasher,
            };
        }
        Ok(())
    }

    async fn plan_download(
        &mut self,
        path: &CopyPath,
        files: &mut Vec<RemoteSource>,
        used: &mut HashSet<LocalDownloadIdentity>,
        seen: &mut usize,
    ) -> Result<(), SshError> {
        let facts = self
            .remote
            .facts(&path.remote, true)
            .await?
            .ok_or(SshError::SftpPathMissing)?;
        match facts.kind {
            RemoteKind::File => {
                files.push(RemoteSource {
                    remote: path.remote.clone(),
                    local: path.local.clone(),
                    facts,
                    nested: false,
                });
                return Ok(());
            }
            RemoteKind::Directory if self.options.recursive => {}
            RemoteKind::Directory => return Err(SshError::CopySourceFolder),
            _ => return Err(SshError::RemoteDownloadSourceUnsupported),
        }

        let mut root = path.local.clone();
        match fs::symlink_metadata(&root).await {
            Ok(_) if self.options.conflict == Conflict::Rename => {
                root = free_local_path(&root).await?;
                self.outcome.renamed = Some(root.display().to_string());
            }
            Ok(found) if found.file_type().is_symlink() => {
                return Err(SshError::CopyDestinationLink);
            }
            Ok(found) if !found.is_dir() => return Err(SshError::CopyDestinationExists),
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(SshError::LocalIo(error));
            }
            _ => {}
        }
        fs::create_dir_all(&root).await.map_err(SshError::LocalIo)?;
        remember_download_destination(used, &root).await?;

        let mut pending = VecDeque::from([(path.remote.clone(), root)]);
        let mut found = Vec::new();
        while let Some((remote_directory, local_directory)) = pending.pop_front() {
            let entries = tokio::select! {
                _ = &mut *self.cancel => return Err(SshError::Cancelled),
                result = self.remote.read_dir(&remote_directory) => result?,
            };
            for entry in entries {
                *seen += 1;
                if *seen > MAX_RECURSIVE_ENTRIES {
                    return Err(SshError::SftpLimit);
                }
                validate_download_component(&entry.name, cfg!(windows))?;
                let remote = remote_child_path(&remote_directory, &entry.name);
                let local = local_directory.join(&entry.name);
                if entry.is_directory {
                    ensure_local_download_directory(&local).await?;
                    remember_download_destination(used, &local).await?;
                    pending.push_back((remote, local));
                } else if entry.is_regular {
                    found.push(RemoteSource {
                        remote,
                        local,
                        facts: RemoteFacts {
                            kind: RemoteKind::File,
                            size: entry.size,
                            modified: entry
                                .modified_unix_seconds
                                .and_then(|seconds| u32::try_from(seconds).ok()),
                            permissions: entry.permissions.map(|mode| mode & 0o7777),
                        },
                        nested: true,
                    });
                } else {
                    return Err(SshError::RemoteDownloadSourceUnsupported);
                }
            }
        }
        files.append(&mut found);
        Ok(())
    }

    fn skip(&mut self, size: Option<u64>) {
        self.outcome.skipped += 1;
        self.total = self
            .total
            .zip(size)
            .map(|(total, size)| total.saturating_sub(size));
    }

    async fn download_file(
        &mut self,
        file: &RemoteSource,
        used: &mut HashSet<LocalDownloadIdentity>,
    ) -> Result<(), SshError> {
        let mut destination = file.local.clone();
        let mut permissions = file.facts.permissions;
        let mut overwrite = false;
        match fs::symlink_metadata(&destination).await {
            Ok(found) if found.file_type().is_symlink() => {
                return Err(SshError::CopyDestinationLink);
            }
            Ok(found) if found.is_dir() => return Err(SshError::CopyDestinationFolder),
            Ok(found) => {
                // Two names of the server can be one name on this disk.
                if self.options.conflict != Conflict::Rename
                    && used.contains(&local_download_identity(&destination).await?)
                {
                    return Err(SshError::LocalDownloadNameCollision);
                }
                let source = file.facts.modified.map(u64::from);
                match decide(self.options.conflict, source, seconds(found.modified()))? {
                    Decision::Skip => {
                        self.skip(file.facts.size);
                        return Ok(());
                    }
                    Decision::Rename => {
                        destination = free_local_path(&destination).await?;
                        self.outcome.renamed = Some(destination.display().to_string());
                    }
                    Decision::Replace => {
                        overwrite = true;
                        permissions = mode(&found);
                    }
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(SshError::LocalIo(error)),
        }
        if file.nested
            && let Some(parent) = destination.parent()
        {
            ensure_local_download_directory(parent).await?;
        }

        let temporary = local_part_path(&destination)?;
        let written = create_local_download_file(&temporary).await?;
        let copied = self
            .fill_local_file(file, written, permissions)
            .await
            .and_then(|copied| {
                commit_local_file(&temporary, &destination, overwrite, self.cancel)?;
                Ok(copied)
            });
        let copied = match copied {
            Ok(copied) => copied,
            Err(error) => {
                remove_partial_download_path(&temporary).await?;
                return Err(error);
            }
        };
        remember_download_destination(used, &destination).await?;
        self.done = self.done.saturating_add(copied);
        self.outcome.files += 1;
        Ok(())
    }

    /// The file is closed again when this returns.
    async fn fill_local_file(
        &mut self,
        file: &RemoteSource,
        written: fs::File,
        permissions: Option<u32>,
    ) -> Result<u64, SshError> {
        let mut writer = Hashing::new(written);
        let (base, total) = (self.done, self.total);
        let on_progress = &mut self.on_progress;
        let copied = self
            .remote
            .download(&file.remote, &mut writer, self.cancel, |bytes| {
                on_progress(base.saturating_add(bytes), total);
            })
            .await?;
        let (written, sum) = writer.finish();
        written.sync_all().await.map_err(SshError::LocalIo)?;
        // A log may have grown meanwhile. It cannot have become shorter.
        if file.facts.size.is_some_and(|size| copied < size) {
            return Err(SshError::CopySizeDiffers);
        }
        if self.compare(&file.remote, copied, &sum).await? {
            self.outcome.verified += 1;
        }
        if self.options.keep_attributes
            && (set_local_attributes(written, file.facts.modified, permissions)
                .await
                .is_err()
                || file.facts.modified.is_none())
        {
            self.outcome.plain += 1;
        }
        Ok(copied)
    }

    /// `false` when the server cannot say, so only the size is known to match.
    async fn compare(&mut self, remote: &str, length: u64, sum: &str) -> Result<bool, SshError> {
        let Some(hasher) = self.hasher.as_mut() else {
            return Ok(false);
        };
        let answer = tokio::select! {
            _ = &mut *self.cancel => return Err(SshError::Cancelled),
            answer = hasher.sha256(remote, length) => answer,
        };
        match answer {
            Ok(Some(found)) if found == sum => Ok(true),
            Ok(Some(_)) => Err(SshError::CopyDiffers),
            Ok(None) => Ok(false),
            Err(()) => {
                self.hasher = None;
                Ok(false)
            }
        }
    }

    async fn upload_all(&mut self, paths: &[CopyPath]) -> Result<(), SshError> {
        let mut files = Vec::new();
        let mut failures = Failures::default();
        for path in paths {
            check_transfer_cancelled(self.cancel)?;
            if let Err(error) = self.plan_upload(path, &mut files).await {
                failures.add(&path.local.to_string_lossy(), error)?;
            }
        }
        for (_, _, size) in &files {
            self.total = add_transfer_size(self.total, Some(*size));
        }
        let count = files.len() + failures.count;
        self.prepare(!files.is_empty()).await?;
        for (local, remote, size) in files {
            check_transfer_cancelled(self.cancel)?;
            if let Err(error) = self.upload_file(&local, &remote, size).await {
                failures.add(&local.to_string_lossy(), error)?;
            }
            (self.on_progress)(self.done, self.total);
        }
        check_transfer_cancelled(self.cancel)?;
        failures.finish(count)
    }

    async fn plan_upload(
        &mut self,
        path: &CopyPath,
        files: &mut Vec<(PathBuf, String, u64)>,
    ) -> Result<(), SshError> {
        let metadata = local_upload_metadata(&path.local).await?;
        if metadata.is_file() {
            files.push((path.local.clone(), path.remote.clone(), metadata.len()));
            return Ok(());
        }
        if !metadata.is_dir() {
            return Err(SshError::LocalIo(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "upload source is not a regular file",
            )));
        }
        if !self.options.recursive {
            return Err(SshError::CopySourceFolder);
        }
        let mut root = path.remote.clone();
        if self.options.conflict == Conflict::Rename
            && self.remote.facts(&root, false).await?.is_some()
        {
            root = free_remote_path(&self.remote, &root).await?;
            self.outcome.renamed = Some(root.clone());
        }
        let (mut found, directories, _) =
            collect_local_files(&path.local, &root, self.cancel).await?;
        // Folders above the chosen one may be links; it and all below may not.
        let parent = root
            .trim_end_matches('/')
            .rsplit_once('/')
            .map_or(
                ".",
                |(parent, _)| if parent.is_empty() { "/" } else { parent },
            );
        if self.remote.facts(parent, true).await?.is_none() {
            ensure_remote_directory(&self.remote, parent).await?;
        }
        for directory in std::iter::once(&root).chain(&directories) {
            check_transfer_cancelled(self.cancel)?;
            match self.remote.facts(directory, false).await? {
                None => self.remote.create_dir(directory).await?,
                Some(found) if found.kind == RemoteKind::Directory => {}
                Some(found) if found.kind == RemoteKind::Symlink => {
                    return Err(SshError::CopyDestinationLink);
                }
                Some(_) => return Err(SshError::CopyDestinationExists),
            }
        }
        files.append(&mut found);
        Ok(())
    }

    async fn upload_file(&mut self, local: &Path, remote: &str, size: u64) -> Result<(), SshError> {
        let source = open_local_upload_file(local).await?;
        let metadata = source.metadata().await.map_err(SshError::LocalIo)?;
        let modified = seconds(metadata.modified()).and_then(|time| u32::try_from(time).ok());
        let mut destination = remote.to_owned();
        let mut overwrite = false;
        match self.remote.facts(remote, false).await? {
            None => {}
            Some(found) if found.kind == RemoteKind::Directory => {
                return Err(SshError::RemoteUploadDestinationDirectory);
            }
            Some(found) if found.kind == RemoteKind::Other => {
                return Err(SshError::RemoteUploadDestinationUnsupported);
            }
            Some(found) => match decide(
                self.options.conflict,
                modified.map(u64::from),
                found.modified.map(u64::from),
            )? {
                Decision::Skip => {
                    self.skip(Some(size));
                    return Ok(());
                }
                Decision::Rename => {
                    destination = free_remote_path(&self.remote, remote).await?;
                    self.outcome.renamed = Some(destination.clone());
                }
                Decision::Replace => overwrite = true,
            },
        }

        let temporary = remote_part_path(&destination, &Uuid::new_v4().to_string())?;
        let mut reader = Hashing::new(source);
        let (base, total) = (self.done, self.total);
        let on_progress = &mut self.on_progress;
        let copied = self
            .remote
            .upload(
                &mut reader,
                metadata.len(),
                &temporary,
                self.cancel,
                |bytes| {
                    on_progress(base.saturating_add(bytes), total);
                },
            )
            .await?;
        let (_, sum) = reader.finish();
        // From here the temporary file is ours to remove.
        // An existing file keeps its own permissions (see `promote`).
        let permissions = mode(&metadata).filter(|_| !overwrite);
        if let Err(error) = self
            .finish_upload(&temporary, copied, &sum, modified, permissions)
            .await
        {
            self.remote.cleanup_temporary(&temporary).await?;
            return Err(error);
        }
        self.remote
            .promote(&temporary, &destination, overwrite, self.cancel)
            .await?;
        self.done = self.done.saturating_add(copied);
        self.outcome.files += 1;
        Ok(())
    }

    async fn finish_upload(
        &mut self,
        temporary: &str,
        copied: u64,
        sum: &str,
        modified: Option<u32>,
        permissions: Option<u32>,
    ) -> Result<(), SshError> {
        let arrived = self.remote.facts(temporary, false).await?;
        if arrived
            .and_then(|found| found.size)
            .is_some_and(|size| size != copied)
        {
            return Err(SshError::CopySizeDiffers);
        }
        if self.compare(temporary, copied, sum).await? {
            self.outcome.verified += 1;
        }
        if self.options.keep_attributes
            && self
                .remote
                .set_attributes(temporary, modified, permissions)
                .await
                .is_err()
        {
            self.outcome.plain += 1;
        }
        check_transfer_cancelled(self.cancel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_in_use_follows_the_choice() {
        assert!(decide(Conflict::Refuse, Some(2), Some(1)).is_err());
        for (conflict, source, existing, expected) in [
            (Conflict::Overwrite, None, None, Decision::Replace),
            (Conflict::Skip, Some(2), Some(1), Decision::Skip),
            (Conflict::Rename, Some(2), Some(1), Decision::Rename),
            (Conflict::Newer, Some(2), Some(1), Decision::Replace),
            (Conflict::Newer, Some(1), Some(1), Decision::Skip),
            (Conflict::Newer, Some(1), Some(2), Decision::Skip),
            (Conflict::Newer, None, Some(1), Decision::Skip),
            (Conflict::Newer, Some(2), None, Decision::Skip),
        ] {
            assert_eq!(decide(conflict, source, existing).unwrap(), expected);
        }
        assert_eq!(numbered("report.tar.gz", 1), "report.tar (1).gz");
        assert_eq!(numbered(".bashrc", 2), ".bashrc (2)");
    }

    #[test]
    fn one_failure_is_told_as_it_is_and_several_with_their_number() {
        let mut one = Failures::default();
        one.add("/srv/a", SshError::SftpPermissionDenied).unwrap();
        assert!(matches!(one.finish(1), Err(SshError::SftpPermissionDenied)));
        let mut many = Failures::default();
        many.add("/srv/a", SshError::SftpPermissionDenied).unwrap();
        many.add("/srv/b", SshError::CopyDiffers).unwrap();
        let text = many.finish(5).unwrap_err().to_string();
        assert!(text.starts_with("2 of 5 files were not copied. a: "));
        // Nothing more can work after these.
        assert!(Failures::default().add("a", SshError::Cancelled).is_err());
    }
}

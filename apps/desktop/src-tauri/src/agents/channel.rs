//! The private way from a tool to the running app: a Unix socket, or a named
//! pipe on Windows, that only this user can open. Never the network.

use std::io;
use std::path::Path;

use sha2::{Digest, Sha256};

/// One name for each data folder, so a portable copy has its own.
fn name_of(data_dir: &Path) -> String {
    let path = std::fs::canonicalize(data_dir).unwrap_or_else(|_| data_dir.to_owned());
    Sha256::digest(path.to_string_lossy().as_bytes())[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(unix)]
mod system {
    use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
    use std::path::PathBuf;

    use tokio::net::{UnixListener, UnixStream};

    use super::*;

    pub type Stream = UnixStream;

    pub struct Listener {
        socket: UnixListener,
        path: PathBuf,
        owner: u32,
    }

    /// The data folder comes first. Its path can be too long for a socket, and
    /// the disk of a portable copy may not have sockets.
    fn places(data_dir: &Path) -> io::Result<[PathBuf; 2]> {
        let owner = std::fs::metadata(data_dir)?.uid();
        Ok([
            data_dir.join("agents.sock"),
            PathBuf::from(format!("/tmp/mobarust-{owner}"))
                .join(name_of(data_dir))
                .with_extension("sock"),
        ])
    }

    /// Everybody can write in `/tmp`, so the folder there must be ours alone.
    fn private_folder(folder: &Path, owner: u32) -> io::Result<()> {
        match std::fs::DirBuilder::new().mode(0o700).create(folder) {
            Err(error) if error.kind() != io::ErrorKind::AlreadyExists => return Err(error),
            _ => {}
        }
        let facts = std::fs::symlink_metadata(folder)?;
        if facts.is_dir() && facts.uid() == owner && facts.mode() & 0o077 == 0 {
            Ok(())
        } else {
            Err(io::Error::other(format!(
                "{} belongs to somebody else",
                folder.display()
            )))
        }
    }

    async fn bind(path: PathBuf) -> io::Result<Listener> {
        if UnixStream::connect(&path).await.is_ok() {
            return Err(io::ErrorKind::AddrInUse.into());
        }
        match std::fs::remove_file(&path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
        let socket = UnixListener::bind(&path)?;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        let owner = std::fs::metadata(&path)?.uid();
        Ok(Listener {
            socket,
            path,
            owner,
        })
    }

    impl Listener {
        pub async fn open(data_dir: &Path) -> io::Result<Self> {
            let [first, second] = places(data_dir)?;
            match bind(first).await {
                Err(error) if error.kind() != io::ErrorKind::AddrInUse => {
                    if let Some(folder) = second.parent() {
                        private_folder(folder, std::fs::metadata(data_dir)?.uid())?;
                    }
                    bind(second).await
                }
                result => result,
            }
        }

        pub async fn accept(&mut self) -> io::Result<Stream> {
            loop {
                let (stream, _) = self.socket.accept().await?;
                // A caller that left again has no name.
                if stream
                    .peer_cred()
                    .is_ok_and(|peer| peer.uid() == self.owner)
                {
                    return Ok(stream);
                }
            }
        }
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.path);
        }
    }

    pub async fn connect(data_dir: &Path) -> io::Result<Stream> {
        let [first, second] = places(data_dir)?;
        match UnixStream::connect(first).await {
            Ok(stream) => Ok(stream),
            Err(_) => {
                let owner = std::fs::metadata(data_dir)?.uid();
                let stream = UnixStream::connect(second).await?;
                if stream.peer_cred()?.uid() == owner {
                    Ok(stream)
                } else {
                    Err(io::ErrorKind::PermissionDenied.into())
                }
            }
        }
    }
}

#[cfg(windows)]
mod system {
    use std::time::Duration;

    use tokio::net::windows::named_pipe::{
        ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
    };
    use windows_sys::Win32::Foundation::ERROR_PIPE_BUSY;

    use super::*;

    pub type Stream = NamedPipeServer;

    pub struct Listener {
        name: String,
        waiting: NamedPipeServer,
    }

    fn pipe(data_dir: &Path) -> String {
        format!(r"\\.\pipe\mobarust-{}", name_of(data_dir))
    }

    /// The default rights of a pipe let only this user, administrators and the
    /// system write to it.
    fn server(name: &str, first: bool) -> io::Result<NamedPipeServer> {
        ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create(name)
    }

    impl Listener {
        pub async fn open(data_dir: &Path) -> io::Result<Self> {
            let name = pipe(data_dir);
            let waiting = server(&name, true)?;
            Ok(Self { name, waiting })
        }

        pub async fn accept(&mut self) -> io::Result<Stream> {
            self.waiting.connect().await?;
            let next = server(&self.name, false)?;
            Ok(std::mem::replace(&mut self.waiting, next))
        }
    }

    pub async fn connect(data_dir: &Path) -> io::Result<NamedPipeClient> {
        let name = pipe(data_dir);
        for _ in 0..50 {
            match ClientOptions::new().open(&name) {
                Err(error) if error.raw_os_error() == i32::try_from(ERROR_PIPE_BUSY).ok() => {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                result => return result,
            }
        }
        Err(io::ErrorKind::TimedOut.into())
    }
}

pub use system::{Listener, connect};

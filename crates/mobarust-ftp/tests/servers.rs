//! Against real servers. Set MOBARUST_FTP_LAB to `port:security[,…]` on this
//! computer, with the disposable user `lab`.

use std::io::Cursor;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use mobarust_ftp::{FtpError, FtpKind, FtpSecurity, FtpServer, FtpServerOptions};
use tokio::sync::oneshot;

fn options(port: u16, security: FtpSecurity) -> FtpServerOptions {
    FtpServerOptions {
        host: "127.0.0.1".into(),
        port,
        username: "lab".into(),
        password: "lab-password".to_owned().into(),
        security,
        trusted_certificate: None,
        connect_timeout: Duration::from_secs(5),
    }
}

#[tokio::test]
async fn real_servers() {
    let Ok(servers) = std::env::var("MOBARUST_FTP_LAB") else {
        return;
    };
    for server in servers.split(',') {
        eprintln!("server {server}");
        let (port, security) = server.split_once(':').unwrap();
        let security = match security {
            "none" => FtpSecurity::None,
            "implicit" => FtpSecurity::Implicit,
            _ => FtpSecurity::Explicit,
        };
        let mut options = options(port.parse().unwrap(), security);
        if security != FtpSecurity::None {
            // Unknown, then trusted, then changed.
            let refused = match FtpServer::check(options.clone()).await {
                Err(FtpError::Certificate(refused)) => refused,
                other => panic!("an unknown certificate must stop the connection: {other:?}"),
            };
            assert!(!refused.changed);
            options.trusted_certificate = Some(["AB"; 32].join(":"));
            assert!(matches!(
                FtpServer::connect(options.clone()).await,
                Err(FtpError::Certificate(refused)) if refused.changed
            ));
            options.trusted_certificate = Some(refused.fingerprint);
        }
        let mut wrong = options.clone();
        wrong.password = "wrong".to_owned().into();
        assert!(matches!(
            FtpServer::connect(wrong).await,
            Err(FtpError::SignIn)
        ));

        let server = FtpServer::connect(options).await.unwrap();
        // More borrowers than the server allows connections.
        let (one, two, three) = tokio::join!(
            async { server.files().await.unwrap().full_path(".").await },
            async { server.files().await.unwrap().full_path(".").await },
            async { server.files().await.unwrap().full_path(".").await },
        );
        assert_eq!(one.unwrap(), two.unwrap());
        three.unwrap();

        let files = server.files().await.unwrap();
        let home = files.full_path(".").await.unwrap();
        let folder = format!("{home}/ftp test é {}", std::process::id());
        files.create_dir(&folder).await.unwrap();
        assert!(files.create_dir(&folder).await.is_err());
        let (temporary, name) = (format!("{folder}/.part"), format!("{folder}/a b 'é'.bin"));
        let data: Vec<u8> = (0..700_000_u32).map(|value| (value % 251) as u8).collect();
        let (_keep, mut never) = oneshot::channel();
        files
            .upload(
                &mut Cursor::new(data.clone()),
                &temporary,
                &mut never,
                |_| {},
            )
            .await
            .unwrap();
        files.promote(&temporary, &name, false).await.unwrap();
        assert!(files.facts(&temporary, true).await.unwrap().is_none());

        let modified = 1_600_000_000;
        let dated = files.set_modified(&name, modified).await;
        let facts = files.facts(&name, false).await.unwrap().unwrap();
        assert_eq!((facts.kind, facts.size), (FtpKind::File, Some(700_000)));
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let shown = facts.modified.unwrap();
        if dated.is_ok() {
            // `LIST` shows only the day of an old file.
            assert!(shown.abs_diff(modified.into()) <= 86_400, "{shown}");
        } else {
            assert!(shown.abs_diff(now) < 120, "{shown} is not about now, {now}");
        }
        files.set_permissions(&name, 0o640).await.unwrap();
        let facts = files.facts(&name, false).await.unwrap().unwrap();
        assert_eq!(facts.permissions.map(|mode| mode & 0o777), Some(0o640));

        let mut copy = Vec::new();
        files
            .download(&name, &mut copy, &mut never, |_| {})
            .await
            .unwrap();
        assert!(copy == data);

        // Cancelled half way: the connection must not be used again.
        let (cancel, mut cancelled) = oneshot::channel();
        let mut cancel = Some(cancel);
        let result = files
            .download(&name, &mut Vec::new(), &mut cancelled, |_| {
                if let Some(cancel) = cancel.take() {
                    let _ = cancel.send(());
                }
            })
            .await;
        assert!(matches!(result, Err(FtpError::Cancelled)), "{result:?}");
        assert_eq!(files.read_dir(&folder).await.unwrap().len(), 1);

        files
            .upload(
                &mut Cursor::new(b"new".to_vec()),
                &temporary,
                &mut never,
                |_| {},
            )
            .await
            .unwrap();
        assert!(matches!(
            files.promote(&temporary, &name, false).await,
            Err(FtpError::Exists)
        ));
        files.promote(&temporary, &name, true).await.unwrap();
        assert_eq!(
            files.facts(&name, false).await.unwrap().unwrap().size,
            Some(3)
        );
        assert!(matches!(
            files.read_dir(&format!("{folder}/none")).await,
            Err(FtpError::Missing)
        ));
        files.remove(&name).await.unwrap();
        files.remove(&folder).await.unwrap();
        assert!(files.facts(&folder, true).await.unwrap().is_none());
        files.close().await;
        server.close().await;
    }
}

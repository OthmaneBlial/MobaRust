use super::*;
use std::process::Command;

/// What OpenSSH says about a public key file.
#[cfg(unix)]
fn keygen(arguments: &[&str], path: &Path) -> String {
    let output = Command::new("ssh-keygen")
        .args(arguments)
        .arg(path)
        .output()
        .unwrap();
    assert!(output.status.success(), "ssh-keygen {arguments:?}");
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

#[test]
#[cfg(unix)]
fn new_keys_open_in_openssh_and_never_replace_a_file() {
    use std::os::unix::fs::PermissionsExt;
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path().join("keys");
    assert!(list_key_files(&folder).unwrap().is_empty());
    for (kind, name, passphrase, bits) in [
        (NewKeyKind::Ed25519, "id_ed25519", "a lab passphrase", 256),
        (NewKeyKind::EcdsaP256, "ec256", "", 256),
        (NewKeyKind::EcdsaP384, "ec384", "", 384),
        (NewKeyKind::EcdsaP521, "ec521", "x", 521),
        (NewKeyKind::Rsa3072, "rsa3072", "a lab passphrase", 3072),
    ] {
        let key = create_key_file(&folder, name, kind, "ana @ lab", passphrase).unwrap();
        let path = folder.join(name);
        let facts = key.key.unwrap();
        assert_eq!(key.encrypted, Some(!passphrase.is_empty()), "{name}");
        assert_eq!(
            (facts.bits, facts.comment.as_str()),
            (Some(bits), "ana @ lab")
        );
        let mode = |path: &Path| path.metadata().unwrap().permissions().mode() & 0o777;
        assert_eq!((mode(&path), mode(&folder)), (0o600, 0o700));
        let seen = keygen(&["-l", "-E", "sha256", "-f"], &path);
        assert!(
            seen.starts_with(&format!("{bits} {} ", facts.sha256)),
            "{seen}"
        );
        let seen = keygen(&["-l", "-E", "md5", "-f"], &with_suffix(&path, ".pub"));
        assert!(seen.contains(&facts.md5), "{seen}");
        // OpenSSH opens the private half with this passphrase.
        let public = keygen(&["-y", "-P", passphrase, "-f"], &path);
        assert!(
            facts
                .public_key
                .starts_with(&public[..public.len().min(60)])
        );

        let before = std::fs::read(&path).unwrap();
        assert!(matches!(
            create_key_file(&folder, name, kind, "", ""),
            Err(KeyFileError::Exists(_))
        ));
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }
    // A lone public key also keeps its name to itself.
    std::fs::write(folder.join("lonely.pub"), "keep").unwrap();
    assert!(create_key_file(&folder, "lonely", NewKeyKind::Ed25519, "", "").is_err());
    assert!(!folder.join("lonely").exists());
    assert_eq!(list_key_files(&folder).unwrap().len(), 5);
}

#[test]
fn unsafe_names_and_comments_are_refused() {
    let folder = tempfile::tempdir().unwrap();
    for name in [
        "",
        "../up",
        "a/b",
        "a\\b",
        "-o",
        ".hidden",
        "config",
        "known_hosts",
        "x.pub",
        "a b",
        "a.",
        "authorized_keys",
        "C:key",
    ] {
        let made = create_key_file(folder.path(), name, NewKeyKind::Ed25519, "", "");
        assert!(matches!(made, Err(KeyFileError::Name)), "{name}");
    }
    let made = create_key_file(folder.path(), "ok", NewKeyKind::Ed25519, "a\nssh-rsa b", "");
    assert!(matches!(made, Err(KeyFileError::Comment)));
    assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 0);
}

#[test]
#[cfg(unix)]
fn a_folder_lists_keys_of_other_tools_and_skips_the_rest() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let make = |name: &str, extra: &[&str]| {
        let mut arguments = vec!["-q", "-N", "", "-C", "made elsewhere"];
        arguments.extend(extra);
        arguments.push("-f");
        keygen(&arguments, &folder.join(name));
    };
    make("pem", &["-t", "rsa", "-b", "2048", "-m", "PEM"]);
    make("secret", &["-t", "ed25519", "-N", "hidden"]);
    make("public-only", &["-t", "ed25519"]);
    std::fs::remove_file(folder.join("public-only")).unwrap();
    // The `.pub` file of another key must not describe this one.
    make("mixed", &["-t", "ed25519"]);
    std::fs::copy(folder.join("pem.pub"), folder.join("mixed.pub")).unwrap();
    std::fs::write(folder.join("config"), "Host *\n").unwrap();
    std::fs::write(folder.join("known_hosts"), "a ssh-ed25519 AAAA\n").unwrap();
    std::fs::write(folder.join("broken.pub"), "nothing").unwrap();
    let found = list_key_files(folder).unwrap();
    let facts: Vec<_> = found
        .iter()
        .map(|file| {
            let key = file.key.as_ref().unwrap();
            (
                file.name.as_str(),
                key.algorithm.as_str(),
                key.bits,
                file.encrypted,
            )
        })
        .collect();
    assert_eq!(
        facts,
        [
            ("mixed", "Ed25519", Some(256), Some(false)),
            ("pem", "RSA", Some(2048), Some(false)),
            ("public-only.pub", "Ed25519", Some(256), None),
            ("secret", "Ed25519", Some(256), Some(true)),
        ]
    );
    assert!(
        found
            .iter()
            .all(|file| file.key.as_ref().unwrap().comment == "made elsewhere")
    );
}

//! SSH keys of this computer, for the user to look at and manage.

use mobarust_ssh::CertificateInfo;

use crate::ssh::expand_user_path;

/// The certificate next to a private key. The key itself is not opened.
#[tauri::command(async)]
pub fn ssh_certificate_info(path: String) -> Option<CertificateInfo> {
    let path = expand_user_path(path.trim());
    path.is_absolute()
        .then(|| mobarust_ssh::certificate_info(&path))
        .flatten()
}

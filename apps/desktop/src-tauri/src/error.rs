use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("vault is locked")]
    Locked,
    #[error("vault already exists")]
    VaultExists,
    #[error("vault does not exist")]
    VaultMissing,
    #[error("invalid master password")]
    InvalidPassword,
    #[error("invalid input")]
    InvalidInput,
    #[error("invalid recovery key")]
    InvalidRecoveryKey,
    #[error("invalid 2FA secret")]
    InvalidTotp,
    #[error("item not found")]
    ItemNotFound,
    #[error("that file is over the 10 MiB limit")]
    AttachmentTooLarge,
    #[error("an item can hold up to 50 files")]
    TooManyAttachments,
    #[error("that file has not been downloaded to this device yet")]
    AttachmentMissing,
    #[error("could not read or write that file")]
    File,
    #[error("decryption failed")]
    Decryption,
    #[error("cryptographic operation failed")]
    Crypto,
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("serialization error")]
    Serde(#[from] serde_json::Error),
    #[error("clipboard error")]
    Clipboard,
    #[error("nothing to copy")]
    NothingToCopy,
    #[error("could not open the browser")]
    OpenWebsite,
    #[error("ssh error")]
    Ssh,
    #[error("ssh authentication failed")]
    SshAuth,
    #[error("could not reach the sync server")]
    Network,
    #[error("the sync server rejected the request")]
    Server,
    #[error("invalid email or master password")]
    AuthInvalid,
    #[error("this email is already registered on the server")]
    EmailTaken,
    #[error("email verification required")]
    VerificationRequired,
    #[error("invalid or expired verification code")]
    VerificationInvalid,
    #[error("email delivery is not configured on the server")]
    EmailNotConfigured,
    #[error("this sync server cannot delete accounts yet")]
    DeletionUnavailable,
    #[error("this account belongs to a different vault on this device")]
    VaultMismatch,
    #[error("could not reach the leak service")]
    LeakService,
    #[error("could not check for updates")]
    #[cfg_attr(target_os = "android", allow(dead_code))]
    UpdateCheck,
    #[error("the update could not be installed")]
    UpdateInstall,
    #[error("internal error")]
    Internal,
}

impl From<russh::Error> for AppError {
    fn from(_: russh::Error) -> Self {
        AppError::Ssh
    }
}

impl From<myvault_core::CoreError> for AppError {
    fn from(error: myvault_core::CoreError) -> Self {
        match error {
            myvault_core::CoreError::Crypto => AppError::Crypto,
            myvault_core::CoreError::Decryption => AppError::Decryption,
            myvault_core::CoreError::InvalidInput => AppError::InvalidInput,
            myvault_core::CoreError::InvalidTotp => AppError::InvalidTotp,
            myvault_core::CoreError::Internal => AppError::Internal,
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, AppError>;

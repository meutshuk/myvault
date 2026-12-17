use thiserror::Error;

/// What can go wrong in the core. Messages never carry secrets.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum CoreError {
    #[error("cryptographic operation failed")]
    Crypto,
    #[error("decryption failed")]
    Decryption,
}

pub type Result<T> = std::result::Result<T, CoreError>;

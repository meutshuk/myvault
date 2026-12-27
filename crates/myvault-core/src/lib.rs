//! MyVault core: the cryptography shared by the desktop app and the browser extension.
//!
//! Nothing here touches the disk, the network or a UI toolkit, so it also builds for
//! WebAssembly. Established RustCrypto crates only; no custom primitives.

#[cfg(feature = "audit")]
pub mod audit;
pub mod card;
pub mod crypto;
pub mod error;
pub mod generator;
pub mod item;
pub mod totp;
pub mod trash;

pub use error::{CoreError, Result};

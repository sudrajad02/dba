use crate::error::Result;
use keyring::Entry;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;
use tracing::warn;

const SERVICE_NAME: &str = "dev.dba.desktop";
/// Maximum time to wait for OS Keyring (e.g. D-Bus Secret Service via zbus) before
/// falling back to the local restricted vault. Prevents 25s+ D-Bus activation hangs.
const KEYRING_OP_TIMEOUT: Duration = Duration::from_secs(2);

/// Stores database passwords and SSH passphrases in Linux OS Keyring (Secret Service / KWallet).
/// Falls back to a chmod 0600 local vault file outside the Git-friendly workspace directory
/// if Secret Service daemon is unavailable, locked, or unresponsive.
pub struct SecretStore {
    fallback_file: PathBuf,
    keyring_unavailable: AtomicBool,
}

impl SecretStore {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            fallback_file: data_dir.join(".vault.local"),
            keyring_unavailable: AtomicBool::new(false),
        }
    }

    /// Execute a blocking OS keyring operation on a dedicated OS thread with a strict timeout.
    /// Isolates `keyring` v4 (`zbus`) from Tokio worker threads and avoids 25s D-Bus hangs.
    fn run_keyring_op<T, F>(&self, op: F) -> std::result::Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce() -> std::result::Result<T, keyring::Error> + Send + 'static,
    {
        if self.keyring_unavailable.load(Ordering::Relaxed) {
            return Err("OS keyring marked unavailable for this session".to_string());
        }

        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(op());
        });

        match rx.recv_timeout(KEYRING_OP_TIMEOUT) {
            Ok(Ok(val)) => Ok(val),
            Ok(Err(keyring::Error::NoEntry)) => Err("no_entry".to_string()),
            Ok(Err(err)) => {
                if matches!(
                    err,
                    keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_)
                ) {
                    self.keyring_unavailable.store(true, Ordering::Relaxed);
                }
                Err(err.to_string())
            }
            Err(_) => {
                self.keyring_unavailable.store(true, Ordering::Relaxed);
                Err(format!(
                    "OS keyring timed out after {}s (D-Bus Secret Service unresponsive)",
                    KEYRING_OP_TIMEOUT.as_secs()
                ))
            }
        }
    }

    pub fn set_secret(&self, key: &str, secret: &str) -> Result<()> {
        let key_owned = key.to_string();
        let secret_owned = secret.to_string();
        match self.run_keyring_op(move || {
            Entry::new(SERVICE_NAME, &key_owned).and_then(|e| e.set_password(&secret_owned))
        }) {
            Ok(()) => Ok(()),
            Err(err) => {
                warn!("OS Keyring unavailable ({}), using local restricted vault", err);
                self.set_fallback(key, secret)
            }
        }
    }

    pub fn get_secret(&self, key: &str) -> Result<Option<String>> {
        let key_owned = key.to_string();
        match self.run_keyring_op(move || {
            Entry::new(SERVICE_NAME, &key_owned).and_then(|e| e.get_password())
        }) {
            Ok(pw) => Ok(Some(pw)),
            Err(err) => {
                if err != "no_entry" {
                    warn!("OS Keyring lookup fell back to local vault: {}", err);
                }
                self.get_fallback(key)
            }
        }
    }

    pub fn delete_secret(&self, key: &str) -> Result<()> {
        let key_owned = key.to_string();
        let _ = self.run_keyring_op(move || {
            Entry::new(SERVICE_NAME, &key_owned).and_then(|e| e.delete_credential())
        });
        let _ = self.delete_fallback(key);
        Ok(())
    }

    fn load_fallback_map(&self) -> HashMap<String, String> {
        if !self.fallback_file.exists() {
            return HashMap::new();
        }
        fs::read_to_string(&self.fallback_file)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    fn save_fallback_map(&self, map: &HashMap<String, String>) -> Result<()> {
        use std::io::Write;
        let json = serde_json::to_string(map)?;
        if let Some(parent) = self.fallback_file.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        let tmp_path = self.fallback_file.with_extension("local.tmp");
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            let mut f = fs::OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .mode(0o600)
                .open(&tmp_path)?;
            f.write_all(json.as_bytes())?;
            f.sync_all()?;
        }
        #[cfg(not(unix))]
        {
            let mut f = fs::OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&tmp_path)?;
            f.write_all(json.as_bytes())?;
            f.sync_all()?;
        }
        fs::rename(&tmp_path, &self.fallback_file)?;
        Ok(())
    }

    fn set_fallback(&self, key: &str, secret: &str) -> Result<()> {
        let mut map = self.load_fallback_map();
        map.insert(key.to_string(), secret.to_string());
        self.save_fallback_map(&map)
    }

    fn get_fallback(&self, key: &str) -> Result<Option<String>> {
        let map = self.load_fallback_map();
        Ok(map.get(key).cloned())
    }

    fn delete_fallback(&self, key: &str) -> Result<()> {
        let mut map = self.load_fallback_map();
        map.remove(key);
        self.save_fallback_map(&map)
    }
}

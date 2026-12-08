use crate::error::{DbaError, Result};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chacha20poly1305::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tracing::warn;
use zeroize::Zeroizing;

const SERVICE_NAME: &str = "dev.dba.desktop";
/// Maximum time to wait for OS Keyring (e.g. D-Bus Secret Service via zbus) before
/// falling back to the encrypted local vault. Prevents 25s+ D-Bus activation hangs.
const KEYRING_OP_TIMEOUT: Duration = Duration::from_secs(2);

const VAULT_FILE_NAME: &str = ".vault.local";
const VAULT_KEY_FILE_NAME: &str = ".vault.key";
const VAULT_VERSION: u32 = 1;
const VAULT_ALG: &str = "xchacha20poly1305";
const VAULT_AAD: &[u8] = b"dev.dba.desktop:vault:v1";

#[derive(Debug, Serialize, Deserialize)]
struct EncryptedVaultEnvelope {
    version: u32,
    alg: String,
    nonce: String,
    ciphertext: String,
}

fn atomic_write_restricted(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;

    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("vault");
    let tmp_path = path.with_file_name(format!(".{}.{}.tmp", file_name, uuid::Uuid::new_v4()));

    let write_res: Result<()> = (|| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
            let mut f = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(&tmp_path)?;
            f.write_all(bytes)?;
            f.sync_all()?;
            drop(f);
            fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600))?;
        }
        #[cfg(not(unix))]
        {
            let mut f = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&tmp_path)?;
            f.write_all(bytes)?;
            f.sync_all()?;
        }
        fs::rename(&tmp_path, path)?;
        Ok(())
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

#[cfg(windows)]
fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let entropy_bytes = VAULT_AAD;
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plain.len())
            .map_err(|_| DbaError::Keyring("Vault key too large".into()))?,
        pbData: plain.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy_bytes.len() as u32,
        pbData: entropy_bytes.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            std::ptr::null(),
            &entropy_blob,
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err(DbaError::Keyring(format!(
            "Windows DPAPI CryptProtectData failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let out = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) }
        .to_vec();
    unsafe {
        LocalFree(out_blob.pbData.cast());
    }
    Ok(out)
}

#[cfg(windows)]
fn dpapi_unprotect(cipher: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let entropy_bytes = VAULT_AAD;
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(cipher.len())
            .map_err(|_| DbaError::Keyring("Encrypted vault key too large".into()))?,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy_bytes.len() as u32,
        pbData: entropy_bytes.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            std::ptr::null_mut(),
            &entropy_blob,
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err(DbaError::Keyring(format!(
            "Windows DPAPI CryptUnprotectData failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let out_slice =
        unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let out = Zeroizing::new(out_slice.to_vec());
    unsafe {
        std::ptr::write_bytes(out_blob.pbData, 0, out_blob.cbData as usize);
        LocalFree(out_blob.pbData.cast());
    }
    Ok(out)
}

/// Stores database passwords and SSH passphrases in the OS Keyring (Secret Service / KWallet / Keychain / Credential Manager).
/// Falls back to an encrypted local vault (`XChaCha20-Poly1305`) outside the Git-friendly workspace directory
/// if the OS keyring daemon is unavailable, locked, or unresponsive.
pub struct SecretStore {
    fallback_file: PathBuf,
    key_file: PathBuf,
    keyring_unavailable: AtomicBool,
    fallback_lock: Mutex<()>,
}

impl SecretStore {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            fallback_file: data_dir.join(VAULT_FILE_NAME),
            key_file: data_dir.join(VAULT_KEY_FILE_NAME),
            keyring_unavailable: AtomicBool::new(false),
            fallback_lock: Mutex::new(()),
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
                warn!("OS Keyring unavailable ({}), using encrypted local vault", err);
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

    fn load_or_create_vault_key(&self, create_if_missing: bool) -> Result<Zeroizing<[u8; 32]>> {
        if self.key_file.exists() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if let Ok(meta) = fs::metadata(&self.key_file) {
                    if (meta.permissions().mode() & 0o077) != 0 {
                        let _ = fs::set_permissions(&self.key_file, fs::Permissions::from_mode(0o600));
                    }
                }
            }
            let disk_bytes = Zeroizing::new(fs::read(&self.key_file).map_err(|e| {
                DbaError::Keyring(format!("Failed to read local vault key: {}", e))
            })?);
            #[cfg(windows)]
            let plain = dpapi_unprotect(&disk_bytes)?;
            #[cfg(not(windows))]
            let plain = disk_bytes;

            if plain.len() != 32 {
                return Err(DbaError::Keyring(
                    "Invalid local vault key length; expected 32 bytes".into(),
                ));
            }
            let mut key = Zeroizing::new([0u8; 32]);
            key.copy_from_slice(&plain);
            return Ok(key);
        }

        if !create_if_missing {
            return Err(DbaError::Keyring(
                "Local vault key (.vault.key) is missing; cannot decrypt .vault.local".into(),
            ));
        }

        let generated = XChaCha20Poly1305::generate_key(&mut OsRng);
        let mut raw = Zeroizing::new([0u8; 32]);
        raw.copy_from_slice(&generated);

        #[cfg(windows)]
        let disk_bytes = Zeroizing::new(dpapi_protect(&*raw)?);
        #[cfg(not(windows))]
        let disk_bytes = Zeroizing::new(raw.to_vec());

        atomic_write_restricted(&self.key_file, &disk_bytes)?;
        Ok(raw)
    }

    fn load_fallback_map_locked(&self) -> Result<HashMap<String, String>> {
        if !self.fallback_file.exists() {
            return Ok(HashMap::new());
        }

        let raw = fs::read_to_string(&self.fallback_file)
            .map_err(|e| DbaError::Keyring(format!("Failed to read local vault: {}", e)))?;
        if raw.trim().is_empty() {
            return Ok(HashMap::new());
        }

        if let Ok(env) = serde_json::from_str::<EncryptedVaultEnvelope>(&raw) {
            if env.version != VAULT_VERSION || env.alg != VAULT_ALG {
                return Err(DbaError::Keyring(format!(
                    "Unsupported local vault format (version={}, alg={})",
                    env.version, env.alg
                )));
            }
            let key = self.load_or_create_vault_key(false)?;
            let nonce_bytes = BASE64
                .decode(env.nonce.trim())
                .map_err(|e| DbaError::Keyring(format!("Invalid vault nonce: {}", e)))?;
            if nonce_bytes.len() != 24 {
                return Err(DbaError::Keyring(
                    "Invalid local vault nonce length; expected 24 bytes".into(),
                ));
            }
            let ciphertext = BASE64
                .decode(env.ciphertext.trim())
                .map_err(|e| DbaError::Keyring(format!("Invalid vault ciphertext: {}", e)))?;

            let cipher = XChaCha20Poly1305::new_from_slice(&*key)
                .map_err(|e| DbaError::Keyring(format!("Vault cipher init failed: {}", e)))?;
            let plaintext = Zeroizing::new(
                cipher
                    .decrypt(
                        XNonce::from_slice(&nonce_bytes),
                        Payload {
                            msg: ciphertext.as_slice(),
                            aad: VAULT_AAD,
                        },
                    )
                    .map_err(|_| {
                        DbaError::Keyring(
                            "Failed to decrypt local vault (invalid key or tampered file)".into(),
                        )
                    })?,
            );
            let map: HashMap<String, String> = serde_json::from_slice(plaintext.as_slice())?;
            return Ok(map);
        }

        // Legacy plaintext JSON fallback migration
        if let Ok(legacy_map) = serde_json::from_str::<HashMap<String, String>>(&raw) {
            warn!("Migrating legacy plaintext local vault to encrypted XChaCha20-Poly1305 format");
            self.save_fallback_map_locked(&legacy_map)?;
            return Ok(legacy_map);
        }

        Err(DbaError::Keyring(
            "Local fallback vault is corrupted or in an unrecognized format".into(),
        ))
    }

    fn save_fallback_map_locked(&self, map: &HashMap<String, String>) -> Result<()> {
        let key = self.load_or_create_vault_key(true)?;
        let cipher = XChaCha20Poly1305::new_from_slice(&*key)
            .map_err(|e| DbaError::Keyring(format!("Vault cipher init failed: {}", e)))?;
        let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
        let plaintext = Zeroizing::new(serde_json::to_vec(map)?);
        let ciphertext = cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: plaintext.as_slice(),
                    aad: VAULT_AAD,
                },
            )
            .map_err(|e| DbaError::Keyring(format!("Vault encryption failed: {}", e)))?;

        let envelope = EncryptedVaultEnvelope {
            version: VAULT_VERSION,
            alg: VAULT_ALG.to_string(),
            nonce: BASE64.encode(nonce.as_slice()),
            ciphertext: BASE64.encode(&ciphertext),
        };
        let encoded = serde_json::to_string(&envelope)?;
        atomic_write_restricted(&self.fallback_file, encoded.as_bytes())
    }

    fn set_fallback(&self, key: &str, secret: &str) -> Result<()> {
        let _guard = self
            .fallback_lock
            .lock()
            .map_err(|_| DbaError::Keyring("Vault lock poisoned".into()))?;
        let mut map = self.load_fallback_map_locked()?;
        map.insert(key.to_string(), secret.to_string());
        self.save_fallback_map_locked(&map)
    }

    fn get_fallback(&self, key: &str) -> Result<Option<String>> {
        let _guard = self
            .fallback_lock
            .lock()
            .map_err(|_| DbaError::Keyring("Vault lock poisoned".into()))?;
        let map = self.load_fallback_map_locked()?;
        Ok(map.get(key).cloned())
    }

    fn delete_fallback(&self, key: &str) -> Result<()> {
        let _guard = self
            .fallback_lock
            .lock()
            .map_err(|_| DbaError::Keyring("Vault lock poisoned".into()))?;
        if !self.fallback_file.exists() {
            return Ok(());
        }
        let mut map = self.load_fallback_map_locked()?;
        if map.remove(key).is_some() {
            self.save_fallback_map_locked(&map)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn temp_vault_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dba-vault-test-{}-{}", label, uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn encrypts_and_roundtrips_secrets_without_plaintext_on_disk() {
        let dir = temp_vault_dir("roundtrip");
        let store = SecretStore::new(&dir);

        store.set_fallback("conn-1-db", "s3cr3t!P@ss&123").expect("set secret");
        store.set_fallback("conn-1-ssh", "ssh-passphrase").expect("set ssh secret");

        assert_eq!(
            store.get_fallback("conn-1-db").expect("get secret"),
            Some("s3cr3t!P@ss&123".to_string())
        );
        assert_eq!(
            store.get_fallback("conn-1-ssh").expect("get ssh secret"),
            Some("ssh-passphrase".to_string())
        );

        let disk_raw = fs::read_to_string(dir.join(VAULT_FILE_NAME)).expect("read vault file");
        assert!(!disk_raw.contains("s3cr3t!P@ss&123"));
        assert!(!disk_raw.contains("conn-1-db"));
        assert!(disk_raw.contains("xchacha20poly1305"));

        store.delete_fallback("conn-1-db").expect("delete secret");
        assert_eq!(store.get_fallback("conn-1-db").expect("get deleted"), None);
        assert_eq!(
            store.get_fallback("conn-1-ssh").expect("get remaining"),
            Some("ssh-passphrase".to_string())
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let vault_mode = fs::metadata(dir.join(VAULT_FILE_NAME))
                .expect("vault meta")
                .permissions()
                .mode()
                & 0o777;
            let key_mode = fs::metadata(dir.join(VAULT_KEY_FILE_NAME))
                .expect("key meta")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(vault_mode, 0o600);
            assert_eq!(key_mode, 0o600);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_tampered_ciphertext() {
        let dir = temp_vault_dir("tamper");
        let store = SecretStore::new(&dir);
        store.set_fallback("k1", "secret-val").expect("set secret");

        let vault_path = dir.join(VAULT_FILE_NAME);
        let raw = fs::read_to_string(&vault_path).expect("read vault");
        let mut env: EncryptedVaultEnvelope = serde_json::from_str(&raw).expect("parse envelope");
        let mut ct = BASE64.decode(&env.ciphertext).expect("decode ct");
        ct[0] ^= 0xff;
        env.ciphertext = BASE64.encode(&ct);
        fs::write(&vault_path, serde_json::to_string(&env).unwrap()).expect("write tampered");

        assert!(store.get_fallback("k1").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn migrates_legacy_plaintext_vault_automatically() {
        let dir = temp_vault_dir("migrate");
        let vault_path = dir.join(VAULT_FILE_NAME);
        fs::write(&vault_path, r#"{"legacy-key":"legacy-pass"}"#).expect("write legacy");

        let store = SecretStore::new(&dir);
        assert_eq!(
            store.get_fallback("legacy-key").expect("get migrated"),
            Some("legacy-pass".to_string())
        );

        let disk_after = fs::read_to_string(&vault_path).expect("read migrated vault");
        assert!(!disk_after.contains("legacy-pass"));
        assert!(disk_after.contains("xchacha20poly1305"));
        assert!(dir.join(VAULT_KEY_FILE_NAME).exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_writes_leave_no_tmp_files() {
        let dir = temp_vault_dir("concurrent");
        let store = Arc::new(SecretStore::new(&dir));
        let mut handles = Vec::new();
        for i in 0..8 {
            let s = Arc::clone(&store);
            handles.push(std::thread::spawn(move || {
                s.set_fallback(&format!("k-{}", i), &format!("v-{}", i))
                    .expect("concurrent set");
            }));
        }
        for h in handles {
            h.join().expect("thread join");
        }
        for i in 0..8 {
            assert_eq!(
                store.get_fallback(&format!("k-{}", i)).expect("get"),
                Some(format!("v-{}", i))
            );
        }
        let leftover_tmp = fs::read_dir(&dir)
            .expect("read dir")
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".tmp"));
        assert!(!leftover_tmp);
        let _ = fs::remove_dir_all(&dir);
    }
}

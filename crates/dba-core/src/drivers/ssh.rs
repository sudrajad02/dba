use crate::error::{DbaError, Result};
use crate::models::{SshAuthMethod, SshConfig};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::{Child, Command};
use tokio::time::sleep;

/// Guard that deletes temporary SSH_ASKPASS helper files on drop.
struct AskpassTempGuard {
    script_path: PathBuf,
    secret_path: Option<PathBuf>,
}

impl Drop for AskpassTempGuard {
    fn drop(&mut self) {
        if let Some(ref secret_path) = self.secret_path {
            if let Ok(meta) = std::fs::metadata(secret_path) {
                if let Ok(mut f) = std::fs::OpenOptions::new().write(true).open(secret_path) {
                    use std::io::Write;
                    let zeros = vec![0u8; meta.len().min(65536) as usize];
                    let _ = f.write_all(&zeros);
                    let _ = f.sync_all();
                }
            }
            let _ = std::fs::remove_file(secret_path);
        }
        let _ = std::fs::remove_file(&self.script_path);
    }
}

fn validate_ssh_secret(secret: &str) -> Result<()> {
    if secret.chars().any(|c| matches!(c, '\0' | '\r' | '\n')) {
        return Err(DbaError::SshTunnel(
            "SSH password/passphrase must not contain NUL or newline characters".into(),
        ));
    }
    Ok(())
}

fn validate_ssh_arg_value<'a>(label: &str, value: &'a str) -> Result<&'a str> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(DbaError::SshTunnel(format!("{} cannot be empty", label)));
    }
    if trimmed.starts_with('-') {
        return Err(DbaError::SshTunnel(format!(
            "{} cannot start with '-'",
            label
        )));
    }
    if trimmed.chars().any(|c| matches!(c, '\0' | '\r' | '\n')) {
        return Err(DbaError::SshTunnel(format!(
            "{} contains invalid control characters",
            label
        )));
    }
    Ok(trimmed)
}

#[cfg(any(windows, test))]
fn build_windows_askpass_cmd(secret_filename: &str) -> String {
    format!("@echo off\r\ntype \"%~dp0{}\"\r\n", secret_filename)
}

fn create_askpass_script(secret: &str) -> Result<AskpassTempGuard> {
    validate_ssh_secret(secret)?;
    let id = uuid::Uuid::new_v4();
    let dir = std::env::temp_dir();

    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;

        let path = dir.join(format!("dba-askpass-{}.sh", id));
        let escaped = secret.replace('\'', "'\\''");
        let script = format!("#!/bin/sh\nprintf '%s\\n' '{}'\n", escaped);
        let mut f = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o700)
            .open(&path)
            .map_err(|e| DbaError::SshTunnel(format!("Failed to create askpass helper: {}", e)))?;
        f.write_all(script.as_bytes())
            .map_err(|e| DbaError::SshTunnel(format!("Failed to write askpass helper: {}", e)))?;
        Ok(AskpassTempGuard {
            script_path: path,
            secret_path: None,
        })
    }

    #[cfg(windows)]
    {
        use std::io::Write;

        let secret_filename = format!("dba-askpass-{}.secret", id);
        let secret_path = dir.join(&secret_filename);
        let script_path = dir.join(format!("dba-askpass-{}.cmd", id));

        let mut secret_file = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&secret_path)
            .map_err(|e| DbaError::SshTunnel(format!("Failed to create askpass secret: {}", e)))?;
        secret_file
            .write_all(format!("{}\r\n", secret).as_bytes())
            .map_err(|e| DbaError::SshTunnel(format!("Failed to write askpass secret: {}", e)))?;
        drop(secret_file);

        let guard = AskpassTempGuard {
            script_path: script_path.clone(),
            secret_path: Some(secret_path),
        };

        let script = build_windows_askpass_cmd(&secret_filename);
        let mut f = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&script_path)
            .map_err(|e| DbaError::SshTunnel(format!("Failed to create askpass helper: {}", e)))?;
        f.write_all(script.as_bytes())
            .map_err(|e| DbaError::SshTunnel(format!("Failed to write askpass helper: {}", e)))?;
        Ok(guard)
    }
}

async fn read_stderr_snippet(child: &mut Child) -> String {
    if let Some(mut stderr) = child.stderr.take() {
        let mut buf = Vec::new();
        let _ = tokio::time::timeout(Duration::from_millis(250), stderr.read_to_end(&mut buf)).await;
        let text = String::from_utf8_lossy(&buf).trim().to_string();
        if !text.is_empty() {
            return format!(": {}", text);
        }
    }
    String::new()
}

/// Manages a local-to-remote SSH port-forwarding tunnel.
/// Automatically cleans up the tunnel process on Drop.
pub struct SshTunnel {
    pub local_port: u16,
    child: Child,
}

impl SshTunnel {
    pub async fn open(
        ssh: &SshConfig,
        remote_host: &str,
        remote_port: u16,
        secret: Option<&str>,
    ) -> Result<Self> {
        let ssh_username = validate_ssh_arg_value("SSH username", &ssh.username)?;
        let ssh_host = validate_ssh_arg_value("SSH host", &ssh.host)?;

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| DbaError::SshTunnel(format!("Failed to bind local port: {}", e)))?;
        let local_port = listener
            .local_addr()
            .map_err(|e| DbaError::SshTunnel(e.to_string()))?
            .port();
        drop(listener);

        let forward_spec = format!("127.0.0.1:{}:{}:{}", local_port, remote_host, remote_port);
        let target = format!("{}@{}", ssh_username, ssh_host);
        let port_str = if ssh.port == 0 {
            "22".to_string()
        } else {
            ssh.port.to_string()
        };

        let mut cmd = Command::new("ssh");
        cmd.arg("-N")
            .arg("-L")
            .arg(&forward_spec)
            .arg("-p")
            .arg(&port_str)
            .arg("-o")
            .arg("ExitOnForwardFailure=yes")
            .arg("-o")
            .arg("StrictHostKeyChecking=accept-new")
            .arg("-o")
            .arg("ConnectTimeout=10")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        let non_empty_secret = secret.filter(|s| !s.trim().is_empty());
        let mut _askpass_guard: Option<AskpassTempGuard> = None;

        if ssh.auth_method == SshAuthMethod::PrivateKey {
            if let Some(ref key_path) = ssh.private_key_path {
                if !key_path.trim().is_empty() {
                    cmd.arg("-i").arg(key_path.trim());
                }
            }
            if let Some(passphrase) = non_empty_secret {
                let guard = create_askpass_script(passphrase)?;
                cmd.env("SSH_ASKPASS", &guard.script_path)
                    .env("SSH_ASKPASS_REQUIRE", "force")
                    .env("DISPLAY", "dba:0");
                _askpass_guard = Some(guard);
            } else {
                cmd.arg("-o").arg("BatchMode=yes");
            }
        } else if let Some(password) = non_empty_secret {
            let guard = create_askpass_script(password)?;
            cmd.arg("-o")
                .arg("PreferredAuthentications=password,keyboard-interactive,publickey")
                .arg("-o")
                .arg("PubkeyAuthentication=no")
                .env("SSH_ASKPASS", &guard.script_path)
                .env("SSH_ASKPASS_REQUIRE", "force")
                .env("DISPLAY", "dba:0");
            _askpass_guard = Some(guard);
        }

        if let Some(ref jump) = ssh.jump_host {
            if !jump.trim().is_empty() {
                let clean_jump = validate_ssh_arg_value("SSH jump host", jump)?;
                cmd.arg("-J").arg(clean_jump);
            }
        }

        cmd.arg("--").arg(&target).kill_on_drop(true);

        let mut child = cmd.spawn().map_err(|e| {
            DbaError::SshTunnel(format!("Failed to launch SSH tunnel process: {}", e))
        })?;

        // Wait until local forwarded port is accepting connections
        for _ in 0..60 {
            if let Ok(Some(status)) = child.try_wait() {
                let err_detail = read_stderr_snippet(&mut child).await;
                return Err(DbaError::SshTunnel(format!(
                    "SSH tunnel exited early with status {}{}",
                    status, err_detail
                )));
            }
            if tokio::net::TcpStream::connect(("127.0.0.1", local_port))
                .await
                .is_ok()
            {
                // Handshake complete; _askpass_guard drops here and cleans up temp script
                return Ok(Self { local_port, child });
            }
            sleep(Duration::from_millis(125)).await;
        }

        let _ = child.kill().await;
        let err_detail = read_stderr_snippet(&mut child).await;
        Err(DbaError::SshTunnel(format!(
            "Timed out waiting for SSH tunnel to establish{}",
            err_detail
        )))
    }

    pub async fn close(mut self) {
        let _ = self.child.kill().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_leading_dash_and_control_chars_in_ssh_args() {
        assert!(validate_ssh_arg_value("SSH host", "-oProxyCommand=calc").is_err());
        assert!(validate_ssh_arg_value("SSH username", "-evil").is_err());
        assert!(validate_ssh_arg_value("SSH host", "db.internal\n-oEvil=1").is_err());
        assert!(validate_ssh_arg_value("SSH host", "   ").is_err());
        assert_eq!(
            validate_ssh_arg_value("SSH host", " bastion.example.com ").unwrap(),
            "bastion.example.com"
        );
    }

    #[test]
    fn rejects_control_chars_in_ssh_secret() {
        assert!(validate_ssh_secret("abc\ndef").is_err());
        assert!(validate_ssh_secret("abc\rdef").is_err());
        assert!(validate_ssh_secret("abc\0def").is_err());
        assert!(validate_ssh_secret("p@ss&w|rd^%$!'\"()<> test").is_ok());
    }

    #[test]
    fn windows_askpass_cmd_uses_type_instead_of_echo() {
        let cmd = build_windows_askpass_cmd("dba-askpass-123.secret");
        assert!(!cmd
            .lines()
            .any(|line| line.trim_start().to_ascii_lowercase().starts_with("echo ")));
        assert!(cmd.contains("type \"%~dp0dba-askpass-123.secret\""));
    }

    #[cfg(unix)]
    #[test]
    fn unix_askpass_preserves_metacharacters_and_cleans_up() {
        let secret = "p@ss&w|rd^%$!'\"()<> test";
        let guard = create_askpass_script(secret).expect("askpass script created");
        let script_path = guard.script_path.clone();

        let out = std::process::Command::new(&script_path)
            .output()
            .expect("run askpass helper");
        assert!(out.status.success());
        assert_eq!(String::from_utf8_lossy(&out.stdout), format!("{}\n", secret));

        drop(guard);
        assert!(!script_path.exists());
    }
}

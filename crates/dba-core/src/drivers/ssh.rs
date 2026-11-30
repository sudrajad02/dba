use crate::error::{DbaError, Result};
use crate::models::{SshAuthMethod, SshConfig};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::{Child, Command};
use tokio::time::sleep;

/// Guard that deletes a temporary SSH_ASKPASS helper script on drop.
struct AskpassTempGuard {
    path: PathBuf,
}

impl Drop for AskpassTempGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

fn create_askpass_script(secret: &str) -> Result<AskpassTempGuard> {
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
        Ok(AskpassTempGuard { path })
    }

    #[cfg(windows)]
    {
        use std::io::Write;
        let path = dir.join(format!("dba-askpass-{}.cmd", id));
        let escaped = secret.replace('%', "%%");
        let script = format!("@echo off\r\necho {}\r\n", escaped);
        let mut f = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
            .map_err(|e| DbaError::SshTunnel(format!("Failed to create askpass helper: {}", e)))?;
        f.write_all(script.as_bytes())
            .map_err(|e| DbaError::SshTunnel(format!("Failed to write askpass helper: {}", e)))?;
        Ok(AskpassTempGuard { path })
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
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| DbaError::SshTunnel(format!("Failed to bind local port: {}", e)))?;
        let local_port = listener
            .local_addr()
            .map_err(|e| DbaError::SshTunnel(e.to_string()))?
            .port();
        drop(listener);

        let forward_spec = format!("127.0.0.1:{}:{}:{}", local_port, remote_host, remote_port);
        let target = format!("{}@{}", ssh.username, ssh.host);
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

        let non_empty_secret = secret.map(str::trim).filter(|s| !s.is_empty());
        let mut _askpass_guard: Option<AskpassTempGuard> = None;

        if ssh.auth_method == SshAuthMethod::PrivateKey {
            if let Some(ref key_path) = ssh.private_key_path {
                if !key_path.trim().is_empty() {
                    cmd.arg("-i").arg(key_path.trim());
                }
            }
            if let Some(passphrase) = non_empty_secret {
                let guard = create_askpass_script(passphrase)?;
                cmd.env("SSH_ASKPASS", &guard.path)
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
                .env("SSH_ASKPASS", &guard.path)
                .env("SSH_ASKPASS_REQUIRE", "force")
                .env("DISPLAY", "dba:0");
            _askpass_guard = Some(guard);
        }

        if let Some(ref jump) = ssh.jump_host {
            if !jump.trim().is_empty() {
                cmd.arg("-J").arg(jump.trim());
            }
        }

        cmd.arg(&target).kill_on_drop(true);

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

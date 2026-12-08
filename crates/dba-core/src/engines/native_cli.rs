use crate::engines::dump::LogCallback;
use crate::error::{DbaError, Result};
use crate::models::*;
use chrono::Utc;
use std::fs::File;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader as TokioBufReader};
use tokio::process::Command as TokioCommand;

const TOOL_SPECS: &[(&str, DbEngine, &str)] = &[
    ("pg_dump", DbEngine::Postgres, "dump"),
    ("pg_restore", DbEngine::Postgres, "restore"),
    ("psql", DbEngine::Postgres, "restore"),
    ("mysqldump", DbEngine::Mysql, "dump"),
    ("mysql", DbEngine::Mysql, "restore"),
    ("mongodump", DbEngine::Mongodb, "dump"),
    ("mongorestore", DbEngine::Mongodb, "restore"),
    ("sqlpackage", DbEngine::Mssql, "dump"),
];

/// Guard that removes a temporary credential/config file on drop.
struct TempSecretFile {
    path: PathBuf,
}

impl Drop for TempSecretFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

fn create_temp_secret_file(prefix: &str, ext: &str, content: &str) -> Result<TempSecretFile> {
    let path = std::env::temp_dir().join(format!("{}-{}.{}", prefix, uuid::Uuid::new_v4(), ext));
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&path)?;
        f.write_all(content.as_bytes())?;
    }
    #[cfg(not(unix))]
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)?;
        f.write_all(content.as_bytes())?;
    }
    Ok(TempSecretFile { path })
}

/// Auto-detects official database CLI binaries available in system PATH.
pub fn detect_native_cli_tools() -> Vec<NativeCliToolInfo> {
    TOOL_SPECS
        .iter()
        .map(|(name, engine, role)| {
            let found_path = find_in_path(name);
            let version = found_path
                .as_ref()
                .and_then(|p| probe_version(p, name));
            NativeCliToolInfo {
                name: (*name).to_string(),
                engine: *engine,
                role: (*role).to_string(),
                available: found_path.is_some(),
                path: found_path.map(|p| p.to_string_lossy().to_string()),
                version,
            }
        })
        .collect()
}

fn find_in_path(bin: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        {
            for ext in ["exe", "cmd", "bat"] {
                let candidate_ext = dir.join(format!("{}.{}", bin, ext));
                if candidate_ext.is_file() {
                    return Some(candidate_ext);
                }
            }
        }
    }
    None
}

fn probe_version(path: &PathBuf, name: &str) -> Option<String> {
    let flag = match name {
        "sqlpackage" => "/version",
        _ => "--version",
    };
    let out = Command::new(path).arg(flag).output().ok()?;
    let txt = String::from_utf8_lossy(&out.stdout);
    let first = txt.lines().next().map(str::trim).filter(|s| !s.is_empty());
    if let Some(v) = first {
        return Some(v.to_string());
    }
    let err_txt = String::from_utf8_lossy(&out.stderr);
    err_txt
        .lines()
        .next()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

pub struct NativeCliTarget<'a> {
    pub profile: &'a ConnectionProfile,
    pub effective_host: &'a str,
    pub effective_port: u16,
    pub password: Option<&'a str>,
}

/// Runs a native CLI dump/restore tool (`pg_dump`, `pg_restore`, `psql`, `mysqldump`, `mysql`, `mongodump`, `mongorestore`, `sqlpackage`).
/// Passes credentials via environment variables (`PGPASSWORD`, `MYSQL_PWD`) or `0600` temp config/response files
/// so plaintext passwords are never exposed in process arguments (`/proc/<pid>/cmdline`).
pub async fn run_native_cli(
    target: NativeCliTarget<'_>,
    req: &NativeCliRunRequest,
    job_id: String,
    cancel: Arc<AtomicBool>,
    on_log: Option<LogCallback>,
) -> Result<NativeCliRunResult> {
    let NativeCliTarget {
        profile,
        effective_host,
        effective_port,
        password,
    } = target;
    let start = Instant::now();
    let bin_path = find_in_path(&req.tool).ok_or_else(|| {
        DbaError::Storage(format!(
            "Native CLI tool '{}' not found in PATH. Install it or use Built-in SQL Dump.",
            req.tool
        ))
    })?;

    let db = req
        .database
        .as_deref()
        .or(profile.database.as_deref())
        .unwrap_or("");

    let mut args: Vec<String> = Vec::new();
    let mut envs: Vec<(String, String)> = Vec::new();
    let mut stdin_file_path: Option<PathBuf> = None;
    let mut temp_secret_files: Vec<TempSecretFile> = Vec::new();

    match req.tool.as_str() {
        "pg_dump" => {
            args.extend([
                "-h".into(),
                effective_host.to_string(),
                "-p".into(),
                effective_port.to_string(),
                "-U".into(),
                profile.username.clone(),
            ]);
            if let Some(ref fmt) = req.format {
                let flag = match fmt.as_str() {
                    "custom" => "c",
                    "directory" => "d",
                    "tar" => "t",
                    _ => "p",
                };
                args.push(format!("-F{}", flag));
            }
            if req.compress {
                args.push("-Z6".into());
            }
            if req.schema_only {
                args.push("--schema-only".into());
            } else if req.data_only {
                args.push("--data-only".into());
            }
            if let Some(j) = req.parallel_jobs {
                if req.format.as_deref() == Some("directory") && j > 1 {
                    args.extend(["-j".into(), j.to_string()]);
                }
            }
            args.extend(["-f".into(), req.file_path.clone()]);
            if !db.is_empty() {
                args.push(db.to_string());
            }
            if let Some(pw) = password {
                envs.push(("PGPASSWORD".into(), pw.to_string()));
            }
        }
        "pg_restore" => {
            args.extend([
                "-h".into(),
                effective_host.to_string(),
                "-p".into(),
                effective_port.to_string(),
                "-U".into(),
                profile.username.clone(),
            ]);
            if !db.is_empty() {
                args.extend(["-d".into(), db.to_string()]);
            }
            if let Some(j) = req.parallel_jobs {
                if j > 1 {
                    args.extend(["-j".into(), j.to_string()]);
                }
            }
            if req.schema_only {
                args.push("--schema-only".into());
            } else if req.data_only {
                args.push("--data-only".into());
            }
            args.push(req.file_path.clone());
            if let Some(pw) = password {
                envs.push(("PGPASSWORD".into(), pw.to_string()));
            }
        }
        "psql" => {
            args.extend([
                "-h".into(),
                effective_host.to_string(),
                "-p".into(),
                effective_port.to_string(),
                "-U".into(),
                profile.username.clone(),
            ]);
            if !db.is_empty() {
                args.extend(["-d".into(), db.to_string()]);
            }
            args.extend(["-f".into(), req.file_path.clone()]);
            if let Some(pw) = password {
                envs.push(("PGPASSWORD".into(), pw.to_string()));
            }
        }
        "mysqldump" => {
            args.extend([
                format!("--host={}", effective_host),
                format!("--port={}", effective_port),
                format!("--user={}", profile.username),
                "--single-transaction".into(),
            ]);
            if req.schema_only {
                args.push("--no-data".into());
            } else if req.data_only {
                args.push("--no-create-info".into());
            }
            if req.compress {
                args.push("--compress".into());
            }
            args.push(format!("--result-file={}", req.file_path));
            if !db.is_empty() {
                args.push(db.to_string());
            }
            if let Some(pw) = password {
                envs.push(("MYSQL_PWD".into(), pw.to_string()));
            }
        }
        "mysql" => {
            // Stream SQL file via stdin instead of injectable `-e "source ..."`
            args.extend([
                format!("--host={}", effective_host),
                format!("--port={}", effective_port),
                format!("--user={}", profile.username),
            ]);
            if !db.is_empty() {
                args.push(db.to_string());
            }
            stdin_file_path = Some(PathBuf::from(&req.file_path));
            if let Some(pw) = password {
                envs.push(("MYSQL_PWD".into(), pw.to_string()));
            }
        }
        "mongodump" => {
            args.push(format!("--host={}:{}", effective_host, effective_port));
            if !profile.username.is_empty() {
                args.push(format!("--username={}", profile.username));
                if let Some(auth_db) = profile
                    .mongo
                    .as_ref()
                    .and_then(|m| m.auth_source.as_deref())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    args.push(format!("--authenticationDatabase={}", auth_db));
                }
            }
            if let Some(pw) = password.filter(|p| !p.is_empty()) {
                let yaml = format!("password: {}\n", serde_json::to_string(pw).unwrap_or_default());
                let cfg = create_temp_secret_file("dba-mongodump", "yaml", &yaml)?;
                args.push(format!("--config={}", cfg.path.display()));
                temp_secret_files.push(cfg);
            }
            if !db.is_empty() {
                args.push(format!("--db={}", db));
            }
            if req.format.as_deref() == Some("archive") {
                args.push(format!("--archive={}", req.file_path));
            } else {
                args.push(format!("--out={}", req.file_path));
            }
            if req.compress {
                args.push("--gzip".into());
            }
        }
        "mongorestore" => {
            args.push(format!("--host={}:{}", effective_host, effective_port));
            if !profile.username.is_empty() {
                args.push(format!("--username={}", profile.username));
                if let Some(auth_db) = profile
                    .mongo
                    .as_ref()
                    .and_then(|m| m.auth_source.as_deref())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    args.push(format!("--authenticationDatabase={}", auth_db));
                }
            }
            if let Some(pw) = password.filter(|p| !p.is_empty()) {
                let yaml = format!("password: {}\n", serde_json::to_string(pw).unwrap_or_default());
                let cfg = create_temp_secret_file("dba-mongorestore", "yaml", &yaml)?;
                args.push(format!("--config={}", cfg.path.display()));
                temp_secret_files.push(cfg);
            }
            if !db.is_empty() {
                args.push(format!("--db={}", db));
            }
            if req.compress {
                args.push("--gzip".into());
            }
            if req.format.as_deref() == Some("archive") {
                args.push(format!("--archive={}", req.file_path));
            } else {
                args.push(req.file_path.clone());
            }
        }
        "sqlpackage" => {
            args.extend([
                "/Action:Export".into(),
                format!("/SourceServerName:{},{}", effective_host, effective_port),
                format!("/SourceDatabaseName:{}", db),
                format!("/SourceUser:{}", profile.username),
                format!("/TargetFile:{}", req.file_path),
            ]);
            if let Some(pw) = password.filter(|p| !p.is_empty()) {
                // Pass password via 0600 response file rather than process argv
                let rsp = create_temp_secret_file(
                    "dba-sqlpackage",
                    "rsp",
                    &format!("/SourcePassword:{}\n", pw),
                )?;
                args.push(format!("@{}", rsp.path.display()));
                temp_secret_files.push(rsp);
            }
        }
        other => {
            return Err(DbaError::Storage(format!(
                "Unsupported native CLI tool '{}'",
                other
            )));
        }
    }

    for extra in &req.extra_args {
        if !extra.trim().is_empty() {
            args.push(extra.trim().to_string());
        }
    }

    let preview_args: Vec<String> = args
        .iter()
        .map(|a| {
            if a.starts_with("--password=") || a.starts_with("/SourcePassword:") {
                a.split('=').next().unwrap_or("--password").to_string() + "=******"
            } else {
                a.clone()
            }
        })
        .collect();
    let command_preview = if let Some(ref p) = stdin_file_path {
        format!("{} {} < {}", req.tool, preview_args.join(" "), p.display())
    } else {
        format!("{} {}", req.tool, preview_args.join(" "))
    };

    let _keep_secret_files = temp_secret_files;
    let mut cmd = TokioCommand::new(&bin_path);
    cmd.args(&args);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    if let Some(ref path) = stdin_file_path {
        let f = File::open(path)?;
        cmd.stdin(Stdio::from(f));
    }
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());

    if let Some(ref cb) = on_log {
        cb(DataJobLogEvent {
            job_id: job_id.clone(),
            timestamp: Utc::now().to_rfc3339(),
            level: "info".into(),
            line: None,
            statement_index: None,
            message: format!("Running: {}", command_preview),
            sql_snippet: None,
        });
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| DbaError::Storage(format!("Failed to spawn '{}': {}", req.tool, e)))?;

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let stdout_log_cb = on_log.clone();
    let stdout_job_id = job_id.clone();
    let stdout_task = tokio::spawn(async move {
        let mut buf = String::new();
        if let Some(pipe) = stdout_pipe {
            let mut reader = TokioBufReader::new(pipe).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if buf.len() < 256 * 1024 {
                    buf.push_str(&line);
                    buf.push('\n');
                }
                if let Some(ref cb) = stdout_log_cb {
                    cb(DataJobLogEvent {
                        job_id: stdout_job_id.clone(),
                        timestamp: Utc::now().to_rfc3339(),
                        level: "info".into(),
                        line: None,
                        statement_index: None,
                        message: line,
                        sql_snippet: None,
                    });
                }
            }
        }
        buf
    });

    let stderr_log_cb = on_log.clone();
    let stderr_job_id = job_id.clone();
    let stderr_task = tokio::spawn(async move {
        let mut buf = String::new();
        if let Some(pipe) = stderr_pipe {
            let mut reader = TokioBufReader::new(pipe).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if buf.len() < 256 * 1024 {
                    buf.push_str(&line);
                    buf.push('\n');
                }
                if let Some(ref cb) = stderr_log_cb {
                    let lower = line.to_ascii_lowercase();
                    let level = if lower.contains("error") || lower.contains("fatal") {
                        "error"
                    } else {
                        "warn"
                    };
                    cb(DataJobLogEvent {
                        job_id: stderr_job_id.clone(),
                        timestamp: Utc::now().to_rfc3339(),
                        level: level.into(),
                        line: None,
                        statement_index: None,
                        message: line,
                        sql_snippet: None,
                    });
                }
            }
        }
        buf
    });

    let mut cancelled = false;
    let status: Option<std::process::ExitStatus> = loop {
        tokio::select! {
            res = child.wait() => {
                break Some(res.map_err(|e| DbaError::Storage(format!("CLI wait error: {}", e)))?);
            }
            _ = tokio::time::sleep(Duration::from_millis(120)) => {
                if cancel.load(Ordering::SeqCst) {
                    cancelled = true;
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    if let Some(ref cb) = on_log {
                        cb(DataJobLogEvent {
                            job_id: job_id.clone(),
                            timestamp: Utc::now().to_rfc3339(),
                            level: "warn".into(),
                            line: None,
                            statement_index: None,
                            message: format!("Cancelled '{}' process.", req.tool),
                            sql_snippet: None,
                        });
                    }
                    break None;
                }
            }
        }
    };

    let stdout = stdout_task.await.unwrap_or_default();
    let stderr = stderr_task.await.unwrap_or_default();
    let ok = !cancelled && status.map(|s| s.success()).unwrap_or(false);
    let exit_code = if cancelled {
        -1
    } else {
        status.and_then(|s| s.code()).unwrap_or(-1)
    };

    if let Some(ref cb) = on_log {
        cb(DataJobLogEvent {
            job_id,
            timestamp: Utc::now().to_rfc3339(),
            level: if cancelled {
                "warn".into()
            } else if ok {
                "success".into()
            } else {
                "error".into()
            },
            line: None,
            statement_index: None,
            message: if cancelled {
                format!("{} cancelled.", req.tool)
            } else {
                format!(
                    "{} finished with exit code {} ({}ms).",
                    req.tool,
                    exit_code,
                    start.elapsed().as_millis()
                )
            },
            sql_snippet: None,
        });
    }

    Ok(NativeCliRunResult {
        ok,
        exit_code,
        command_preview,
        stdout,
        stderr,
        duration_ms: start.elapsed().as_millis() as u64,
    })
}

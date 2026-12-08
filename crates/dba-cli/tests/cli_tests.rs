use dba_core::storage::paths::DbaPaths;
use dba_core::{
    BatchJob, BatchStep, BatchStepKind, ConnectionProfile, JobSchedule, StorageManager,
};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static COUNTER: AtomicU64 = AtomicU64::new(0);

struct TempDataDir {
    path: PathBuf,
}

impl TempDataDir {
    fn new() -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "dba-cli-test-{}-{}-{}",
            std::process::id(),
            nanos,
            seq
        ));
        std::fs::create_dir_all(&path).expect("create temp data dir");
        Self { path }
    }
}

impl Drop for TempDataDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn cli_cmd(data_dir: &TempDataDir) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_dba-cli"));
    cmd.env("DBA_DATA_DIR", &data_dir.path);
    cmd
}

#[test]
fn cli_help_and_version_succeed() {
    let help = Command::new(env!("CARGO_BIN_EXE_dba-cli"))
        .arg("--help")
        .output()
        .expect("run --help");
    assert!(help.status.success());
    let stdout = String::from_utf8_lossy(&help.stdout);
    assert!(stdout.contains("Headless CLI runner for DBa"));

    let version = Command::new(env!("CARGO_BIN_EXE_dba-cli"))
        .arg("--version")
        .output()
        .expect("run --version");
    assert!(version.status.success());
}

#[test]
fn cli_list_connections_empty_and_populated() {
    let data = TempDataDir::new();

    let empty_out = cli_cmd(&data)
        .arg("list-connections")
        .output()
        .expect("run list-connections empty");
    assert!(
        empty_out.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&empty_out.stderr)
    );
    let empty_json: serde_json::Value =
        serde_json::from_slice(&empty_out.stdout).expect("parse empty json");
    assert_eq!(empty_json, serde_json::json!([]));

    let storage =
        StorageManager::initialize_at(DbaPaths::for_data_dir(data.path.clone())).expect("init");
    let profile: ConnectionProfile = serde_json::from_value(serde_json::json!({
        "id": "cli-test-pg",
        "name": "CLI Test PG",
        "engine": "postgres",
        "host": "127.0.0.1",
        "port": 5432,
        "database": "app",
        "username": "dba",
        "environment": "local",
        "readOnly": false,
        "ssl": { "mode": "prefer" },
        "ssh": { "enabled": false, "host": "", "port": 22, "username": "", "authMethod": "privatekey" },
        "createdAt": "2026-12-08T00:00:00Z",
        "updatedAt": "2026-12-08T00:00:00Z"
    }))
    .expect("deserialize ConnectionProfile");
    storage.save_connection(profile).expect("save connection");

    let populated_out = cli_cmd(&data)
        .arg("list-connections")
        .output()
        .expect("run list-connections populated");
    assert!(populated_out.status.success());
    let populated_json: serde_json::Value =
        serde_json::from_slice(&populated_out.stdout).expect("parse populated json");
    let arr = populated_json.as_array().expect("json array");
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["id"], "cli-test-pg");
    assert_eq!(arr[0]["name"], "CLI Test PG");
}

#[test]
fn cli_list_jobs_empty_and_populated() {
    let data = TempDataDir::new();

    let empty_out = cli_cmd(&data)
        .arg("list-jobs")
        .output()
        .expect("run list-jobs empty");
    assert!(empty_out.status.success());
    let empty_json: serde_json::Value =
        serde_json::from_slice(&empty_out.stdout).expect("parse empty jobs json");
    assert_eq!(empty_json, serde_json::json!([]));

    let storage =
        StorageManager::initialize_at(DbaPaths::for_data_dir(data.path.clone())).expect("init");
    storage
        .save_batch_job(BatchJob {
            id: "job-cli-1".into(),
            name: "Nightly Check".into(),
            description: Some("Test batch job".into()),
            stop_on_error: true,
            steps: vec![BatchStep {
                id: "step-1".into(),
                name: "Ping query".into(),
                kind: BatchStepKind::RunQuery,
                enabled: true,
                config: serde_json::json!({"connectionId": "missing", "sql": "SELECT 1"}),
            }],
            schedule: JobSchedule::default(),
            updated_at: "2026-12-08T00:00:00Z".into(),
        })
        .expect("save batch job");

    let populated_out = cli_cmd(&data)
        .arg("list-jobs")
        .output()
        .expect("run list-jobs populated");
    assert!(populated_out.status.success());
    let populated_json: serde_json::Value =
        serde_json::from_slice(&populated_out.stdout).expect("parse populated jobs json");
    let arr = populated_json.as_array().expect("json array");
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["id"], "job-cli-1");
}

#[test]
fn cli_missing_connection_and_job_fail_cleanly() {
    let data = TempDataDir::new();

    let query_out = cli_cmd(&data)
        .args([
            "run-query",
            "--connection-id",
            "does-not-exist",
            "--sql",
            "SELECT 1",
        ])
        .output()
        .expect("run missing query connection");
    assert!(!query_out.status.success());
    let q_err = String::from_utf8_lossy(&query_out.stderr);
    assert!(
        q_err.contains("not found"),
        "expected 'not found' in stderr, got: {q_err}"
    );

    let job_out = cli_cmd(&data)
        .args(["run-job", "missing-job-id"])
        .output()
        .expect("run missing job");
    assert!(!job_out.status.success());
    let j_err = String::from_utf8_lossy(&job_out.stderr);
    assert!(
        j_err.contains("not found"),
        "expected 'not found' in stderr, got: {j_err}"
    );
}

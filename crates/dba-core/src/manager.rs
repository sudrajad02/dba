use crate::drivers::mongodb::MongoDriver;
use crate::drivers::mssql::MssqlDriver;
use crate::drivers::mysql::MysqlDriver;
use crate::drivers::postgres::PostgresDriver;
use crate::drivers::redis::RedisDriver;
use crate::drivers::safety::{
    evaluate_redis_safety, evaluate_redis_script_safety, evaluate_sql_safety,
    tokenize_redis_command,
};
use crate::drivers::ssh::SshTunnel;
use crate::drivers::{build_staged_change_sql, SqlDriver};
use crate::engines::{
    automation, data_gen, data_sync, dump, er_model, import_export, native_cli, structure_sync,
    transfer, JobCancelRegistry,
};
use crate::error::{DbaError, Result};
use crate::models::*;
use crate::storage::StorageManager;
use chrono::Utc;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::RwLock;
use uuid::Uuid;

type ConnectedDriverTuple = (
    Arc<dyn SqlDriver>,
    Option<Arc<MongoDriver>>,
    Option<Arc<RedisDriver>>,
);

pub struct DuplicateTableRequest<'a> {
    pub connection_id: &'a str,
    pub database: Option<&'a str>,
    pub schema: Option<&'a str>,
    pub source: &'a str,
    pub target: &'a str,
    pub with_data: bool,
    pub confirmed_production: bool,
}

struct ActiveConnection {
    profile: ConnectionProfile,
    driver: Arc<dyn SqlDriver>,
    mongo: Option<Arc<MongoDriver>>,
    redis: Option<Arc<RedisDriver>>,
    _tunnel: Option<SshTunnel>,
}

pub struct ConnectionManager {
    pub storage: Arc<StorageManager>,
    active: RwLock<HashMap<String, ActiveConnection>>,
    pub job_cancels: JobCancelRegistry,
}

fn require_redis_write_guard(
    profile: &ConnectionProfile,
    confirmed_production: bool,
    action: &str,
) -> Result<()> {
    if profile.read_only {
        return Err(DbaError::ReadOnlyBlocked(format!(
            "Connection is in Read-Only Mode. Cannot {}.",
            action
        )));
    }
    if profile.environment == EnvironmentTag::Production && !confirmed_production {
        return Err(DbaError::SafetyGuardBlocked(format!(
            "Production confirmation required before attempting to {} on '{}'.",
            action, profile.name
        )));
    }
    Ok(())
}

fn resolve_ssh_target(profile: &ConnectionProfile) -> (String, u16) {
    if profile.engine == DbEngine::Redis {
        let mut host = profile.host.trim().to_string();
        let mut port = profile.port;
        if crate::drivers::uri::has_redis_scheme(&host) {
            if let Ok(parsed) = crate::drivers::uri::parse_connection_uri(&host) {
                host = parsed.host;
                port = parsed.port;
            }
        } else if host.is_empty() {
            if let Some(uri_str) = profile
                .redis
                .as_ref()
                .and_then(|r| r.uri_sanitized.as_deref())
            {
                if let Ok(parsed) = crate::drivers::uri::parse_connection_uri(uri_str) {
                    host = parsed.host;
                    port = parsed.port;
                }
            }
        }
        return (host, if port == 0 { 6379 } else { port });
    }
    if profile.engine == DbEngine::Mongodb {
        let mut host = profile.host.trim().to_string();
        let mut port = profile.port;

        if crate::drivers::uri::has_mongo_scheme(&host) {
            if let Ok(parsed) = crate::drivers::uri::parse_connection_uri(&host) {
                host = parsed.host;
                port = parsed.port;
            }
        } else if host.is_empty() {
            if let Some(uri_str) = profile
                .mongo
                .as_ref()
                .and_then(|m| m.uri_sanitized.as_deref())
            {
                if let Ok(parsed) = crate::drivers::uri::parse_connection_uri(uri_str) {
                    host = parsed.host;
                    port = parsed.port;
                }
            }
        }

        if let Some(first) = host.split(',').next().map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(rest) = first.strip_prefix('[') {
                if let Some(end) = rest.find(']') {
                    let addr = rest[..end].to_string();
                    let p = rest[end + 1..]
                        .strip_prefix(':')
                        .and_then(|ps| ps.parse::<u16>().ok())
                        .unwrap_or(port);
                    return (addr, p);
                }
            } else if let Some((h, ps)) = first.rsplit_once(':') {
                if !h.contains(':') {
                    if let Ok(p) = ps.parse::<u16>() {
                        return (h.to_string(), p);
                    }
                }
            }
            return (first.to_string(), port);
        }
    }
    (profile.host.clone(), profile.port)
}

impl ConnectionManager {
    pub fn new(storage: Arc<StorageManager>) -> Self {
        Self {
            storage,
            active: RwLock::new(HashMap::new()),
            job_cancels: JobCancelRegistry::default(),
        }
    }

    pub async fn save_connection_input(
        &self,
        mut input: ConnectionSaveInput,
    ) -> Result<ConnectionProfile> {
        let now = Utc::now();
        if input.profile.id.trim().is_empty() {
            input.profile.id = Uuid::new_v4().to_string();
            input.profile.created_at = now;
        }
        input.profile.updated_at = now;

        if input.profile.engine == DbEngine::Mongodb {
            let candidate_uri = input
                .profile
                .mongo
                .as_ref()
                .and_then(|m| m.uri_sanitized.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty() && crate::drivers::uri::has_mongo_scheme(s))
                .map(ToString::to_string)
                .or_else(|| {
                    let h = input.profile.host.trim();
                    if crate::drivers::uri::has_mongo_scheme(h) {
                        Some(h.to_string())
                    } else {
                        None
                    }
                });

            if let Some(raw_uri) = candidate_uri {
                let parsed = crate::drivers::uri::parse_connection_uri(&raw_uri)?;
                if let Some(pw) = parsed.password.filter(|s| !s.is_empty()) {
                    if input.password.as_deref().unwrap_or("").is_empty() {
                        input.password = Some(pw);
                    }
                }
                let mut mg = input.profile.mongo.take().unwrap_or_default();
                if crate::drivers::uri::has_mongo_scheme(&input.profile.host) {
                    mg.mode = MongoConnectionMode::Uri;
                }
                if let Some(pm) = parsed.mongo {
                    mg.uri_sanitized = pm.uri_sanitized;
                    if mg.mode == MongoConnectionMode::Uri {
                        mg.use_srv = pm.use_srv;
                        if pm.auth_source.is_some() {
                            mg.auth_source = pm.auth_source;
                        }
                        if pm.auth_mechanism.is_some() {
                            mg.auth_mechanism = pm.auth_mechanism;
                        }
                        if pm.replica_set.is_some() {
                            mg.replica_set = pm.replica_set;
                        }
                        if pm.direct_connection {
                            mg.direct_connection = true;
                        }
                    }
                }
                input.profile.host = parsed.host;
                input.profile.port = parsed.port;
                if mg.mode == MongoConnectionMode::Uri {
                    if !parsed.username.is_empty() {
                        input.profile.username = parsed.username;
                    }
                    if parsed.database.is_some() {
                        input.profile.database = parsed.database;
                    }
                }
                input.profile.mongo = Some(mg);
            }
        }

        if input.profile.engine == DbEngine::Redis {
            let candidate_uri = input
                .profile
                .redis
                .as_ref()
                .and_then(|r| r.uri_sanitized.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty() && crate::drivers::uri::has_redis_scheme(s))
                .map(ToString::to_string)
                .or_else(|| {
                    let h = input.profile.host.trim();
                    if crate::drivers::uri::has_redis_scheme(h) {
                        Some(h.to_string())
                    } else {
                        None
                    }
                });

            if let Some(raw_uri) = candidate_uri {
                let parsed = crate::drivers::uri::parse_connection_uri(&raw_uri)?;
                if let Some(pw) = parsed.password.filter(|s| !s.is_empty()) {
                    if input.password.as_deref().unwrap_or("").is_empty() {
                        input.password = Some(pw);
                    }
                }
                let mut rd = input.profile.redis.take().unwrap_or_default();
                if crate::drivers::uri::has_redis_scheme(&input.profile.host) {
                    rd.mode = RedisConnectionMode::Uri;
                }
                if let Some(pr) = parsed.redis {
                    rd.uri_sanitized = pr.uri_sanitized;
                    if rd.mode == RedisConnectionMode::Uri {
                        rd.use_tls_scheme = pr.use_tls_scheme;
                        rd.db_index = pr.db_index;
                    }
                }
                input.profile.host = parsed.host;
                input.profile.port = parsed.port;
                if rd.mode == RedisConnectionMode::Uri {
                    if !parsed.username.is_empty() {
                        input.profile.username = parsed.username;
                    }
                    input.profile.database = Some(format!("db{}", rd.db_index));
                }
                input.profile.redis = Some(rd);
            }
        }

        if let Some(pw) = input.password {
            if !pw.is_empty() {
                let key = input
                    .profile
                    .keyring_ref
                    .clone()
                    .unwrap_or_else(|| format!("db-{}", input.profile.id));
                self.storage.secrets.set_secret(&key, &pw)?;
                input.profile.keyring_ref = Some(key);
            }
        }

        if let Some(ssh_pw) = input.ssh_secret {
            if !ssh_pw.is_empty() {
                let key = input
                    .profile
                    .ssh
                    .keyring_ref
                    .clone()
                    .unwrap_or_else(|| format!("ssh-{}", input.profile.id));
                self.storage.secrets.set_secret(&key, &ssh_pw)?;
                input.profile.ssh.keyring_ref = Some(key);
            }
        }

        let saved = self.storage.save_connection(input.profile)?;

        // Live-sync read_only, environment, and metadata to active connection cache without reconnect
        {
            let mut active = self.active.write().await;
            if let Some(conn) = active.get_mut(&saved.id) {
                conn.profile = saved.clone();
            }
        }

        Ok(saved)
    }

    async fn build_driver(
        &self,
        profile: &ConnectionProfile,
        override_password: Option<String>,
        override_ssh_secret: Option<String>,
    ) -> Result<(
        Arc<dyn SqlDriver>,
        Option<Arc<MongoDriver>>,
        Option<Arc<RedisDriver>>,
        Option<SshTunnel>,
    )> {
        let mut password = match override_password.filter(|s| !s.is_empty()) {
            Some(p) => Some(p),
            None => match &profile.keyring_ref {
                Some(key) => {
                    let storage = self.storage.clone();
                    let key_owned = key.clone();
                    tokio::task::spawn_blocking(move || storage.secrets.get_secret(&key_owned))
                        .await
                        .map_err(|e| DbaError::Storage(e.to_string()))??
                }
                None => None,
            },
        };

        if profile.engine == DbEngine::Mongodb && password.is_none() {
            let raw_uri = profile
                .mongo
                .as_ref()
                .and_then(|m| m.uri_sanitized.as_deref())
                .filter(|s| crate::drivers::uri::has_mongo_scheme(s))
                .or_else(|| {
                    if crate::drivers::uri::has_mongo_scheme(&profile.host) {
                        Some(profile.host.as_str())
                    } else {
                        None
                    }
                });
            if let Some(raw) = raw_uri {
                if let Ok((_, Some(pw))) = crate::drivers::uri::sanitize_mongo_uri(raw) {
                    if !pw.is_empty() {
                        password = Some(pw);
                    }
                }
            }
        }

        if profile.engine == DbEngine::Redis && password.is_none() {
            let raw_uri = profile
                .redis
                .as_ref()
                .and_then(|r| r.uri_sanitized.as_deref())
                .filter(|s| crate::drivers::uri::has_redis_scheme(s))
                .or_else(|| {
                    if crate::drivers::uri::has_redis_scheme(&profile.host) {
                        Some(profile.host.as_str())
                    } else {
                        None
                    }
                });
            if let Some(raw) = raw_uri {
                if let Ok((_, Some(pw))) = crate::drivers::uri::sanitize_redis_uri(raw) {
                    if !pw.is_empty() {
                        password = Some(pw);
                    }
                }
            }
        }

        let (eff_host, eff_port, tunnel) = if profile.ssh.enabled {
            let ssh_secret = match override_ssh_secret.filter(|s| !s.is_empty()) {
                Some(s) => Some(s),
                None => match &profile.ssh.keyring_ref {
                    Some(key) => {
                        let storage = self.storage.clone();
                        let key_owned = key.clone();
                        tokio::task::spawn_blocking(move || storage.secrets.get_secret(&key_owned))
                            .await
                            .map_err(|e| DbaError::Storage(e.to_string()))??
                    }
                    None => None,
                },
            };
            let (target_host, target_port) = resolve_ssh_target(profile);
            let t = SshTunnel::open(
                &profile.ssh,
                &target_host,
                target_port,
                ssh_secret.as_deref(),
            )
            .await?;
            let lp = t.local_port;
            ("127.0.0.1".to_string(), lp, Some(t))
        } else {
            let (h, p) = resolve_ssh_target(profile);
            (h, p, None)
        };

        let (driver, mongo, redis): ConnectedDriverTuple = match profile.engine {
            DbEngine::Postgres => (
                Arc::new(
                    PostgresDriver::connect(
                        eff_host,
                        eff_port,
                        profile.username.clone(),
                        password,
                        profile.database.clone(),
                        profile.ssl.clone(),
                    )
                    .await?,
                ),
                None,
                None,
            ),
            DbEngine::Mysql => (
                Arc::new(
                    MysqlDriver::connect(
                        eff_host,
                        eff_port,
                        profile.username.clone(),
                        password,
                        profile.database.clone(),
                        profile.ssl.clone(),
                    )
                    .await?,
                ),
                None,
                None,
            ),
            DbEngine::Mssql => (
                Arc::new(
                    MssqlDriver::connect(
                        eff_host,
                        eff_port,
                        profile.username.clone(),
                        password,
                        profile.database.clone(),
                        profile.ssl.clone(),
                    )
                    .await?,
                ),
                None,
                None,
            ),
            DbEngine::Mongodb => {
                let mg = Arc::new(
                    MongoDriver::connect(
                        eff_host,
                        eff_port,
                        profile.username.clone(),
                        password,
                        profile.database.clone(),
                        profile.ssl.clone(),
                        profile.mongo.clone(),
                        profile.ssh.enabled,
                    )
                    .await?,
                );
                let sql_view: Arc<dyn SqlDriver> = mg.clone();
                (sql_view, Some(mg), None)
            }
            DbEngine::Redis => {
                let rd = Arc::new(
                    RedisDriver::connect(
                        eff_host,
                        eff_port,
                        profile.username.clone(),
                        password,
                        profile.database.clone(),
                        profile.ssl.clone(),
                        profile.redis.clone(),
                    )
                    .await?,
                );
                let sql_view: Arc<dyn SqlDriver> = rd.clone();
                (sql_view, None, Some(rd))
            }
        };

        Ok((driver, mongo, redis, tunnel))
    }

    pub async fn test_connection(&self, input: ConnectionSaveInput) -> ConnectionTestResult {
        let start = Instant::now();
        match self
            .build_driver(&input.profile, input.password, input.ssh_secret)
            .await
        {
            Ok((driver, _, _, tunnel)) => {
                let version = driver.server_version().await.ok();
                if let Some(t) = tunnel {
                    t.close().await;
                }
                ConnectionTestResult {
                    ok: true,
                    latency_ms: start.elapsed().as_millis() as u64,
                    server_version: version,
                    message: "Connection successful".into(),
                }
            }
            Err(err) => ConnectionTestResult {
                ok: false,
                latency_ms: start.elapsed().as_millis() as u64,
                server_version: None,
                message: err.to_string(),
            },
        }
    }

    pub async fn connect(&self, connection_id: &str) -> Result<ConnectionTestResult> {
        let start = Instant::now();
        let profile = self
            .storage
            .get_connection(connection_id)?
            .ok_or_else(|| DbaError::ConnectionNotFound(connection_id.to_string()))?;

        let (driver, mongo, redis, tunnel) = self.build_driver(&profile, None, None).await?;
        let version = driver.server_version().await.ok();

        let mut map = self.active.write().await;
        map.insert(
            connection_id.to_string(),
            ActiveConnection {
                profile,
                driver,
                mongo,
                redis,
                _tunnel: tunnel,
            },
        );

        Ok(ConnectionTestResult {
            ok: true,
            latency_ms: start.elapsed().as_millis() as u64,
            server_version: version,
            message: "Connected".into(),
        })
    }

    pub async fn disconnect(&self, connection_id: &str) -> Result<()> {
        let mut map = self.active.write().await;
        if let Some(conn) = map.remove(connection_id) {
            if let Some(t) = conn._tunnel {
                t.close().await;
            }
        }
        Ok(())
    }

    pub async fn connected_ids(&self) -> Vec<String> {
        let map = self.active.read().await;
        map.keys().cloned().collect()
    }

    async fn get_active(&self, connection_id: &str) -> Result<(ConnectionProfile, Arc<dyn SqlDriver>)> {
        let map = self.active.read().await;
        let conn = map
            .get(connection_id)
            .ok_or_else(|| DbaError::NotConnected(connection_id.to_string()))?;
        Ok((conn.profile.clone(), conn.driver.clone()))
    }

    pub async fn list_databases(&self, connection_id: &str) -> Result<Vec<DatabaseInfo>> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.list_databases().await
    }

    pub async fn list_schemas(
        &self,
        connection_id: &str,
        database: Option<&str>,
    ) -> Result<Vec<SchemaInfo>> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.list_schemas(database).await
    }

    pub async fn list_objects(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
    ) -> Result<Vec<DatabaseObject>> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.list_objects(database, schema).await
    }

    pub async fn get_table_metadata(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
        table: &str,
    ) -> Result<TableMetadata> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.get_table_metadata(database, schema, table).await
    }

    pub async fn fetch_table_data(&self, req: &TableDataRequest) -> Result<QueryResultSet> {
        let (_, drv) = self.get_active(&req.connection_id).await?;
        drv.fetch_table_data(req).await
    }

    pub async fn check_sql_safety(&self, connection_id: &str, sql: &str) -> Result<SafetyCheckResult> {
        let profile = self
            .storage
            .get_connection(connection_id)?
            .ok_or_else(|| DbaError::ConnectionNotFound(connection_id.to_string()))?;
        Ok(evaluate_sql_safety(&profile, sql))
    }

    pub async fn execute_query(
        &self,
        connection_id: &str,
        database: Option<&str>,
        sql: &str,
        query_id: Option<String>,
        confirmed_safety: bool,
    ) -> Result<QueryExecutionResponse> {
        let (profile, drv) = self.get_active(connection_id).await?;
        let safety = evaluate_sql_safety(&profile, sql);

        if !safety.allowed {
            return Err(DbaError::ReadOnlyBlocked(safety.warnings.join("; ")));
        }
        if safety.requires_confirmation && !confirmed_safety {
            return Err(DbaError::SafetyGuardBlocked(
                safety.warnings.join("; "),
            ));
        }

        let qid = query_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        let executed_at = Utc::now().to_rfc3339();
        let res = drv.execute_query(database, sql, &qid).await;

        match &res {
            Ok(resp) => {
                let row_count: u64 = resp
                    .result_sets
                    .iter()
                    .map(|rs| rs.rows_affected.unwrap_or(rs.rows.len() as u64))
                    .sum();
                let _ = self.storage.record_history(&QueryHistoryEntry {
                    id: qid.clone(),
                    connection_id: profile.id.clone(),
                    connection_name: profile.name.clone(),
                    database: database.map(|s| s.to_string()),
                    sql: sql.to_string(),
                    executed_at,
                    duration_ms: resp.total_execution_ms,
                    row_count: Some(row_count),
                    status: "ok".into(),
                    error_message: None,
                });
            }
            Err(err) => {
                let _ = self.storage.record_history(&QueryHistoryEntry {
                    id: qid.clone(),
                    connection_id: profile.id.clone(),
                    connection_name: profile.name.clone(),
                    database: database.map(|s| s.to_string()),
                    sql: sql.to_string(),
                    executed_at,
                    duration_ms: 0,
                    row_count: None,
                    status: "error".into(),
                    error_message: Some(err.to_string()),
                });
            }
        }

        res
    }

    pub async fn cancel_query(&self, connection_id: &str, query_id: &str) -> Result<()> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.cancel_query(query_id).await
    }

    pub async fn explain_query(
        &self,
        connection_id: &str,
        database: Option<&str>,
        sql: &str,
    ) -> Result<ExplainPlanResult> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.explain_query(database, sql).await
    }

    pub async fn preview_staged_changes(&self, req: &ApplyChangesRequest) -> Result<PreviewChangesResponse> {
        let (profile, _) = self.get_active(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        let effective_schema = match profile.engine {
            DbEngine::Postgres | DbEngine::Mssql => req.schema.as_deref(),
            DbEngine::Mysql => req.schema.as_deref().or(req.database.as_deref()),
            DbEngine::Mongodb | DbEngine::Redis => None,
        };
        let statements = build_staged_change_sql(
            profile.engine,
            effective_schema,
            &req.table,
            &req.changes,
        );
        let is_prod = profile.environment == EnvironmentTag::Production;
        let mut warnings = Vec::new();
        if is_prod {
            warnings.push(format!(
                "Applying {} write operation(s) to PRODUCTION connection '{}'",
                statements.len(),
                profile.name
            ));
        }
        Ok(PreviewChangesResponse {
            statements,
            requires_confirmation: is_prod,
            safety_warnings: warnings,
        })
    }

    pub async fn apply_staged_changes(&self, req: &ApplyChangesRequest) -> Result<u64> {
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before applying changes".into(),
            ));
        }
        drv.apply_staged_changes(req).await
    }

    pub async fn get_autocomplete_schema(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
    ) -> Result<AutocompleteSchema> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.get_autocomplete_schema(database, schema).await
    }

    pub async fn execute_ddl(
        &self,
        connection_id: &str,
        database: Option<&str>,
        ddl: &str,
        confirmed_safety: bool,
    ) -> Result<()> {
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if profile.environment == EnvironmentTag::Production && !confirmed_safety {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before executing DDL".into(),
            ));
        }
        drv.execute_ddl(database, ddl).await
    }

    pub async fn truncate_table(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
        table: &str,
        confirmed: bool,
    ) -> Result<()> {
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if !confirmed {
            return Err(DbaError::SafetyGuardBlocked("Confirmation required for TRUNCATE".into()));
        }
        drv.truncate_table(database, schema, table).await
    }

    pub async fn drop_object(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
        name: &str,
        kind: ObjectKind,
        confirmed: bool,
    ) -> Result<()> {
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if !confirmed {
            return Err(DbaError::SafetyGuardBlocked("Confirmation required for DROP".into()));
        }
        drv.drop_object(database, schema, name, kind).await
    }

    pub async fn duplicate_table(&self, req: DuplicateTableRequest<'_>) -> Result<()> {
        let DuplicateTableRequest {
            connection_id,
            database,
            schema,
            source,
            target,
            with_data,
            confirmed_production,
        } = req;
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if profile.environment == EnvironmentTag::Production && !confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before duplicating table".into(),
            ));
        }
        drv.duplicate_table(database, schema, source, target, with_data)
            .await
    }

    pub async fn rename_table(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
        old_name: &str,
        new_name: &str,
        confirmed_production: bool,
    ) -> Result<()> {
        let old_trimmed = old_name.trim();
        let new_trimmed = new_name.trim();
        if old_trimmed.is_empty() || new_trimmed.is_empty() {
            return Err(DbaError::Database {
                message: "Table name cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if matches!(profile.environment, EnvironmentTag::Production) && !confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Confirmation required to rename table on PRODUCTION".into(),
            ));
        }
        drv.rename_table(database, schema, old_trimmed, new_trimmed)
            .await
    }

    pub async fn create_schema(
        &self,
        connection_id: &str,
        database: Option<&str>,
        name: &str,
        confirmed_production: bool,
    ) -> Result<()> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbaError::Database {
                message: "Schema name cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if matches!(profile.environment, EnvironmentTag::Production) && !confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Confirmation required to create schema on PRODUCTION".into(),
            ));
        }
        drv.create_schema(database, trimmed).await
    }

    pub async fn drop_schema(
        &self,
        connection_id: &str,
        database: Option<&str>,
        name: &str,
        cascade: bool,
        confirmed: bool,
    ) -> Result<()> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbaError::Database {
                message: "Schema name cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if !confirmed {
            return Err(DbaError::SafetyGuardBlocked(
                "Confirmation required for DROP SCHEMA".into(),
            ));
        }
        drv.drop_schema(database, trimmed, cascade).await
    }

    pub async fn get_object_ddl(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
        name: &str,
        kind: ObjectKind,
    ) -> Result<String> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.get_object_ddl(database, schema, name, kind).await
    }

    pub async fn get_routine_parameters(
        &self,
        connection_id: &str,
        database: Option<&str>,
        schema: Option<&str>,
        name: &str,
        kind: ObjectKind,
    ) -> Result<RoutineSignature> {
        let (_, drv) = self.get_active(connection_id).await?;
        drv.get_routine_parameters(database, schema, name, kind)
            .await
    }

    pub async fn save_object_ddl(&self, req: &SaveObjectDdlRequest) -> Result<()> {
        if req.ddl.trim().is_empty() {
            return Err(DbaError::Database {
                message: "Object DDL cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if matches!(profile.environment, EnvironmentTag::Production) && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before saving object DDL".into(),
            ));
        }
        drv.save_object_ddl(req).await
    }

    pub async fn create_database(
        &self,
        connection_id: &str,
        name: &str,
        charset: Option<&str>,
        collation: Option<&str>,
        confirmed_production: bool,
    ) -> Result<()> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbaError::Database {
                message: "Database name cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if profile.environment == EnvironmentTag::Production && !confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before creating database".into(),
            ));
        }
        drv.create_database(trimmed, charset, collation).await
    }

    pub async fn drop_database(
        &self,
        connection_id: &str,
        name: &str,
        confirmed: bool,
    ) -> Result<()> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbaError::Database {
                message: "Database name cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }
        let (profile, drv) = self.get_active(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if !confirmed {
            return Err(DbaError::SafetyGuardBlocked(
                "Confirmation required for DROP DATABASE".into(),
            ));
        }
        drv.drop_database(trimmed).await
    }

    // ========================================================================
    // Phase 2: MongoDB Native Operations
    // ========================================================================

    async fn get_active_mongo(
        &self,
        connection_id: &str,
    ) -> Result<(ConnectionProfile, Arc<MongoDriver>)> {
        let map = self.active.read().await;
        let conn = map
            .get(connection_id)
            .ok_or_else(|| DbaError::NotConnected(connection_id.to_string()))?;
        let mg = conn.mongo.clone().ok_or_else(|| {
            DbaError::UnsupportedEngine("Connection is not a MongoDB instance".into())
        })?;
        Ok((conn.profile.clone(), mg))
    }

    pub async fn mongo_get_collection_metadata(
        &self,
        connection_id: &str,
        database: &str,
        collection: &str,
    ) -> Result<MongoCollectionMetadata> {
        let (_, mg) = self.get_active_mongo(connection_id).await?;
        mg.get_collection_metadata(database, collection).await
    }

    pub async fn mongo_fetch_documents(&self, req: &MongoDocRequest) -> Result<MongoDocResponse> {
        let (_, mg) = self.get_active_mongo(&req.connection_id).await?;
        mg.fetch_documents(req).await
    }

    pub async fn mongo_apply_document_changes(&self, req: &MongoApplyChangesRequest) -> Result<u64> {
        let (profile, mg) = self.get_active_mongo(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before modifying MongoDB documents".into(),
            ));
        }
        mg.apply_document_changes(req).await
    }

    pub async fn mongo_execute_mql(&self, req: &MongoQueryRequest) -> Result<MongoQueryResponse> {
        let (profile, mg) = self.get_active_mongo(&req.connection_id).await?;
        let is_write = matches!(
            req.operation.as_str(),
            "insertOne" | "updateMany" | "deleteMany" | "command"
        );
        if profile.read_only && is_write {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if is_write && profile.environment == EnvironmentTag::Production && !req.confirmed_safety {
            return Err(DbaError::SafetyGuardBlocked(
                format!("Production confirmation required for MongoDB '{}'", req.operation),
            ));
        }
        let executed_at = Utc::now().to_rfc3339();
        let res = mg.execute_mql(req).await;
        let summary_sql = format!("db.{}.{}({})", req.collection, req.operation, req.filter_json.as_deref().unwrap_or("{}"));
        match &res {
            Ok(resp) => {
                let _ = self.storage.record_history(&QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: profile.id.clone(),
                    connection_name: profile.name.clone(),
                    database: Some(req.database.clone()),
                    sql: summary_sql,
                    executed_at,
                    duration_ms: resp.execution_ms,
                    row_count: Some(resp.affected_count.unwrap_or(resp.documents.len() as u64)),
                    status: "ok".into(),
                    error_message: None,
                });
            }
            Err(err) => {
                let _ = self.storage.record_history(&QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: profile.id.clone(),
                    connection_name: profile.name.clone(),
                    database: Some(req.database.clone()),
                    sql: summary_sql,
                    executed_at,
                    duration_ms: 0,
                    row_count: None,
                    status: "error".into(),
                    error_message: Some(err.to_string()),
                });
            }
        }
        res
    }

    pub async fn mongo_preview_aggregation_stages(
        &self,
        connection_id: &str,
        database: &str,
        collection: &str,
        stages: &[MongoAggregationStage],
    ) -> Result<Vec<MongoAggregationStageResult>> {
        let (_, mg) = self.get_active_mongo(connection_id).await?;
        mg.preview_aggregation_stages(database, collection, stages)
            .await
    }

    pub async fn mongo_create_index(&self, req: &MongoCreateIndexRequest) -> Result<String> {
        let (profile, mg) = self.get_active_mongo(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before creating MongoDB index".into(),
            ));
        }
        mg.create_index(req).await
    }

    pub async fn mongo_drop_index(
        &self,
        connection_id: &str,
        database: &str,
        collection: &str,
        index_name: &str,
        confirmed_production: bool,
    ) -> Result<()> {
        let (profile, mg) = self.get_active_mongo(connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if profile.environment == EnvironmentTag::Production && !confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before dropping MongoDB index".into(),
            ));
        }
        mg.drop_index(database, collection, index_name).await
    }

    pub async fn mongo_update_validation(&self, req: &MongoValidationUpdateRequest) -> Result<()> {
        let (profile, mg) = self.get_active_mongo(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked("Read-only mode enabled".into()));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before updating collection validation".into(),
            ));
        }
        mg.update_collection_validation(req).await
    }

    pub async fn mongo_explain_mql(
        &self,
        connection_id: &str,
        database: &str,
        collection: &str,
        filter_json: Option<&str>,
    ) -> Result<ExplainPlanResult> {
        let (_, mg) = self.get_active_mongo(connection_id).await?;
        mg.explain_mql(database, collection, filter_json).await
    }

    // ========================================================================
    // Phase 6 (v5): Redis Native Operations & Strict Safety Guard
    // ========================================================================

    async fn get_active_redis(
        &self,
        connection_id: &str,
    ) -> Result<(ConnectionProfile, Arc<RedisDriver>)> {
        let map = self.active.read().await;
        let conn = map
            .get(connection_id)
            .ok_or_else(|| DbaError::NotConnected(connection_id.to_string()))?;
        let rd = conn.redis.clone().ok_or_else(|| {
            DbaError::UnsupportedEngine("Connection is not a Redis instance".into())
        })?;
        Ok((conn.profile.clone(), rd))
    }

    pub async fn redis_list_databases(&self, connection_id: &str) -> Result<Vec<RedisDatabaseInfo>> {
        let (_, rd) = self.get_active_redis(connection_id).await?;
        rd.list_redis_databases().await
    }

    pub async fn redis_scan_keys(&self, req: &RedisScanRequest) -> Result<RedisScanResult> {
        let (_, rd) = self.get_active_redis(&req.connection_id).await?;
        rd.scan_keys(req).await
    }

    pub async fn redis_get_key_detail(&self, req: &RedisKeyDetailRequest) -> Result<RedisKeyDetail> {
        let (_, rd) = self.get_active_redis(&req.connection_id).await?;
        rd.get_key_detail(req).await
    }

    pub async fn redis_create_key(&self, req: &RedisCreateKeyRequest) -> Result<()> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        require_redis_write_guard(&profile, req.confirmed_production, "create Redis key")?;
        rd.create_key(req).await
    }

    pub async fn redis_set_string(&self, req: &RedisStringSetRequest) -> Result<()> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        require_redis_write_guard(&profile, req.confirmed_production, "update Redis string value")?;
        rd.set_string(req).await
    }

    pub async fn redis_set_ttl(&self, req: &RedisSetTtlRequest) -> Result<()> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        require_redis_write_guard(&profile, req.confirmed_production, "update key TTL")?;
        rd.set_ttl(req.db, &req.key, req.ttl_seconds).await
    }

    pub async fn redis_rename_key(&self, req: &RedisRenameKeyRequest) -> Result<()> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        require_redis_write_guard(&profile, req.confirmed_production, "rename Redis key")?;
        rd.rename_key(req.db, &req.old_key, &req.new_key, req.overwrite)
            .await
    }

    pub async fn redis_delete_keys(&self, req: &RedisDeleteKeysRequest) -> Result<u64> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        require_redis_write_guard(&profile, req.confirmed_production, "delete Redis key(s)")?;
        rd.delete_keys(req.db, &req.keys).await
    }

    pub async fn redis_flush_db(&self, req: &RedisFlushDbRequest) -> Result<()> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode. Cannot flush database.".into(),
            ));
        }
        if !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(format!(
                "Confirmation required before executing FLUSHDB on db{} of '{}'",
                req.db, profile.name
            )));
        }
        rd.flush_db(req.db, req.async_mode).await
    }

    pub async fn redis_mutate_collection(&self, req: &RedisCollectionMutateRequest) -> Result<()> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        require_redis_write_guard(&profile, req.confirmed_production, "modify Redis collection")?;
        rd.mutate_collection(req).await
    }

    pub async fn redis_check_command_safety(
        &self,
        connection_id: &str,
        command_line: &str,
    ) -> Result<SafetyCheckResult> {
        let profile = self
            .storage
            .get_connection(connection_id)?
            .ok_or_else(|| DbaError::ConnectionNotFound(connection_id.to_string()))?;
        evaluate_redis_script_safety(&profile, command_line)
    }

    pub async fn redis_execute_command(
        &self,
        req: &RedisCommandRequest,
    ) -> Result<RedisCommandResponse> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        let args = tokenize_redis_command(&req.command_line)?;
        if args.is_empty() {
            return rd.execute_raw_command(req.db, &args).await;
        }
        let safety = evaluate_redis_safety(&profile, &args);
        if !safety.allowed {
            return Err(DbaError::ReadOnlyBlocked(safety.warnings.join("; ")));
        }
        if safety.requires_confirmation && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(safety.warnings.join("; ")));
        }

        let executed_at = Utc::now().to_rfc3339();
        let res = rd.execute_raw_command(req.db, &args).await;
        let db_label = Some(format!("db{}", req.db));
        match &res {
            Ok(resp) => {
                let _ = self.storage.record_history(&QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: profile.id.clone(),
                    connection_name: profile.name.clone(),
                    database: db_label,
                    sql: req.command_line.trim().to_string(),
                    executed_at,
                    duration_ms: resp.execution_ms,
                    row_count: None,
                    status: if resp.ok { "ok" } else { "error" }.into(),
                    error_message: None,
                });
            }
            Err(err) => {
                let _ = self.storage.record_history(&QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: profile.id.clone(),
                    connection_name: profile.name.clone(),
                    database: db_label,
                    sql: req.command_line.trim().to_string(),
                    executed_at,
                    duration_ms: 0,
                    row_count: None,
                    status: "error".into(),
                    error_message: Some(err.to_string()),
                });
            }
        }
        res
    }

    pub async fn redis_execute_script(
        &self,
        req: &RedisScriptRequest,
    ) -> Result<RedisScriptResponse> {
        let (profile, rd) = self.get_active_redis(&req.connection_id).await?;
        let safety = evaluate_redis_script_safety(&profile, &req.script)?;
        if !safety.allowed {
            return Err(DbaError::ReadOnlyBlocked(safety.warnings.join("; ")));
        }
        if safety.requires_confirmation && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(safety.warnings.join("; ")));
        }

        let total_start = Instant::now();
        let mut current_db = req.db;
        let mut items = Vec::new();
        let mut succeeded = 0usize;
        let mut failed = 0usize;

        for (idx, raw_line) in req.script.lines().enumerate() {
            let line_num = idx + 1;
            let trimmed = raw_line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with("//") {
                continue;
            }
            let args = tokenize_redis_command(trimmed)?;
            if args.is_empty() {
                continue;
            }
            match rd.execute_raw_command(current_db, &args).await {
                Ok(resp) => {
                    if let Some(new_db) = resp.switched_db {
                        current_db = new_db;
                    }
                    if resp.ok {
                        succeeded += 1;
                    } else {
                        failed += 1;
                    }
                    items.push(RedisScriptItemResult {
                        line_number: line_num,
                        command: trimmed.to_string(),
                        ok: resp.ok,
                        formatted: resp.formatted,
                        value_kind: resp.value_kind,
                        execution_ms: resp.execution_ms,
                        error: None,
                    });
                    if !resp.ok && req.stop_on_error {
                        break;
                    }
                }
                Err(err) => {
                    failed += 1;
                    let err_msg = err.to_string();
                    items.push(RedisScriptItemResult {
                        line_number: line_num,
                        command: trimmed.to_string(),
                        ok: false,
                        formatted: format!("(error) {}", err_msg),
                        value_kind: "error".into(),
                        execution_ms: 0,
                        error: Some(err_msg),
                    });
                    if req.stop_on_error {
                        break;
                    }
                }
            }
        }

        let total_execution_ms = total_start.elapsed().as_millis() as u64;
        let _ = self.storage.record_history(&QueryHistoryEntry {
            id: Uuid::new_v4().to_string(),
            connection_id: profile.id.clone(),
            connection_name: profile.name.clone(),
            database: Some(format!("db{}", current_db)),
            sql: req.script.trim().to_string(),
            executed_at: Utc::now().to_rfc3339(),
            duration_ms: total_execution_ms,
            row_count: Some(items.len() as u64),
            status: if failed == 0 { "ok" } else { "error" }.into(),
            error_message: if failed > 0 {
                Some(format!("{} command(s) failed", failed))
            } else {
                None
            },
        });

        Ok(RedisScriptResponse {
            items,
            total_execution_ms,
            final_db: current_db,
            succeeded,
            failed,
        })
    }

    pub async fn redis_get_server_info(&self, connection_id: &str) -> Result<RedisServerInfo> {
        let (_, rd) = self.get_active_redis(connection_id).await?;
        rd.get_server_info().await
    }

    // ========================================================================
    // Phase 3: Data Mobility (Import/Export, Dump/Restore, Native CLI, Transfer)
    // ========================================================================

    pub fn cancel_data_job(&self, job_id: &str) -> bool {
        self.job_cancels.cancel(job_id)
    }

    /// Cancels a running data job flag and best-effort interrupts any in-flight SQL statement
    /// running under that `job_id` (e.g. a pinned `SqlScriptSession`).
    pub async fn cancel_data_job_and_query(&self, job_id: &str) -> bool {
        let flagged = self.job_cancels.cancel(job_id);
        let drivers: Vec<Arc<dyn SqlDriver>> = {
            let map = self.active.read().await;
            map.values().map(|c| c.driver.clone()).collect()
        };
        for drv in drivers {
            let _ = drv.cancel_query(job_id).await;
        }
        flagged
    }

    pub async fn export_table_data(&self, req: &ExportRequest) -> Result<DataJobResult> {
        self.export_table_data_with_progress(req, None).await
    }

    pub async fn export_table_data_with_progress(
        &self,
        req: &ExportRequest,
        on_progress: Option<dump::ProgressCallback>,
    ) -> Result<DataJobResult> {
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        let job_id = req
            .job_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let cancel = self.job_cancels.register(&job_id);
        let res = import_export::run_export(
            drv,
            profile.engine,
            req,
            job_id.clone(),
            cancel,
            on_progress,
        )
        .await;
        self.job_cancels.unregister(&job_id);
        res
    }

    pub fn preview_import_file(&self, req: &ImportPreviewRequest) -> Result<ImportPreviewResponse> {
        import_export::preview_import_file(req)
    }

    pub async fn import_table_data(&self, req: &ImportRequest) -> Result<DataJobResult> {
        self.import_table_data_with_progress(req, None).await
    }

    pub async fn import_table_data_with_progress(
        &self,
        req: &ImportRequest,
        on_progress: Option<dump::ProgressCallback>,
    ) -> Result<DataJobResult> {
        let (profile, drv, mongo) = {
            let map = self.active.read().await;
            let conn = map
                .get(&req.connection_id)
                .ok_or_else(|| DbaError::NotConnected(req.connection_id.clone()))?;
            (conn.profile.clone(), conn.driver.clone(), conn.mongo.clone())
        };
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before importing data".into(),
            ));
        }
        let job_id = req
            .job_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let cancel = self.job_cancels.register(&job_id);
        let res = import_export::run_import(
            drv,
            mongo,
            profile.engine,
            req,
            job_id.clone(),
            cancel,
            on_progress,
        )
        .await;
        self.job_cancels.unregister(&job_id);
        res
    }

    pub async fn dump_sql(&self, req: &SqlDumpRequest) -> Result<DataJobResult> {
        self.dump_sql_with_progress(req, None, None).await
    }

    pub async fn dump_sql_with_progress(
        &self,
        req: &SqlDumpRequest,
        on_progress: Option<dump::ProgressCallback>,
        on_log: Option<dump::LogCallback>,
    ) -> Result<DataJobResult> {
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        let job_id = req
            .job_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let cancel = self.job_cancels.register(&job_id);
        let res = dump::run_sql_dump(
            drv,
            profile.engine,
            req,
            job_id.clone(),
            cancel,
            on_progress,
            on_log,
        )
        .await;
        self.job_cancels.unregister(&job_id);
        res
    }

    pub async fn execute_sql_file(&self, req: &ExecuteSqlFileRequest) -> Result<DataJobResult> {
        self.execute_sql_file_with_progress(req, None, None).await
    }

    pub async fn execute_sql_file_with_progress(
        &self,
        req: &ExecuteSqlFileRequest,
        on_progress: Option<dump::ProgressCallback>,
        on_log: Option<dump::LogCallback>,
    ) -> Result<DataJobResult> {
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before executing SQL file".into(),
            ));
        }
        let job_id = req
            .job_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let cancel = self.job_cancels.register(&job_id);
        let res = dump::run_execute_sql_file(
            drv,
            profile.engine,
            req,
            job_id.clone(),
            cancel,
            on_progress,
            on_log,
        )
        .await;
        self.job_cancels.unregister(&job_id);
        res
    }

    pub fn detect_native_cli_tools(&self) -> Vec<NativeCliToolInfo> {
        native_cli::detect_native_cli_tools()
    }

    pub async fn run_native_cli(&self, req: &NativeCliRunRequest) -> Result<NativeCliRunResult> {
        self.run_native_cli_with_log(req, None).await
    }

    pub async fn run_native_cli_with_log(
        &self,
        req: &NativeCliRunRequest,
        on_log: Option<dump::LogCallback>,
    ) -> Result<NativeCliRunResult> {
        let profile = self
            .storage
            .get_connection(&req.connection_id)?
            .ok_or_else(|| DbaError::ConnectionNotFound(req.connection_id.clone()))?;

        let is_restore = matches!(
            req.tool.as_str(),
            "pg_restore" | "psql" | "mysql" | "mongorestore"
        );
        if is_restore && profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Connection is in Read-Only Mode".into(),
            ));
        }
        if is_restore
            && profile.environment == EnvironmentTag::Production
            && !req.confirmed_production
        {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before running native restore".into(),
            ));
        }

        let password = match &profile.keyring_ref {
            Some(key) => self.storage.secrets.get_secret(key)?,
            None => None,
        };
        // Forward through active SSH tunnel endpoint if connected via SSH
        let (eff_host, eff_port) = {
            let map = self.active.read().await;
            if let Some(active) = map.get(&req.connection_id) {
                if let Some(ref tunnel) = active._tunnel {
                    ("127.0.0.1".to_string(), tunnel.local_port)
                } else {
                    (profile.host.clone(), profile.port)
                }
            } else {
                (profile.host.clone(), profile.port)
            }
        };
        let job_id = req
            .job_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let cancel = self.job_cancels.register(&job_id);
        let res = native_cli::run_native_cli(
            native_cli::NativeCliTarget {
                profile: &profile,
                effective_host: &eff_host,
                effective_port: eff_port,
                password: password.as_deref(),
            },
            req,
            job_id.clone(),
            cancel,
            on_log,
        )
        .await;
        self.job_cancels.unregister(&job_id);
        res
    }

    pub fn get_default_type_mappings(
        &self,
        source_engine: DbEngine,
        target_engine: DbEngine,
    ) -> Vec<TypeMappingRule> {
        transfer::default_type_mappings(source_engine, target_engine)
    }

    pub async fn run_data_transfer(&self, req: &DataTransferRequest) -> Result<DataTransferResult> {
        let (src_profile, src_drv) = self.get_active(&req.source_connection_id).await?;
        let (tgt_profile, tgt_drv, tgt_mongo) = {
            let map = self.active.read().await;
            let conn = map
                .get(&req.target_connection_id)
                .ok_or_else(|| DbaError::NotConnected(req.target_connection_id.clone()))?;
            (conn.profile.clone(), conn.driver.clone(), conn.mongo.clone())
        };

        if tgt_profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Target connection is in Read-Only Mode".into(),
            ));
        }
        if tgt_profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before transferring data to target".into(),
            ));
        }

        let job_id = req
            .job_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let cancel = self.job_cancels.register(&job_id);
        let res = transfer::run_data_transfer(
            src_drv,
            src_profile.engine,
            tgt_drv,
            tgt_mongo,
            tgt_profile.engine,
            req,
            job_id.clone(),
            cancel,
        )
        .await;
        self.job_cancels.unregister(&job_id);
        res
    }

    // ========================================================================
    // Phase 4: Schema Intelligence & Visual Design (Sync, ER Model, Query Builder)
    // ========================================================================

    pub async fn compute_structure_sync(
        &self,
        req: &StructureSyncRequest,
    ) -> Result<StructureSyncPlan> {
        let (src_profile, src_drv) = self.get_active(&req.source_connection_id).await?;
        let (tgt_profile, tgt_drv) = self.get_active(&req.target_connection_id).await?;
        structure_sync::compute_structure_sync(
            src_drv,
            src_profile.engine,
            tgt_drv,
            tgt_profile.engine,
            req,
        )
        .await
    }

    pub async fn execute_sync_script(
        &self,
        req: &ExecuteSyncScriptRequest,
    ) -> Result<SyncExecutionResult> {
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Target connection is in Read-Only Mode".into(),
            ));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before applying sync script".into(),
            ));
        }
        structure_sync::execute_sync_statements(
            drv,
            req.database.as_deref(),
            &req.statements,
            req.stop_on_error,
        )
        .await
    }

    pub async fn compute_data_sync(&self, req: &DataSyncRequest) -> Result<DataSyncPlan> {
        let (_, src_drv) = self.get_active(&req.source_connection_id).await?;
        let (tgt_profile, tgt_drv) = self.get_active(&req.target_connection_id).await?;
        data_sync::compute_data_sync(src_drv, tgt_drv, tgt_profile.engine, req).await
    }

    pub async fn reverse_engineer_schema(&self, req: &ReverseEngineerRequest) -> Result<ErModel> {
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        er_model::reverse_engineer_schema(drv, profile.engine, req).await
    }

    pub fn forward_engineer_model(&self, req: &ForwardEngineerRequest) -> ForwardEngineerResult {
        er_model::forward_engineer_model(req)
    }

    pub fn auto_layout_er_model(&self, mut model: ErModel) -> ErModel {
        er_model::auto_layout_er_model(&mut model);
        model
    }

    pub async fn diff_er_model_to_db(
        &self,
        req: &ErModelSyncRequest,
    ) -> Result<StructureSyncPlan> {
        let (tgt_profile, tgt_drv) = self.get_active(&req.target_connection_id).await?;
        er_model::diff_er_model_to_db(tgt_drv, tgt_profile.engine, req).await
    }

    pub fn generate_visual_query_sql(&self, spec: &VisualQuerySpec) -> String {
        er_model::generate_visual_query_sql(spec)
    }

    // ========================================================================
    // Phase 5: Automation, Analytics & Data Generation
    // ========================================================================

    pub async fn ensure_connected(&self, connection_id: &str) -> Result<()> {
        let already = {
            let map = self.active.read().await;
            map.contains_key(connection_id)
        };
        if !already {
            self.connect(connection_id).await?;
        }
        Ok(())
    }

    pub async fn infer_data_gen_rules(
        &self,
        req: &DataGenInferRequest,
    ) -> Result<Vec<DataGenColumnRule>> {
        let (_, drv) = self.get_active(&req.connection_id).await?;
        let meta = drv
            .get_table_metadata(req.database.as_deref(), req.schema.as_deref(), &req.table)
            .await?;
        Ok(data_gen::infer_column_rules(&meta))
    }

    pub async fn preview_data_gen(
        &self,
        req: &DataGenRequest,
    ) -> Result<DataGenPreviewResult> {
        let (profile, drv) = self.get_active(&req.connection_id).await?;
        let fk_pools = data_gen::load_fk_pools(
            drv,
            profile.engine,
            req.database.as_deref(),
            req.schema.as_deref(),
            &req.rules,
        )
        .await;
        Ok(data_gen::preview_data_gen(&req.rules, &fk_pools, req.seed, 10))
    }

    pub async fn run_data_gen(&self, req: &DataGenRequest) -> Result<DataGenResult> {
        let (profile, drv, mongo) = {
            let map = self.active.read().await;
            let conn = map
                .get(&req.connection_id)
                .ok_or_else(|| DbaError::NotConnected(req.connection_id.clone()))?;
            (conn.profile.clone(), conn.driver.clone(), conn.mongo.clone())
        };

        if profile.read_only {
            return Err(DbaError::ReadOnlyBlocked(
                "Target connection is in Read-Only Mode".into(),
            ));
        }
        if profile.environment == EnvironmentTag::Production && !req.confirmed_production {
            return Err(DbaError::SafetyGuardBlocked(
                "Production confirmation required before generating dummy data".into(),
            ));
        }

        let job_id = req
            .job_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let cancel = self.job_cancels.register(&job_id);
        let res = data_gen::run_data_gen(drv, mongo, profile.engine, req, job_id.clone(), cancel).await;
        self.job_cancels.unregister(&job_id);
        res
    }

    pub async fn run_batch_job(
        &self,
        job: &BatchJob,
        send_notify: bool,
    ) -> Result<JobExecutionLog> {
        automation::run_batch_job(self, job, send_notify).await
    }

    pub fn sync_batch_job_timer(&self, job: &BatchJob) -> Result<SystemdTimerStatus> {
        automation::sync_systemd_timer(job)
    }

    pub fn remove_batch_job_timer(&self, job_id: &str) -> Result<SystemdTimerStatus> {
        automation::remove_systemd_timer(job_id)
    }

    pub fn get_batch_job_timer_status(&self, job_id: &str) -> Result<SystemdTimerStatus> {
        automation::get_systemd_timer_status(job_id)
    }
}

use crate::drivers::SqlDriver;
use crate::error::{DbaError, Result};
use crate::models::*;
use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use redis::aio::MultiplexedConnection;
use redis::{
    AsyncConnectionConfig, Client, ClientTlsConfig, ConnectionAddr, ConnectionInfo,
    IntoConnectionInfo, RedisConnectionInfo, RedisError, TlsCertificates, Value as RedisValue,
};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

const DEFAULT_RESPONSE_TIMEOUT: Duration = Duration::from_secs(30);

pub struct RedisDriver {
    host: String,
    port: u16,
    username: Option<String>,
    password: Option<String>,
    default_db: u32,
    ssl: SslConfig,
    use_tls_scheme: bool,
    connect_timeout: Duration,
    db_conns: RwLock<HashMap<u32, MultiplexedConnection>>,
}

fn map_redis_error(err: RedisError) -> DbaError {
    DbaError::Database {
        message: err.to_string(),
        code: err.code().map(ToString::to_string),
        detail: err.detail().map(ToString::to_string),
        line: None,
    }
}

fn should_retry_connection_error(err: &RedisError) -> bool {
    err.is_connection_dropped() || err.is_io_error() || err.is_connection_refusal()
}

fn parse_db_index_str(raw: Option<&str>, fallback: u32) -> u32 {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return fallback;
    };
    let cleaned = s.strip_prefix("db").unwrap_or(s);
    cleaned.parse::<u32>().unwrap_or(fallback)
}

fn bytes_to_display(bytes: &[u8]) -> String {
    String::from_utf8(bytes.to_vec())
        .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

fn redis_value_to_bytes(val: &RedisValue) -> Option<Vec<u8>> {
    match val {
        RedisValue::BulkString(b) => Some(b.clone()),
        RedisValue::SimpleString(s) => Some(s.as_bytes().to_vec()),
        RedisValue::Int(i) => Some(i.to_string().into_bytes()),
        RedisValue::Double(f) => Some(f.to_string().into_bytes()),
        RedisValue::Boolean(b) => Some(if *b { "true" } else { "false" }.as_bytes().to_vec()),
        RedisValue::VerbatimString { text, .. } => Some(text.as_bytes().to_vec()),
        RedisValue::Okay => Some(b"OK".to_vec()),
        RedisValue::BigNumber(n) => Some(n.to_string().into_bytes()),
        _ => None,
    }
}

fn redis_value_to_string(val: &RedisValue) -> Option<String> {
    redis_value_to_bytes(val).map(|b| bytes_to_display(&b))
}

fn redis_value_to_i64(val: &RedisValue) -> Option<i64> {
    match val {
        RedisValue::Int(i) => Some(*i),
        RedisValue::BulkString(b) => std::str::from_utf8(b).ok()?.trim().parse::<i64>().ok(),
        RedisValue::SimpleString(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn redis_value_to_f64(val: &RedisValue) -> Option<f64> {
    match val {
        RedisValue::Double(f) => Some(*f),
        RedisValue::Int(i) => Some(*i as f64),
        RedisValue::BulkString(b) => std::str::from_utf8(b).ok()?.trim().parse::<f64>().ok(),
        RedisValue::SimpleString(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn parse_scan_reply(val: RedisValue) -> Result<(u64, Vec<String>)> {
    let RedisValue::Array(items) = val else {
        return Err(DbaError::Database {
            message: "Unexpected SCAN response format from Redis".into(),
            code: None,
            detail: None,
            line: None,
        });
    };
    if items.len() < 2 {
        return Err(DbaError::Database {
            message: "Incomplete SCAN response from Redis".into(),
            code: None,
            detail: None,
            line: None,
        });
    }
    let cursor = redis_value_to_i64(&items[0]).unwrap_or(0).max(0) as u64;
    let keys = match &items[1] {
        RedisValue::Array(arr) => arr.iter().filter_map(redis_value_to_string).collect(),
        _ => Vec::new(),
    };
    Ok((cursor, keys))
}

fn parse_kv_pairs(items: &[RedisValue]) -> Vec<RedisHashEntry> {
    let mut out = Vec::with_capacity(items.len() / 2);
    let mut i = 0;
    while i + 1 < items.len() {
        let field = redis_value_to_string(&items[i]).unwrap_or_default();
        let value = redis_value_to_string(&items[i + 1]).unwrap_or_default();
        out.push(RedisHashEntry { field, value });
        i += 2;
    }
    out
}

fn parse_stream_entries(val: RedisValue) -> Vec<RedisStreamEntry> {
    let RedisValue::Array(rows) = val else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let RedisValue::Array(parts) = row else {
            continue;
        };
        if parts.len() < 2 {
            continue;
        }
        let id = redis_value_to_string(&parts[0]).unwrap_or_default();
        let fields = match &parts[1] {
            RedisValue::Array(kv) => parse_kv_pairs(kv),
            RedisValue::Map(pairs) => pairs
                .iter()
                .map(|(k, v)| RedisHashEntry {
                    field: redis_value_to_string(k).unwrap_or_default(),
                    value: redis_value_to_string(v).unwrap_or_default(),
                })
                .collect(),
            _ => Vec::new(),
        };
        out.push(RedisStreamEntry { id, fields });
    }
    out
}

fn format_redis_value_human(val: &RedisValue, indent: usize) -> String {
    let pad = "  ".repeat(indent);
    match val {
        RedisValue::Nil => "(nil)".to_string(),
        RedisValue::Okay => "OK".to_string(),
        RedisValue::Int(i) => format!("(integer) {}", i),
        RedisValue::Double(f) => format!("(double) {}", f),
        RedisValue::Boolean(b) => format!("(boolean) {}", b),
        RedisValue::SimpleString(s) => s.clone(),
        RedisValue::BulkString(b) => bytes_to_display(b),
        RedisValue::VerbatimString { format, text } => format!("[{:?}] {}", format, text),
        RedisValue::BigNumber(n) => n.to_string(),
        RedisValue::ServerError(e) => format!("(error) {}", e),
        RedisValue::Array(items) | RedisValue::Set(items) => {
            if items.is_empty() {
                return "(empty array)".to_string();
            }
            let width = items.len().to_string().len();
            items
                .iter()
                .enumerate()
                .map(|(idx, item)| {
                    let rendered = format_redis_value_human(item, indent + 1);
                    if rendered.contains('\n') {
                        format!("{}{:>width$})\n{}", pad, idx + 1, rendered, width = width)
                    } else {
                        format!("{}{:>width$}) {}", pad, idx + 1, rendered, width = width)
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        }
        RedisValue::Map(pairs) => {
            if pairs.is_empty() {
                return "(empty map)".to_string();
            }
            pairs
                .iter()
                .enumerate()
                .map(|(idx, (k, v))| {
                    format!(
                        "{}{}) {} => {}",
                        pad,
                        idx + 1,
                        format_redis_value_human(k, 0),
                        format_redis_value_human(v, 0)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n")
        }
        RedisValue::Attribute { data, .. } => format_redis_value_human(data, indent),
        RedisValue::Push { kind, data } => {
            let body = data
                .iter()
                .map(|d| format_redis_value_human(d, indent + 1))
                .collect::<Vec<_>>()
                .join("\n");
            format!("(push {:?})\n{}", kind, body)
        }
        _ => format!("{:?}", val),
    }
}

fn format_redis_value_raw(val: &RedisValue) -> String {
    match val {
        RedisValue::Nil => "$-1".to_string(),
        RedisValue::Okay => "+OK".to_string(),
        RedisValue::Int(i) => format!(":{}", i),
        RedisValue::Double(f) => format!(",{}", f),
        RedisValue::Boolean(b) => format!("#{}", if *b { 't' } else { 'f' }),
        RedisValue::SimpleString(s) => format!("+{}", s),
        RedisValue::BulkString(b) => {
            let txt = bytes_to_display(b);
            format!("${}\n{}", b.len(), txt)
        }
        RedisValue::VerbatimString { text, .. } => format!("={}\n{}", text.len(), text),
        RedisValue::BigNumber(n) => format!("({}", n),
        RedisValue::ServerError(e) => format!("-{}", e),
        RedisValue::Array(items) => {
            let mut out = format!("*{}", items.len());
            for item in items {
                out.push('\n');
                out.push_str(&format_redis_value_raw(item));
            }
            out
        }
        RedisValue::Set(items) => {
            let mut out = format!("~{}", items.len());
            for item in items {
                out.push('\n');
                out.push_str(&format_redis_value_raw(item));
            }
            out
        }
        RedisValue::Map(pairs) => {
            let mut out = format!("%{}", pairs.len());
            for (k, v) in pairs {
                out.push('\n');
                out.push_str(&format_redis_value_raw(k));
                out.push('\n');
                out.push_str(&format_redis_value_raw(v));
            }
            out
        }
        RedisValue::Attribute { data, .. } => format_redis_value_raw(data),
        RedisValue::Push { data, .. } => {
            let mut out = format!(">{}", data.len());
            for item in data {
                out.push('\n');
                out.push_str(&format_redis_value_raw(item));
            }
            out
        }
        _ => format!("{:?}", val),
    }
}

fn redis_value_kind_and_json(val: &RedisValue) -> (&'static str, serde_json::Value) {
    match val {
        RedisValue::Nil => ("nil", serde_json::Value::Null),
        RedisValue::Okay => ("status", serde_json::Value::String("OK".into())),
        RedisValue::SimpleString(s) => ("string", serde_json::Value::String(s.clone())),
        RedisValue::BulkString(b) => ("string", serde_json::Value::String(bytes_to_display(b))),
        RedisValue::Int(i) => ("integer", serde_json::json!(i)),
        RedisValue::Double(f) => ("double", serde_json::json!(f)),
        RedisValue::Boolean(b) => ("boolean", serde_json::json!(b)),
        RedisValue::VerbatimString { text, .. } => {
            ("string", serde_json::Value::String(text.clone()))
        }
        RedisValue::BigNumber(n) => ("integer", serde_json::Value::String(n.to_string())),
        RedisValue::ServerError(e) => ("error", serde_json::Value::String(e.to_string())),
        RedisValue::Array(items) | RedisValue::Set(items) => (
            "array",
            serde_json::Value::Array(
                items
                    .iter()
                    .map(|i| redis_value_to_string(i).map(serde_json::Value::String).unwrap_or_else(|| redis_value_kind_and_json(i).1))
                    .collect(),
            ),
        ),
        RedisValue::Map(pairs) => {
            let mut map = serde_json::Map::new();
            for (k, v) in pairs {
                let key = redis_value_to_string(k).unwrap_or_else(|| format!("{:?}", k));
                map.insert(key, redis_value_kind_and_json(v).1);
            }
            ("map", serde_json::Value::Object(map))
        }
        RedisValue::Attribute { data, .. } => redis_value_kind_and_json(data),
        RedisValue::Push { data, .. } => (
            "array",
            serde_json::Value::Array(
                data.iter()
                    .map(|d| redis_value_kind_and_json(d).1)
                    .collect(),
            ),
        ),
        _ => ("unknown", serde_json::Value::String(format!("{:?}", val))),
    }
}

fn parse_keyspace_map(raw_info: &str) -> BTreeMap<u32, RedisKeyspaceEntry> {
    let mut map = BTreeMap::new();
    let mut in_keyspace = false;

    for raw_line in raw_info.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('#') {
            in_keyspace = line.eq_ignore_ascii_case("# Keyspace");
            continue;
        }
        if !in_keyspace && !line.starts_with("db") {
            continue;
        }
        if let Some((db_name, metrics)) = line.split_once(':') {
            if let Some(idx_str) = db_name.strip_prefix("db") {
                if let Ok(db_index) = idx_str.parse::<u32>() {
                    let mut keys = 0u64;
                    let mut expires = 0u64;
                    let mut avg_ttl_ms = 0u64;
                    for part in metrics.split(',') {
                        if let Some((k, v)) = part.split_once('=') {
                            match k.trim() {
                                "keys" => keys = v.trim().parse::<u64>().unwrap_or(0),
                                "expires" => expires = v.trim().parse::<u64>().unwrap_or(0),
                                "avg_ttl" => avg_ttl_ms = v.trim().parse::<u64>().unwrap_or(0),
                                _ => {}
                            }
                        }
                    }
                    map.insert(
                        db_index,
                        RedisKeyspaceEntry {
                            db_index,
                            name: db_name.to_string(),
                            keys,
                            expires,
                            avg_ttl_ms,
                        },
                    );
                }
            }
        }
    }
    map
}

fn parse_info_sections(raw_info: &str) -> Vec<RedisInfoSection> {
    let mut sections: Vec<RedisInfoSection> = Vec::new();
    let mut current_name = "General".to_string();
    let mut current_entries: Vec<RedisInfoSectionEntry> = Vec::new();

    for raw_line in raw_info.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(sec) = line.strip_prefix('#') {
            if !current_entries.is_empty() {
                sections.push(RedisInfoSection {
                    name: std::mem::take(&mut current_name),
                    entries: std::mem::take(&mut current_entries),
                });
            }
            current_name = sec.trim().to_string();
            continue;
        }
        if let Some((k, v)) = line.split_once(':') {
            current_entries.push(RedisInfoSectionEntry {
                key: k.trim().to_string(),
                value: v.trim().to_string(),
            });
        }
    }

    if !current_entries.is_empty() {
        sections.push(RedisInfoSection {
            name: current_name,
            entries: current_entries,
        });
    }
    sections
}

impl RedisDriver {
    #[allow(clippy::too_many_arguments)]
    pub async fn connect(
        host: String,
        port: u16,
        username: String,
        password: Option<String>,
        database: Option<String>,
        ssl: SslConfig,
        redis_opts: Option<RedisConnectionOptions>,
    ) -> Result<Self> {
        let opts = redis_opts.unwrap_or_default();
        let trimmed_host = host.trim().to_string();
        if trimmed_host.is_empty() {
            return Err(DbaError::InvalidUri("Redis host cannot be empty".into()));
        }
        let eff_port = if port == 0 { 6379 } else { port };
        let default_db = parse_db_index_str(database.as_deref(), opts.db_index);
        let timeout_ms = opts.connect_timeout_ms.clamp(1000, 60_000);

        let driver = Self {
            host: trimmed_host,
            port: eff_port,
            username: Some(username.trim().to_string()).filter(|s| !s.is_empty()),
            password: password.filter(|s| !s.is_empty()),
            default_db,
            ssl,
            use_tls_scheme: opts.use_tls_scheme,
            connect_timeout: Duration::from_millis(timeout_ms),
            db_conns: RwLock::new(HashMap::new()),
        };

        // Verify connection & authentication immediately with PING on default_db
        let mut conn = driver.open_db_connection(default_db).await?;
        let _: String = redis::cmd("PING")
            .query_async(&mut conn)
            .await
            .map_err(map_redis_error)?;
        driver.db_conns.write().await.insert(default_db, conn);

        Ok(driver)
    }

    fn build_client_for_db(&self, db: u32) -> Result<Client> {
        let has_ca = self
            .ssl
            .ca_cert_path
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty());
        let has_client_cert = self
            .ssl
            .client_cert_path
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
            && self
                .ssl
                .client_key_path
                .as_deref()
                .map(str::trim)
                .is_some_and(|s| !s.is_empty());
        let has_custom_certs = has_ca || has_client_cert;

        let use_tls = match self.ssl.mode {
            SslMode::Disable => false,
            SslMode::Prefer => self.use_tls_scheme || has_custom_certs,
            SslMode::Require | SslMode::VerifyCa | SslMode::VerifyFull => true,
        };

        let mut addr = if use_tls {
            ConnectionAddr::TcpTls {
                host: self.host.clone(),
                port: self.port,
                insecure: matches!(self.ssl.mode, SslMode::Prefer | SslMode::Require),
                tls_params: None,
            }
        } else {
            ConnectionAddr::Tcp(self.host.clone(), self.port)
        };

        if use_tls && !has_custom_certs && self.ssl.mode == SslMode::VerifyCa {
            addr.set_danger_accept_invalid_hostnames(true);
        }

        let mut r_info = RedisConnectionInfo::default()
            .set_db(db as i64)
            .set_skip_set_lib_name();
        if let Some(ref u) = self.username {
            r_info = r_info.set_username(u);
        }
        if let Some(ref p) = self.password {
            r_info = r_info.set_password(p);
        }

        let conn_info: ConnectionInfo = addr
            .into_connection_info()
            .map_err(map_redis_error)?
            .set_redis_settings(r_info);

        if use_tls && has_custom_certs {
            let root_cert = if has_ca {
                let path = self.ssl.ca_cert_path.as_deref().unwrap_or_default().trim();
                Some(
                    fs::read(path)
                        .map_err(|e| DbaError::Tls(format!("Failed to read CA cert: {}", e)))?,
                )
            } else {
                None
            };
            let client_tls = if has_client_cert {
                let cert_path = self
                    .ssl
                    .client_cert_path
                    .as_deref()
                    .unwrap_or_default()
                    .trim();
                let key_path = self
                    .ssl
                    .client_key_path
                    .as_deref()
                    .unwrap_or_default()
                    .trim();
                let client_cert = fs::read(cert_path).map_err(|e| {
                    DbaError::Tls(format!("Failed to read client cert: {}", e))
                })?;
                let client_key = fs::read(key_path).map_err(|e| {
                    DbaError::Tls(format!("Failed to read client key: {}", e))
                })?;
                Some(ClientTlsConfig {
                    client_cert,
                    client_key,
                })
            } else {
                None
            };

            Client::build_with_tls(
                conn_info,
                TlsCertificates {
                    client_tls,
                    root_cert,
                },
            )
            .map_err(map_redis_error)
        } else {
            Client::open(conn_info).map_err(map_redis_error)
        }
    }

    async fn open_db_connection(&self, db: u32) -> Result<MultiplexedConnection> {
        let client = self.build_client_for_db(db)?;
        let cfg = AsyncConnectionConfig::new()
            .set_connection_timeout(Some(self.connect_timeout))
            .set_response_timeout(Some(DEFAULT_RESPONSE_TIMEOUT));
        client
            .get_multiplexed_async_connection_with_config(&cfg)
            .await
            .map_err(map_redis_error)
    }

    async fn get_conn(&self, db: u32) -> Result<MultiplexedConnection> {
        {
            let map = self.db_conns.read().await;
            if let Some(conn) = map.get(&db) {
                return Ok(conn.clone());
            }
        }
        let conn = self.open_db_connection(db).await?;
        let mut map = self.db_conns.write().await;
        map.insert(db, conn.clone());
        Ok(conn)
    }

    async fn invalidate_conn(&self, db: u32) {
        self.db_conns.write().await.remove(&db);
    }

    async fn query_cmd(&self, db: u32, cmd: &redis::Cmd) -> Result<RedisValue> {
        let mut conn = self.get_conn(db).await?;
        match cmd.query_async::<RedisValue>(&mut conn).await {
            Ok(v) => Ok(v),
            Err(err) if should_retry_connection_error(&err) => {
                self.invalidate_conn(db).await;
                let mut fresh = self.get_conn(db).await?;
                cmd.query_async::<RedisValue>(&mut fresh)
                    .await
                    .map_err(map_redis_error)
            }
            Err(err) => Err(map_redis_error(err)),
        }
    }

    async fn query_pipe(&self, db: u32, pipe: &redis::Pipeline) -> Result<Vec<RedisValue>> {
        let mut conn = self.get_conn(db).await?;
        match pipe.query_async::<Vec<RedisValue>>(&mut conn).await {
            Ok(v) => Ok(v),
            Err(err) if should_retry_connection_error(&err) => {
                self.invalidate_conn(db).await;
                let mut fresh = self.get_conn(db).await?;
                pipe.query_async::<Vec<RedisValue>>(&mut fresh)
                    .await
                    .map_err(map_redis_error)
            }
            Err(err) => Err(map_redis_error(err)),
        }
    }

    pub async fn list_redis_databases(&self) -> Result<Vec<RedisDatabaseInfo>> {
        let keyspace_val = self
            .query_cmd(self.default_db, redis::cmd("INFO").arg("keyspace"))
            .await?;
        let keyspace_raw = redis_value_to_string(&keyspace_val).unwrap_or_default();
        let ks_map = parse_keyspace_map(&keyspace_raw);

        // Try CONFIG GET databases (may be disabled on Upstash / managed Redis)
        let db_count: Option<u32> = match self
            .query_cmd(
                self.default_db,
                redis::cmd("CONFIG").arg("GET").arg("databases"),
            )
            .await
        {
            Ok(RedisValue::Array(items)) if items.len() >= 2 => redis_value_to_string(&items[1])
                .and_then(|s| s.parse::<u32>().ok())
                .map(|n| n.clamp(1, 64)),
            Ok(RedisValue::Map(pairs)) => pairs
                .iter()
                .find_map(|(_, v)| redis_value_to_string(v).and_then(|s| s.parse::<u32>().ok()))
                .map(|n| n.clamp(1, 64)),
            _ => None,
        };

        let mut out = Vec::new();
        if let Some(count) = db_count {
            let max_from_ks = ks_map.keys().copied().max().map(|m| m + 1).unwrap_or(0);
            let total = count.max(max_from_ks).max(self.default_db + 1);
            for idx in 0..total {
                let entry = ks_map.get(&idx);
                out.push(RedisDatabaseInfo {
                    db_index: idx,
                    name: format!("db{}", idx),
                    key_count: Some(entry.map(|e| e.keys).unwrap_or(0)),
                    expires_count: entry.map(|e| e.expires),
                    avg_ttl_ms: entry.map(|e| e.avg_ttl_ms),
                });
            }
        } else {
            let mut indices: BTreeMap<u32, Option<&RedisKeyspaceEntry>> = BTreeMap::new();
            indices.insert(self.default_db, ks_map.get(&self.default_db));
            indices.entry(0).or_insert_with(|| ks_map.get(&0));
            for (k, v) in &ks_map {
                indices.insert(*k, Some(v));
            }
            for (idx, entry) in indices {
                let dbsize = if entry.is_none() {
                    self.query_cmd(idx, &redis::cmd("DBSIZE"))
                        .await
                        .ok()
                        .and_then(|v| redis_value_to_i64(&v).map(|n| n.max(0) as u64))
                } else {
                    None
                };
                out.push(RedisDatabaseInfo {
                    db_index: idx,
                    name: format!("db{}", idx),
                    key_count: entry.map(|e| e.keys).or(dbsize),
                    expires_count: entry.map(|e| e.expires),
                    avg_ttl_ms: entry.map(|e| e.avg_ttl_ms),
                });
            }
        }
        Ok(out)
    }

    pub async fn scan_keys(&self, req: &RedisScanRequest) -> Result<RedisScanResult> {
        let target_count = req.count.unwrap_or(200).clamp(10, 5000);
        let pattern = req
            .pattern
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("*");
        let type_filter = req
            .key_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
            .map(|s| s.to_ascii_lowercase());

        let mut cursor = req.cursor;
        let mut collected: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut scanned_batches = 0u32;
        let mut server_supports_scan_type = type_filter.is_some();

        // Bound multi-step SCAN when filtering so a sparse filter returns matches promptly without ever calling KEYS *
        const MAX_SCAN_STEPS: u32 = 12;

        loop {
            scanned_batches += 1;
            let mut cmd = redis::cmd("SCAN");
            cmd.arg(cursor).arg("MATCH").arg(pattern).arg("COUNT").arg(target_count);
            if server_supports_scan_type {
                if let Some(ref tf) = type_filter {
                    cmd.arg("TYPE").arg(tf);
                }
            }

            let reply = match self.query_cmd(req.db, &cmd).await {
                Ok(v) => v,
                Err(_) if server_supports_scan_type => {
                    // Fallback for Redis < 6.0 without SCAN ... TYPE
                    server_supports_scan_type = false;
                    let mut fallback = redis::cmd("SCAN");
                    fallback
                        .arg(cursor)
                        .arg("MATCH")
                        .arg(pattern)
                        .arg("COUNT")
                        .arg(target_count);
                    self.query_cmd(req.db, &fallback).await?
                }
                Err(e) => return Err(e),
            };

            let (next_cursor, batch) = parse_scan_reply(reply)?;
            cursor = next_cursor;

            for k in batch {
                if seen.insert(k.clone()) {
                    collected.push(k);
                }
            }

            if cursor == 0
                || collected.len() >= target_count as usize
                || scanned_batches >= MAX_SCAN_STEPS
            {
                break;
            }
        }

        let mut summaries = Vec::with_capacity(collected.len());
        if !collected.is_empty() {
            let mut pipe = redis::pipe();
            for k in &collected {
                pipe.cmd("TYPE").arg(k).cmd("PTTL").arg(k);
            }
            let meta = self.query_pipe(req.db, &pipe).await?;
            for (idx, key) in collected.into_iter().enumerate() {
                let raw_type = meta
                    .get(idx * 2)
                    .and_then(redis_value_to_string)
                    .unwrap_or_else(|| "unknown".into());
                if raw_type == "none" {
                    continue;
                }
                if let Some(ref tf) = type_filter {
                    if !raw_type.eq_ignore_ascii_case(tf) {
                        continue;
                    }
                }
                let pttl_ms = meta
                    .get(idx * 2 + 1)
                    .and_then(redis_value_to_i64)
                    .unwrap_or(-1);
                let ttl_seconds = if pttl_ms >= 0 { pttl_ms / 1000 } else { pttl_ms };
                summaries.push(RedisKeySummary {
                    key,
                    key_type: raw_type,
                    ttl_seconds,
                    pttl_ms,
                });
            }
        }

        let db_size = self
            .query_cmd(req.db, &redis::cmd("DBSIZE"))
            .await
            .ok()
            .and_then(|v| redis_value_to_i64(&v).map(|n| n.max(0) as u64));

        Ok(RedisScanResult {
            next_cursor: cursor,
            finished: cursor == 0,
            keys: summaries,
            db_size,
            scanned_batches,
        })
    }

    pub async fn get_key_detail(&self, req: &RedisKeyDetailRequest) -> Result<RedisKeyDetail> {
        let page_count = req.count.unwrap_or(100).clamp(10, 1000);
        let mut meta_pipe = redis::pipe();
        meta_pipe
            .cmd("TYPE")
            .arg(&req.key)
            .cmd("PTTL")
            .arg(&req.key)
            .cmd("OBJECT")
            .arg("ENCODING")
            .arg(&req.key);

        let meta_vals = self.query_pipe(req.db, &meta_pipe).await?;
        let key_type = meta_vals
            .first()
            .and_then(redis_value_to_string)
            .unwrap_or_else(|| "none".into());
        if key_type == "none" {
            return Err(DbaError::Database {
                message: format!("Key '{}' does not exist in db{}", req.key, req.db),
                code: Some("ENOENT".into()),
                detail: None,
                line: None,
            });
        }
        let pttl_ms = meta_vals.get(1).and_then(redis_value_to_i64).unwrap_or(-1);
        let ttl_seconds = if pttl_ms >= 0 { pttl_ms / 1000 } else { pttl_ms };
        let encoding = meta_vals.get(2).and_then(redis_value_to_string);

        // MEMORY USAGE is optional (may be unsupported on older Redis or disabled on managed providers)
        let memory_bytes = self
            .query_cmd(req.db, redis::cmd("MEMORY").arg("USAGE").arg(&req.key))
            .await
            .ok()
            .and_then(|v| redis_value_to_i64(&v))
            .filter(|n| *n >= 0)
            .map(|n| n as u64);

        let mut detail = RedisKeyDetail {
            key: req.key.clone(),
            db: req.db,
            key_type: key_type.clone(),
            ttl_seconds,
            pttl_ms,
            encoding,
            memory_bytes,
            length: None,
            string_value: None,
            is_binary: false,
            raw_base64: None,
            hash_entries: Vec::new(),
            list_items: Vec::new(),
            set_members: Vec::new(),
            zset_entries: Vec::new(),
            stream_entries: Vec::new(),
            next_cursor: None,
            has_more: false,
        };

        let item_pattern = req
            .pattern
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        match key_type.as_str() {
            "string" => {
                let val = self
                    .query_cmd(req.db, redis::cmd("GET").arg(&req.key))
                    .await?;
                if let Some(bytes) = redis_value_to_bytes(&val) {
                    detail.length = Some(bytes.len() as u64);
                    match String::from_utf8(bytes) {
                        Ok(s) => detail.string_value = Some(s),
                        Err(e) => {
                            let raw = e.into_bytes();
                            detail.is_binary = true;
                            detail.raw_base64 = Some(BASE64_STANDARD.encode(&raw));
                        }
                    }
                }
            }
            "hash" => {
                let len = self
                    .query_cmd(req.db, redis::cmd("HLEN").arg(&req.key))
                    .await
                    .ok()
                    .and_then(|v| redis_value_to_i64(&v))
                    .map(|n| n.max(0) as u64);
                detail.length = len;

                let cursor = req.cursor.unwrap_or(0);
                let mut cmd = redis::cmd("HSCAN");
                cmd.arg(&req.key).arg(cursor);
                if let Some(pat) = item_pattern {
                    cmd.arg("MATCH").arg(pat);
                }
                cmd.arg("COUNT").arg(page_count);
                let reply = self.query_cmd(req.db, &cmd).await?;
                if let RedisValue::Array(parts) = reply {
                    if parts.len() >= 2 {
                        let next_c = redis_value_to_i64(&parts[0]).unwrap_or(0).max(0) as u64;
                        if let RedisValue::Array(kv) = &parts[1] {
                            detail.hash_entries = parse_kv_pairs(kv);
                        }
                        detail.next_cursor = Some(next_c);
                        detail.has_more = next_c != 0;
                    }
                }
            }
            "list" => {
                let len_i64 = self
                    .query_cmd(req.db, redis::cmd("LLEN").arg(&req.key))
                    .await
                    .ok()
                    .and_then(|v| redis_value_to_i64(&v))
                    .unwrap_or(0);
                detail.length = Some(len_i64.max(0) as u64);

                let offset = req.offset.unwrap_or(0).max(0);
                let stop = offset + page_count as i64 - 1;
                let reply = self
                    .query_cmd(
                        req.db,
                        redis::cmd("LRANGE").arg(&req.key).arg(offset).arg(stop),
                    )
                    .await?;
                if let RedisValue::Array(items) = reply {
                    detail.list_items = items
                        .iter()
                        .enumerate()
                        .map(|(i, v)| RedisListItem {
                            index: offset + i as i64,
                            value: redis_value_to_string(v).unwrap_or_default(),
                        })
                        .collect();
                    let loaded_end = offset + detail.list_items.len() as i64;
                    detail.has_more = loaded_end < len_i64;
                }
            }
            "set" => {
                let len = self
                    .query_cmd(req.db, redis::cmd("SCARD").arg(&req.key))
                    .await
                    .ok()
                    .and_then(|v| redis_value_to_i64(&v))
                    .map(|n| n.max(0) as u64);
                detail.length = len;

                let cursor = req.cursor.unwrap_or(0);
                let mut cmd = redis::cmd("SSCAN");
                cmd.arg(&req.key).arg(cursor);
                if let Some(pat) = item_pattern {
                    cmd.arg("MATCH").arg(pat);
                }
                cmd.arg("COUNT").arg(page_count);
                let reply = self.query_cmd(req.db, &cmd).await?;
                if let RedisValue::Array(parts) = reply {
                    if parts.len() >= 2 {
                        let next_c = redis_value_to_i64(&parts[0]).unwrap_or(0).max(0) as u64;
                        if let RedisValue::Array(arr) = &parts[1] {
                            detail.set_members =
                                arr.iter().filter_map(redis_value_to_string).collect();
                        }
                        detail.next_cursor = Some(next_c);
                        detail.has_more = next_c != 0;
                    }
                }
            }
            "zset" => {
                let len_i64 = self
                    .query_cmd(req.db, redis::cmd("ZCARD").arg(&req.key))
                    .await
                    .ok()
                    .and_then(|v| redis_value_to_i64(&v))
                    .unwrap_or(0);
                detail.length = Some(len_i64.max(0) as u64);

                if let Some(pat) = item_pattern {
                    let cursor = req.cursor.unwrap_or(0);
                    let reply = self
                        .query_cmd(
                            req.db,
                            redis::cmd("ZSCAN")
                                .arg(&req.key)
                                .arg(cursor)
                                .arg("MATCH")
                                .arg(pat)
                                .arg("COUNT")
                                .arg(page_count),
                        )
                        .await?;
                    if let RedisValue::Array(parts) = reply {
                        if parts.len() >= 2 {
                            let next_c = redis_value_to_i64(&parts[0]).unwrap_or(0).max(0) as u64;
                            if let RedisValue::Array(arr) = &parts[1] {
                                let mut i = 0;
                                while i + 1 < arr.len() {
                                    let member = redis_value_to_string(&arr[i]).unwrap_or_default();
                                    let score = redis_value_to_f64(&arr[i + 1]).unwrap_or(0.0);
                                    detail.zset_entries.push(RedisZSetEntry { score, member });
                                    i += 2;
                                }
                            }
                            detail.next_cursor = Some(next_c);
                            detail.has_more = next_c != 0;
                        }
                    }
                } else {
                    let offset = req.offset.unwrap_or(0).max(0);
                    let stop = offset + page_count as i64 - 1;
                    let cmd_name = if req.reverse.unwrap_or(false) {
                        "ZREVRANGE"
                    } else {
                        "ZRANGE"
                    };
                    let reply = self
                        .query_cmd(
                            req.db,
                            redis::cmd(cmd_name)
                                .arg(&req.key)
                                .arg(offset)
                                .arg(stop)
                                .arg("WITHSCORES"),
                        )
                        .await?;
                    if let RedisValue::Array(arr) = reply {
                        let mut i = 0;
                        while i + 1 < arr.len() {
                            let member = redis_value_to_string(&arr[i]).unwrap_or_default();
                            let score = redis_value_to_f64(&arr[i + 1]).unwrap_or(0.0);
                            detail.zset_entries.push(RedisZSetEntry { score, member });
                            i += 2;
                        }
                        let loaded_end = offset + detail.zset_entries.len() as i64;
                        detail.has_more = loaded_end < len_i64;
                    }
                }
            }
            "stream" => {
                let len_i64 = self
                    .query_cmd(req.db, redis::cmd("XLEN").arg(&req.key))
                    .await
                    .ok()
                    .and_then(|v| redis_value_to_i64(&v))
                    .unwrap_or(0);
                detail.length = Some(len_i64.max(0) as u64);

                let reverse = req.reverse.unwrap_or(true);
                let reply = if reverse {
                    let start = req
                        .pattern
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("+");
                    self.query_cmd(
                        req.db,
                        redis::cmd("XREVRANGE")
                            .arg(&req.key)
                            .arg(start)
                            .arg("-")
                            .arg("COUNT")
                            .arg(page_count),
                    )
                    .await?
                } else {
                    let start = req
                        .pattern
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("-");
                    self.query_cmd(
                        req.db,
                        redis::cmd("XRANGE")
                            .arg(&req.key)
                            .arg(start)
                            .arg("+")
                            .arg("COUNT")
                            .arg(page_count),
                    )
                    .await?
                };
                detail.stream_entries = parse_stream_entries(reply);
                detail.has_more = (detail.stream_entries.len() as i64) < len_i64
                    && detail.stream_entries.len() >= page_count as usize;
            }
            _ => {}
        }

        Ok(detail)
    }

    pub async fn create_key(&self, req: &RedisCreateKeyRequest) -> Result<()> {
        let key = req.key.trim();
        if key.is_empty() {
            return Err(DbaError::Database {
                message: "Key name cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }

        if !req.overwrite {
            let exists = self
                .query_cmd(req.db, redis::cmd("EXISTS").arg(key))
                .await?;
            if redis_value_to_i64(&exists).unwrap_or(0) > 0 {
                return Err(DbaError::Database {
                    message: format!("Key '{}' already exists in db{}", key, req.db),
                    code: Some("EEXIST".into()),
                    detail: None,
                    line: None,
                });
            }
        } else {
            let _ = self.delete_keys(req.db, &[key.to_string()]).await;
        }

        let ktype = req.key_type.trim().to_ascii_lowercase();
        match ktype.as_str() {
            "string" => {
                let val = req.string_value.as_deref().unwrap_or("");
                let mut cmd = redis::cmd("SET");
                cmd.arg(key).arg(val);
                if let Some(ttl) = req.ttl_seconds.filter(|t| *t > 0) {
                    cmd.arg("EX").arg(ttl);
                }
                self.query_cmd(req.db, &cmd).await?;
                return Ok(());
            }
            "hash" => {
                if req.hash_entries.is_empty() {
                    return Err(DbaError::Database {
                        message: "Hash key requires at least one field/value pair".into(),
                        code: None,
                        detail: None,
                        line: None,
                    });
                }
                let mut cmd = redis::cmd("HSET");
                cmd.arg(key);
                for entry in &req.hash_entries {
                    cmd.arg(&entry.field).arg(&entry.value);
                }
                self.query_cmd(req.db, &cmd).await?;
            }
            "list" => {
                if req.list_items.is_empty() {
                    return Err(DbaError::Database {
                        message: "List key requires at least one item".into(),
                        code: None,
                        detail: None,
                        line: None,
                    });
                }
                let mut cmd = redis::cmd("RPUSH");
                cmd.arg(key);
                for item in &req.list_items {
                    cmd.arg(item);
                }
                self.query_cmd(req.db, &cmd).await?;
            }
            "set" => {
                if req.set_members.is_empty() {
                    return Err(DbaError::Database {
                        message: "Set key requires at least one member".into(),
                        code: None,
                        detail: None,
                        line: None,
                    });
                }
                let mut cmd = redis::cmd("SADD");
                cmd.arg(key);
                for member in &req.set_members {
                    cmd.arg(member);
                }
                self.query_cmd(req.db, &cmd).await?;
            }
            "zset" => {
                if req.zset_entries.is_empty() {
                    return Err(DbaError::Database {
                        message: "Sorted Set key requires at least one member & score".into(),
                        code: None,
                        detail: None,
                        line: None,
                    });
                }
                let mut cmd = redis::cmd("ZADD");
                cmd.arg(key);
                for entry in &req.zset_entries {
                    cmd.arg(entry.score).arg(&entry.member);
                }
                self.query_cmd(req.db, &cmd).await?;
            }
            "stream" => {
                if req.stream_fields.is_empty() {
                    return Err(DbaError::Database {
                        message: "Stream key requires at least one field/value pair".into(),
                        code: None,
                        detail: None,
                        line: None,
                    });
                }
                let entry_id = req
                    .stream_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("*");
                let mut cmd = redis::cmd("XADD");
                cmd.arg(key).arg(entry_id);
                for entry in &req.stream_fields {
                    cmd.arg(&entry.field).arg(&entry.value);
                }
                self.query_cmd(req.db, &cmd).await?;
            }
            other => {
                return Err(DbaError::Database {
                    message: format!("Unsupported Redis key type '{}'", other),
                    code: None,
                    detail: None,
                    line: None,
                });
            }
        }

        if let Some(ttl) = req.ttl_seconds.filter(|t| *t > 0) {
            self.query_cmd(req.db, redis::cmd("EXPIRE").arg(key).arg(ttl))
                .await?;
        }
        Ok(())
    }

    pub async fn set_string(&self, req: &RedisStringSetRequest) -> Result<()> {
        if let Some(ttl) = req.ttl_seconds.filter(|t| *t > 0) {
            self.query_cmd(
                req.db,
                redis::cmd("SET")
                    .arg(&req.key)
                    .arg(&req.value)
                    .arg("EX")
                    .arg(ttl),
            )
            .await?;
            return Ok(());
        }

        if req.keep_ttl {
            let mut cmd = redis::cmd("SET");
            cmd.arg(&req.key).arg(&req.value).arg("KEEPTTL");
            match self.query_cmd(req.db, &cmd).await {
                Ok(_) => return Ok(()),
                Err(_) => {
                    // Fallback for Redis < 6.0 without KEEPTTL
                    let pttl = self
                        .query_cmd(req.db, redis::cmd("PTTL").arg(&req.key))
                        .await
                        .ok()
                        .and_then(|v| redis_value_to_i64(&v))
                        .unwrap_or(-1);
                    self.query_cmd(req.db, redis::cmd("SET").arg(&req.key).arg(&req.value))
                        .await?;
                    if pttl > 0 {
                        let _ = self
                            .query_cmd(req.db, redis::cmd("PEXPIRE").arg(&req.key).arg(pttl))
                            .await;
                    }
                    return Ok(());
                }
            }
        }

        self.query_cmd(req.db, redis::cmd("SET").arg(&req.key).arg(&req.value))
            .await?;
        Ok(())
    }

    pub async fn set_ttl(&self, db: u32, key: &str, ttl_seconds: Option<i64>) -> Result<()> {
        match ttl_seconds {
            Some(ttl) if ttl >= 0 => {
                self.query_cmd(db, redis::cmd("EXPIRE").arg(key).arg(ttl))
                    .await?;
            }
            _ => {
                self.query_cmd(db, redis::cmd("PERSIST").arg(key)).await?;
            }
        }
        Ok(())
    }

    pub async fn rename_key(
        &self,
        db: u32,
        old_key: &str,
        new_key: &str,
        overwrite: bool,
    ) -> Result<()> {
        if new_key.trim().is_empty() {
            return Err(DbaError::Database {
                message: "New key name cannot be empty".into(),
                code: None,
                detail: None,
                line: None,
            });
        }
        if old_key == new_key {
            return Ok(());
        }
        if overwrite {
            self.query_cmd(db, redis::cmd("RENAME").arg(old_key).arg(new_key))
                .await?;
        } else {
            let res = self
                .query_cmd(db, redis::cmd("RENAMENX").arg(old_key).arg(new_key))
                .await?;
            if redis_value_to_i64(&res).unwrap_or(0) == 0 {
                return Err(DbaError::Database {
                    message: format!("Target key '{}' already exists", new_key),
                    code: Some("EEXIST".into()),
                    detail: None,
                    line: None,
                });
            }
        }
        Ok(())
    }

    pub async fn delete_keys(&self, db: u32, keys: &[String]) -> Result<u64> {
        if keys.is_empty() {
            return Ok(0);
        }
        let mut cmd = redis::cmd("UNLINK");
        for k in keys {
            cmd.arg(k);
        }
        let val = match self.query_cmd(db, &cmd).await {
            Ok(v) => v,
            Err(_) => {
                let mut del = redis::cmd("DEL");
                for k in keys {
                    del.arg(k);
                }
                self.query_cmd(db, &del).await?
            }
        };
        Ok(redis_value_to_i64(&val).unwrap_or(0).max(0) as u64)
    }

    pub async fn flush_db(&self, db: u32, async_mode: bool) -> Result<()> {
        if async_mode {
            let mut cmd = redis::cmd("FLUSHDB");
            cmd.arg("ASYNC");
            if self.query_cmd(db, &cmd).await.is_ok() {
                return Ok(());
            }
        }
        self.query_cmd(db, &redis::cmd("FLUSHDB")).await?;
        Ok(())
    }

    pub async fn mutate_collection(&self, req: &RedisCollectionMutateRequest) -> Result<()> {
        match &req.mutation {
            RedisCollectionMutation::HashSet {
                field,
                value,
                original_field,
            } => {
                self.query_cmd(
                    req.db,
                    redis::cmd("HSET").arg(&req.key).arg(field).arg(value),
                )
                .await?;
                if let Some(orig) = original_field {
                    if orig != field {
                        self.query_cmd(req.db, redis::cmd("HDEL").arg(&req.key).arg(orig))
                            .await?;
                    }
                }
            }
            RedisCollectionMutation::HashDel { fields } => {
                if !fields.is_empty() {
                    let mut cmd = redis::cmd("HDEL");
                    cmd.arg(&req.key);
                    for f in fields {
                        cmd.arg(f);
                    }
                    self.query_cmd(req.db, &cmd).await?;
                }
            }
            RedisCollectionMutation::ListPush { value, head } => {
                let op = if *head { "LPUSH" } else { "RPUSH" };
                self.query_cmd(req.db, redis::cmd(op).arg(&req.key).arg(value))
                    .await?;
            }
            RedisCollectionMutation::ListSet { index, value } => {
                self.query_cmd(
                    req.db,
                    redis::cmd("LSET").arg(&req.key).arg(index).arg(value),
                )
                .await?;
            }
            RedisCollectionMutation::ListRem { value, count } => {
                self.query_cmd(
                    req.db,
                    redis::cmd("LREM").arg(&req.key).arg(count).arg(value),
                )
                .await?;
            }
            RedisCollectionMutation::SetAdd { members } => {
                if !members.is_empty() {
                    let mut cmd = redis::cmd("SADD");
                    cmd.arg(&req.key);
                    for m in members {
                        cmd.arg(m);
                    }
                    self.query_cmd(req.db, &cmd).await?;
                }
            }
            RedisCollectionMutation::SetRem { members } => {
                if !members.is_empty() {
                    let mut cmd = redis::cmd("SREM");
                    cmd.arg(&req.key);
                    for m in members {
                        cmd.arg(m);
                    }
                    self.query_cmd(req.db, &cmd).await?;
                }
            }
            RedisCollectionMutation::ZsetAdd {
                entries,
                original_member,
            } => {
                if !entries.is_empty() {
                    let mut cmd = redis::cmd("ZADD");
                    cmd.arg(&req.key);
                    for e in entries {
                        cmd.arg(e.score).arg(&e.member);
                    }
                    self.query_cmd(req.db, &cmd).await?;
                    if let Some(orig) = original_member {
                        if entries.iter().all(|e| &e.member != orig) {
                            self.query_cmd(req.db, redis::cmd("ZREM").arg(&req.key).arg(orig))
                                .await?;
                        }
                    }
                }
            }
            RedisCollectionMutation::ZsetRem { members } => {
                if !members.is_empty() {
                    let mut cmd = redis::cmd("ZREM");
                    cmd.arg(&req.key);
                    for m in members {
                        cmd.arg(m);
                    }
                    self.query_cmd(req.db, &cmd).await?;
                }
            }
            RedisCollectionMutation::StreamAdd { id, fields } => {
                if fields.is_empty() {
                    return Err(DbaError::Database {
                        message: "Stream entry requires at least one field/value pair".into(),
                        code: None,
                        detail: None,
                        line: None,
                    });
                }
                let entry_id = id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("*");
                let mut cmd = redis::cmd("XADD");
                cmd.arg(&req.key).arg(entry_id);
                for f in fields {
                    cmd.arg(&f.field).arg(&f.value);
                }
                self.query_cmd(req.db, &cmd).await?;
            }
            RedisCollectionMutation::StreamDel { ids } => {
                if !ids.is_empty() {
                    let mut cmd = redis::cmd("XDEL");
                    cmd.arg(&req.key);
                    for id in ids {
                        cmd.arg(id);
                    }
                    self.query_cmd(req.db, &cmd).await?;
                }
            }
        }
        Ok(())
    }

    pub async fn execute_raw_command(
        &self,
        db: u32,
        args: &[String],
    ) -> Result<RedisCommandResponse> {
        let Some(first) = args.first() else {
            return Ok(RedisCommandResponse {
                command: String::new(),
                args: Vec::new(),
                formatted: String::new(),
                raw_resp: String::new(),
                value_kind: "nil".into(),
                json_value: serde_json::Value::Null,
                execution_ms: 0,
                switched_db: None,
                ok: true,
            });
        };

        let start = Instant::now();
        let cmd_upper = first.to_ascii_uppercase();

        // Handle SELECT <db> cleanly without mutating the pinned connection for `db`
        if cmd_upper == "SELECT" {
            if args.len() != 2 {
                return Err(DbaError::Database {
                    message: "ERR wrong number of arguments for 'select' command".into(),
                    code: None,
                    detail: None,
                    line: None,
                });
            }
            let target_db = args[1].parse::<u32>().map_err(|_| DbaError::Database {
                message: format!("ERR value is not an integer or out of range: '{}'", args[1]),
                code: None,
                detail: None,
                line: None,
            })?;
            // Verify target logical DB is reachable on this server
            self.query_cmd(target_db, &redis::cmd("PING")).await?;
            return Ok(RedisCommandResponse {
                command: cmd_upper,
                args: args.to_vec(),
                formatted: "OK".into(),
                raw_resp: "+OK".into(),
                value_kind: "status".into(),
                json_value: serde_json::Value::String("OK".into()),
                execution_ms: start.elapsed().as_millis() as u64,
                switched_db: Some(target_db),
                ok: true,
            });
        }

        let mut cmd = redis::cmd(&cmd_upper);
        for arg in &args[1..] {
            cmd.arg(arg);
        }

        let val = self.query_cmd(db, &cmd).await?;
        let elapsed = start.elapsed().as_millis() as u64;
        let formatted = format_redis_value_human(&val, 0);
        let raw_resp = format_redis_value_raw(&val);
        let (value_kind, json_value) = redis_value_to_kind_and_json(&val);
        let ok = !matches!(val, RedisValue::ServerError(_));

        Ok(RedisCommandResponse {
            command: cmd_upper,
            args: args.to_vec(),
            formatted,
            raw_resp,
            value_kind: value_kind.to_string(),
            json_value,
            execution_ms: elapsed,
            switched_db: None,
            ok,
        })
    }

    pub async fn get_server_info(&self) -> Result<RedisServerInfo> {
        let val = match self
            .query_cmd(self.default_db, redis::cmd("INFO").arg("ALL"))
            .await
        {
            Ok(v) => v,
            Err(_) => self.query_cmd(self.default_db, &redis::cmd("INFO")).await?,
        };
        let raw_info = redis_value_to_string(&val).unwrap_or_default();
        let sections = parse_info_sections(&raw_info);
        let keyspace_map = parse_keyspace_map(&raw_info);
        let keyspaces: Vec<RedisKeyspaceEntry> = keyspace_map.into_values().collect();

        let mut kv: HashMap<String, String> = HashMap::new();
        for sec in &sections {
            for entry in &sec.entries {
                kv.insert(entry.key.clone(), entry.value.clone());
            }
        }

        let (server_name, version) = if let Some(vv) = kv.get("valkey_version") {
            ("Valkey".to_string(), vv.clone())
        } else {
            (
                "Redis".to_string(),
                kv.get("redis_version")
                    .cloned()
                    .unwrap_or_else(|| "unknown".into()),
            )
        };

        let hits = kv
            .get("keyspace_hits")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let misses = kv
            .get("keyspace_misses")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let hit_rate_percent = if hits + misses > 0 {
            ((hits as f64 / (hits + misses) as f64) * 10_000.0).round() / 100.0
        } else {
            0.0
        };

        Ok(RedisServerInfo {
            version,
            server_name,
            mode: kv
                .get("redis_mode")
                .cloned()
                .unwrap_or_else(|| "standalone".into()),
            os: kv.get("os").cloned().unwrap_or_default(),
            uptime_seconds: kv
                .get("uptime_in_seconds")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0),
            connected_clients: kv
                .get("connected_clients")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0),
            blocked_clients: kv
                .get("blocked_clients")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0),
            used_memory_bytes: kv
                .get("used_memory")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0),
            used_memory_human: kv
                .get("used_memory_human")
                .cloned()
                .unwrap_or_else(|| "0B".into()),
            used_memory_peak_human: kv
                .get("used_memory_peak_human")
                .cloned()
                .unwrap_or_else(|| "0B".into()),
            mem_fragmentation_ratio: kv
                .get("mem_fragmentation_ratio")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(1.0),
            instantaneous_ops_per_sec: kv
                .get("instantaneous_ops_per_sec")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0),
            keyspace_hits: hits,
            keyspace_misses: misses,
            hit_rate_percent,
            total_commands_processed: kv
                .get("total_commands_processed")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0),
            role: kv.get("role").cloned().unwrap_or_else(|| "master".into()),
            keyspaces,
            sections,
            raw_info,
        })
    }
}

fn redis_value_to_kind_and_json(val: &RedisValue) -> (&'static str, serde_json::Value) {
    redis_value_kind_and_json(val)
}

#[async_trait]
impl SqlDriver for RedisDriver {
    async fn server_version(&self) -> Result<String> {
        let info = self.get_server_info().await?;
        Ok(format!("{} {} ({})", info.server_name, info.version, info.mode))
    }

    async fn list_databases(&self) -> Result<Vec<DatabaseInfo>> {
        let dbs = self.list_redis_databases().await?;
        Ok(dbs
            .into_iter()
            .map(|d| DatabaseInfo {
                name: d.name,
                size_bytes: d.key_count.map(|c| c as i64),
            })
            .collect())
    }

    async fn list_schemas(&self, _database: Option<&str>) -> Result<Vec<SchemaInfo>> {
        Ok(Vec::new())
    }

    async fn list_objects(
        &self,
        _database: Option<&str>,
        _schema: Option<&str>,
    ) -> Result<Vec<DatabaseObject>> {
        Ok(Vec::new())
    }

    async fn get_table_metadata(
        &self,
        _database: Option<&str>,
        _schema: Option<&str>,
        _table: &str,
    ) -> Result<TableMetadata> {
        Err(DbaError::UnsupportedEngine(
            "Redis uses key/value data structures, not SQL tables".into(),
        ))
    }

    async fn fetch_table_data(&self, _req: &TableDataRequest) -> Result<QueryResultSet> {
        Err(DbaError::UnsupportedEngine(
            "Redis uses the Redis Key Browser instead of SQL tables".into(),
        ))
    }

    async fn execute_query(
        &self,
        _database: Option<&str>,
        _sql: &str,
        _query_id: &str,
    ) -> Result<QueryExecutionResponse> {
        Err(DbaError::UnsupportedEngine(
            "Use the Redis CLI Console or `dba-cli run-redis` for Redis commands".into(),
        ))
    }

    async fn cancel_query(&self, _query_id: &str) -> Result<()> {
        Ok(())
    }

    async fn explain_query(&self, _database: Option<&str>, _sql: &str) -> Result<ExplainPlanResult> {
        Err(DbaError::UnsupportedEngine(
            "SQL EXPLAIN is not supported for Redis".into(),
        ))
    }

    async fn apply_staged_changes(&self, _req: &ApplyChangesRequest) -> Result<u64> {
        Err(DbaError::UnsupportedEngine(
            "SQL staged changes are not supported for Redis".into(),
        ))
    }

    async fn get_autocomplete_schema(
        &self,
        _database: Option<&str>,
        _schema: Option<&str>,
    ) -> Result<AutocompleteSchema> {
        Ok(AutocompleteSchema {
            tables: HashMap::new(),
        })
    }

    async fn execute_ddl(&self, _database: Option<&str>, _ddl: &str) -> Result<()> {
        Err(DbaError::UnsupportedEngine(
            "SQL DDL is not supported for Redis".into(),
        ))
    }

    async fn truncate_table(
        &self,
        _database: Option<&str>,
        _schema: Option<&str>,
        _table: &str,
    ) -> Result<()> {
        Err(DbaError::UnsupportedEngine(
            "SQL TRUNCATE is not supported for Redis".into(),
        ))
    }

    async fn drop_object(
        &self,
        _database: Option<&str>,
        _schema: Option<&str>,
        _name: &str,
        _kind: ObjectKind,
    ) -> Result<()> {
        Err(DbaError::UnsupportedEngine(
            "SQL DROP is not supported for Redis".into(),
        ))
    }

    async fn duplicate_table(
        &self,
        _database: Option<&str>,
        _schema: Option<&str>,
        _source: &str,
        _target: &str,
        _with_data: bool,
    ) -> Result<()> {
        Err(DbaError::UnsupportedEngine(
            "Table duplication is not supported for Redis".into(),
        ))
    }
}

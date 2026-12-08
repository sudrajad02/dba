use crate::error::{DbaError, Result};
use crate::models::{
    DbEngine, MongoConnectionMode, MongoConnectionOptions, ParsedConnectionUri,
    RedisConnectionMode, RedisConnectionOptions, RedisTopology, SslMode,
};
use url::Url;

/// Parses connection URIs like:
/// - `postgres://user:pass@localhost:5432/mydb?sslmode=require`
/// - `mysql://root:secret@127.0.0.1:3306/app`
/// - `mongodb+srv://user:pass@cluster.mongodb.net/mydb?retryWrites=true&w=majority`
/// - `mongodb://user:pass@h1:27017,h2:27017/mydb?replicaSet=rs0&authSource=admin`
/// - `redis://:secret@127.0.0.1:6379/0` or `rediss://default:token@host:6379`
pub fn parse_connection_uri(raw: &str) -> Result<ParsedConnectionUri> {
    let trimmed = raw.trim();
    if has_mongo_scheme(trimmed) {
        return parse_mongo_uri(trimmed);
    }
    if has_redis_scheme(trimmed) {
        return parse_redis_uri(trimmed);
    }

    let parsed = Url::parse(trimmed)
        .map_err(|e| DbaError::InvalidUri(format!("Failed to parse URI: {}", e)))?;

    let engine = match parsed.scheme().to_lowercase().as_str() {
        "postgres" | "postgresql" => DbEngine::Postgres,
        "mysql" | "mariadb" => DbEngine::Mysql,
        "mssql" | "sqlserver" => DbEngine::Mssql,
        "mongodb" | "mongodb+srv" => DbEngine::Mongodb,
        "redis" | "rediss" | "valkey" | "valkeys" => DbEngine::Redis,
        other => {
            return Err(DbaError::InvalidUri(format!(
                "Unsupported URI scheme '{}'",
                other
            )))
        }
    };

    let host = parsed
        .host_str()
        .ok_or_else(|| DbaError::InvalidUri("Missing host in URI".into()))?
        .to_string();
    let port = parsed.port().unwrap_or_else(|| engine.default_port());
    let username = percent_decode(parsed.username());
    let password = parsed.password().map(percent_decode);
    let database = parsed
        .path()
        .trim_start_matches('/')
        .split('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(percent_decode);

    let mut ssl_mode = None;
    for (k, v) in parsed.query_pairs() {
        if k.eq_ignore_ascii_case("sslmode") || k.eq_ignore_ascii_case("ssl-mode") {
            ssl_mode = match v.to_lowercase().as_str() {
                "disable" | "disabled" => Some(SslMode::Disable),
                "prefer" | "preferred" => Some(SslMode::Prefer),
                "require" | "required" => Some(SslMode::Require),
                "verify-ca" | "verify_ca" => Some(SslMode::VerifyCa),
                "verify-full" | "verify_full" | "verify_identity" => Some(SslMode::VerifyFull),
                _ => None,
            };
        }
    }

    Ok(ParsedConnectionUri {
        engine,
        host,
        port,
        database,
        username,
        password,
        ssl_mode,
        mongo: None,
        redis: None,
    })
}

pub fn has_mongo_scheme(raw: &str) -> bool {
    let lower = raw.trim_start().to_ascii_lowercase();
    lower.starts_with("mongodb://") || lower.starts_with("mongodb+srv://")
}

pub fn has_redis_scheme(raw: &str) -> bool {
    let lower = raw.trim_start().to_ascii_lowercase();
    lower.starts_with("redis://")
        || lower.starts_with("rediss://")
        || lower.starts_with("valkey://")
        || lower.starts_with("valkeys://")
}

struct SplitMongoUri<'a> {
    use_srv: bool,
    userinfo: Option<&'a str>,
    hosts_part: &'a str,
    tail: &'a str,
}

fn split_mongo_uri(raw: &str) -> Result<SplitMongoUri<'_>> {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (use_srv, rest) = if lower.starts_with("mongodb+srv://") {
        (true, &trimmed["mongodb+srv://".len()..])
    } else if lower.starts_with("mongodb://") {
        (false, &trimmed["mongodb://".len()..])
    } else {
        return Err(DbaError::InvalidUri(
            "MongoDB URI must start with mongodb:// or mongodb+srv://".into(),
        ));
    };

    let sep = rest.find(['/', '?']).unwrap_or(rest.len());
    let authority = &rest[..sep];
    let tail = &rest[sep..];

    let (userinfo, hosts_part) = match authority.rsplit_once('@') {
        Some((u, h)) => (Some(u), h),
        None => (None, authority),
    };

    if hosts_part.trim().is_empty() {
        return Err(DbaError::InvalidUri("Missing host in MongoDB URI".into()));
    }

    Ok(SplitMongoUri {
        use_srv,
        userinfo,
        hosts_part,
        tail,
    })
}

fn parse_single_host_port(segment: &str) -> Result<(String, u16)> {
    let s = segment.trim();
    if s.is_empty() {
        return Err(DbaError::InvalidUri("Empty host in MongoDB URI".into()));
    }
    if let Some(rest) = s.strip_prefix('[') {
        let close = rest
            .find(']')
            .ok_or_else(|| DbaError::InvalidUri("Invalid IPv6 host in MongoDB URI".into()))?;
        let addr = &rest[..close];
        let after = &rest[close + 1..];
        let port = if let Some(port_str) = after.strip_prefix(':') {
            port_str
                .parse::<u16>()
                .map_err(|_| DbaError::InvalidUri(format!("Invalid port '{}'", port_str)))?
        } else if after.is_empty() {
            27017
        } else {
            return Err(DbaError::InvalidUri(format!(
                "Invalid host segment '{}'",
                s
            )));
        };
        return Ok((addr.to_string(), port));
    }

    if let Some((host_only, port_str)) = s.rsplit_once(':') {
        if !host_only.contains(':') && !port_str.is_empty() {
            let port = port_str
                .parse::<u16>()
                .map_err(|_| DbaError::InvalidUri(format!("Invalid port '{}'", port_str)))?;
            return Ok((host_only.to_string(), port));
        }
    }

    Ok((s.to_string(), 27017))
}

fn parse_mongo_uri(trimmed: &str) -> Result<ParsedConnectionUri> {
    let parts = split_mongo_uri(trimmed)?;

    let (username, password) = match parts.userinfo {
        Some(ui) => match ui.split_once(':') {
            Some((u, p)) => (percent_decode(u), Some(percent_decode(p))),
            None => (percent_decode(ui), None),
        },
        None => (String::new(), None),
    };

    let (host, port) = if parts.hosts_part.contains(',') {
        let first_seg = parts.hosts_part.split(',').next().unwrap_or("");
        let (_, first_port) = parse_single_host_port(first_seg)?;
        (parts.hosts_part.trim().to_string(), first_port)
    } else {
        parse_single_host_port(parts.hosts_part)?
    };

    let (path_part, query_part) = match parts.tail.find('?') {
        Some(idx) => (&parts.tail[..idx], &parts.tail[idx + 1..]),
        None => (parts.tail, ""),
    };

    let database = path_part
        .trim_start_matches('/')
        .split('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(percent_decode);

    let mut auth_source: Option<String> = None;
    let mut auth_mechanism: Option<String> = None;
    let mut replica_set: Option<String> = None;
    let mut direct_connection = false;
    let mut tls_flag: Option<bool> = None;
    let mut allow_invalid_certs = false;

    if !query_part.is_empty() {
        for (k, v) in url::form_urlencoded::parse(query_part.as_bytes()) {
            let key_lower = k.to_ascii_lowercase();
            let val = v.trim();
            match key_lower.as_str() {
                "authsource" if !val.is_empty() => auth_source = Some(val.to_string()),
                "authmechanism" if !val.is_empty() => auth_mechanism = Some(val.to_string()),
                "replicaset" if !val.is_empty() => replica_set = Some(val.to_string()),
                "directconnection" => {
                    direct_connection = val.eq_ignore_ascii_case("true") || val == "1";
                }
                "tls" | "ssl" => {
                    if val.eq_ignore_ascii_case("true") || val == "1" {
                        tls_flag = Some(true);
                    } else if val.eq_ignore_ascii_case("false") || val == "0" {
                        tls_flag = Some(false);
                    }
                }
                "tlsallowinvalidcertificates"
                | "tlsinsecure"
                | "sslallowinvalidcertificates" => {
                    if val.eq_ignore_ascii_case("true") || val == "1" {
                        allow_invalid_certs = true;
                    }
                }
                _ => {}
            }
        }
    }

    let ssl_mode = match (tls_flag, parts.use_srv, allow_invalid_certs) {
        (Some(false), _, _) => Some(SslMode::Disable),
        (Some(true), _, true) => Some(SslMode::Require),
        (Some(true), _, false) => Some(SslMode::VerifyFull),
        (None, true, true) => Some(SslMode::Require),
        _ => None,
    };

    let scheme = if parts.use_srv {
        "mongodb+srv://"
    } else {
        "mongodb://"
    };
    let user_prefix = if !username.is_empty() {
        format!("{}@", percent_encode_userinfo(&username))
    } else {
        String::new()
    };
    let uri_sanitized = format!("{}{}{}{}", scheme, user_prefix, parts.hosts_part.trim(), parts.tail);

    Ok(ParsedConnectionUri {
        engine: DbEngine::Mongodb,
        host,
        port,
        database,
        username,
        password,
        ssl_mode,
        mongo: Some(MongoConnectionOptions {
            mode: MongoConnectionMode::Uri,
            use_srv: parts.use_srv,
            auth_source,
            auth_mechanism,
            replica_set,
            direct_connection,
            uri_sanitized: Some(uri_sanitized),
        }),
        redis: None,
    })
}

struct SplitRedisUri<'a> {
    scheme: &'a str,
    use_tls: bool,
    userinfo: Option<&'a str>,
    host_port: &'a str,
    tail: &'a str,
}

fn split_redis_uri(raw: &str) -> Result<SplitRedisUri<'_>> {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (scheme, use_tls, rest) = if lower.starts_with("rediss://") {
        ("rediss://", true, &trimmed["rediss://".len()..])
    } else if lower.starts_with("redis://") {
        ("redis://", false, &trimmed["redis://".len()..])
    } else if lower.starts_with("valkeys://") {
        ("valkeys://", true, &trimmed["valkeys://".len()..])
    } else if lower.starts_with("valkey://") {
        ("valkey://", false, &trimmed["valkey://".len()..])
    } else {
        return Err(DbaError::InvalidUri(
            "Redis URI must start with redis://, rediss://, valkey://, or valkeys://".into(),
        ));
    };

    let sep = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..sep];
    let tail = &rest[sep..];

    let (userinfo, host_port) = match authority.rsplit_once('@') {
        Some((u, h)) => (Some(u), h),
        None => (None, authority),
    };

    if host_port.trim().is_empty() {
        return Err(DbaError::InvalidUri("Missing host in Redis URI".into()));
    }

    Ok(SplitRedisUri {
        scheme,
        use_tls,
        userinfo,
        host_port,
        tail,
    })
}

fn parse_redis_host_port(segment: &str) -> Result<(String, u16)> {
    let s = segment.trim();
    if s.is_empty() {
        return Err(DbaError::InvalidUri("Empty host in Redis URI".into()));
    }
    if let Some(rest) = s.strip_prefix('[') {
        let close = rest
            .find(']')
            .ok_or_else(|| DbaError::InvalidUri("Invalid IPv6 host in Redis URI".into()))?;
        let addr = &rest[..close];
        let after = &rest[close + 1..];
        let port = if let Some(port_str) = after.strip_prefix(':') {
            port_str
                .parse::<u16>()
                .map_err(|_| DbaError::InvalidUri(format!("Invalid port '{}'", port_str)))?
        } else if after.is_empty() {
            6379
        } else {
            return Err(DbaError::InvalidUri(format!("Invalid host segment '{}'", s)));
        };
        return Ok((addr.to_string(), port));
    }

    if let Some((host_only, port_str)) = s.rsplit_once(':') {
        if !host_only.contains(':') && !port_str.is_empty() {
            let port = port_str
                .parse::<u16>()
                .map_err(|_| DbaError::InvalidUri(format!("Invalid port '{}'", port_str)))?;
            return Ok((host_only.to_string(), port));
        }
    }

    Ok((s.to_string(), 6379))
}

fn parse_redis_uri(trimmed: &str) -> Result<ParsedConnectionUri> {
    let parts = split_redis_uri(trimmed)?;
    let (username, password) = match parts.userinfo {
        Some(ui) => match ui.split_once(':') {
            Some((u, p)) => (
                percent_decode(u),
                if p.is_empty() {
                    None
                } else {
                    Some(percent_decode(p))
                },
            ),
            None => (percent_decode(ui), None),
        },
        None => (String::new(), None),
    };

    let (host, port) = parse_redis_host_port(parts.host_port)?;

    let (before_frag, frag) = match parts.tail.find('#') {
        Some(idx) => (&parts.tail[..idx], &parts.tail[idx + 1..]),
        None => (parts.tail, ""),
    };
    let (path_part, query_part) = match before_frag.find('?') {
        Some(idx) => (&before_frag[..idx], &before_frag[idx + 1..]),
        None => (before_frag, ""),
    };

    let mut db_index: u32 = 0;
    if let Some(db_seg) = path_part
        .trim_start_matches('/')
        .split('/')
        .next()
        .filter(|s| !s.is_empty())
    {
        let cleaned = db_seg.strip_prefix("db").unwrap_or(db_seg);
        db_index = cleaned.parse::<u32>().map_err(|_| {
            DbaError::InvalidUri(format!("Invalid Redis logical DB index '{}'", db_seg))
        })?;
    }

    let mut ssl_override: Option<SslMode> = None;
    let mut tls_flag: Option<bool> = None;
    let mut allow_invalid = frag.eq_ignore_ascii_case("insecure");
    let mut connect_timeout_ms: u64 = 10_000;

    if !query_part.is_empty() {
        for (k, v) in url::form_urlencoded::parse(query_part.as_bytes()) {
            let key_lower = k.to_ascii_lowercase();
            let val = v.trim();
            match key_lower.as_str() {
                "db" if !val.is_empty() => {
                    let cleaned = val.strip_prefix("db").unwrap_or(val);
                    if let Ok(parsed_db) = cleaned.parse::<u32>() {
                        db_index = parsed_db;
                    }
                }
                "sslmode" | "ssl-mode" => {
                    ssl_override = match val.to_ascii_lowercase().as_str() {
                        "disable" | "disabled" => Some(SslMode::Disable),
                        "prefer" | "preferred" => Some(SslMode::Prefer),
                        "require" | "required" => Some(SslMode::Require),
                        "verify-ca" | "verify_ca" => Some(SslMode::VerifyCa),
                        "verify-full" | "verify_full" | "verify_identity" => {
                            Some(SslMode::VerifyFull)
                        }
                        _ => None,
                    };
                }
                "tls" | "ssl" => {
                    if val.eq_ignore_ascii_case("true") || val == "1" {
                        tls_flag = Some(true);
                    } else if val.eq_ignore_ascii_case("false") || val == "0" {
                        tls_flag = Some(false);
                    }
                }
                "tlsallowinvalidcertificates" | "tlsinsecure" | "insecure" => {
                    if val.eq_ignore_ascii_case("true") || val == "1" {
                        allow_invalid = true;
                    }
                }
                "timeout" | "connecttimeout" => {
                    if let Ok(ms) = val.parse::<u64>() {
                        if ms > 0 {
                            connect_timeout_ms = if ms < 100 { ms * 1000 } else { ms };
                        }
                    }
                }
                _ => {}
            }
        }
    }

    let ssl_mode = if let Some(explicit) = ssl_override {
        Some(explicit)
    } else if tls_flag == Some(false) {
        Some(SslMode::Disable)
    } else if parts.use_tls || tls_flag == Some(true) {
        if allow_invalid {
            Some(SslMode::Require)
        } else {
            Some(SslMode::VerifyFull)
        }
    } else {
        Some(SslMode::Disable)
    };

    let user_prefix = if !username.is_empty() {
        format!("{}@", percent_encode_userinfo(&username))
    } else {
        String::new()
    };
    let uri_sanitized = format!(
        "{}{}{}{}",
        parts.scheme,
        user_prefix,
        parts.host_port.trim(),
        parts.tail
    );

    Ok(ParsedConnectionUri {
        engine: DbEngine::Redis,
        host,
        port,
        database: Some(format!("db{}", db_index)),
        username,
        password,
        ssl_mode,
        mongo: None,
        redis: Some(RedisConnectionOptions {
            mode: RedisConnectionMode::Uri,
            topology: RedisTopology::Standalone,
            db_index,
            uri_sanitized: Some(uri_sanitized),
            key_separator: ":".to_string(),
            scan_count: 200,
            connect_timeout_ms,
            use_tls_scheme: parts.use_tls || tls_flag == Some(true),
        }),
    })
}

/// Extracts and strips any embedded password from a Redis URI, returning `(sanitized_uri, password)`.
pub fn sanitize_redis_uri(raw: &str) -> Result<(String, Option<String>)> {
    let parsed = parse_redis_uri(raw.trim())?;
    let sanitized = parsed
        .redis
        .and_then(|r| r.uri_sanitized)
        .unwrap_or_else(|| raw.trim().to_string());
    Ok((sanitized, parsed.password))
}

/// Extracts and strips any embedded password from a MongoDB URI, returning `(sanitized_uri, password)`.
pub fn sanitize_mongo_uri(raw: &str) -> Result<(String, Option<String>)> {
    let parsed = parse_mongo_uri(raw.trim())?;
    let sanitized = parsed
        .mongo
        .and_then(|m| m.uri_sanitized)
        .unwrap_or_else(|| raw.trim().to_string());
    Ok((sanitized, parsed.password))
}

/// Builds an in-memory MongoDB connection URI with RFC 3986 percent-encoded credentials,
/// preserving the scheme, hosts, database path, and all query parameters.
pub fn inject_mongo_credentials(
    uri: &str,
    username: Option<&str>,
    password: Option<&str>,
) -> Result<String> {
    let parts = split_mongo_uri(uri)?;
    let scheme = if parts.use_srv {
        "mongodb+srv://"
    } else {
        "mongodb://"
    };

    let eff_user = username.map(str::trim).filter(|s| !s.is_empty());
    let eff_pass = password.filter(|s| !s.is_empty());

    let userinfo = match (eff_user, eff_pass) {
        (Some(u), Some(p)) => format!(
            "{}:{}@",
            percent_encode_userinfo(u),
            percent_encode_userinfo(p)
        ),
        (Some(u), None) => format!("{}@", percent_encode_userinfo(u)),
        (None, _) => String::new(),
    };

    Ok(format!(
        "{}{}{}{}",
        scheme,
        userinfo,
        parts.hosts_part.trim(),
        parts.tail
    ))
}

/// Rewrites a MongoDB URI to target a local SSH tunnel endpoint (`mongodb://[userinfo@]local_host:local_port[tail]`).
pub fn rewrite_mongo_uri_for_tunnel(uri: &str, local_host: &str, local_port: u16) -> Result<String> {
    let parts = split_mongo_uri(uri)?;
    let userinfo = match parts.userinfo {
        Some(ui) if !ui.is_empty() => format!("{}@", ui),
        _ => String::new(),
    };
    let host_fmt = if local_host.contains(':') && !local_host.starts_with('[') {
        format!("[{}]", local_host)
    } else {
        local_host.to_string()
    };
    Ok(format!(
        "mongodb://{}{}:{}{}",
        userinfo, host_fmt, local_port, parts.tail
    ))
}

/// Strict RFC 3986 userinfo percent-encoding (encodes spaces as `%20`, never `+`).
pub fn percent_encode_userinfo(input: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(input.len());
    for &b in input.as_bytes() {
        let is_unreserved =
            b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~');
        if is_unreserved {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0F) as usize] as char);
        }
    }
    out
}

fn percent_decode(input: &str) -> String {
    let mut out: Vec<u8> = Vec::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_local_mongo_uri_without_auth() {
        let p = parse_connection_uri("mongodb://127.0.0.1:27017/mydb").unwrap();
        assert_eq!(p.engine, DbEngine::Mongodb);
        assert_eq!(p.host, "127.0.0.1");
        assert_eq!(p.port, 27017);
        assert_eq!(p.database.as_deref(), Some("mydb"));
        assert_eq!(p.username, "");
        assert_eq!(p.password, None);
        let mg = p.mongo.unwrap();
        assert_eq!(mg.mode, MongoConnectionMode::Uri);
        assert!(!mg.use_srv);
        assert_eq!(mg.uri_sanitized.as_deref(), Some("mongodb://127.0.0.1:27017/mydb"));
    }

    #[test]
    fn parses_atlas_srv_uri_with_special_password_and_sanitizes() {
        let raw = "mongodb+srv://alice:p@ss#1 2@cluster0.abc.mongodb.net/appdb?retryWrites=true&w=majority&authSource=admin";
        let p = parse_connection_uri(raw).unwrap();
        assert_eq!(p.engine, DbEngine::Mongodb);
        assert_eq!(p.host, "cluster0.abc.mongodb.net");
        assert_eq!(p.port, 27017);
        assert_eq!(p.database.as_deref(), Some("appdb"));
        assert_eq!(p.username, "alice");
        assert_eq!(p.password.as_deref(), Some("p@ss#1 2"));
        let mg = p.mongo.unwrap();
        assert!(mg.use_srv);
        assert_eq!(mg.auth_source.as_deref(), Some("admin"));
        let sanitized = mg.uri_sanitized.unwrap();
        assert!(!sanitized.contains("p@ss"));
        assert!(!sanitized.contains("#1"));
        assert_eq!(
            sanitized,
            "mongodb+srv://alice@cluster0.abc.mongodb.net/appdb?retryWrites=true&w=majority&authSource=admin"
        );
    }

    #[test]
    fn parses_multihost_replica_set_and_tls_params() {
        let raw = "mongodb://appuser:secret@mongo1.internal:27018,mongo2.internal:27019/prod?replicaSet=rs0&authSource=prod&authMechanism=SCRAM-SHA-256&tls=true&tlsAllowInvalidCertificates=true&directConnection=false";
        let p = parse_connection_uri(raw).unwrap();
        assert_eq!(p.host, "mongo1.internal:27018,mongo2.internal:27019");
        assert_eq!(p.port, 27018);
        assert_eq!(p.database.as_deref(), Some("prod"));
        assert_eq!(p.ssl_mode, Some(SslMode::Require));
        let mg = p.mongo.unwrap();
        assert_eq!(mg.replica_set.as_deref(), Some("rs0"));
        assert_eq!(mg.auth_source.as_deref(), Some("prod"));
        assert_eq!(mg.auth_mechanism.as_deref(), Some("SCRAM-SHA-256"));
        assert!(!mg.direct_connection);
        assert!(!mg.uri_sanitized.unwrap().contains("secret"));
    }

    #[test]
    fn parses_direct_connection_and_tls_disable() {
        let p = parse_connection_uri(
            "mongodb://root:pw@127.0.0.1:27017/?directConnection=true&tls=false",
        )
        .unwrap();
        assert_eq!(p.ssl_mode, Some(SslMode::Disable));
        let mg = p.mongo.unwrap();
        assert!(mg.direct_connection);
    }

    #[test]
    fn encodes_userinfo_rfc3986_and_injects_and_rewrites_tunnel() {
        assert_eq!(
            percent_encode_userinfo("p@ss word/1#2%"),
            "p%40ss%20word%2F1%232%25"
        );
        let sanitized = "mongodb+srv://alice@cluster0.mongodb.net/app?retryWrites=true";
        let injected =
            inject_mongo_credentials(sanitized, Some("alice"), Some("p@ss word#1")).unwrap();
        assert_eq!(
            injected,
            "mongodb+srv://alice:p%40ss%20word%231@cluster0.mongodb.net/app?retryWrites=true"
        );
        let tunneled = rewrite_mongo_uri_for_tunnel(&injected, "127.0.0.1", 54321).unwrap();
        assert_eq!(
            tunneled,
            "mongodb://alice:p%40ss%20word%231@127.0.0.1:54321/app?retryWrites=true"
        );
    }

    #[test]
    fn keeps_sql_uris_working_without_mongo_options() {
        let pg = parse_connection_uri("postgres://pguser:pgpass@db.local:5433/app?sslmode=require")
            .unwrap();
        assert_eq!(pg.engine, DbEngine::Postgres);
        assert_eq!(pg.port, 5433);
        assert_eq!(pg.ssl_mode, Some(SslMode::Require));
        assert!(pg.mongo.is_none());
        assert!(pg.redis.is_none());
    }

    #[test]
    fn parses_redis_uris_and_sanitizes_passwords() {
        let r1 = parse_connection_uri("redis://:s%40cret%231@127.0.0.1:6379/3").unwrap();
        assert_eq!(r1.engine, DbEngine::Redis);
        assert_eq!(r1.host, "127.0.0.1");
        assert_eq!(r1.port, 6379);
        assert_eq!(r1.username, "");
        assert_eq!(r1.password.as_deref(), Some("s@cret#1"));
        assert_eq!(r1.database.as_deref(), Some("db3"));
        assert_eq!(r1.ssl_mode, Some(SslMode::Disable));
        let opts1 = r1.redis.unwrap();
        assert_eq!(opts1.db_index, 3);
        assert!(!opts1.uri_sanitized.as_deref().unwrap().contains("cret"));

        let r2 = parse_connection_uri(
            "rediss://alice:p%40ss%231@cache.upstash.io:6380/0?tlsAllowInvalidCertificates=true",
        )
        .unwrap();
        assert_eq!(r2.engine, DbEngine::Redis);
        assert_eq!(r2.username, "alice");
        assert_eq!(r2.password.as_deref(), Some("p@ss#1"));
        assert_eq!(r2.port, 6380);
        assert_eq!(r2.ssl_mode, Some(SslMode::Require));
        let opts2 = r2.redis.unwrap();
        assert!(opts2.use_tls_scheme);
        assert_eq!(
            opts2.uri_sanitized.as_deref(),
            Some("rediss://alice@cache.upstash.io:6380/0?tlsAllowInvalidCertificates=true")
        );

        let r3 = parse_connection_uri("rediss://default:tok@redis.cloud:6379").unwrap();
        assert_eq!(r3.ssl_mode, Some(SslMode::VerifyFull));
        assert_eq!(r3.database.as_deref(), Some("db0"));

        let r4 = parse_connection_uri("rediss://127.0.0.1:6379/#insecure").unwrap();
        assert_eq!(r4.ssl_mode, Some(SslMode::Require));
    }
}

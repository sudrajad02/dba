use crate::drivers::split_sql_statements;
use crate::error::{DbaError, Result};
use crate::models::{ConnectionProfile, EnvironmentTag, SafetyCheckResult};
use regex::Regex;

/// Strips SQL comments (`--`, `#`, `/* ... */`) and replaces string literals
/// (`'...'`, dollar-quoted `$tag$...$tag$`) with spaces so keyword / WHERE
/// detection cannot be bypassed by comments or strings like `'WHERE id = 1'`.
fn strip_comments_and_literals(sql: &str) -> String {
    let bytes = sql.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        let ch = bytes[i];
        let next = if i + 1 < len { bytes[i + 1] } else { 0 };

        // Line comment: --
        if ch == b'-' && next == b'-' {
            out.push(' ');
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // MySQL # line comment
        if ch == b'#' {
            out.push(' ');
            i += 1;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // Block comment: /* ... */
        if ch == b'/' && next == b'*' {
            out.push(' ');
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            if i + 1 < len {
                i += 2;
            }
            continue;
        }
        // Single-quoted string literal: '...'
        if ch == b'\'' {
            out.push_str(" '' ");
            i += 1;
            while i < len {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                    continue;
                }
                if bytes[i] == b'\'' {
                    if i + 1 < len && bytes[i + 1] == b'\'' {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            continue;
        }
        // PostgreSQL dollar-quoted string: $$...$$ or $tag$...$tag$
        if ch == b'$' {
            let rest = &sql[i..];
            if let Some(tag_end) = rest[1..].find('$') {
                let candidate = &rest[1..1 + tag_end];
                if candidate.is_empty()
                    || candidate
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_')
                {
                    let tag = &rest[..tag_end + 2];
                    out.push_str(" '' ");
                    i += tag.len();
                    if let Some(close_rel) = sql[i..].find(tag) {
                        i += close_rel + tag.len();
                    } else {
                        break;
                    }
                    continue;
                }
            }
        }

        // Copy UTF-8 char safely
        let c = sql[i..].chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    out
}

fn is_explain_analyze_option_enabled(options_body: &str) -> bool {
    for raw_opt in options_body.split(',') {
        let mut parts = raw_opt.split_whitespace();
        let Some(key) = parts.next() else {
            continue;
        };
        if key.eq_ignore_ascii_case("ANALYZE") || key.eq_ignore_ascii_case("ANALYSE") {
            let value = parts.next().map(|v| v.to_ascii_uppercase());
            return !matches!(value.as_deref(), Some("FALSE" | "OFF" | "0"));
        }
    }
    false
}

/// If `trimmed` (with comments & string literals already stripped) is an
/// `EXPLAIN ANALYZE` / `EXPLAIN (ANALYZE, ...)` statement, returns the wrapped
/// inner SQL statement; otherwise returns `None`.
fn extract_explain_analyze_inner(trimmed: &str) -> Option<&str> {
    let bytes = trimmed.as_bytes();
    if bytes.len() < 7 || !trimmed[..7].eq_ignore_ascii_case("EXPLAIN") {
        return None;
    }
    // Must be followed by whitespace or '(' (not e.g. EXPLAIN_SOMETHING)
    if let Some(&b) = bytes.get(7) {
        if !b.is_ascii_whitespace() && b != b'(' {
            return None;
        }
    } else {
        return None;
    }

    let rest = trimmed[7..].trim_start();
    if let Some(after_open) = rest.strip_prefix('(') {
        let mut depth = 1usize;
        let mut close_idx = None;
        for (idx, ch) in after_open.char_indices() {
            match ch {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        close_idx = Some(idx);
                        break;
                    }
                }
                _ => {}
            }
        }
        let close = close_idx?;
        let options_body = &after_open[..close];
        if !is_explain_analyze_option_enabled(options_body) {
            return None;
        }
        let inner = after_open[close + 1..].trim_start();
        return (!inner.is_empty()).then_some(inner);
    }

    // Legacy syntax: EXPLAIN [ANALYZE | ANALYSE] [VERBOSE] <inner_stmt>
    let mut cursor = rest;
    let mut has_analyze = false;
    loop {
        let word_end = cursor
            .find(|c: char| c.is_whitespace() || c == '(')
            .unwrap_or(cursor.len());
        let token = &cursor[..word_end];
        if token.is_empty() {
            break;
        }
        if token.eq_ignore_ascii_case("ANALYZE") || token.eq_ignore_ascii_case("ANALYSE") {
            has_analyze = true;
            cursor = cursor[word_end..].trim_start();
        } else if token.eq_ignore_ascii_case("VERBOSE") {
            cursor = cursor[word_end..].trim_start();
        } else {
            break;
        }
    }

    (has_analyze && !cursor.is_empty()).then_some(cursor)
}

fn evaluate_single_statement(
    trimmed: &str,
    re_where: &Regex,
    re_dml_kw: &Regex,
    re_select_into: &Regex,
    warnings: &mut Vec<String>,
    depth: u8,
) -> (bool, bool) {
    if trimmed.is_empty() {
        return (false, false);
    }

    if let Some(inner) = extract_explain_analyze_inner(trimmed) {
        if depth >= 4 {
            warnings.push("Nested EXPLAIN ANALYZE statement treated as write for safety.".into());
            return (true, true);
        }
        let (inner_write, inner_destructive) = evaluate_single_statement(
            inner,
            re_where,
            re_dml_kw,
            re_select_into,
            warnings,
            depth + 1,
        );
        if inner_write || inner_destructive {
            let msg = "EXPLAIN ANALYZE executes the wrapped write statement and modifies data!".to_string();
            if !warnings.contains(&msg) {
                warnings.push(msg);
            }
            return (true, true);
        }
        return (false, false);
    }

    let upper = trimmed.to_uppercase();
    let first_word = upper.split_whitespace().next().unwrap_or("");

    let stmt_is_read = matches!(
        first_word,
        "SELECT" | "SHOW" | "DESCRIBE" | "DESC" | "EXPLAIN" | "WITH" | "VALUES" | "PRAGMA" | "TABLE"
    );

    // Even WITH (CTE) can contain INSERT/UPDATE/DELETE/MERGE across newlines/tabs
    let cte_write = first_word == "WITH" && re_dml_kw.is_match(trimmed);
    // SELECT ... INTO creates a table or writes to a file
    let select_into = first_word == "SELECT" && re_select_into.is_match(trimmed);

    let is_write = !stmt_is_read || cte_write || select_into;
    let mut is_destructive = false;

    if matches!(first_word, "DROP" | "TRUNCATE") {
        is_destructive = true;
        warnings.push(format!("Destructive DDL statement detected: {} ...", first_word));
    } else if first_word == "MERGE" {
        is_destructive = true;
        warnings.push("MERGE write statement detected.".into());
    } else if first_word == "DELETE" && !re_where.is_match(trimmed) {
        is_destructive = true;
        warnings.push("DELETE statement without WHERE clause detected!".into());
    } else if first_word == "UPDATE" && !re_where.is_match(trimmed) {
        is_destructive = true;
        warnings.push("UPDATE statement without WHERE clause detected!".into());
    }

    (is_write, is_destructive)
}

/// Evaluates SQL against Production Safety Guard & Read-Only Mode rules.
pub fn evaluate_sql_safety(profile: &ConnectionProfile, sql: &str) -> SafetyCheckResult {
    let statements = split_sql_statements(sql);
    let mut warnings = Vec::new();
    let mut is_write = false;
    let mut is_destructive = false;

    let re_where = Regex::new(r"(?i)\bWHERE\b").unwrap();
    let re_dml_kw = Regex::new(r"(?i)\b(INSERT|UPDATE|DELETE|MERGE)\b").unwrap();
    let re_select_into = Regex::new(r"(?is)^\s*SELECT\b[\s\S]*\bINTO\b").unwrap();

    for stmt in &statements {
        let stripped = strip_comments_and_literals(stmt);
        let trimmed = stripped.trim();
        let (stmt_write, stmt_destructive) = evaluate_single_statement(
            trimmed,
            &re_where,
            &re_dml_kw,
            &re_select_into,
            &mut warnings,
            0,
        );
        if stmt_write {
            is_write = true;
        }
        if stmt_destructive {
            is_destructive = true;
        }
    }

    if profile.read_only && is_write {
        warnings.push("Connection is in Read-Only Mode. Write operations are blocked.".into());
        return SafetyCheckResult {
            allowed: false,
            requires_confirmation: false,
            warnings,
            is_write,
            is_destructive,
        };
    }

    let is_prod = profile.environment == EnvironmentTag::Production;
    if is_prod && is_write {
        warnings.push(format!(
            "Target connection '{}' is tagged as PRODUCTION.",
            profile.name
        ));
    }

    let requires_confirmation = is_destructive || (is_prod && is_write);

    SafetyCheckResult {
        allowed: true,
        requires_confirmation,
        warnings,
        is_write,
        is_destructive,
    }
}

/// Tokenizes a single Redis command line, supporting single/double quotes and backslash escapes.
/// Returns an empty vector for blank or `#` comment lines.
pub fn tokenize_redis_command(line: &str) -> Result<Vec<String>> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with("//") {
        return Ok(Vec::new());
    }

    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_token = false;
    let mut quote: Option<char> = None;
    let mut chars = trimmed.chars().peekable();

    while let Some(ch) = chars.next() {
        match quote {
            Some(q) => {
                if ch == q {
                    quote = None;
                } else if ch == '\\' && q == '"' {
                    match chars.next() {
                        Some('n') => current.push('\n'),
                        Some('r') => current.push('\r'),
                        Some('t') => current.push('\t'),
                        Some('\\') => current.push('\\'),
                        Some('"') => current.push('"'),
                        Some(other) => {
                            current.push('\\');
                            current.push(other);
                        }
                        None => {
                            return Err(DbaError::Database {
                                message: "Trailing backslash inside double-quoted Redis argument"
                                    .into(),
                                code: None,
                                detail: None,
                                line: None,
                            });
                        }
                    }
                } else if ch == '\\' && q == '\'' {
                    if let Some(&next_ch) = chars.peek() {
                        if next_ch == '\'' || next_ch == '\\' {
                            current.push(next_ch);
                            chars.next();
                            continue;
                        }
                    }
                    current.push('\\');
                } else {
                    current.push(ch);
                }
            }
            None => {
                if ch.is_whitespace() {
                    if in_token {
                        args.push(std::mem::take(&mut current));
                        in_token = false;
                    }
                } else if ch == '"' || ch == '\'' {
                    quote = Some(ch);
                    in_token = true;
                } else if ch == '#' && !in_token {
                    // Inline comment before next token
                    break;
                } else {
                    current.push(ch);
                    in_token = true;
                }
            }
        }
    }

    if quote.is_some() {
        return Err(DbaError::Database {
            message: "Unterminated quote in Redis command".into(),
            code: None,
            detail: None,
            line: None,
        });
    }

    if in_token {
        args.push(current);
    }

    Ok(args)
}

fn is_redis_read_only_command(cmd: &str, args: &[String]) -> bool {
    let sub = args.get(1).map(|s| s.to_ascii_uppercase());
    match cmd {
        // Explicit 2-word subcommands (must match read-only subcommand strictly)
        "CONFIG" => matches!(sub.as_deref(), Some("GET")),
        "CLIENT" => matches!(
            sub.as_deref(),
            Some("LIST" | "INFO" | "ID" | "GETNAME" | "GETREDIR" | "TRACKINGINFO" | "HELP")
        ),
        "ACL" => matches!(
            sub.as_deref(),
            Some("WHOAMI" | "LIST" | "USERS" | "CAT" | "GETUSER" | "GENPASS" | "LOG" | "HELP")
        ),
        "SLOWLOG" => matches!(sub.as_deref(), Some("GET" | "LEN" | "HELP")),
        "MEMORY" => matches!(
            sub.as_deref(),
            Some("USAGE" | "STATS" | "DOCTOR" | "MALLOC-STATS" | "HELP")
        ),
        "OBJECT" => matches!(
            sub.as_deref(),
            Some("ENCODING" | "IDLETIME" | "REFCOUNT" | "FREQ" | "HELP")
        ),
        "SCRIPT" => matches!(sub.as_deref(), Some("EXISTS" | "HELP")),
        "FUNCTION" => matches!(sub.as_deref(), Some("LIST" | "STATS" | "HELP")),
        "CLUSTER" => matches!(
            sub.as_deref(),
            Some(
                "INFO"
                    | "NODES"
                    | "SLOTS"
                    | "SHARDS"
                    | "MYID"
                    | "COUNTKEYSINSLOT"
                    | "GETKEYSINSLOT"
                    | "KEYSLOT"
                    | "LINKS"
                    | "HELP"
            )
        ),
        "PUBSUB" => matches!(
            sub.as_deref(),
            Some("CHANNELS" | "NUMSUB" | "NUMPAT" | "SHARDCHANNELS" | "SHARDNUMSUB" | "HELP")
        ),
        "XINFO" => matches!(
            sub.as_deref(),
            Some("STREAM" | "GROUPS" | "CONSUMERS" | "HELP")
        ),
        "LATENCY" => matches!(
            sub.as_deref(),
            Some("LATEST" | "HISTORY" | "GRAPH" | "DOCTOR" | "HISTOGRAM" | "HELP")
        ),
        "SORT" | "SORT_RO" => !args.iter().any(|a| a.eq_ignore_ascii_case("STORE")),
        // Read-only single-word commands
        "PING" | "ECHO" | "TIME" | "DBSIZE" | "INFO" | "SELECT" | "HELLO" | "ROLE" | "LASTSAVE"
        | "LOLWUT" | "COMMAND" | "GET" | "MGET" | "GETRANGE" | "SUBSTR" | "STRLEN" | "EXISTS"
        | "TYPE" | "TTL" | "PTTL" | "EXPIRETIME" | "PEXPIRETIME" | "DUMP" | "SCAN" | "RANDOMKEY"
        | "GETBIT" | "BITCOUNT" | "BITPOS" | "LCS" | "HGET" | "HMGET" | "HGETALL" | "HKEYS"
        | "HVALS" | "HLEN" | "HSTRLEN" | "HEXISTS" | "HSCAN" | "HRANDFIELD" | "LRANGE" | "LLEN"
        | "LINDEX" | "LPOS" | "SMEMBERS" | "SISMEMBER" | "SMISMEMBER" | "SCARD" | "SRANDMEMBER"
        | "SINTER" | "SINTERCARD" | "SUNION" | "SDIFF" | "SSCAN" | "ZRANGE" | "ZREVRANGE"
        | "ZRANGEBYSCORE" | "ZREVRANGEBYSCORE" | "ZRANGEBYLEX" | "ZREVRANGEBYLEX" | "ZSCORE"
        | "ZMSCORE" | "ZRANK" | "ZREVRANK" | "ZCARD" | "ZCOUNT" | "ZLEXCOUNT" | "ZSCAN"
        | "ZRANDMEMBER" | "XRANGE" | "XREVRANGE" | "XLEN" | "XREAD" | "XPENDING" | "GEOPOS"
        | "GEODIST" | "GEOHASH" | "GEOSEARCH" | "GEORADIUS_RO" | "GEORADIUSBYMEMBER_RO"
        | "PFCOUNT" | "KEYS" => true,
        _ => false,
    }
}

fn is_redis_destructive_command(cmd: &str, args: &[String]) -> Option<String> {
    let sub = args.get(1).map(|s| s.to_ascii_uppercase());
    match cmd {
        "FLUSHDB" | "FLUSHALL" => Some(format!(
            "Destructive Redis command detected: {} wipes all keys in the target database(s).",
            cmd
        )),
        "SHUTDOWN" => Some("Destructive Redis command detected: SHUTDOWN stops the Redis server.".into()),
        "DEBUG" => Some("Dangerous Redis command detected: DEBUG can freeze or crash the Redis server.".into()),
        "SWAPDB" => Some("Destructive Redis command detected: SWAPDB swaps two logical databases atomically.".into()),
        "SLAVEOF" | "REPLICAOF" => Some(format!(
            "Dangerous replication command detected: {} alters server replication topology.",
            cmd
        )),
        "SAVE" => Some("Blocking Redis command detected: SAVE synchronously blocks the Redis event loop while writing RDB.".into()),
        "BGSAVE" | "BGREWRITEAOF" => Some(format!(
            "Heavy persistence command detected: {} triggers background disk persistence.",
            cmd
        )),
        "MIGRATE" | "RESTORE" | "FAILOVER" | "MODULE" | "RESET" => Some(format!(
            "Privileged/destructive Redis command detected: {}.",
            cmd
        )),
        "KEYS" => Some("Blocking Redis command detected: KEYS * scans the full keyspace synchronously (O(N)) and can stall production traffic; prefer SCAN.".into()),
        "CONFIG" if matches!(sub.as_deref(), Some("SET" | "REWRITE" | "RESETSTAT")) => Some(format!(
            "Privileged Redis command detected: CONFIG {} modifies server configuration.",
            sub.unwrap_or_default()
        )),
        "ACL" if matches!(sub.as_deref(), Some("SETUSER" | "DELUSER" | "LOAD" | "SAVE")) => Some(format!(
            "Privileged Redis command detected: ACL {} modifies server access control rules.",
            sub.unwrap_or_default()
        )),
        "CLIENT" if matches!(sub.as_deref(), Some("KILL" | "PAUSE")) => Some(format!(
            "Disruptive Redis command detected: CLIENT {} disconnects or pauses client connections.",
            sub.unwrap_or_default()
        )),
        "SLOWLOG" if matches!(sub.as_deref(), Some("RESET")) => {
            Some("Destructive Redis command detected: SLOWLOG RESET clears slowlog entries.".into())
        }
        "MEMORY" if matches!(sub.as_deref(), Some("PURGE")) => {
            Some("Admin Redis command detected: MEMORY PURGE forces allocator purge.".into())
        }
        "SCRIPT" if matches!(sub.as_deref(), Some("FLUSH" | "KILL")) => Some(format!(
            "Disruptive Redis command detected: SCRIPT {}.",
            sub.unwrap_or_default()
        )),
        "FUNCTION" if matches!(sub.as_deref(), Some("FLUSH" | "DELETE")) => Some(format!(
            "Destructive Redis command detected: FUNCTION {}.",
            sub.unwrap_or_default()
        )),
        _ => None,
    }
}

/// Evaluates a tokenized Redis command against Strict Safety Guard rules.
pub fn evaluate_redis_safety(profile: &ConnectionProfile, args: &[String]) -> SafetyCheckResult {
    let Some(first) = args.first() else {
        return SafetyCheckResult {
            allowed: true,
            requires_confirmation: false,
            warnings: Vec::new(),
            is_write: false,
            is_destructive: false,
        };
    };

    let cmd = first.to_ascii_uppercase();
    let is_read = is_redis_read_only_command(&cmd, args);
    let is_write = !is_read;
    let destructive_warning = is_redis_destructive_command(&cmd, args);
    let is_destructive = destructive_warning.is_some();

    let mut warnings = Vec::new();
    if let Some(w) = destructive_warning {
        warnings.push(w);
    }

    if profile.read_only && is_write {
        warnings.push("Connection is in Read-Only Mode. Write and admin Redis commands are blocked.".into());
        return SafetyCheckResult {
            allowed: false,
            requires_confirmation: false,
            warnings,
            is_write,
            is_destructive,
        };
    }

    let is_prod = profile.environment == EnvironmentTag::Production;
    if is_prod && is_write {
        warnings.push(format!(
            "Target Redis connection '{}' is tagged as PRODUCTION.",
            profile.name
        ));
    }

    let requires_confirmation = is_destructive || (is_prod && is_write);

    SafetyCheckResult {
        allowed: true,
        requires_confirmation,
        warnings,
        is_write,
        is_destructive,
    }
}

/// Evaluates a multi-line Redis script against Strict Safety Guard rules.
pub fn evaluate_redis_script_safety(
    profile: &ConnectionProfile,
    script: &str,
) -> Result<SafetyCheckResult> {
    let mut allowed = true;
    let mut requires_confirmation = false;
    let mut is_write = false;
    let mut is_destructive = false;
    let mut warnings: Vec<String> = Vec::new();

    for line in script.lines() {
        let args = tokenize_redis_command(line)?;
        if args.is_empty() {
            continue;
        }
        let check = evaluate_redis_safety(profile, &args);
        if !check.allowed {
            allowed = false;
        }
        if check.requires_confirmation {
            requires_confirmation = true;
        }
        if check.is_write {
            is_write = true;
        }
        if check.is_destructive {
            is_destructive = true;
        }
        for w in check.warnings {
            if !warnings.contains(&w) {
                warnings.push(w);
            }
        }
    }

    Ok(SafetyCheckResult {
        allowed,
        requires_confirmation,
        warnings,
        is_write,
        is_destructive,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{DbEngine, SshConfig, SslConfig};
    use chrono::Utc;

    fn make_profile(read_only: bool, env: EnvironmentTag) -> ConnectionProfile {
        ConnectionProfile {
            id: "c1".into(),
            name: "prod-db".into(),
            engine: DbEngine::Postgres,
            host: "127.0.0.1".into(),
            port: 5432,
            database: Some("app".into()),
            username: "admin".into(),
            keyring_ref: None,
            group_path: None,
            color: None,
            environment: env,
            read_only,
            ssl: SslConfig::default(),
            ssh: SshConfig::default(),
            mongo: None,
            redis: None,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    #[test]
    fn detects_cte_multiline_writes_and_select_into_and_where_in_strings() {
        let ro = make_profile(true, EnvironmentTag::Local);
        let cte = evaluate_sql_safety(&ro, "WITH x AS (\n\tDELETE FROM users RETURNING id\n) SELECT * FROM x;");
        assert!(!cte.allowed);
        assert!(cte.is_write);

        let sel_into = evaluate_sql_safety(&ro, "SELECT * INTO backup_users FROM users;");
        assert!(!sel_into.allowed);
        assert!(sel_into.is_write);

        let merge = evaluate_sql_safety(&ro, "MERGE INTO target USING src ON target.id = src.id WHEN MATCHED THEN DELETE;");
        assert!(!merge.allowed);
        assert!(merge.is_write);

        let local = make_profile(false, EnvironmentTag::Local);
        let fake_where = evaluate_sql_safety(&local, "UPDATE users SET note = 'WHERE id = 1';");
        assert!(fake_where.is_destructive);
        assert!(fake_where.requires_confirmation);
    }

    #[test]
    fn guards_explain_analyze_wrapping_writes_without_blocking_reads() {
        let ro = make_profile(true, EnvironmentTag::Local);
        let local = make_profile(false, EnvironmentTag::Local);
        let prod = make_profile(false, EnvironmentTag::Production);

        // Read-only EXPLAIN ANALYZE SELECT must remain allowed without confirmation
        for read_sql in [
            "EXPLAIN ANALYZE SELECT * FROM users;",
            "EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM users WHERE id = 1;",
            "EXPLAIN (FORMAT JSON, ANALYZE true) WITH c AS (SELECT 1) SELECT * FROM c;",
            "EXPLAIN DELETE FROM users;",
            "EXPLAIN (ANALYZE false) DELETE FROM users;",
            "EXPLAIN (ANALYZE off, VERBOSE) UPDATE users SET active = false;",
            "EXPLAIN (ANALYZE 0) INSERT INTO users VALUES (1);",
        ] {
            let res = evaluate_sql_safety(&ro, read_sql);
            assert!(res.allowed, "Expected read-only EXPLAIN to be allowed: {read_sql}");
            assert!(!res.is_write, "Expected !is_write for: {read_sql}");
            assert!(!res.requires_confirmation, "Expected !requires_confirmation for: {read_sql}");
        }

        // Write/destructive EXPLAIN ANALYZE must be blocked in Read-Only and require confirmation otherwise
        for write_sql in [
            "EXPLAIN ANALYZE DELETE FROM users WHERE id = 1;",
            "EXPLAIN ANALYZE VERBOSE UPDATE users SET active = false WHERE id = 1;",
            "EXPLAIN (ANALYZE, BUFFERS) INSERT INTO logs(msg) VALUES ('x');",
            "EXPLAIN(ANALYZE) DELETE FROM users;",
            "EXPLAIN (FORMAT JSON, ANALYZE true) MERGE INTO t USING s ON t.id = s.id WHEN MATCHED THEN DELETE;",
            "EXPLAIN (ANALYSE ON) WITH x AS (DELETE FROM users RETURNING id) SELECT * FROM x;",
            "EXPLAIN ANALYZE SELECT * INTO backup_users FROM users;",
            "EXPLAIN /* comment */ ANALYZE UPDATE users SET note = 'WHERE id = 1';",
        ] {
            let ro_res = evaluate_sql_safety(&ro, write_sql);
            assert!(!ro_res.allowed, "Expected Read-Only block for: {write_sql}");
            assert!(ro_res.is_write, "Expected is_write for: {write_sql}");
            assert!(ro_res.is_destructive, "Expected is_destructive for: {write_sql}");

            let local_res = evaluate_sql_safety(&local, write_sql);
            assert!(local_res.allowed);
            assert!(local_res.is_write);
            assert!(local_res.is_destructive);
            assert!(
                local_res.requires_confirmation,
                "Expected confirmation on local for: {write_sql}"
            );

            let prod_res = evaluate_sql_safety(&prod, write_sql);
            assert!(prod_res.allowed);
            assert!(prod_res.requires_confirmation);
        }

        // Verify missing-WHERE warning is also preserved inside EXPLAIN ANALYZE
        let no_where = evaluate_sql_safety(&local, "EXPLAIN (ANALYZE) DELETE FROM users;");
        assert!(no_where.warnings.iter().any(|w| w.contains("EXPLAIN ANALYZE")));
        assert!(no_where.warnings.iter().any(|w| w.contains("without WHERE")));
    }

    #[test]
    fn tokenizes_redis_commands_with_quotes_and_comments() {
        assert_eq!(tokenize_redis_command("   # comment").unwrap(), Vec::<String>::new());
        assert_eq!(
            tokenize_redis_command(r#"SET "user:name" "Alice \"A\" Smith""#).unwrap(),
            vec!["SET", "user:name", r#"Alice "A" Smith"#]
        );
        assert_eq!(
            tokenize_redis_command("HSET 'my:hash' 'k 1' 'v\\n1'").unwrap(),
            vec!["HSET", "my:hash", "k 1", "v\\n1"]
        );
        assert!(tokenize_redis_command("SET \"unclosed").is_err());
    }

    #[test]
    fn enforces_strict_redis_safety_guard() {
        let mut ro = make_profile(true, EnvironmentTag::Local);
        ro.engine = DbEngine::Redis;
        assert!(evaluate_redis_safety(&ro, &["GET".into(), "k".into()]).allowed);
        assert!(evaluate_redis_safety(&ro, &["CONFIG".into(), "GET".into(), "databases".into()]).allowed);
        assert!(evaluate_redis_safety(&ro, &["MEMORY".into(), "USAGE".into(), "k".into()]).allowed);
        assert!(evaluate_redis_safety(&ro, &["KEYS".into(), "*".into()]).requires_confirmation);

        assert!(!evaluate_redis_safety(&ro, &["SET".into(), "k".into(), "v".into()]).allowed);
        assert!(!evaluate_redis_safety(&ro, &["GETDEL".into(), "k".into()]).allowed);
        assert!(!evaluate_redis_safety(&ro, &["CONFIG".into(), "SET".into(), "x".into(), "y".into()]).allowed);
        assert!(!evaluate_redis_safety(&ro, &["FLUSHDB".into()]).allowed);
        assert!(!evaluate_redis_safety(&ro, &["CUSTOM.WRITE".into()]).allowed);

        let mut local = make_profile(false, EnvironmentTag::Local);
        local.engine = DbEngine::Redis;
        let set_local = evaluate_redis_safety(&local, &["SET".into(), "k".into(), "v".into()]);
        assert!(set_local.allowed);
        assert!(!set_local.requires_confirmation);

        let flush_local = evaluate_redis_safety(&local, &["FLUSHDB".into()]);
        assert!(flush_local.allowed);
        assert!(flush_local.is_destructive);
        assert!(flush_local.requires_confirmation);

        let mut prod = make_profile(false, EnvironmentTag::Production);
        prod.engine = DbEngine::Redis;
        let set_prod = evaluate_redis_safety(&prod, &["SET".into(), "k".into(), "v".into()]);
        assert!(set_prod.allowed);
        assert!(set_prod.is_write);
        assert!(set_prod.requires_confirmation);
    }
}

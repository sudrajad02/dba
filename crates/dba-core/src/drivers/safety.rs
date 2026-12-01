use crate::drivers::split_sql_statements;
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
        if trimmed.is_empty() {
            continue;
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

        if !stmt_is_read || cte_write || select_into {
            is_write = true;
        }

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
}

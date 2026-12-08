pub mod mongodb;
pub mod mssql;
pub mod mysql;
pub mod postgres;
pub mod redis;
pub mod safety;
pub mod ssh;
pub mod uri;

use crate::error::Result;
use crate::models::*;
use async_trait::async_trait;

/// Dedicated pinned single-connection session for executing `.sql` script files sequentially.
/// Ensures session-scoped state (`USE db`, `LOCK TABLES`/`UNLOCK TABLES`, `SET FOREIGN_KEY_CHECKS=0`,
/// `SET @var`, `CREATE TEMPORARY TABLE`, `BEGIN`/`COMMIT`/`ROLLBACK`) stays on one connection.
#[async_trait]
pub trait SqlScriptSession: Send {
    /// Execute a single SQL statement on this pinned session.
    async fn execute_statement(&mut self, sql: &str) -> Result<()>;

    /// Execute multiple statements in a single network round-trip when supported.
    /// Default implementation falls back to sequential `execute_statement`.
    async fn execute_batch(&mut self, statements: &[&str]) -> Result<()> {
        for stmt in statements {
            self.execute_statement(stmt).await?;
        }
        Ok(())
    }

    /// Whether this session supports native atomic multi-statement batching in a single round-trip.
    fn supports_multi_statement_batch(&self) -> bool {
        false
    }

    /// Optional session-level bulk import tuning (e.g., MySQL `SET autocommit=0`,
    /// `unique_checks=0`, `foreign_key_checks=0`). Returns human-readable notes of applied settings.
    async fn enable_bulk_mode(
        &mut self,
        _use_chunked_autocommit: bool,
        _disable_checks: bool,
    ) -> Result<Vec<String>> {
        Ok(Vec::new())
    }

    /// Restore any session-level bulk import settings before releasing the connection.
    async fn restore_bulk_mode(&mut self) {}

    /// Begin a transaction on this pinned session.
    async fn begin_transaction(&mut self) -> Result<()> {
        self.execute_statement("BEGIN").await
    }

    /// Commit the active transaction on this pinned session.
    async fn commit_transaction(&mut self) -> Result<()> {
        self.execute_statement("COMMIT").await
    }

    /// Rollback the active transaction on this pinned session.
    async fn rollback_transaction(&mut self) -> Result<()> {
        let _ = self.execute_statement("ROLLBACK").await;
        Ok(())
    }

    /// Best-effort cleanup on cancellation or abort (e.g., `UNLOCK TABLES` / `ROLLBACK`).
    async fn cleanup(&mut self) {}
}

#[async_trait]
pub trait SqlDriver: Send + Sync {
    async fn server_version(&self) -> Result<String>;
    async fn list_databases(&self) -> Result<Vec<DatabaseInfo>>;
    async fn list_schemas(&self, database: Option<&str>) -> Result<Vec<SchemaInfo>>;
    async fn list_objects(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
    ) -> Result<Vec<DatabaseObject>>;
    async fn get_table_metadata(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        table: &str,
    ) -> Result<TableMetadata>;
    async fn fetch_table_data(&self, req: &TableDataRequest) -> Result<QueryResultSet>;
    async fn execute_query(
        &self,
        database: Option<&str>,
        sql: &str,
        query_id: &str,
    ) -> Result<QueryExecutionResponse>;
    async fn cancel_query(&self, query_id: &str) -> Result<()>;
    async fn explain_query(&self, database: Option<&str>, sql: &str) -> Result<ExplainPlanResult>;
    async fn apply_staged_changes(&self, req: &ApplyChangesRequest) -> Result<u64>;
    async fn get_autocomplete_schema(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
    ) -> Result<AutocompleteSchema>;
    async fn execute_ddl(&self, database: Option<&str>, ddl: &str) -> Result<()>;
    async fn truncate_table(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        table: &str,
    ) -> Result<()>;
    async fn drop_object(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        name: &str,
        kind: ObjectKind,
    ) -> Result<()>;
    async fn duplicate_table(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        source: &str,
        target: &str,
        with_data: bool,
    ) -> Result<()>;
    async fn get_object_ddl(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        name: &str,
        kind: ObjectKind,
    ) -> Result<String> {
        let _ = (database, schema, name, kind);
        Err(crate::error::DbaError::UnsupportedEngine(
            "DDL extraction is not supported for this object/engine".into(),
        ))
    }
    async fn create_database(
        &self,
        name: &str,
        charset: Option<&str>,
        collation: Option<&str>,
    ) -> Result<()> {
        let _ = (name, charset, collation);
        Err(crate::error::DbaError::UnsupportedEngine(
            "Creating databases is not supported for this engine".into(),
        ))
    }
    async fn drop_database(&self, name: &str) -> Result<()> {
        let _ = name;
        Err(crate::error::DbaError::UnsupportedEngine(
            "Dropping databases is not supported for this engine".into(),
        ))
    }
    async fn rename_table(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        old_name: &str,
        new_name: &str,
    ) -> Result<()> {
        let _ = (database, schema, old_name, new_name);
        Err(crate::error::DbaError::UnsupportedEngine(
            "Renaming tables is not supported for this engine".into(),
        ))
    }
    async fn create_schema(&self, database: Option<&str>, name: &str) -> Result<()> {
        let _ = (database, name);
        Err(crate::error::DbaError::UnsupportedEngine(
            "Creating schemas is not supported for this engine".into(),
        ))
    }
    async fn drop_schema(&self, database: Option<&str>, name: &str, cascade: bool) -> Result<()> {
        let _ = (database, name, cascade);
        Err(crate::error::DbaError::UnsupportedEngine(
            "Dropping schemas is not supported for this engine".into(),
        ))
    }
    async fn get_routine_parameters(
        &self,
        database: Option<&str>,
        schema: Option<&str>,
        name: &str,
        kind: ObjectKind,
    ) -> Result<RoutineSignature> {
        let _ = (database, schema, name, kind);
        Err(crate::error::DbaError::UnsupportedEngine(
            "Routine parameter introspection is not supported for this engine".into(),
        ))
    }
    async fn save_object_ddl(&self, req: &SaveObjectDdlRequest) -> Result<()> {
        let _ = req;
        Err(crate::error::DbaError::UnsupportedEngine(
            "Saving object DDL is not supported for this engine".into(),
        ))
    }
    /// Opens a dedicated, pinned single-connection session for running multi-statement SQL scripts
    /// (preserving `USE db`, `LOCK TABLES`, `SET @var`, `SET FOREIGN_KEY_CHECKS`, `BEGIN`/`COMMIT`).
    async fn open_script_session(
        &self,
        database: Option<&str>,
        job_id: &str,
    ) -> Result<Box<dyn SqlScriptSession>> {
        let _ = (database, job_id);
        Err(crate::error::DbaError::UnsupportedEngine(
            "Script session execution is not supported for this engine".into(),
        ))
    }
}

/// Validates a charset/collation/encoding token so it cannot inject SQL.
pub fn validate_sql_option_token(val: &str, label: &str) -> Result<String> {
    let trimmed = val.trim();
    if trimmed.is_empty()
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(crate::error::DbaError::Database {
            message: format!("Invalid {}: '{}'", label, val),
            code: None,
            detail: None,
            line: None,
        });
    }
    Ok(trimmed.to_string())
}

/// Quotes a SQL identifier safely for PostgreSQL (`"id"`), MySQL (`` `id` ``), or MSSQL (`[id]`).
pub fn quote_ident(engine: DbEngine, ident: &str) -> String {
    match engine {
        DbEngine::Mysql => format!("`{}`", ident.replace('`', "``")),
        DbEngine::Mssql => format!("[{}]", ident.replace(']', "]]")),
        _ => format!("\"{}\"", ident.replace('"', "\"\"")),
    }
}

pub fn qualified_table(engine: DbEngine, schema: Option<&str>, table: &str) -> String {
    match schema {
        Some(s) if !s.is_empty() => {
            format!("{}.{}", quote_ident(engine, s), quote_ident(engine, table))
        }
        _ => quote_ident(engine, table),
    }
}

pub fn sql_literal_for_engine(engine: DbEngine, val: &serde_json::Value) -> String {
    match val {
        serde_json::Value::Null => "NULL".to_string(),
        serde_json::Value::Bool(b) => match engine {
            DbEngine::Mssql => {
                if *b {
                    "1".to_string()
                } else {
                    "0".to_string()
                }
            }
            _ => {
                if *b {
                    "TRUE".to_string()
                } else {
                    "FALSE".to_string()
                }
            }
        },
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => {
            if engine == DbEngine::Mysql {
                format!("'{}'", s.replace('\\', "\\\\").replace('\'', "''"))
            } else {
                format!("'{}'", s.replace('\'', "''"))
            }
        }
        other => {
            let s = other.to_string();
            if engine == DbEngine::Mysql {
                format!("'{}'", s.replace('\\', "\\\\").replace('\'', "''"))
            } else {
                format!("'{}'", s.replace('\'', "''"))
            }
        }
    }
}

pub fn sql_literal(val: &serde_json::Value) -> String {
    sql_literal_for_engine(DbEngine::Postgres, val)
}

/// Checks if a filter string should be emitted as an unquoted SQL number literal.
/// Rejects NaN, Inf, and leading-zero codes (like "00123" zip codes or phone numbers).
fn is_safe_sql_number(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return false;
    }
    let unsigned = trimmed.strip_prefix('-').or_else(|| trimmed.strip_prefix('+')).unwrap_or(trimmed);
    if unsigned.len() > 1 && unsigned.starts_with('0') && !unsigned.starts_with("0.") {
        return false;
    }
    matches!(trimmed.parse::<f64>(), Ok(n) if n.is_finite())
}

fn escape_filter_string(engine: DbEngine, s: &str) -> String {
    if engine == DbEngine::Mysql {
        s.replace('\\', "\\\\").replace('\'', "''")
    } else {
        s.replace('\'', "''")
    }
}

/// Generates SQL statements for staged changes (used for both Preview SQL and transactional execution).
pub fn build_staged_change_sql(
    engine: DbEngine,
    schema: Option<&str>,
    table: &str,
    changes: &[StagedChange],
) -> Vec<String> {
    let fq = qualified_table(engine, schema, table);
    let mut stmts = Vec::with_capacity(changes.len());

    for change in changes {
        match change {
            StagedChange::Insert { values } => {
                if values.is_empty() {
                    continue;
                }
                let mut cols: Vec<&String> = values.keys().collect();
                cols.sort();
                let col_list = cols
                    .iter()
                    .map(|c| quote_ident(engine, c))
                    .collect::<Vec<_>>()
                    .join(", ");
                let val_list = cols
                    .iter()
                    .map(|c| sql_literal_for_engine(engine, &values[*c]))
                    .collect::<Vec<_>>()
                    .join(", ");
                stmts.push(format!("INSERT INTO {} ({}) VALUES ({});", fq, col_list, val_list));
            }
            StagedChange::Update {
                primary_keys,
                changes,
            } => {
                if changes.is_empty() || primary_keys.is_empty() {
                    continue;
                }
                let mut set_cols: Vec<&String> = changes.keys().collect();
                set_cols.sort();
                let set_clause = set_cols
                    .iter()
                    .map(|c| {
                        format!(
                            "{} = {}",
                            quote_ident(engine, c),
                            sql_literal_for_engine(engine, &changes[*c])
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(", ");

                let mut pk_cols: Vec<&String> = primary_keys.keys().collect();
                pk_cols.sort();
                let where_clause = pk_cols
                    .iter()
                    .map(|c| {
                        let v = &primary_keys[*c];
                        if v.is_null() {
                            format!("{} IS NULL", quote_ident(engine, c))
                        } else {
                            format!(
                                "{} = {}",
                                quote_ident(engine, c),
                                sql_literal_for_engine(engine, v)
                            )
                        }
                    })
                    .collect::<Vec<_>>()
                    .join(" AND ");

                stmts.push(format!("UPDATE {} SET {} WHERE {};", fq, set_clause, where_clause));
            }
            StagedChange::Delete { primary_keys } => {
                if primary_keys.is_empty() {
                    continue;
                }
                let mut pk_cols: Vec<&String> = primary_keys.keys().collect();
                pk_cols.sort();
                let where_clause = pk_cols
                    .iter()
                    .map(|c| {
                        let v = &primary_keys[*c];
                        if v.is_null() {
                            format!("{} IS NULL", quote_ident(engine, c))
                        } else {
                            format!(
                                "{} = {}",
                                quote_ident(engine, c),
                                sql_literal_for_engine(engine, v)
                            )
                        }
                    })
                    .collect::<Vec<_>>()
                    .join(" AND ");
                stmts.push(format!("DELETE FROM {} WHERE {};", fq, where_clause));
            }
        }
    }
    stmts
}

/// Strips leading SQL comments (`--`, `#`, `/* ... */`) and whitespace.
pub fn strip_leading_sql_comments(sql: &str) -> &str {
    let mut s = sql.trim_start();
    loop {
        if let Some(rest) = s.strip_prefix("--") {
            s = match rest.find('\n') {
                Some(idx) => rest[idx + 1..].trim_start(),
                None => "",
            };
        } else if let Some(rest) = s.strip_prefix('#') {
            s = match rest.find('\n') {
                Some(idx) => rest[idx + 1..].trim_start(),
                None => "",
            };
        } else if let Some(rest) = s.strip_prefix("/*") {
            s = match rest.find("*/") {
                Some(idx) => rest[idx + 2..].trim_start(),
                None => "",
            };
        } else {
            break;
        }
    }
    s
}

/// Returns true when the SQL is a single compound routine/trigger/event DDL statement
/// (e.g. `CREATE PROCEDURE ... BEGIN ... ; END`) whose internal semicolons must NOT be
/// split by `split_sql_statements`.
pub fn is_compound_ddl(sql: &str) -> bool {
    let s = strip_leading_sql_comments(sql);
    let upper = s.to_ascii_uppercase();
    if !(upper.starts_with("CREATE ")
        || upper.starts_with("CREATE\t")
        || upper.starts_with("CREATE\n")
        || upper.starts_with("CREATE\r")
        || upper.starts_with("ALTER ")
        || upper.starts_with("ALTER\t")
        || upper.starts_with("ALTER\n")
        || upper.starts_with("ALTER\r"))
    {
        return false;
    }

    let header_end = upper.find('(').unwrap_or(upper.len());
    let header = &upper[..header_end];
    for tok in header.split_whitespace() {
        match tok {
            "TABLE" | "INDEX" | "VIEW" | "DATABASE" | "SCHEMA" | "SEQUENCE" | "TYPE" => {
                return false;
            }
            "PROCEDURE" | "PROC" | "FUNCTION" | "TRIGGER" | "EVENT" => {
                return true;
            }
            _ => {}
        }
    }
    false
}

/// Helper to parse a PostgreSQL dollar-quote tag (`$$` or `$tag$`) starting at `chars[start] == '$'`.
fn parse_dollar_tag(chars: &[char], start: usize) -> Option<(String, usize)> {
    if chars.get(start) != Some(&'$') {
        return None;
    }
    let len = chars.len();
    let mut j = start + 1;
    if j < len && chars[j] == '$' {
        return Some(("$$".to_string(), 2));
    }
    if j < len && (chars[j].is_ascii_alphabetic() || chars[j] == '_') {
        j += 1;
        while j < len && (chars[j].is_ascii_alphanumeric() || chars[j] == '_') {
            j += 1;
        }
        if j < len && chars[j] == '$' {
            let tag: String = chars[start..=j].iter().collect();
            return Some((tag, j - start + 1));
        }
    }
    None
}

/// Splits a multi-statement SQL script while respecting single quotes (including MySQL `\'`),
/// double quotes, MySQL backticks (`` `a;b` ``), MSSQL brackets (`[a;b]`), PostgreSQL
/// untagged (`$$`) and tagged (`$tag$`) dollar quotes, and `--` / `#` / `/* */` comments.
pub fn split_sql_statements(sql: &str) -> Vec<String> {
    let mut statements = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = sql.chars().collect();
    let len = chars.len();
    let mut i = 0;

    let mut in_single_quote = false;
    let mut in_double_quote = false;
    let mut in_backtick = false;
    let mut in_bracket = false;
    let mut dollar_tag: Option<Vec<char>> = None;
    let mut in_line_comment = false;
    let mut in_block_comment = false;

    while i < len {
        let ch = chars[i];
        let next = if i + 1 < len { Some(chars[i + 1]) } else { None };

        if in_line_comment {
            current.push(ch);
            if ch == '\n' {
                in_line_comment = false;
            }
            i += 1;
            continue;
        }
        if in_block_comment {
            current.push(ch);
            if ch == '*' && next == Some('/') {
                current.push('/');
                in_block_comment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if in_single_quote {
            current.push(ch);
            if ch == '\\' {
                if let Some(escaped) = next {
                    current.push(escaped);
                    i += 2;
                    continue;
                }
            }
            if ch == '\'' {
                if next == Some('\'') {
                    current.push('\'');
                    i += 2;
                    continue;
                }
                in_single_quote = false;
            }
            i += 1;
            continue;
        }
        if in_double_quote {
            current.push(ch);
            if ch == '"' {
                if next == Some('"') {
                    current.push('"');
                    i += 2;
                    continue;
                }
                in_double_quote = false;
            }
            i += 1;
            continue;
        }
        if in_backtick {
            current.push(ch);
            if ch == '`' {
                if next == Some('`') {
                    current.push('`');
                    i += 2;
                    continue;
                }
                in_backtick = false;
            }
            i += 1;
            continue;
        }
        if in_bracket {
            current.push(ch);
            if ch == ']' {
                if next == Some(']') {
                    current.push(']');
                    i += 2;
                    continue;
                }
                in_bracket = false;
            }
            i += 1;
            continue;
        }
        if let Some(ref tag) = dollar_tag {
            let tlen = tag.len();
            if i + tlen <= len && &chars[i..i + tlen] == tag.as_slice() {
                for c in tag {
                    current.push(*c);
                }
                i += tlen;
                dollar_tag = None;
                continue;
            }
            current.push(ch);
            i += 1;
            continue;
        }

        if ch == '-' && next == Some('-') {
            in_line_comment = true;
            current.push(ch);
            current.push('-');
            i += 2;
            continue;
        }
        if ch == '#' {
            in_line_comment = true;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '/' && next == Some('*') {
            in_block_comment = true;
            current.push(ch);
            current.push('*');
            i += 2;
            continue;
        }
        if ch == '\'' {
            in_single_quote = true;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '"' {
            in_double_quote = true;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '`' {
            in_backtick = true;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '[' {
            in_bracket = true;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '$' {
            if let Some((tag, consumed)) = parse_dollar_tag(&chars, i) {
                current.push_str(&tag);
                dollar_tag = Some(tag.chars().collect());
                i += consumed;
                continue;
            }
        }

        if ch == ';' {
            let trimmed = current.trim().to_string();
            if !trimmed.is_empty() {
                statements.push(trimmed);
            }
            current.clear();
            i += 1;
            continue;
        }

        current.push(ch);
        i += 1;
    }

    let trimmed = current.trim().to_string();
    if !trimmed.is_empty() {
        statements.push(trimmed);
    }

    statements
}

/// Splits MySQL scripts supporting `DELIMITER <token>` directives as well as single compound DDL.
pub fn split_mysql_statements(sql: &str) -> Vec<String> {
    let has_delimiter = sql.lines().any(|line| {
        let t = line.trim();
        t.len() > 10 && t[..10].eq_ignore_ascii_case("DELIMITER ")
    });

    if !has_delimiter {
        if is_compound_ddl(sql) {
            let trimmed = sql.trim();
            return if trimmed.is_empty() {
                Vec::new()
            } else {
                vec![trimmed.to_string()]
            };
        }
        return split_sql_statements(sql);
    }

    let mut statements = Vec::new();
    let mut current = String::new();
    let mut delimiter = ";".to_string();

    for line in sql.lines() {
        let trimmed = line.trim();
        if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("DELIMITER ") {
            let next_delim = trimmed[10..].trim();
            if !next_delim.is_empty() {
                let pending = current.trim().to_string();
                if !pending.is_empty() {
                    statements.push(pending);
                }
                current.clear();
                delimiter = next_delim.to_string();
                continue;
            }
        }

        if delimiter == ";" {
            current.push_str(line);
            current.push('\n');
            if trimmed.ends_with(';') && !is_compound_ddl(&current) {
                let mut parts = split_sql_statements(&current);
                statements.append(&mut parts);
                current.clear();
            }
        } else if let Some(before) = trimmed.strip_suffix(&delimiter) {
            if !before.trim().is_empty() {
                current.push_str(before);
                current.push('\n');
            }
            let stmt = current.trim().to_string();
            if !stmt.is_empty() {
                statements.push(stmt);
            }
            current.clear();
        } else {
            current.push_str(line);
            current.push('\n');
        }
    }

    let trailing = current.trim().to_string();
    if !trailing.is_empty() {
        if delimiter == ";" && !is_compound_ddl(&trailing) {
            statements.extend(split_sql_statements(&trailing));
        } else {
            statements.push(trailing);
        }
    }

    statements
}

/// Splits MSSQL T-SQL scripts on standalone `GO` batch separator lines while preserving
/// compound DDL (`CREATE PROCEDURE/FUNCTION/TRIGGER`) intact.
pub fn split_mssql_batches(sql: &str) -> Vec<String> {
    let mut batches = Vec::new();
    let mut current = String::new();

    for line in sql.lines() {
        let trimmed = line.trim();
        let is_go = {
            let upper = trimmed.to_ascii_uppercase();
            upper == "GO"
                || (upper.starts_with("GO ")
                    && upper[3..]
                        .trim()
                        .chars()
                        .all(|c| c.is_ascii_digit()))
                || upper.starts_with("GO--")
                || upper.starts_with("GO --")
        };

        if is_go {
            let batch = current.trim().to_string();
            if !batch.is_empty() {
                batches.push(batch);
            }
            current.clear();
        } else {
            current.push_str(line);
            current.push('\n');
        }
    }

    let trailing = current.trim().to_string();
    if !trailing.is_empty() {
        batches.push(trailing);
    }

    let mut result = Vec::new();
    for batch in batches {
        if is_compound_ddl(&batch) {
            result.push(batch);
        } else {
            result.extend(split_sql_statements(&batch));
        }
    }
    result
}

/// Builds WHERE clause from Visual Filter Builder conditions.
pub fn build_where_clause(engine: DbEngine, filters: &[FilterCondition]) -> String {
    if filters.is_empty() {
        return String::new();
    }
    let parts: Vec<String> = filters
        .iter()
        .filter_map(|f| {
            let col = quote_ident(engine, &f.column);
            let op = f.operator.trim().to_uppercase();
            match op.as_str() {
                "IS NULL" => Some(format!("{} IS NULL", col)),
                "IS NOT NULL" => Some(format!("{} IS NOT NULL", col)),
                "IN" => {
                    let val = f.value.as_deref().unwrap_or("").trim();
                    if val.is_empty() {
                        return None;
                    }
                    let items: Vec<String> = val
                        .split(',')
                        .map(|s| {
                            let s = s.trim();
                            if is_safe_sql_number(s) {
                                s.to_string()
                            } else {
                                format!("'{}'", escape_filter_string(engine, s))
                            }
                        })
                        .collect();
                    Some(format!("{} IN ({})", col, items.join(", ")))
                }
                "BETWEEN" => {
                    let v1 = f.value.as_deref().unwrap_or("").trim();
                    let v2 = f.value2.as_deref().unwrap_or("").trim();
                    if v1.is_empty() || v2.is_empty() {
                        return None;
                    }
                    Some(format!(
                        "{} BETWEEN '{}' AND '{}'",
                        col,
                        escape_filter_string(engine, v1),
                        escape_filter_string(engine, v2)
                    ))
                }
                "LIKE" | "ILIKE" => {
                    let val = f.value.as_deref().unwrap_or("");
                    let effective_op = if op == "ILIKE" && engine != DbEngine::Postgres {
                        "LIKE"
                    } else {
                        op.as_str()
                    };
                    Some(format!(
                        "{} {} '{}'",
                        col,
                        effective_op,
                        escape_filter_string(engine, val)
                    ))
                }
                "=" | "!=" | "<>" | ">" | "<" | ">=" | "<=" => {
                    let val = f.value.as_deref().unwrap_or("");
                    if is_safe_sql_number(val) {
                        Some(format!("{} {} {}", col, op, val.trim()))
                    } else {
                        Some(format!(
                            "{} {} '{}'",
                            col,
                            op,
                            escape_filter_string(engine, val)
                        ))
                    }
                }
                _ => None,
            }
        })
        .collect();

    if parts.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", parts.join(" AND "))
    }
}

/// Builds ORDER BY clause from SortSpec list.
pub fn build_order_clause(engine: DbEngine, sorts: &[SortSpec]) -> String {
    if sorts.is_empty() {
        return String::new();
    }
    let parts: Vec<String> = sorts
        .iter()
        .map(|s| {
            let dir = if s.direction.eq_ignore_ascii_case("DESC") {
                "DESC"
            } else {
                "ASC"
            };
            format!("{} {}", quote_ident(engine, &s.column), dir)
        })
        .collect();
    format!(" ORDER BY {}", parts.join(", "))
}

/// Strips redundant leading `CHECK` keyword and outer balanced parens from a check constraint expression
/// (e.g. PostgreSQL `pg_get_constraintdef` returns `CHECK ((price >= 0))` -> `(price >= 0)`).
pub fn normalize_check_expression(expr: &str) -> String {
    let mut s = expr.trim().to_string();
    loop {
        let upper = s.to_ascii_uppercase();
        if upper.starts_with("CHECK") {
            let rest = &s[5..];
            if rest.is_empty()
                || rest.starts_with(char::is_whitespace)
                || rest.starts_with('(')
            {
                s = rest.trim().to_string();
                continue;
            }
        }
        // Strip a single outer matching pair of parens if the entire expression is wrapped
        if s.starts_with('(') && s.ends_with(')') && s.len() >= 2 {
            let bytes = s.as_bytes();
            let mut depth = 0i32;
            let mut wraps_all = true;
            for (i, &b) in bytes.iter().enumerate() {
                if b == b'(' {
                    depth += 1;
                } else if b == b')' {
                    depth -= 1;
                    if depth == 0 && i < bytes.len() - 1 {
                        wraps_all = false;
                        break;
                    }
                }
            }
            if wraps_all && depth == 0 {
                s = s[1..s.len() - 1].trim().to_string();
                continue;
            }
        }
        break;
    }
    s
}

fn format_column_type_spec(engine: DbEngine, col: &TableDesignColumn) -> String {
    let mut spec = col.data_type.trim().to_string();
    if let Some(len) = col.length.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !spec.contains('(') {
            spec.push_str(&format!("({})", len));
        }
    }
    if engine == DbEngine::Mysql {
        if col.unsigned && !spec.to_ascii_uppercase().contains("UNSIGNED") {
            spec.push_str(" UNSIGNED");
        }
        if let Some(cs) = col.charset.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            spec.push_str(&format!(" CHARACTER SET {}", cs));
        }
        if let Some(coll) = col.collation.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            spec.push_str(&format!(" COLLATE {}", coll));
        }
    }
    spec
}

fn format_column_definition(engine: DbEngine, col: &TableDesignColumn) -> String {
    let mut def = format!(
        "{} {}",
        quote_ident(engine, &col.name),
        format_column_type_spec(engine, col)
    );
    if col.is_auto_increment {
        match engine {
            DbEngine::Mysql => def.push_str(" AUTO_INCREMENT"),
            DbEngine::Postgres => {
                if !col.data_type.to_lowercase().contains("serial") {
                    def.push_str(" GENERATED BY DEFAULT AS IDENTITY");
                }
            }
            DbEngine::Mssql if !col.data_type.to_lowercase().contains("identity") => {
                def.push_str(" IDENTITY(1,1)");
            }
            _ => {}
        }
    }
    if !col.nullable {
        def.push_str(" NOT NULL");
    }
    if let Some(d) = col.default_value.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        def.push_str(&format!(" DEFAULT {}", d));
    }
    if engine == DbEngine::Mysql {
        if let Some(c) = col.comment.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            def.push_str(&format!(" COMMENT '{}'", c.replace('\'', "''")));
        }
    }
    def
}

fn norm_opt(s: Option<&str>) -> String {
    s.map(str::trim).unwrap_or("").to_string()
}

fn orig_col_type_key(col: &ColumnMeta) -> String {
    let base = col
        .udt_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&col.data_type)
        .trim()
        .to_ascii_lowercase();
    let len = col.max_length.map(|l| l.to_string()).unwrap_or_default();
    if !len.is_empty() && !base.contains('(') {
        format!("{}({})", base, len)
    } else {
        base
    }
}

fn draft_col_type_key(col: &TableDesignColumn) -> String {
    let base = col.data_type.trim().to_ascii_lowercase();
    let len = col.length.as_deref().map(str::trim).unwrap_or("");
    if !len.is_empty() && !base.contains('(') {
        format!("{}({})", base, len)
    } else {
        base
    }
}

fn fk_signature(fk: &ForeignKeyMeta) -> String {
    format!(
        "{}|{}|{}|{}|{}|{}",
        fk.name.trim().to_ascii_lowercase(),
        fk.columns
            .iter()
            .map(|c| c.trim().to_ascii_lowercase())
            .collect::<Vec<_>>()
            .join(","),
        fk.ref_table.trim().to_ascii_lowercase(),
        fk.ref_columns
            .iter()
            .map(|c| c.trim().to_ascii_lowercase())
            .collect::<Vec<_>>()
            .join(","),
        fk.on_update.trim().to_ascii_uppercase(),
        fk.on_delete.trim().to_ascii_uppercase()
    )
}

fn idx_signature(idx: &IndexMeta) -> String {
    format!(
        "{}|{}|{}|{}",
        idx.name.trim().to_ascii_lowercase(),
        idx.is_unique,
        idx.method.trim().to_ascii_lowercase(),
        idx.columns
            .iter()
            .map(|c| c.trim().to_ascii_lowercase())
            .collect::<Vec<_>>()
            .join(",")
    )
}

fn chk_signature(chk: &CheckConstraintMeta) -> String {
    format!(
        "{}|{}",
        chk.name.trim().to_ascii_lowercase(),
        normalize_check_expression(&chk.expression)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_lowercase()
    )
}

fn format_create_index(engine: DbEngine, fq: &str, idx: &IndexMeta) -> Option<String> {
    if idx.is_primary || idx.columns.is_empty() || idx.name.trim().is_empty() {
        return None;
    }
    let unique = if idx.is_unique { "UNIQUE " } else { "" };
    let cols = idx
        .columns
        .iter()
        .map(|c| quote_ident(engine, c))
        .collect::<Vec<_>>()
        .join(", ");
    let using = if !idx.method.trim().is_empty() && engine == DbEngine::Postgres {
        format!(" USING {}", idx.method)
    } else {
        String::new()
    };
    Some(format!(
        "CREATE {}INDEX {} ON {}{} ({});",
        unique,
        quote_ident(engine, &idx.name),
        fq,
        using,
        cols
    ))
}

fn format_fk_clause(engine: DbEngine, fk: &ForeignKeyMeta) -> Option<String> {
    let valid_cols: Vec<&str> = fk
        .columns
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    let valid_ref_cols: Vec<&str> = fk
        .ref_columns
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if valid_cols.is_empty() || fk.ref_table.trim().is_empty() || valid_ref_cols.is_empty() {
        return None;
    }
    let cols = valid_cols
        .iter()
        .map(|c| quote_ident(engine, c))
        .collect::<Vec<_>>()
        .join(", ");
    let ref_fq = qualified_table(engine, fk.ref_schema.as_deref(), fk.ref_table.trim());
    let ref_cols = valid_ref_cols
        .iter()
        .map(|c| quote_ident(engine, c))
        .collect::<Vec<_>>()
        .join(", ");
    let constraint_prefix = if fk.name.trim().is_empty() {
        String::new()
    } else {
        format!("CONSTRAINT {} ", quote_ident(engine, fk.name.trim()))
    };
    let on_upd = if fk.on_update.trim().is_empty() {
        "NO ACTION"
    } else {
        fk.on_update.trim()
    };
    let on_del = if fk.on_delete.trim().is_empty() {
        "NO ACTION"
    } else {
        fk.on_delete.trim()
    };
    Some(format!(
        "{}FOREIGN KEY ({}) REFERENCES {} ({}) ON UPDATE {} ON DELETE {}",
        constraint_prefix, cols, ref_fq, ref_cols, on_upd, on_del
    ))
}

/// Generates CREATE TABLE or full diff-based ALTER TABLE DDL preview for GUI Table Designer.
pub fn generate_table_design_ddl(engine: DbEngine, draft: &TableDesignDraft) -> String {
    let fq = qualified_table(engine, draft.schema.as_deref(), &draft.table_name);

    if draft.is_new_table {
        let mut lines = Vec::new();
        let mut pk_cols = Vec::new();
        let mut pg_comments = Vec::new();

        for col in &draft.columns {
            lines.push(format!("  {}", format_column_definition(engine, col)));
            if col.is_primary_key {
                pk_cols.push(quote_ident(engine, &col.name));
            }
            if engine == DbEngine::Postgres {
                if let Some(c) = col.comment.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    pg_comments.push(format!(
                        "COMMENT ON COLUMN {}.{} IS '{}';",
                        fq,
                        quote_ident(engine, &col.name),
                        c.replace('\'', "''")
                    ));
                }
            }
        }

        if !pk_cols.is_empty() {
            lines.push(format!("  PRIMARY KEY ({})", pk_cols.join(", ")));
        }

        for fk in &draft.foreign_keys {
            if let Some(clause) = format_fk_clause(engine, fk) {
                lines.push(format!("  {}", clause));
            }
        }

        for chk in &draft.checks {
            let norm_expr = normalize_check_expression(&chk.expression);
            if norm_expr.is_empty() {
                continue;
            }
            let prefix = if chk.name.trim().is_empty() {
                String::new()
            } else {
                format!("CONSTRAINT {} ", quote_ident(engine, chk.name.trim()))
            };
            lines.push(format!("  {}CHECK ({})", prefix, norm_expr));
        }

        let mut stmts = vec![format!("CREATE TABLE {} (\n{}\n);", fq, lines.join(",\n"))];
        stmts.extend(pg_comments);
        for idx in &draft.indexes {
            if let Some(s) = format_create_index(engine, &fq, idx) {
                stmts.push(s);
            }
        }
        return stmts.join("\n");
    }

    // Existing table: full diff-based ALTER TABLE engine
    let mut alters: Vec<String> = Vec::new();

    let Some(orig) = draft.original_meta.as_ref() else {
        // Fallback if original_meta was not supplied: handle newly added & renamed columns only
        for col in &draft.columns {
            if col.original_name.is_none() {
                let add_kw = if engine == DbEngine::Mssql {
                    "ADD"
                } else {
                    "ADD COLUMN"
                };
                alters.push(format!(
                    "ALTER TABLE {} {} {};",
                    fq,
                    add_kw,
                    format_column_definition(engine, col)
                ));
            } else if let Some(ref orig_name) = col.original_name {
                if orig_name != &col.name {
                    if engine == DbEngine::Mssql {
                        let full_orig = match draft.schema.as_deref().filter(|s| !s.is_empty()) {
                            Some(s) => format!("{}.{}.{}", s, draft.table_name, orig_name),
                            None => format!("{}.{}", draft.table_name, orig_name),
                        };
                        alters.push(format!(
                            "EXEC sp_rename '{}', '{}', 'COLUMN';",
                            full_orig.replace('\'', "''"),
                            col.name.replace('\'', "''")
                        ));
                    } else {
                        alters.push(format!(
                            "ALTER TABLE {} RENAME COLUMN {} TO {};",
                            fq,
                            quote_ident(engine, orig_name),
                            quote_ident(engine, &col.name)
                        ));
                    }
                }
            }
        }
        return if alters.is_empty() {
            "-- No changes detected".to_string()
        } else {
            alters.join("\n")
        };
    };

    // 1. Table rename (if table name changed)
    let orig_table_name = orig.name.trim();
    let new_table_name = draft.table_name.trim();
    if !orig_table_name.is_empty() && !new_table_name.is_empty() && orig_table_name != new_table_name
    {
        let orig_fq = qualified_table(engine, draft.schema.as_deref(), orig_table_name);
        match engine {
            DbEngine::Postgres => alters.push(format!(
                "ALTER TABLE {} RENAME TO {};",
                orig_fq,
                quote_ident(engine, new_table_name)
            )),
            DbEngine::Mysql => alters.push(format!("RENAME TABLE {} TO {};", orig_fq, fq)),
            DbEngine::Mssql => {
                let src = match draft.schema.as_deref().filter(|s| !s.is_empty()) {
                    Some(sc) => format!("{}.{}", sc, orig_table_name),
                    None => orig_table_name.to_string(),
                };
                alters.push(format!(
                    "EXEC sp_rename '{}', '{}';",
                    src.replace('\'', "''"),
                    new_table_name.replace('\'', "''")
                ));
            }
            _ => {}
        }
    }

    // 2. Drop removed or modified Foreign Keys first
    let new_fk_sigs: std::collections::HashSet<String> =
        draft.foreign_keys.iter().map(fk_signature).collect();
    let orig_fk_sigs: std::collections::HashSet<String> =
        orig.foreign_keys.iter().map(fk_signature).collect();
    for fk in &orig.foreign_keys {
        if !new_fk_sigs.contains(&fk_signature(fk)) && !fk.name.trim().is_empty() {
            match engine {
                DbEngine::Mysql => alters.push(format!(
                    "ALTER TABLE {} DROP FOREIGN KEY {};",
                    fq,
                    quote_ident(engine, fk.name.trim())
                )),
                _ => alters.push(format!(
                    "ALTER TABLE {} DROP CONSTRAINT {};",
                    fq,
                    quote_ident(engine, fk.name.trim())
                )),
            }
        }
    }

    // 3. Drop removed or modified Check Constraints
    let new_chk_sigs: std::collections::HashSet<String> =
        draft.checks.iter().map(chk_signature).collect();
    let orig_chk_sigs: std::collections::HashSet<String> =
        orig.checks.iter().map(chk_signature).collect();
    for chk in &orig.checks {
        if !new_chk_sigs.contains(&chk_signature(chk)) && !chk.name.trim().is_empty() {
            match engine {
                DbEngine::Mysql => alters.push(format!(
                    "ALTER TABLE {} DROP CHECK {};",
                    fq,
                    quote_ident(engine, chk.name.trim())
                )),
                _ => alters.push(format!(
                    "ALTER TABLE {} DROP CONSTRAINT {};",
                    fq,
                    quote_ident(engine, chk.name.trim())
                )),
            }
        }
    }

    // 4. Drop removed or modified non-primary Indexes
    let new_idx_sigs: std::collections::HashSet<String> = draft
        .indexes
        .iter()
        .filter(|i| !i.is_primary)
        .map(idx_signature)
        .collect();
    let orig_idx_sigs: std::collections::HashSet<String> = orig
        .indexes
        .iter()
        .filter(|i| !i.is_primary)
        .map(idx_signature)
        .collect();
    for idx in orig.indexes.iter().filter(|i| !i.is_primary) {
        if !new_idx_sigs.contains(&idx_signature(idx)) && !idx.name.trim().is_empty() {
            match engine {
                DbEngine::Postgres => alters.push(format!(
                    "DROP INDEX IF EXISTS {};",
                    qualified_table(engine, draft.schema.as_deref(), idx.name.trim())
                )),
                DbEngine::Mysql | DbEngine::Mssql => alters.push(format!(
                    "DROP INDEX {} ON {};",
                    quote_ident(engine, idx.name.trim()),
                    fq
                )),
                _ => {}
            }
        }
    }

    // 5. Primary Key diff: drop old PK if PK columns changed
    let orig_pk_cols: Vec<String> = orig
        .columns
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| c.name.clone())
        .collect();
    let new_pk_cols: Vec<String> = draft
        .columns
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| c.name.clone())
        .collect();
    let pk_changed = orig_pk_cols != new_pk_cols;
    if pk_changed && !orig_pk_cols.is_empty() {
        match engine {
            DbEngine::Mysql => alters.push(format!("ALTER TABLE {} DROP PRIMARY KEY;", fq)),
            DbEngine::Postgres => {
                let pk_name = orig
                    .indexes
                    .iter()
                    .find(|i| i.is_primary)
                    .map(|i| i.name.clone())
                    .unwrap_or_else(|| format!("{}_pkey", new_table_name));
                alters.push(format!(
                    "ALTER TABLE {} DROP CONSTRAINT {};",
                    fq,
                    quote_ident(engine, &pk_name)
                ));
            }
            DbEngine::Mssql => {
                let pk_name = orig
                    .indexes
                    .iter()
                    .find(|i| i.is_primary)
                    .map(|i| i.name.clone())
                    .unwrap_or_else(|| format!("PK_{}", new_table_name));
                alters.push(format!(
                    "ALTER TABLE {} DROP CONSTRAINT {};",
                    fq,
                    quote_ident(engine, &pk_name)
                ));
            }
            _ => {}
        }
    }

    // 6. Drop removed columns
    let kept_orig_names: std::collections::HashSet<&str> = draft
        .columns
        .iter()
        .filter_map(|c| c.original_name.as_deref())
        .collect();
    for orig_col in &orig.columns {
        if !kept_orig_names.contains(orig_col.name.as_str()) {
            alters.push(format!(
                "ALTER TABLE {} DROP COLUMN {};",
                fq,
                quote_ident(engine, &orig_col.name)
            ));
        }
    }

    // Detect relative order of kept columns for MySQL FIRST / AFTER positioning
    let orig_kept_order: Vec<&str> = orig
        .columns
        .iter()
        .map(|c| c.name.as_str())
        .filter(|name| kept_orig_names.contains(*name))
        .collect();
    let new_kept_order: Vec<&str> = draft
        .columns
        .iter()
        .filter_map(|c| c.original_name.as_deref())
        .collect();
    let order_changed = orig_kept_order != new_kept_order;

    let orig_col_map: std::collections::HashMap<&str, &ColumnMeta> = orig
        .columns
        .iter()
        .map(|c| (c.name.as_str(), c))
        .collect();

    // 7. Column adds, renames, modifications, comments & MySQL reordering
    for (idx, col) in draft.columns.iter().enumerate() {
        let mysql_pos = if engine == DbEngine::Mysql {
            if idx == 0 {
                " FIRST".to_string()
            } else {
                format!(" AFTER {}", quote_ident(engine, &draft.columns[idx - 1].name))
            }
        } else {
            String::new()
        };

        let Some(orig_name) = col.original_name.as_deref() else {
            // Newly added column
            let add_kw = if engine == DbEngine::Mssql {
                "ADD"
            } else {
                "ADD COLUMN"
            };
            let pos_clause = if engine == DbEngine::Mysql && idx < draft.columns.len() - 1 {
                mysql_pos.as_str()
            } else {
                ""
            };
            alters.push(format!(
                "ALTER TABLE {} {} {}{};",
                fq,
                add_kw,
                format_column_definition(engine, col),
                pos_clause
            ));
            if engine == DbEngine::Postgres {
                if let Some(c) = col.comment.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    alters.push(format!(
                        "COMMENT ON COLUMN {}.{} IS '{}';",
                        fq,
                        quote_ident(engine, &col.name),
                        c.replace('\'', "''")
                    ));
                }
            }
            continue;
        };

        let Some(orig_col) = orig_col_map.get(orig_name).copied() else {
            continue;
        };

        let renamed = orig_name != col.name;
        let type_changed = orig_col_type_key(orig_col) != draft_col_type_key(col);
        let nullable_changed = orig_col.nullable != col.nullable;
        let default_changed = norm_opt(orig_col.default_value.as_deref())
            != norm_opt(col.default_value.as_deref());
        let auto_inc_changed = orig_col.is_auto_increment != col.is_auto_increment;
        let comment_changed =
            norm_opt(orig_col.comment.as_deref()) != norm_opt(col.comment.as_deref());
        let mysql_extras_set = engine == DbEngine::Mysql
            && (col.unsigned
                || col.charset.as_deref().map(str::trim).is_some_and(|s| !s.is_empty())
                || col.collation.as_deref().map(str::trim).is_some_and(|s| !s.is_empty()));
        let moved_in_mysql = engine == DbEngine::Mysql
            && order_changed
            && orig_kept_order
                .iter()
                .position(|&n| n == orig_name)
                != new_kept_order.iter().position(|&n| n == orig_name);

        let any_attr_changed = type_changed
            || nullable_changed
            || default_changed
            || auto_inc_changed
            || comment_changed
            || mysql_extras_set;

        match engine {
            DbEngine::Mysql => {
                if renamed && (any_attr_changed || moved_in_mysql) {
                    let pos = if moved_in_mysql {
                        mysql_pos.as_str()
                    } else {
                        ""
                    };
                    alters.push(format!(
                        "ALTER TABLE {} CHANGE COLUMN {} {}{};",
                        fq,
                        quote_ident(engine, orig_name),
                        format_column_definition(engine, col),
                        pos
                    ));
                } else if renamed {
                    alters.push(format!(
                        "ALTER TABLE {} RENAME COLUMN {} TO {};",
                        fq,
                        quote_ident(engine, orig_name),
                        quote_ident(engine, &col.name)
                    ));
                } else if any_attr_changed || moved_in_mysql {
                    let pos = if moved_in_mysql {
                        mysql_pos.as_str()
                    } else {
                        ""
                    };
                    alters.push(format!(
                        "ALTER TABLE {} MODIFY COLUMN {}{};",
                        fq,
                        format_column_definition(engine, col),
                        pos
                    ));
                }
            }
            DbEngine::Postgres => {
                if renamed {
                    alters.push(format!(
                        "ALTER TABLE {} RENAME COLUMN {} TO {};",
                        fq,
                        quote_ident(engine, orig_name),
                        quote_ident(engine, &col.name)
                    ));
                }
                let qcol = quote_ident(engine, &col.name);
                if type_changed {
                    alters.push(format!(
                        "ALTER TABLE {} ALTER COLUMN {} TYPE {};",
                        fq,
                        qcol,
                        format_column_type_spec(engine, col)
                    ));
                }
                if nullable_changed {
                    let action = if col.nullable {
                        "DROP NOT NULL"
                    } else {
                        "SET NOT NULL"
                    };
                    alters.push(format!(
                        "ALTER TABLE {} ALTER COLUMN {} {};",
                        fq, qcol, action
                    ));
                }
                if default_changed {
                    let d = norm_opt(col.default_value.as_deref());
                    if d.is_empty() {
                        alters.push(format!(
                            "ALTER TABLE {} ALTER COLUMN {} DROP DEFAULT;",
                            fq, qcol
                        ));
                    } else {
                        alters.push(format!(
                            "ALTER TABLE {} ALTER COLUMN {} SET DEFAULT {};",
                            fq, qcol, d
                        ));
                    }
                }
                if auto_inc_changed {
                    if col.is_auto_increment {
                        alters.push(format!(
                            "ALTER TABLE {} ALTER COLUMN {} ADD GENERATED BY DEFAULT AS IDENTITY;",
                            fq, qcol
                        ));
                    } else {
                        alters.push(format!(
                            "ALTER TABLE {} ALTER COLUMN {} DROP IDENTITY IF EXISTS;",
                            fq, qcol
                        ));
                    }
                }
                if comment_changed {
                    let c = norm_opt(col.comment.as_deref());
                    if c.is_empty() {
                        alters.push(format!("COMMENT ON COLUMN {}.{} IS NULL;", fq, qcol));
                    } else {
                        alters.push(format!(
                            "COMMENT ON COLUMN {}.{} IS '{}';",
                            fq,
                            qcol,
                            c.replace('\'', "''")
                        ));
                    }
                }
            }
            DbEngine::Mssql => {
                if renamed {
                    let full_orig = match draft.schema.as_deref().filter(|s| !s.is_empty()) {
                        Some(s) => format!("{}.{}.{}", s, new_table_name, orig_name),
                        None => format!("{}.{}", new_table_name, orig_name),
                    };
                    alters.push(format!(
                        "EXEC sp_rename '{}', '{}', 'COLUMN';",
                        full_orig.replace('\'', "''"),
                        col.name.replace('\'', "''")
                    ));
                }
                let qcol = quote_ident(engine, &col.name);
                if type_changed || nullable_changed {
                    alters.push(format!(
                        "ALTER TABLE {} ALTER COLUMN {} {} {};",
                        fq,
                        qcol,
                        format_column_type_spec(engine, col),
                        if col.nullable { "NULL" } else { "NOT NULL" }
                    ));
                }
                if default_changed {
                    let d = norm_opt(col.default_value.as_deref());
                    if !d.is_empty() {
                        alters.push(format!(
                            "ALTER TABLE {} ADD DEFAULT {} FOR {};",
                            fq, d, qcol
                        ));
                    }
                }
            }
            _ => {}
        }
    }

    // 8. Add new Primary Key if changed
    if pk_changed && !new_pk_cols.is_empty() {
        let pk_list = new_pk_cols
            .iter()
            .map(|c| quote_ident(engine, c))
            .collect::<Vec<_>>()
            .join(", ");
        alters.push(format!("ALTER TABLE {} ADD PRIMARY KEY ({});", fq, pk_list));
    }

    // 9. Add new or modified Foreign Keys
    for fk in &draft.foreign_keys {
        if !orig_fk_sigs.contains(&fk_signature(fk)) {
            if let Some(clause) = format_fk_clause(engine, fk) {
                alters.push(format!("ALTER TABLE {} ADD {};", fq, clause));
            }
        }
    }

    // 10. Add new or modified Check Constraints
    for chk in &draft.checks {
        if !orig_chk_sigs.contains(&chk_signature(chk)) {
            let norm_expr = normalize_check_expression(&chk.expression);
            if norm_expr.is_empty() {
                continue;
            }
            let prefix = if chk.name.trim().is_empty() {
                String::new()
            } else {
                format!("CONSTRAINT {} ", quote_ident(engine, chk.name.trim()))
            };
            alters.push(format!(
                "ALTER TABLE {} ADD {}CHECK ({});",
                fq, prefix, norm_expr
            ));
        }
    }

    // 11. Add new or modified non-primary Indexes ONLY
    for idx in draft.indexes.iter().filter(|i| !i.is_primary) {
        if !orig_idx_sigs.contains(&idx_signature(idx)) {
            if let Some(s) = format_create_index(engine, &fq, idx) {
                alters.push(s);
            }
        }
    }

    if alters.is_empty() {
        "-- No changes detected".to_string()
    } else {
        alters.join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drivers::postgres::parse_pg_function_arguments;

    #[test]
    fn detects_compound_routine_ddl() {
        assert!(is_compound_ddl(
            "CREATE PROCEDURE `p_add_column`(IN t VARCHAR(64))\nBEGIN\n  DECLARE x INT;\n  SET x = 1;\nEND"
        ));
        assert!(is_compound_ddl(
            "CREATE DEFINER=`root`@`%` FUNCTION `decode_id`(s VARCHAR(64)) RETURNS BIGINT\nBEGIN\n  RETURN 1;\nEND"
        ));
        assert!(is_compound_ddl(
            "CREATE TRIGGER trg_audit AFTER INSERT ON users FOR EACH ROW BEGIN INSERT INTO log VALUES (1); END"
        ));
        assert!(is_compound_ddl(
            "CREATE EVENT evt_clean ON SCHEDULE EVERY 1 DAY DO BEGIN DELETE FROM tmp; END"
        ));
        assert!(is_compound_ddl(
            "-- comment\nCREATE OR REPLACE PROC dbo.my_proc AS BEGIN SELECT 1; SELECT 2; END"
        ));
        assert!(!is_compound_ddl(
            "CREATE TABLE `users` (`id` INT, `procedure` VARCHAR(50)); CREATE INDEX idx ON users(id);"
        ));
        assert!(!is_compound_ddl(
            "CREATE VIEW v_test AS SELECT function_name FROM procs;"
        ));
    }

    #[test]
    fn splits_pg_tagged_dollar_quotes_and_dialect_identifiers() {
        let pg_sql = "CREATE OR REPLACE FUNCTION f() RETURNS void AS $body$\nBEGIN\n  PERFORM 1; PERFORM 2;\nEND;\n$body$ LANGUAGE plpgsql;\nSELECT f();";
        let stmts = split_sql_statements(pg_sql);
        assert_eq!(stmts.len(), 2);
        assert!(stmts[0].contains("$body$"));
        assert_eq!(stmts[1], "SELECT f()");

        let mysql_sql = "SELECT 'it\\'s;fine', `col;name` FROM t # comment ; ignored\n; SELECT 2;";
        let m_stmts = split_sql_statements(mysql_sql);
        assert_eq!(m_stmts.len(), 2);

        let mssql_sql = "SELECT [a;b] FROM [dbo].[t;1]; SELECT 2;";
        let ms_stmts = split_sql_statements(mssql_sql);
        assert_eq!(ms_stmts.len(), 2);
        assert!(ms_stmts[0].contains("[a;b]"));
    }

    #[test]
    fn splits_mysql_delimiter_and_mssql_go_batches() {
        let mysql_script = "DELIMITER //\nCREATE PROCEDURE p1()\nBEGIN\n  SELECT 1;\n  SELECT 2;\nEND //\nDELIMITER ;\nCALL p1();";
        let stmts = split_mysql_statements(mysql_script);
        assert_eq!(stmts.len(), 2);
        assert!(stmts[0].contains("CREATE PROCEDURE p1()"));
        assert_eq!(stmts[1], "CALL p1()");

        let mssql_script = "CREATE OR ALTER PROCEDURE dbo.p1 AS\nBEGIN\n  SELECT 1;\n  SELECT 2;\nEND\nGO\nEXEC dbo.p1;";
        let batches = split_mssql_batches(mssql_script);
        assert_eq!(batches.len(), 2);
        assert!(batches[0].contains("SELECT 2;"));
        assert_eq!(batches[1], "EXEC dbo.p1");
    }

    #[test]
    fn parses_pg_function_arguments() {
        let args = parse_pg_function_arguments(
            "p_id integer, INOUT p_name character varying DEFAULT 'a, b'::text, OUT total numeric(10, 2)",
        );
        assert_eq!(args.len(), 3);
        assert_eq!(args[0].name, "p_id");
        assert_eq!(args[0].mode, "IN");
        assert_eq!(args[0].data_type, "integer");
        assert_eq!(args[1].name, "p_name");
        assert_eq!(args[1].mode, "INOUT");
        assert_eq!(args[1].data_type, "character varying");
        assert_eq!(args[1].default_value.as_deref(), Some("'a, b'::text"));
        assert_eq!(args[2].name, "total");
        assert_eq!(args[2].mode, "OUT");
        assert_eq!(args[2].data_type, "numeric(10, 2)");
    }

    #[test]
    fn normalizes_pg_check_expression_without_double_wrapping() {
        assert_eq!(normalize_check_expression("CHECK ((price >= 0))"), "price >= 0");
        assert_eq!(normalize_check_expression("check(status in ('a','b'))"), "status in ('a','b')");
        assert_eq!(normalize_check_expression("(a > 0) AND (b > 0)"), "(a > 0) AND (b > 0)");
    }

    #[test]
    fn diff_table_design_ddl_detects_no_changes_and_full_alters() {
        let orig = TableMetadata {
            schema: Some("public".into()),
            name: "products".into(),
            columns: vec![
                ColumnMeta {
                    name: "id".into(),
                    data_type: "bigint".into(),
                    udt_name: Some("int8".into()),
                    max_length: None,
                    numeric_precision: None,
                    numeric_scale: None,
                    nullable: false,
                    default_value: None,
                    is_primary_key: true,
                    is_auto_increment: true,
                    comment: None,
                },
                ColumnMeta {
                    name: "title".into(),
                    data_type: "character varying".into(),
                    udt_name: Some("varchar".into()),
                    max_length: Some(100),
                    numeric_precision: None,
                    numeric_scale: None,
                    nullable: true,
                    default_value: None,
                    is_primary_key: false,
                    is_auto_increment: false,
                    comment: None,
                },
                ColumnMeta {
                    name: "legacy_code".into(),
                    data_type: "text".into(),
                    udt_name: Some("text".into()),
                    max_length: None,
                    numeric_precision: None,
                    numeric_scale: None,
                    nullable: true,
                    default_value: None,
                    is_primary_key: false,
                    is_auto_increment: false,
                    comment: None,
                },
            ],
            indexes: vec![
                IndexMeta {
                    name: "products_pkey".into(),
                    columns: vec!["id".into()],
                    is_unique: true,
                    is_primary: true,
                    method: "btree".into(),
                    definition: None,
                },
                IndexMeta {
                    name: "idx_products_title".into(),
                    columns: vec!["title".into()],
                    is_unique: false,
                    is_primary: false,
                    method: "btree".into(),
                    definition: None,
                },
            ],
            foreign_keys: vec![],
            checks: vec![CheckConstraintMeta {
                name: "chk_title".into(),
                expression: "CHECK ((length(title) > 0))".into(),
            }],
            row_estimate: None,
            ddl: None,
        };

        // 1. Clean draft -> "-- No changes detected" (and no duplicate CREATE INDEX)
        let clean_draft = TableDesignDraft {
            is_new_table: false,
            schema: Some("public".into()),
            table_name: "products".into(),
            columns: vec![
                TableDesignColumn {
                    name: "id".into(),
                    original_name: Some("id".into()),
                    data_type: "int8".into(),
                    nullable: false,
                    is_primary_key: true,
                    is_auto_increment: true,
                    ..Default::default()
                },
                TableDesignColumn {
                    name: "title".into(),
                    original_name: Some("title".into()),
                    data_type: "varchar".into(),
                    length: Some("100".into()),
                    nullable: true,
                    ..Default::default()
                },
                TableDesignColumn {
                    name: "legacy_code".into(),
                    original_name: Some("legacy_code".into()),
                    data_type: "text".into(),
                    nullable: true,
                    ..Default::default()
                },
            ],
            indexes: orig.indexes.clone(),
            foreign_keys: vec![],
            checks: vec![CheckConstraintMeta {
                name: "chk_title".into(),
                expression: "length(title) > 0".into(),
            }],
            original_meta: Some(orig.clone()),
        };
        assert_eq!(
            generate_table_design_ddl(DbEngine::Postgres, &clean_draft),
            "-- No changes detected"
        );

        // 2. Modified PG draft: drop legacy_code, widen title + NOT NULL + comment, add price + new index
        let mut mod_draft = clean_draft.clone();
        mod_draft.columns.remove(2); // drop legacy_code
        mod_draft.columns[1].length = Some("255".into());
        mod_draft.columns[1].nullable = false;
        mod_draft.columns[1].comment = Some("Product title".into());
        mod_draft.columns.push(TableDesignColumn {
            name: "price".into(),
            original_name: None,
            data_type: "numeric".into(),
            length: Some("10,2".into()),
            nullable: false,
            default_value: Some("0".into()),
            ..Default::default()
        });
        mod_draft.indexes.push(IndexMeta {
            name: "idx_products_price".into(),
            columns: vec!["price".into()],
            is_unique: false,
            is_primary: false,
            method: "btree".into(),
            definition: None,
        });

        let pg_ddl = generate_table_design_ddl(DbEngine::Postgres, &mod_draft);
        assert!(pg_ddl.contains("DROP COLUMN \"legacy_code\""));
        assert!(pg_ddl.contains("ALTER COLUMN \"title\" TYPE varchar(255)"));
        assert!(pg_ddl.contains("ALTER COLUMN \"title\" SET NOT NULL"));
        assert!(pg_ddl.contains("COMMENT ON COLUMN \"public\".\"products\".\"title\" IS 'Product title'"));
        assert!(pg_ddl.contains("ADD COLUMN \"price\" numeric(10,2) NOT NULL DEFAULT 0"));
        assert!(pg_ddl.contains("CREATE INDEX \"idx_products_price\""));
        // Unchanged index must NOT be re-emitted
        assert!(!pg_ddl.contains("idx_products_title"));

        // 3. MySQL reorder + UNSIGNED + CHARSET/COLLATION
        let mut mysql_draft = clean_draft.clone();
        mysql_draft.schema = Some("shop".into());
        mysql_draft.columns.swap(1, 2); // move legacy_code before title
        mysql_draft.columns[0].unsigned = true;
        mysql_draft.columns[1].charset = Some("utf8mb4".into());
        mysql_draft.columns[1].collation = Some("utf8mb4_unicode_ci".into());
        let mysql_ddl = generate_table_design_ddl(DbEngine::Mysql, &mysql_draft);
        assert!(mysql_ddl.contains("UNSIGNED"));
        assert!(mysql_ddl.contains("CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"));
        assert!(mysql_ddl.contains("AFTER `id`"));
    }
}

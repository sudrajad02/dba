use crate::drivers::{qualified_table, quote_ident, sql_literal_for_engine, SqlDriver};
use crate::error::Result;
use crate::models::*;
use chrono::Utc;
use std::fs::File;
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

pub type ProgressCallback = Arc<dyn Fn(DataJobProgress) + Send + Sync>;
pub type LogCallback = Arc<dyn Fn(DataJobLogEvent) + Send + Sync>;

fn compute_eta_ms(elapsed_ms: u64, done: u64, total: u64) -> Option<u64> {
    if done == 0 || total == 0 || done >= total || elapsed_ms < 250 {
        return None;
    }
    let remaining = total.saturating_sub(done) as f64;
    let rate = done as f64 / elapsed_ms as f64;
    if rate <= 0.0 {
        return None;
    }
    Some((remaining / rate).round() as u64)
}

fn make_sql_snippet(sql: &str, max_chars: usize) -> String {
    let collapsed: String = sql
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut chars = collapsed.chars();
    let snippet: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{}…", snippet)
    } else {
        snippet
    }
}

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{} B", bytes)
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else if bytes < 1024 * 1024 * 1024 {
        format!("{:.2} MB", bytes as f64 / (1024.0 * 1024.0))
    } else {
        format!("{:.2} GB", bytes as f64 / (1024.0 * 1024.0 * 1024.0))
    }
}

/// Built-in zero-dependency streaming SQL Dump (DDL + chunked multi-row INSERTs).
pub async fn run_sql_dump(
    driver: Arc<dyn SqlDriver>,
    engine: DbEngine,
    req: &SqlDumpRequest,
    job_id: String,
    cancel: Arc<AtomicBool>,
    on_progress: Option<ProgressCallback>,
) -> Result<DataJobResult> {
    let start = Instant::now();
    let chunk_size = req.chunk_size.unwrap_or(250).clamp(1, 2000);
    let total_tables = req.tables.len() as u64;

    let emit_progress = |phase: &str,
                         percent: f64,
                         current_item: String,
                         completed_items: u64,
                         rows: u64,
                         failed: u64| {
        if let Some(ref cb) = on_progress {
            let elapsed_ms = start.elapsed().as_millis() as u64;
            cb(DataJobProgress {
                job_id: job_id.clone(),
                percent: percent.clamp(0.0, 100.0),
                current_item,
                completed_items,
                total_items: total_tables,
                rows_processed: rows,
                elapsed_ms,
                phase: phase.to_string(),
                bytes_processed: 0,
                total_bytes: 0,
                failed_items: failed,
                eta_ms: compute_eta_ms(elapsed_ms, completed_items, total_tables),
            });
        }
    };

    if let Some(parent) = Path::new(&req.output_path).parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(&req.output_path)?;
    let mut w = BufWriter::new(file);

    writeln!(w, "-- ============================================================")?;
    writeln!(w, "-- DBa SQL Dump ({:?})", engine)?;
    writeln!(w, "-- Generated at: {}", Utc::now().to_rfc3339())?;
    if let Some(ref db) = req.database {
        writeln!(w, "-- Database: {}", db)?;
    }
    writeln!(w, "-- ============================================================\n")?;

    if engine == DbEngine::Mysql {
        writeln!(w, "SET FOREIGN_KEY_CHECKS = 0;\n")?;
    }

    let mut rows_processed = 0u64;
    let mut cancelled = false;
    let mut errors = Vec::new();

    for (idx, table) in req.tables.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            cancelled = true;
            break;
        }

        let base_pct = if total_tables > 0 {
            (idx as f64 / total_tables as f64) * 100.0
        } else {
            0.0
        };
        let table_slice = if total_tables > 0 {
            100.0 / total_tables as f64
        } else {
            100.0
        };
        emit_progress(
            "running",
            base_pct,
            table.clone(),
            idx as u64,
            rows_processed,
            errors.len() as u64,
        );

        let fq = qualified_table(engine, req.schema.as_deref(), table);
        writeln!(w, "-- ------------------------------------------------------------")?;
        writeln!(w, "-- Table: {}", fq)?;
        writeln!(w, "-- ------------------------------------------------------------")?;

        if req.drop_existing {
            writeln!(w, "DROP TABLE IF EXISTS {};", fq)?;
        }

        if req.include_structure {
            match driver
                .get_table_metadata(req.database.as_deref(), req.schema.as_deref(), table)
                .await
            {
                Ok(meta) => {
                    if let Some(ddl) = meta.ddl {
                        let trimmed_ddl = ddl.trim();
                        if !trimmed_ddl.is_empty() {
                            if trimmed_ddl.ends_with(';') {
                                writeln!(w, "{}\n", trimmed_ddl)?;
                            } else {
                                writeln!(w, "{};\n", trimmed_ddl)?;
                            }
                        }
                    }
                }
                Err(err) => {
                    errors.push(format!("DDL for {}: {}", table, err));
                }
            }
        }

        if req.include_data {
            let mut page = 1u64;
            let page_size = 1000u64;
            let mut table_rows_done = 0u64;
            loop {
                if cancel.load(Ordering::SeqCst) {
                    cancelled = true;
                    break;
                }
                let rs = driver
                    .fetch_table_data(&TableDataRequest {
                        connection_id: req.connection_id.clone(),
                        database: req.database.clone(),
                        schema: req.schema.clone(),
                        table: table.clone(),
                        page,
                        page_size,
                        filters: Vec::new(),
                        sorts: Vec::new(),
                    })
                    .await?;

                if rs.rows.is_empty() {
                    break;
                }

                let col_list = rs
                    .columns
                    .iter()
                    .map(|c| quote_ident(engine, &c.name))
                    .collect::<Vec<_>>()
                    .join(", ");

                for batch in rs.rows.chunks(chunk_size) {
                    let tuples: Vec<String> = batch
                        .iter()
                        .map(|r| {
                            let vals = r
                                .iter()
                                .map(|v| sql_literal_for_engine(engine, v))
                                .collect::<Vec<_>>()
                                .join(", ");
                            format!("({})", vals)
                        })
                        .collect();
                    writeln!(
                        w,
                        "INSERT INTO {} ({}) VALUES\n  {};",
                        fq,
                        col_list,
                        tuples.join(",\n  ")
                    )?;
                    rows_processed += batch.len() as u64;
                    table_rows_done += batch.len() as u64;
                }

                let sub_frac = if let Some(total_r) = rs.total_count {
                    if total_r > 0 {
                        (table_rows_done as f64 / total_r as f64).min(0.99)
                    } else {
                        0.5
                    }
                } else {
                    0.5
                };
                emit_progress(
                    "running",
                    base_pct + table_slice * sub_frac,
                    table.clone(),
                    idx as u64,
                    rows_processed,
                    errors.len() as u64,
                );

                if (rs.rows.len() as u64) < page_size {
                    break;
                }
                page += 1;
            }
            writeln!(w)?;
        }

        emit_progress(
            "running",
            ((idx + 1) as f64 / total_tables.max(1) as f64) * 100.0,
            table.clone(),
            (idx + 1) as u64,
            rows_processed,
            errors.len() as u64,
        );
    }

    if engine == DbEngine::Mysql {
        writeln!(w, "SET FOREIGN_KEY_CHECKS = 1;")?;
    }

    w.flush()?;

    emit_progress(
        if cancelled {
            "cancelled"
        } else if errors.is_empty() {
            "completed"
        } else {
            "failed"
        },
        if cancelled { 0.0 } else { 100.0 },
        if cancelled {
            "Cancelled".into()
        } else {
            "Completed".into()
        },
        total_tables,
        rows_processed,
        errors.len() as u64,
    );

    Ok(DataJobResult {
        job_id,
        ok: !cancelled && errors.is_empty(),
        cancelled,
        rows_processed,
        rows_failed: errors.len() as u64,
        duration_ms: start.elapsed().as_millis() as u64,
        output_path: Some(req.output_path.clone()),
        summary: if cancelled {
            format!("SQL dump cancelled after {} row(s)", rows_processed)
        } else {
            format!(
                "Dumped {} table(s) ({} rows) to {}",
                req.tables.len(),
                rows_processed,
                req.output_path
            )
        },
        errors,
    })
}

/// A parsed SQL statement (or directive warning) produced by `SqlStreamParser`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParsedSqlUnit {
    /// Executable SQL statement with its 1-based starting line number in the `.sql` file.
    Statement {
        sql: String,
        start_line: u64,
        repeat: u32,
    },
    /// Detected PostgreSQL `COPY ... FROM stdin` block (skipped up to `\.`) that requires `psql`.
    UnsupportedCopyFromStdin {
        start_line: u64,
        sql_snippet: String,
    },
}

/// Dialect-aware streaming SQL statement splitter with 1-based line tracking.
/// Supports:
/// - UTF-8 BOM stripping
/// - MySQL: backslash escapes (`\'`, `\"`, `\\`), `#` comments, `/*!40101 ... */`, backtick identifiers, `DELIMITER <token>`
/// - PostgreSQL: `$tag$ ... $tag$` / `$$ ... $$` dollar-quoting, nested `/* ... /* ... */ ... */` comments, `COPY ... FROM stdin` detection
/// - MSSQL: `GO` / `GO <count>` batch separators, `[bracketed]` identifiers
pub struct SqlStreamParser {
    engine: DbEngine,
    current: String,
    stmt_start_line: Option<u64>,
    line_num: u64,
    in_single: bool,
    in_double: bool,
    in_backtick: bool,
    in_bracket: bool,
    dollar_tag: Option<String>,
    block_comment_depth: usize,
    in_mysql_conditional: bool,
    in_pg_copy_stdin: bool,
    delimiter: String,
}

impl SqlStreamParser {
    pub fn new(engine: DbEngine) -> Self {
        Self {
            engine,
            current: String::new(),
            stmt_start_line: None,
            line_num: 0,
            in_single: false,
            in_double: false,
            in_backtick: false,
            in_bracket: false,
            dollar_tag: None,
            block_comment_depth: 0,
            in_mysql_conditional: false,
            in_pg_copy_stdin: false,
            delimiter: ";".to_string(),
        }
    }

    fn is_top_level(&self) -> bool {
        !self.in_single
            && !self.in_double
            && !self.in_backtick
            && !self.in_bracket
            && self.dollar_tag.is_none()
            && self.block_comment_depth == 0
            && !self.in_mysql_conditional
    }

    fn record_start_line(&mut self) {
        if self.stmt_start_line.is_none() {
            self.stmt_start_line = Some(self.line_num);
        }
    }

    fn flush_current(&mut self, repeat: u32, out: &mut Vec<ParsedSqlUnit>) {
        let stmt = self.current.trim().to_string();
        let start_line = self.stmt_start_line.take().unwrap_or(self.line_num.max(1));
        self.current.clear();

        if stmt.is_empty() || is_only_comments(&stmt, self.engine) {
            return;
        }

        if self.engine == DbEngine::Postgres && is_pg_copy_from_stdin(&stmt) {
            self.in_pg_copy_stdin = true;
            out.push(ParsedSqlUnit::UnsupportedCopyFromStdin {
                start_line,
                sql_snippet: make_sql_snippet(&stmt, 180),
            });
            return;
        }

        out.push(ParsedSqlUnit::Statement {
            sql: stmt,
            start_line,
            repeat: repeat.clamp(1, 1000),
        });
    }

    /// Feed a single line (including trailing `\n` / `\r\n`) into the parser.
    /// Returns any completed statements/units ready for execution.
    pub fn push_line(&mut self, raw_line: &str) -> Vec<ParsedSqlUnit> {
        self.line_num += 1;
        let line = if self.line_num == 1 {
            raw_line.strip_prefix('\u{FEFF}').unwrap_or(raw_line)
        } else {
            raw_line
        };

        let mut out = Vec::new();

        // If skipping a PostgreSQL COPY ... FROM stdin data block, consume until `\.`
        if self.in_pg_copy_stdin {
            if line.trim() == "\\." {
                self.in_pg_copy_stdin = false;
            }
            return out;
        }

        // Top-level line directives
        if self.is_top_level() {
            let trimmed = line.trim();

            // MySQL `DELIMITER <token>` directive
            if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("DELIMITER ") {
                let next_delim = trimmed[10..].trim();
                if !next_delim.is_empty() {
                    self.delimiter = next_delim.to_string();
                    return out;
                }
            }

            // MSSQL `GO` or `GO <count>` batch separator on its own line
            if self.engine == DbEngine::Mssql {
                if let Some(repeat) = parse_mssql_go_line(trimmed) {
                    self.flush_current(repeat, &mut out);
                    return out;
                }
            }

            // Custom MySQL delimiter (when != ";")
            if self.delimiter != ";" {
                if let Some(before) = trimmed.strip_suffix(&self.delimiter) {
                    if !before.trim().is_empty() {
                        self.record_start_line();
                        self.current.push_str(before);
                        self.current.push('\n');
                    }
                    self.flush_current(1, &mut out);
                    return out;
                } else {
                    if !trimmed.is_empty()
                        && !trimmed.starts_with("--")
                        && !(self.engine == DbEngine::Mysql && trimmed.starts_with('#'))
                    {
                        self.record_start_line();
                    }
                    self.current.push_str(line);
                    return out;
                }
            }
        }

        let chars: Vec<char> = line.chars().collect();
        let len = chars.len();
        let mut i = 0;
        let mut in_line_comment = false;

        while i < len {
            let ch = chars[i];
            let next = if i + 1 < len { Some(chars[i + 1]) } else { None };

            if in_line_comment {
                self.current.push(ch);
                i += 1;
                continue;
            }

            // Inside MySQL conditional comment `/*!40101 ... */`
            if self.in_mysql_conditional {
                if ch == '*' && next == Some('/') {
                    self.current.push('*');
                    self.current.push('/');
                    self.in_mysql_conditional = false;
                    i += 2;
                    continue;
                }
                self.current.push(ch);
                i += 1;
                continue;
            }

            // Inside block comment `/* ... */` (nested for PostgreSQL)
            if self.block_comment_depth > 0 {
                if self.engine == DbEngine::Postgres && ch == '/' && next == Some('*') {
                    self.block_comment_depth += 1;
                    self.current.push('/');
                    self.current.push('*');
                    i += 2;
                    continue;
                }
                if ch == '*' && next == Some('/') {
                    self.block_comment_depth -= 1;
                    self.current.push('*');
                    self.current.push('/');
                    i += 2;
                    continue;
                }
                self.current.push(ch);
                i += 1;
                continue;
            }

            // Inside single-quoted string
            if self.in_single {
                if self.engine == DbEngine::Mysql && ch == '\\' {
                    self.current.push(ch);
                    if let Some(escaped) = next {
                        self.current.push(escaped);
                        i += 2;
                        continue;
                    }
                    i += 1;
                    continue;
                }
                self.current.push(ch);
                if ch == '\'' {
                    if next == Some('\'') {
                        self.current.push('\'');
                        i += 2;
                        continue;
                    }
                    self.in_single = false;
                }
                i += 1;
                continue;
            }

            // Inside double-quoted string / identifier
            if self.in_double {
                if self.engine == DbEngine::Mysql && ch == '\\' {
                    self.current.push(ch);
                    if let Some(escaped) = next {
                        self.current.push(escaped);
                        i += 2;
                        continue;
                    }
                    i += 1;
                    continue;
                }
                self.current.push(ch);
                if ch == '"' {
                    if next == Some('"') {
                        self.current.push('"');
                        i += 2;
                        continue;
                    }
                    self.in_double = false;
                }
                i += 1;
                continue;
            }

            // Inside MySQL backtick identifier
            if self.in_backtick {
                self.current.push(ch);
                if ch == '`' {
                    if next == Some('`') {
                        self.current.push('`');
                        i += 2;
                        continue;
                    }
                    self.in_backtick = false;
                }
                i += 1;
                continue;
            }

            // Inside MSSQL bracketed identifier `[...]`
            if self.in_bracket {
                self.current.push(ch);
                if ch == ']' {
                    if next == Some(']') {
                        self.current.push(']');
                        i += 2;
                        continue;
                    }
                    self.in_bracket = false;
                }
                i += 1;
                continue;
            }

            // Inside PostgreSQL dollar-quoted string (`$$ ... $$` or `$tag$ ... $tag$`)
            if let Some(ref tag) = self.dollar_tag {
                if ch == '$' && matches_slice_str(&chars[i..], tag) {
                    let tag_len = tag.chars().count();
                    for c in &chars[i..i + tag_len] {
                        self.current.push(*c);
                    }
                    self.dollar_tag = None;
                    i += tag_len;
                    continue;
                }
                self.current.push(ch);
                i += 1;
                continue;
            }

            // Top-level comment starts
            if ch == '-' && next == Some('-') {
                in_line_comment = true;
                self.current.push('-');
                self.current.push('-');
                i += 2;
                continue;
            }
            if self.engine == DbEngine::Mysql && ch == '#' {
                in_line_comment = true;
                self.current.push('#');
                i += 1;
                continue;
            }
            if ch == '/' && next == Some('*') {
                if self.engine == DbEngine::Mysql && i + 2 < len && chars[i + 2] == '!' {
                    // MySQL conditional comment `/*!40101 ... */` is executable SQL
                    self.record_start_line();
                    self.in_mysql_conditional = true;
                    self.current.push('/');
                    self.current.push('*');
                    self.current.push('!');
                    i += 3;
                    continue;
                }
                self.block_comment_depth = 1;
                self.current.push('/');
                self.current.push('*');
                i += 2;
                continue;
            }

            // Top-level quote / identifier starts
            if ch == '\'' {
                self.record_start_line();
                self.in_single = true;
                self.current.push(ch);
                i += 1;
                continue;
            }
            if ch == '"' {
                self.record_start_line();
                self.in_double = true;
                self.current.push(ch);
                i += 1;
                continue;
            }
            if self.engine == DbEngine::Mysql && ch == '`' {
                self.record_start_line();
                self.in_backtick = true;
                self.current.push(ch);
                i += 1;
                continue;
            }
            if self.engine == DbEngine::Mssql && ch == '[' {
                self.record_start_line();
                self.in_bracket = true;
                self.current.push(ch);
                i += 1;
                continue;
            }
            if self.engine == DbEngine::Postgres && ch == '$' {
                if let Some(tag) = parse_dollar_tag(&chars[i..]) {
                    self.record_start_line();
                    let tag_len = tag.chars().count();
                    self.current.push_str(&tag);
                    self.dollar_tag = Some(tag);
                    i += tag_len;
                    continue;
                }
            }

            // Statement terminator `;` (when delimiter == ";")
            if ch == ';' && self.delimiter == ";" {
                self.flush_current(1, &mut out);
                i += 1;
                continue;
            }

            if !ch.is_whitespace() {
                self.record_start_line();
            }
            self.current.push(ch);
            i += 1;
        }

        out
    }

    /// Flush any trailing statement at EOF.
    pub fn finish(&mut self) -> Vec<ParsedSqlUnit> {
        let mut out = Vec::new();
        self.flush_current(1, &mut out);
        out
    }
}

fn parse_dollar_tag(slice: &[char]) -> Option<String> {
    if slice.first() != Some(&'$') {
        return None;
    }
    if slice.get(1) == Some(&'$') {
        return Some("$$".to_string());
    }
    // Named tag: `$[A-Za-z_][A-Za-z0-9_]*$`
    let first = *slice.get(1)?;
    if !(first.is_ascii_alphabetic() || first == '_') {
        return None;
    }
    let mut tag = String::from('$');
    tag.push(first);
    for &c in &slice[2..] {
        if c == '$' {
            tag.push('$');
            return Some(tag);
        }
        if c.is_ascii_alphanumeric() || c == '_' {
            tag.push(c);
        } else {
            return None;
        }
    }
    None
}

fn matches_slice_str(slice: &[char], s: &str) -> bool {
    let mut iter = s.chars();
    for &c in slice {
        match iter.next() {
            Some(expected) if expected == c => continue,
            Some(_) => return false,
            None => return true,
        }
    }
    iter.next().is_none()
}

fn parse_mssql_go_line(trimmed: &str) -> Option<u32> {
    if trimmed.is_empty() {
        return None;
    }
    let mut parts = trimmed.split_whitespace();
    let first = parts.next()?;
    if !first.eq_ignore_ascii_case("GO") {
        return None;
    }
    match parts.next() {
        None => Some(1),
        Some(count_str) => {
            if parts.next().is_some() {
                return None;
            }
            count_str.parse::<u32>().ok().filter(|&n| n > 0)
        }
    }
}

fn is_pg_copy_from_stdin(stmt: &str) -> bool {
    // Strip leading comments before checking COPY ... FROM stdin
    let stripped = strip_leading_comments_for_check(stmt);
    let upper = stripped.to_ascii_uppercase();
    if !upper.starts_with("COPY ") && !upper.starts_with("COPY\t") && !upper.starts_with("COPY\n") {
        return false;
    }
    upper.contains("FROM STDIN")
}

fn strip_leading_comments_for_check(s: &str) -> &str {
    let mut rest = s.trim_start();
    loop {
        if let Some(after_dash) = rest.strip_prefix("--") {
            if let Some(nl) = after_dash.find('\n') {
                rest = after_dash[nl + 1..].trim_start();
                continue;
            } else {
                return "";
            }
        }
        if let Some(after_block) = rest.strip_prefix("/*") {
            if let Some(end) = after_block.find("*/") {
                rest = after_block[end + 2..].trim_start();
                continue;
            } else {
                return "";
            }
        }
        break;
    }
    rest
}

/// Returns true if `stmt` contains only whitespace and non-executable comments.
/// Preserves MySQL conditional comments `/*!40101 ... */` as executable SQL.
fn is_only_comments(stmt: &str, engine: DbEngine) -> bool {
    let chars: Vec<char> = stmt.chars().collect();
    let len = chars.len();
    let mut i = 0;
    let mut block_depth = 0usize;

    while i < len {
        let ch = chars[i];
        let next = if i + 1 < len { Some(chars[i + 1]) } else { None };

        if block_depth > 0 {
            if engine == DbEngine::Postgres && ch == '/' && next == Some('*') {
                block_depth += 1;
                i += 2;
                continue;
            }
            if ch == '*' && next == Some('/') {
                block_depth -= 1;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }

        if ch.is_whitespace() {
            i += 1;
            continue;
        }

        if ch == '-' && next == Some('-') {
            i += 2;
            while i < len && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }

        if engine == DbEngine::Mysql && ch == '#' {
            i += 1;
            while i < len && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }

        if ch == '/' && next == Some('*') {
            if engine == DbEngine::Mysql && i + 2 < len && chars[i + 2] == '!' {
                // Executable MySQL conditional comment
                return false;
            }
            block_depth = 1;
            i += 2;
            continue;
        }

        return false;
    }

    true
}

/// Streams a large `.sql` file statement-by-statement on a dedicated pinned session
/// with real-time progress events, live console log events, line-number error tracking,
/// and optional single-transaction rollback.
pub async fn run_execute_sql_file(
    driver: Arc<dyn SqlDriver>,
    engine: DbEngine,
    req: &ExecuteSqlFileRequest,
    job_id: String,
    cancel: Arc<AtomicBool>,
    on_progress: Option<ProgressCallback>,
    on_log: Option<LogCallback>,
) -> Result<DataJobResult> {
    let start = Instant::now();
    let emit_log = |level: &str,
                    line: Option<u64>,
                    statement_index: Option<u64>,
                    message: String,
                    sql_snippet: Option<String>| {
        if let Some(ref cb) = on_log {
            cb(DataJobLogEvent {
                job_id: job_id.clone(),
                timestamp: Utc::now().to_rfc3339(),
                level: level.to_string(),
                line,
                statement_index,
                message,
                sql_snippet,
            });
        }
    };

    let emit_progress = |phase: &str,
                         percent: f64,
                         current_item: String,
                         bytes_done: u64,
                         total_bytes: u64,
                         executed: u64,
                         failed: u64| {
        if let Some(ref cb) = on_progress {
            let elapsed_ms = start.elapsed().as_millis() as u64;
            cb(DataJobProgress {
                job_id: job_id.clone(),
                percent: percent.clamp(0.0, 100.0),
                current_item,
                completed_items: bytes_done,
                total_items: total_bytes,
                rows_processed: executed,
                elapsed_ms,
                phase: phase.to_string(),
                bytes_processed: bytes_done,
                total_bytes,
                failed_items: failed,
                eta_ms: compute_eta_ms(elapsed_ms, bytes_done, total_bytes),
            });
        }
    };

    let file = File::open(&req.file_path)?;
    let total_bytes = file.metadata().map(|m| m.len()).unwrap_or(0);
    let file_name = Path::new(&req.file_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| req.file_path.clone());

    if total_bytes == 0 {
        let msg = format!("SQL file '{}' is empty (0 bytes) — no statements executed.", file_name);
        emit_log("warn", None, None, msg.clone(), None);
        emit_progress("completed", 100.0, "Empty file (0 bytes)".into(), 0, 0, 0, 0);
        return Ok(DataJobResult {
            job_id,
            ok: false,
            cancelled: false,
            rows_processed: 0,
            rows_failed: 0,
            duration_ms: start.elapsed().as_millis() as u64,
            output_path: None,
            summary: msg,
            errors: vec!["No executable SQL statements found in file (file is 0 bytes)".into()],
        });
    }

    emit_progress(
        "preparing",
        0.0,
        format!("Opening dedicated session for {}...", file_name),
        0,
        total_bytes,
        0,
        0,
    );
    emit_log(
        "info",
        None,
        None,
        format!(
            "Starting SQL file import: {} ({}) [engine: {:?}, policy: {:?}{}]",
            file_name,
            format_bytes(total_bytes),
            engine,
            req.error_policy,
            if req.wrap_in_transaction {
                ", single transaction"
            } else {
                ""
            }
        ),
        None,
    );

    let mut session = match driver
        .open_script_session(req.database.as_deref(), &job_id)
        .await
    {
        Ok(s) => s,
        Err(err) => {
            emit_log(
                "error",
                None,
                None,
                format!("Failed to open dedicated database session: {}", err),
                None,
            );
            emit_progress(
                "failed",
                0.0,
                "Failed to open database session".into(),
                0,
                total_bytes,
                0,
                1,
            );
            return Err(err);
        }
    };

    if req.wrap_in_transaction {
        if let Err(err) = session.begin_transaction().await {
            emit_log(
                "error",
                None,
                None,
                format!("Failed to start transaction (BEGIN): {}", err),
                None,
            );
            emit_progress(
                "failed",
                0.0,
                "Failed to start transaction".into(),
                0,
                total_bytes,
                0,
                1,
            );
            return Err(err);
        }
        emit_log(
            "info",
            None,
            None,
            "Transaction started (BEGIN). All changes will rollback on error or cancel.".into(),
            None,
        );
    }

    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut parser = SqlStreamParser::new(engine);
    let mut bytes_processed = 0u64;
    let mut last_progress_emit = Instant::now();
    let mut last_milestone_log = Instant::now();

    let mut executed = 0u64;
    let mut failed = 0u64;
    let mut stmt_counter = 0u64;
    let mut cancelled = false;
    let mut stopped_on_error = false;
    let mut errors = Vec::new();
    let mut line_buf = String::new();

    emit_progress(
        "running",
        0.0,
        format!("Reading {}...", file_name),
        0,
        total_bytes,
        0,
        0,
    );

    // Helper closure-style loop for executing parsed units
    'read_loop: loop {
        if cancel.load(Ordering::SeqCst) {
            cancelled = true;
            break 'read_loop;
        }

        line_buf.clear();
        let bytes_read = reader.read_line(&mut line_buf)?;
        let eof = bytes_read == 0;
        bytes_processed += bytes_read as u64;

        let units = if eof {
            parser.finish()
        } else {
            parser.push_line(&line_buf)
        };

        for unit in units {
            if cancel.load(Ordering::SeqCst) {
                cancelled = true;
                break 'read_loop;
            }

            match unit {
                ParsedSqlUnit::UnsupportedCopyFromStdin {
                    start_line,
                    sql_snippet,
                } => {
                    stmt_counter += 1;
                    failed += 1;
                    let msg = format!(
                        "Detected PostgreSQL COPY FROM stdin block at line {} — use Native CLI (psql) for pg_dump plain COPY files, or dump with --inserts",
                        start_line
                    );
                    emit_log(
                        "error",
                        Some(start_line),
                        Some(stmt_counter),
                        msg.clone(),
                        Some(sql_snippet),
                    );
                    if errors.len() < 100 {
                        errors.push(format!("[Line {}] {}", start_line, msg));
                    }
                    let pct = ((bytes_processed as f64 / total_bytes as f64) * 100.0).min(99.5);
                    emit_progress(
                        "running",
                        pct,
                        format!("Error at line {}", start_line),
                        bytes_processed,
                        total_bytes,
                        executed,
                        failed,
                    );
                    if req.error_policy == ImportErrorPolicy::StopOnError {
                        stopped_on_error = true;
                        break 'read_loop;
                    }
                }
                ParsedSqlUnit::Statement {
                    sql,
                    start_line,
                    repeat,
                } => {
                    for _ in 0..repeat {
                        if cancel.load(Ordering::SeqCst) {
                            cancelled = true;
                            break 'read_loop;
                        }
                        stmt_counter += 1;

                        // Emit progress before executing if enough time passed (shows which statement is running)
                        if last_progress_emit.elapsed().as_millis() >= 100 {
                            last_progress_emit = Instant::now();
                            let pct =
                                ((bytes_processed as f64 / total_bytes as f64) * 100.0).min(99.5);
                            emit_progress(
                                "running",
                                pct,
                                format!("Executing statement #{} (Line {})...", stmt_counter, start_line),
                                bytes_processed,
                                total_bytes,
                                executed,
                                failed,
                            );
                        }

                        match session.execute_statement(&sql).await {
                            Ok(()) => {
                                executed += 1;
                                if last_progress_emit.elapsed().as_millis() >= 100 {
                                    last_progress_emit = Instant::now();
                                    let pct = ((bytes_processed as f64 / total_bytes as f64)
                                        * 100.0)
                                        .min(99.5);
                                    emit_progress(
                                        "running",
                                        pct,
                                        format!("Executed {} statement(s) (Line {})", executed, start_line),
                                        bytes_processed,
                                        total_bytes,
                                        executed,
                                        failed,
                                    );
                                }
                                let since_last_log_ms = last_milestone_log.elapsed().as_millis();
                                if since_last_log_ms >= 3000
                                    || (executed % 250 == 0 && since_last_log_ms >= 1500)
                                {
                                    last_milestone_log = Instant::now();
                                    let pct = ((bytes_processed as f64 / total_bytes as f64)
                                        * 100.0)
                                        .min(99.9);
                                    emit_log(
                                        "info",
                                        Some(start_line),
                                        Some(stmt_counter),
                                        format!(
                                            "Progress: {} stmts ({:.1}%, {} / {})",
                                            executed,
                                            pct,
                                            format_bytes(bytes_processed),
                                            format_bytes(total_bytes)
                                        ),
                                        None,
                                    );
                                }
                            }
                            Err(err) => {
                                if cancel.load(Ordering::SeqCst) {
                                    cancelled = true;
                                    break 'read_loop;
                                }
                                failed += 1;
                                let err_msg = err.to_string();
                                let snippet = make_sql_snippet(&sql, 200);
                                emit_log(
                                    "error",
                                    Some(start_line),
                                    Some(stmt_counter),
                                    err_msg.clone(),
                                    Some(snippet),
                                );
                                if errors.len() < 100 {
                                    errors.push(format!("[Line {}] {}", start_line, err_msg));
                                }
                                last_progress_emit = Instant::now();
                                let pct = ((bytes_processed as f64 / total_bytes as f64) * 100.0)
                                    .min(99.5);
                                emit_progress(
                                    "running",
                                    pct,
                                    format!("Error at statement #{} (Line {})", stmt_counter, start_line),
                                    bytes_processed,
                                    total_bytes,
                                    executed,
                                    failed,
                                );
                                if req.error_policy == ImportErrorPolicy::StopOnError {
                                    stopped_on_error = true;
                                    break 'read_loop;
                                }
                            }
                        }
                    }
                }
            }
        }

        if eof {
            break 'read_loop;
        }

        // Periodic progress while scanning large comment/multiline blocks
        if last_progress_emit.elapsed().as_millis() >= 100 {
            last_progress_emit = Instant::now();
            let pct = ((bytes_processed as f64 / total_bytes as f64) * 100.0).min(99.5);
            emit_progress(
                "running",
                pct,
                format!("Executed {} statement(s)", executed),
                bytes_processed,
                total_bytes,
                executed,
                failed,
            );
        }
    }

    // Finalize transaction & session cleanup
    emit_progress(
        "finalizing",
        if cancelled || stopped_on_error {
            ((bytes_processed as f64 / total_bytes as f64) * 100.0).min(99.5)
        } else {
            99.8
        },
        "Finalizing session...".into(),
        bytes_processed,
        total_bytes,
        executed,
        failed,
    );

    if cancelled {
        if req.wrap_in_transaction {
            let _ = session.rollback_transaction().await;
            emit_log(
                "warn",
                None,
                None,
                "Rolled back transaction due to cancellation.".into(),
                None,
            );
        }
        session.cleanup().await;
    } else if req.wrap_in_transaction {
        if failed == 0 && !stopped_on_error {
            if let Err(err) = session.commit_transaction().await {
                failed += 1;
                let msg = format!("Failed to COMMIT transaction: {}", err);
                emit_log("error", None, None, msg.clone(), None);
                errors.push(msg);
            } else {
                emit_log(
                    "success",
                    None,
                    None,
                    "Transaction committed successfully.".into(),
                    None,
                );
            }
        } else {
            let _ = session.rollback_transaction().await;
            emit_log(
                "warn",
                None,
                None,
                format!(
                    "Rolled back transaction because {} error(s) occurred.",
                    failed
                ),
                None,
            );
        }
    } else if stopped_on_error {
        session.cleanup().await;
    }

    if !cancelled && executed == 0 && failed == 0 {
        let warn_msg = "No executable SQL statements found in file.".to_string();
        emit_log("warn", None, None, warn_msg.clone(), None);
        errors.push(warn_msg);
    }

    let ok = !cancelled
        && !stopped_on_error
        && (executed > 0 || failed == 0)
        && (failed == 0 || req.error_policy == ImportErrorPolicy::SkipAndLog)
        && !(executed == 0 && failed == 0);

    let final_phase = if cancelled {
        "cancelled"
    } else if stopped_on_error || (!ok && failed > 0) {
        "failed"
    } else {
        "completed"
    };

    let summary = if cancelled {
        format!(
            "Execution cancelled after {} statement(s) ({} failed)",
            executed, failed
        )
    } else if stopped_on_error {
        format!(
            "Stopped on error after {} statement(s) ({} failed)",
            executed, failed
        )
    } else if executed == 0 && failed == 0 {
        format!("No executable SQL statements found in {}", file_name)
    } else {
        format!(
            "Executed {} statement(s) from {}{}",
            executed,
            file_name,
            if failed > 0 {
                format!(" ({} failed)", failed)
            } else {
                String::new()
            }
        )
    };

    let final_pct = if cancelled || stopped_on_error {
        ((bytes_processed as f64 / total_bytes as f64) * 100.0).min(99.5)
    } else {
        100.0
    };

    emit_progress(
        final_phase,
        final_pct,
        summary.clone(),
        bytes_processed,
        total_bytes,
        executed,
        failed,
    );

    emit_log(
        if cancelled {
            "warn"
        } else if failed > 0 {
            if stopped_on_error || !ok {
                "error"
            } else {
                "warn"
            }
        } else if executed == 0 {
            "warn"
        } else {
            "success"
        },
        None,
        None,
        summary.clone(),
        None,
    );

    Ok(DataJobResult {
        job_id,
        ok,
        cancelled,
        rows_processed: executed,
        rows_failed: failed,
        duration_ms: start.elapsed().as_millis() as u64,
        output_path: None,
        summary,
        errors,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_all(engine: DbEngine, sql: &str) -> Vec<ParsedSqlUnit> {
        let mut parser = SqlStreamParser::new(engine);
        let mut out = Vec::new();
        for line in sql.split_inclusive('\n') {
            out.extend(parser.push_line(line));
        }
        if !sql.ends_with('\n') && sql.is_empty() {
            // nothing
        }
        out.extend(parser.finish());
        out
    }

    #[test]
    fn mysql_escaped_quotes_backslashes_and_hash_comments() {
        let sql = "\u{FEFF}# MySQL dump header\n\
                   INSERT INTO users (name, path) VALUES ('O\\'Reilly', 'C:\\\\temp\\\\');\n\
                   /*!40101 SET NAMES utf8mb4 */;\n\
                   /* pure block comment */\n\
                   INSERT INTO `order;items` (`note`) VALUES ('semi;colon;inside');\n";

        let units = parse_all(DbEngine::Mysql, sql);
        assert_eq!(units.len(), 3);
        assert_eq!(
            units[0],
            ParsedSqlUnit::Statement {
                sql: "# MySQL dump header\nINSERT INTO users (name, path) VALUES ('O\\'Reilly', 'C:\\\\temp\\\\')".into(),
                start_line: 2,
                repeat: 1,
            }
        );
        assert_eq!(
            units[1],
            ParsedSqlUnit::Statement {
                sql: "/*!40101 SET NAMES utf8mb4 */".into(),
                start_line: 3,
                repeat: 1,
            }
        );
        assert_eq!(
            units[2],
            ParsedSqlUnit::Statement {
                sql: "/* pure block comment */\nINSERT INTO `order;items` (`note`) VALUES ('semi;colon;inside')".into(),
                start_line: 5,
                repeat: 1,
            }
        );
    }

    #[test]
    fn mysql_delimiter_trigger_and_restore() {
        let sql = "DELIMITER $$\n\
                   CREATE TRIGGER trg_test BEFORE INSERT ON users\n\
                   FOR EACH ROW BEGIN\n\
                     SET NEW.updated_at = NOW();\n\
                   END$$\n\
                   DELIMITER ;\n\
                   SELECT 1;\n";

        let units = parse_all(DbEngine::Mysql, sql);
        assert_eq!(units.len(), 2);
        match &units[0] {
            ParsedSqlUnit::Statement { sql, start_line, .. } => {
                assert_eq!(*start_line, 2);
                assert!(sql.contains("CREATE TRIGGER trg_test"));
                assert!(sql.contains("SET NEW.updated_at = NOW();"));
            }
            _ => panic!("Expected statement"),
        }
        assert_eq!(
            units[1],
            ParsedSqlUnit::Statement {
                sql: "SELECT 1".into(),
                start_line: 7,
                repeat: 1,
            }
        );
    }

    #[test]
    fn postgres_dollar_tags_nested_comments_and_copy_stdin() {
        let sql = "/* outer /* nested */ still comment */\n\
                   CREATE FUNCTION f() RETURNS text AS $func$\n\
                   BEGIN\n\
                     RETURN 'a;b';\n\
                   END;\n\
                   $func$ LANGUAGE plpgsql;\n\
                   COPY public.users (id, name) FROM stdin;\n\
                   1\tAlice\n\
                   2\tBob\n\
                   \\.\n\
                   SELECT 42;\n";

        let units = parse_all(DbEngine::Postgres, sql);
        assert_eq!(units.len(), 3);
        match &units[0] {
            ParsedSqlUnit::Statement { sql, start_line, .. } => {
                assert_eq!(*start_line, 2);
                assert!(sql.contains("$func$"));
                assert!(sql.contains("RETURN 'a;b';"));
            }
            _ => panic!("Expected statement"),
        }
        match &units[1] {
            ParsedSqlUnit::UnsupportedCopyFromStdin { start_line, .. } => {
                assert_eq!(*start_line, 7);
            }
            _ => panic!("Expected UnsupportedCopyFromStdin"),
        }
        assert_eq!(
            units[2],
            ParsedSqlUnit::Statement {
                sql: "SELECT 42".into(),
                start_line: 11,
                repeat: 1,
            }
        );
    }

    #[test]
    fn mssql_go_batches_and_brackets() {
        let sql = "CREATE TABLE [my;table] (id INT)\n\
                   GO\n\
                   INSERT INTO [my;table] VALUES (1)\n\
                   GO 3\n";

        let units = parse_all(DbEngine::Mssql, sql);
        assert_eq!(units.len(), 2);
        assert_eq!(
            units[0],
            ParsedSqlUnit::Statement {
                sql: "CREATE TABLE [my;table] (id INT)".into(),
                start_line: 1,
                repeat: 1,
            }
        );
        assert_eq!(
            units[1],
            ParsedSqlUnit::Statement {
                sql: "INSERT INTO [my;table] VALUES (1)".into(),
                start_line: 3,
                repeat: 3,
            }
        );
    }

    #[test]
    fn comment_only_file_produces_no_statements() {
        let sql = "-- line comment\n/* block\ncomment */\n   \n";
        let units = parse_all(DbEngine::Postgres, sql);
        assert!(units.is_empty());
    }
}

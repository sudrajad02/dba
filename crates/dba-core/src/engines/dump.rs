use crate::drivers::{qualified_table, quote_ident, SqlDriver};
use crate::error::Result;
use crate::models::*;
use chrono::Utc;
use std::collections::HashMap;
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

struct CountingWriter<W: Write> {
    inner: W,
    bytes_written: u64,
}

impl<W: Write> CountingWriter<W> {
    fn new(inner: W) -> Self {
        Self {
            inner,
            bytes_written: 0,
        }
    }

    fn bytes_written(&self) -> u64 {
        self.bytes_written
    }
}

impl<W: Write> Write for CountingWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.bytes_written += n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// Zero-allocation streaming SQL literal writer matching `sql_literal_for_engine`.
fn write_sql_string_escaped<W: Write>(
    w: &mut W,
    engine: DbEngine,
    s: &str,
) -> std::io::Result<()> {
    w.write_all(b"'")?;
    let bytes = s.as_bytes();
    let escape_backslash = engine == DbEngine::Mysql;
    let mut last = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        if b == b'\'' {
            if i > last {
                w.write_all(&bytes[last..i])?;
            }
            w.write_all(b"''")?;
            last = i + 1;
        } else if escape_backslash && b == b'\\' {
            if i > last {
                w.write_all(&bytes[last..i])?;
            }
            w.write_all(b"\\\\")?;
            last = i + 1;
        }
    }
    if last < bytes.len() {
        w.write_all(&bytes[last..])?;
    }
    w.write_all(b"'")
}

fn write_sql_literal<W: Write>(
    w: &mut W,
    engine: DbEngine,
    val: &serde_json::Value,
) -> std::io::Result<()> {
    match val {
        serde_json::Value::Null => w.write_all(b"NULL"),
        serde_json::Value::Bool(b) => match engine {
            DbEngine::Mssql => w.write_all(if *b { b"1" } else { b"0" }),
            _ => w.write_all(if *b { b"TRUE" } else { b"FALSE" }),
        },
        serde_json::Value::Number(n) => write!(w, "{}", n),
        serde_json::Value::String(s) => write_sql_string_escaped(w, engine, s),
        other => {
            let s = other.to_string();
            write_sql_string_escaped(w, engine, &s)
        }
    }
}

/// Extracts an integer cursor literal from a JSON cell (supports both Number and stringified BIGINT).
fn extract_integer_cursor(val: &serde_json::Value) -> Option<String> {
    match val {
        serde_json::Value::Number(n) => {
            if n.is_i64() || n.is_u64() {
                Some(n.to_string())
            } else {
                None
            }
        }
        serde_json::Value::String(s) => {
            let trimmed = s.trim();
            if !trimmed.is_empty() && trimmed.parse::<i128>().is_ok() {
                Some(trimmed.to_string())
            } else {
                None
            }
        }
        _ => None,
    }
}

/// Bulk-fetches approximate row counts and single-column integer PKs for a schema/database
/// in at most 2 lightweight catalog queries (avoiding per-page `information_schema` and `COUNT(*)`).
async fn fetch_dump_catalog_hints(
    driver: &Arc<dyn SqlDriver>,
    engine: DbEngine,
    database: Option<&str>,
    schema: Option<&str>,
    job_id: &str,
) -> (HashMap<String, u64>, HashMap<String, String>) {
    let mut row_estimates: HashMap<String, u64> = HashMap::new();
    let mut single_int_pks: HashMap<String, String> = HashMap::new();

    match engine {
        DbEngine::Mysql => {
            let target_schema = schema.or(database).unwrap_or("");
            if target_schema.is_empty() {
                return (row_estimates, single_int_pks);
            }
            let esc = target_schema.replace('\'', "''");

            let est_sql = format!(
                "SELECT TABLE_NAME, COALESCE(TABLE_ROWS, 0) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '{}'",
                esc
            );
            if let Ok(resp) = driver.execute_query(database, &est_sql, job_id).await {
                if let Some(rs) = resp.result_sets.into_iter().next() {
                    for row in rs.rows {
                        if let (Some(serde_json::Value::String(tbl)), Some(cnt_val)) =
                            (row.first(), row.get(1))
                        {
                            let cnt = cnt_val
                                .as_u64()
                                .or_else(|| cnt_val.as_str().and_then(|s| s.parse::<u64>().ok()))
                                .unwrap_or(0);
                            row_estimates.insert(tbl.clone(), cnt);
                        }
                    }
                }
            }

            let pk_sql = format!(
                "SELECT c.TABLE_NAME, c.COLUMN_NAME \
                 FROM information_schema.COLUMNS c \
                 WHERE c.TABLE_SCHEMA = '{0}' AND c.COLUMN_KEY = 'PRI' \
                   AND c.DATA_TYPE IN ('tinyint','smallint','mediumint','int','bigint') \
                   AND c.TABLE_NAME IN ( \
                     SELECT TABLE_NAME FROM information_schema.COLUMNS \
                     WHERE TABLE_SCHEMA = '{0}' AND COLUMN_KEY = 'PRI' \
                     GROUP BY TABLE_NAME HAVING COUNT(*) = 1 \
                   )",
                esc
            );
            if let Ok(resp) = driver.execute_query(database, &pk_sql, job_id).await {
                if let Some(rs) = resp.result_sets.into_iter().next() {
                    for row in rs.rows {
                        if let (
                            Some(serde_json::Value::String(tbl)),
                            Some(serde_json::Value::String(col)),
                        ) = (row.first(), row.get(1))
                        {
                            single_int_pks.insert(tbl.clone(), col.clone());
                        }
                    }
                }
            }
        }
        DbEngine::Postgres => {
            let target_schema = schema.unwrap_or("public");
            let esc = target_schema.replace('\'', "''");

            let est_sql = format!(
                "SELECT c.relname, GREATEST(c.reltuples::bigint, 0) \
                 FROM pg_class c \
                 JOIN pg_namespace n ON n.oid = c.relnamespace \
                 WHERE n.nspname = '{}' AND c.relkind IN ('r','p')",
                esc
            );
            if let Ok(resp) = driver.execute_query(database, &est_sql, job_id).await {
                if let Some(rs) = resp.result_sets.into_iter().next() {
                    for row in rs.rows {
                        if let (Some(serde_json::Value::String(tbl)), Some(cnt_val)) =
                            (row.first(), row.get(1))
                        {
                            let cnt = cnt_val
                                .as_u64()
                                .or_else(|| cnt_val.as_str().and_then(|s| s.parse::<u64>().ok()))
                                .unwrap_or(0);
                            row_estimates.insert(tbl.clone(), cnt);
                        }
                    }
                }
            }

            let pk_sql = format!(
                "SELECT c.relname, a.attname \
                 FROM pg_index i \
                 JOIN pg_class c ON c.oid = i.indrelid \
                 JOIN pg_namespace n ON n.oid = c.relnamespace \
                 JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0] \
                 WHERE n.nspname = '{}' AND i.indisprimary AND i.indnatts = 1 \
                   AND a.atttypid IN ('int2'::regtype, 'int4'::regtype, 'int8'::regtype)",
                esc
            );
            if let Ok(resp) = driver.execute_query(database, &pk_sql, job_id).await {
                if let Some(rs) = resp.result_sets.into_iter().next() {
                    for row in rs.rows {
                        if let (
                            Some(serde_json::Value::String(tbl)),
                            Some(serde_json::Value::String(col)),
                        ) = (row.first(), row.get(1))
                        {
                            single_int_pks.insert(tbl.clone(), col.clone());
                        }
                    }
                }
            }
        }
        _ => {}
    }

    (row_estimates, single_int_pks)
}

/// Built-in zero-dependency streaming SQL Dump (DDL + chunked multi-row INSERTs).
/// Uses direct `execute_query` batches (5,000 rows/fetch), O(N) keyset pagination on
/// single-column integer primary keys, 512 KB buffered I/O, and zero-allocation SQL literal formatting.
pub async fn run_sql_dump(
    driver: Arc<dyn SqlDriver>,
    engine: DbEngine,
    req: &SqlDumpRequest,
    job_id: String,
    cancel: Arc<AtomicBool>,
    on_progress: Option<ProgressCallback>,
    on_log: Option<LogCallback>,
) -> Result<DataJobResult> {
    let start = Instant::now();
    let chunk_size = req.chunk_size.unwrap_or(250).clamp(1, 2000);
    let fetch_page_size = 5_000u64;
    let total_tables = req.tables.len() as u64;

    let emit_log = |level: &str, message: String, sql_snippet: Option<String>| {
        if let Some(ref cb) = on_log {
            cb(DataJobLogEvent {
                job_id: job_id.clone(),
                timestamp: Utc::now().to_rfc3339(),
                level: level.to_string(),
                line: None,
                statement_index: None,
                message,
                sql_snippet,
            });
        }
    };

    let emit_progress = |phase: &str,
                         percent: f64,
                         current_item: String,
                         completed_items: u64,
                         rows: u64,
                         bytes_written: u64,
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
                bytes_processed: bytes_written,
                total_bytes: 0,
                failed_items: failed,
                eta_ms: compute_eta_ms(elapsed_ms, completed_items, total_tables),
            });
        }
    };

    emit_log(
        "info",
        format!(
            "Starting SQL dump ({:?}): {} table(s) -> {} [DDL: {}, Data: {}, DROP: {}, INSERT batch: {}, fetch: {} rows/page]",
            engine,
            total_tables,
            req.output_path,
            if req.include_structure { "on" } else { "off" },
            if req.include_data { "on" } else { "off" },
            if req.drop_existing { "on" } else { "off" },
            chunk_size,
            fetch_page_size
        ),
        None,
    );

    if let Some(parent) = Path::new(&req.output_path).parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(&req.output_path)?;
    let mut w = CountingWriter::new(BufWriter::with_capacity(512 * 1024, file));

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

    // One-shot bulk catalog lookup for row estimates & single-column integer PKs (keyset pagination)
    let (row_estimates, single_int_pks) = if req.include_data {
        fetch_dump_catalog_hints(
            &driver,
            engine,
            req.database.as_deref(),
            req.schema.as_deref(),
            &job_id,
        )
        .await
    } else {
        (HashMap::new(), HashMap::new())
    };

    if req.include_data && !single_int_pks.is_empty() {
        let keyset_count = req
            .tables
            .iter()
            .filter(|t| single_int_pks.contains_key(*t))
            .count();
        if keyset_count > 0 {
            emit_log(
                "info",
                format!(
                    "Keyset pagination (O(N)) enabled for {}/{} table(s) with single integer PK.",
                    keyset_count, total_tables
                ),
                None,
            );
        }
    }

    let mut rows_processed = 0u64;
    let mut tables_completed = 0u64;
    let mut cancelled = false;
    let mut errors = Vec::new();

    for (idx, table) in req.tables.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            cancelled = true;
            break;
        }

        let table_start = Instant::now();
        let table_num = idx + 1;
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

        emit_log(
            "info",
            format!("[{}/{}] Dumping table `{}`...", table_num, total_tables, table),
            None,
        );
        emit_progress(
            "running",
            base_pct,
            table.clone(),
            idx as u64,
            rows_processed,
            w.bytes_written(),
            errors.len() as u64,
        );

        // `fq` is used for querying the source database; `dump_table` is written into the .sql file.
        // For MySQL/SQLite, `schema` is the database name itself, so writing `` `source_db`.`tbl` ``
        // into DROP/INSERT would break restoring into a different database (and even overwrite the
        // source DB!). Keep it unqualified like `mysqldump`.
        let fq = qualified_table(engine, req.schema.as_deref(), table);
        let dump_table = match engine {
            DbEngine::Mysql => quote_ident(engine, table),
            _ => fq.clone(),
        };
        writeln!(w, "-- ------------------------------------------------------------")?;
        writeln!(w, "-- Table: {}", dump_table)?;
        writeln!(w, "-- ------------------------------------------------------------")?;

        if req.drop_existing {
            writeln!(w, "DROP TABLE IF EXISTS {};", dump_table)?;
        }

        if req.include_structure {
            // Fast path for MySQL: single `SHOW CREATE TABLE` instead of 5 information_schema queries
            let ddl_result: Result<Option<String>> = if engine == DbEngine::Mysql {
                let show_sql = format!("SHOW CREATE TABLE {}", fq);
                driver
                    .execute_query(req.database.as_deref(), &show_sql, &job_id)
                    .await
                    .map(|resp| {
                        resp.result_sets
                            .into_iter()
                            .next()
                            .and_then(|rs| rs.rows.into_iter().next())
                            .and_then(|row| row.get(1).and_then(|v| v.as_str()).map(|s| s.to_string()))
                    })
            } else {
                driver
                    .get_table_metadata(req.database.as_deref(), req.schema.as_deref(), table)
                    .await
                    .map(|meta| meta.ddl)
            };

            match ddl_result {
                Ok(Some(ddl)) => {
                    let trimmed_ddl = ddl.trim();
                    if !trimmed_ddl.is_empty() {
                        if trimmed_ddl.ends_with(';') {
                            writeln!(w, "{}\n", trimmed_ddl)?;
                        } else {
                            writeln!(w, "{};\n", trimmed_ddl)?;
                        }
                    }
                }
                Ok(None) => {}
                Err(err) => {
                    let msg = format!("DDL for {}: {}", table, err);
                    emit_log("error", format!("[{}/{}] {}", table_num, total_tables, msg), None);
                    errors.push(msg);
                }
            }
        }

        let mut table_rows_done = 0u64;
        if req.include_data {
            let mut offset = 0u64;
            let mut last_logged_rows = 0u64;
            let mut pk_col_name = single_int_pks.get(table).cloned();
            let mut pk_col_idx: Option<usize> = None;
            let mut last_pk_cursor: Option<String> = None;
            let mut col_list_cache: Option<String> = None;
            let est_total = row_estimates.get(table).copied().filter(|&n| n > 0);

            loop {
                if cancel.load(Ordering::SeqCst) {
                    cancelled = true;
                    break;
                }

                let data_sql = if let Some(ref pk_col) = pk_col_name {
                    let q_pk = quote_ident(engine, pk_col);
                    match engine {
                        DbEngine::Mssql => {
                            if let Some(ref cursor) = last_pk_cursor {
                                format!(
                                    "SELECT TOP {} * FROM {} WHERE {} > {} ORDER BY {} ASC",
                                    fetch_page_size, fq, q_pk, cursor, q_pk
                                )
                            } else {
                                format!(
                                    "SELECT TOP {} * FROM {} ORDER BY {} ASC",
                                    fetch_page_size, fq, q_pk
                                )
                            }
                        }
                        _ => {
                            if let Some(ref cursor) = last_pk_cursor {
                                format!(
                                    "SELECT * FROM {} WHERE {} > {} ORDER BY {} ASC LIMIT {}",
                                    fq, q_pk, cursor, q_pk, fetch_page_size
                                )
                            } else {
                                format!(
                                    "SELECT * FROM {} ORDER BY {} ASC LIMIT {}",
                                    fq, q_pk, fetch_page_size
                                )
                            }
                        }
                    }
                } else {
                    match engine {
                        DbEngine::Mssql => format!(
                            "SELECT * FROM {} ORDER BY (SELECT NULL) OFFSET {} ROWS FETCH NEXT {} ROWS ONLY",
                            fq, offset, fetch_page_size
                        ),
                        _ => format!(
                            "SELECT * FROM {} LIMIT {} OFFSET {}",
                            fq, fetch_page_size, offset
                        ),
                    }
                };

                let resp = match driver
                    .execute_query(req.database.as_deref(), &data_sql, &job_id)
                    .await
                {
                    Ok(r) => r,
                    Err(err) => {
                        emit_log(
                            "error",
                            format!(
                                "[{}/{}] Failed fetching data for `{}` (offset {}): {}",
                                table_num, total_tables, table, table_rows_done, err
                            ),
                            None,
                        );
                        return Err(err);
                    }
                };

                let Some(rs) = resp.result_sets.into_iter().next() else {
                    break;
                };

                if rs.rows.is_empty() {
                    break;
                }

                let col_list = col_list_cache.get_or_insert_with(|| {
                    rs.columns
                        .iter()
                        .map(|c| quote_ident(engine, &c.name))
                        .collect::<Vec<_>>()
                        .join(", ")
                });

                // Resolve PK column index on first batch for keyset pagination
                if pk_col_name.is_some() && pk_col_idx.is_none() {
                    let target_pk = pk_col_name.as_deref().unwrap();
                    pk_col_idx = rs
                        .columns
                        .iter()
                        .position(|c| c.name.eq_ignore_ascii_case(target_pk));
                    if pk_col_idx.is_none() {
                        pk_col_name = None;
                    }
                }

                let fetched_count = rs.rows.len() as u64;

                // Stream INSERT batches directly into the 512 KB BufWriter (zero intermediate Vec<String>)
                for batch in rs.rows.chunks(chunk_size) {
                    write!(w, "INSERT INTO {} ({}) VALUES\n", dump_table, col_list)?;
                    for (row_i, row) in batch.iter().enumerate() {
                        if row_i > 0 {
                            w.write_all(b",\n")?;
                        }
                        w.write_all(b"  (")?;
                        for (col_i, val) in row.iter().enumerate() {
                            if col_i > 0 {
                                w.write_all(b", ")?;
                            }
                            write_sql_literal(&mut w, engine, val)?;
                        }
                        w.write_all(b")")?;
                    }
                    w.write_all(b";\n")?;
                    rows_processed += batch.len() as u64;
                    table_rows_done += batch.len() as u64;
                }

                // Advance keyset cursor or offset
                if let Some(idx_pk) = pk_col_idx {
                    if let Some(cursor) = rs
                        .rows
                        .last()
                        .and_then(|last_row| last_row.get(idx_pk))
                        .and_then(extract_integer_cursor)
                    {
                        last_pk_cursor = Some(cursor);
                    } else {
                        // Unexpected non-integer cursor; fall back to OFFSET safely
                        pk_col_name = None;
                        pk_col_idx = None;
                        offset = table_rows_done;
                    }
                } else {
                    offset += fetched_count;
                }

                if table_rows_done.saturating_sub(last_logged_rows) >= 10_000 {
                    last_logged_rows = table_rows_done;
                    let total_hint = est_total
                        .map(|t| format!(" / ~{}", t))
                        .unwrap_or_default();
                    emit_log(
                        "info",
                        format!(
                            "  ↳ `{}`: {}{} rows written ({} total)",
                            table,
                            table_rows_done,
                            total_hint,
                            format_bytes(w.bytes_written())
                        ),
                        None,
                    );
                }

                let sub_frac = if let Some(total_r) = est_total {
                    (table_rows_done as f64 / total_r as f64).min(0.99)
                } else {
                    0.5
                };
                emit_progress(
                    "running",
                    base_pct + table_slice * sub_frac,
                    table.clone(),
                    idx as u64,
                    rows_processed,
                    w.bytes_written(),
                    errors.len() as u64,
                );

                if fetched_count < fetch_page_size {
                    break;
                }
            }
            writeln!(w)?;
        }

        if cancelled {
            break;
        }

        tables_completed = (idx + 1) as u64;
        let table_secs = table_start.elapsed().as_secs_f64();
        emit_log(
            "success",
            if req.include_data {
                format!(
                    "[{}/{}] Completed `{}` — {} rows ({:.2}s, {} total)",
                    table_num,
                    total_tables,
                    table,
                    table_rows_done,
                    table_secs,
                    format_bytes(w.bytes_written())
                )
            } else {
                format!(
                    "[{}/{}] Completed `{}` — DDL only ({:.2}s, {} total)",
                    table_num,
                    total_tables,
                    table,
                    table_secs,
                    format_bytes(w.bytes_written())
                )
            },
            None,
        );

        emit_progress(
            "running",
            ((idx + 1) as f64 / total_tables.max(1) as f64) * 100.0,
            table.clone(),
            tables_completed,
            rows_processed,
            w.bytes_written(),
            errors.len() as u64,
        );
    }

    if engine == DbEngine::Mysql {
        writeln!(w, "SET FOREIGN_KEY_CHECKS = 1;")?;
    }

    w.flush()?;
    let final_bytes = w.bytes_written();
    let total_secs = start.elapsed().as_secs_f64();
    let rows_per_sec = if total_secs > 0.01 {
        (rows_processed as f64 / total_secs).round() as u64
    } else {
        rows_processed
    };

    if cancelled {
        emit_log(
            "warn",
            format!(
                "SQL dump cancelled after {}/{} table(s), {} rows ({}) in {:.2}s.",
                tables_completed,
                total_tables,
                rows_processed,
                format_bytes(final_bytes),
                total_secs
            ),
            None,
        );
    } else if errors.is_empty() {
        emit_log(
            "success",
            format!(
                "SQL dump completed: {} table(s), {} rows ({} rows/s), {} written in {:.2}s -> {}",
                tables_completed,
                rows_processed,
                rows_per_sec,
                format_bytes(final_bytes),
                total_secs,
                req.output_path
            ),
            None,
        );
    } else {
        emit_log(
            "warn",
            format!(
                "SQL dump finished with {} error(s): {} table(s), {} rows ({} rows/s), {} written in {:.2}s",
                errors.len(),
                tables_completed,
                rows_processed,
                rows_per_sec,
                format_bytes(final_bytes),
                total_secs
            ),
            None,
        );
    }

    emit_progress(
        if cancelled {
            "cancelled"
        } else if errors.is_empty() {
            "completed"
        } else {
            "failed"
        },
        if cancelled {
            (tables_completed as f64 / total_tables.max(1) as f64) * 100.0
        } else {
            100.0
        },
        if cancelled {
            "Cancelled".into()
        } else {
            "Completed".into()
        },
        tables_completed,
        rows_processed,
        final_bytes,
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
                "Dumped {} table(s) ({} rows, {}) to {}",
                tables_completed,
                rows_processed,
                format_bytes(final_bytes),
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
/// Zero-allocation byte scanner.
fn is_only_comments(stmt: &str, engine: DbEngine) -> bool {
    let bytes = stmt.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    let mut block_depth = 0usize;

    while i < len {
        let b = bytes[i];
        let next = if i + 1 < len { Some(bytes[i + 1]) } else { None };

        if block_depth > 0 {
            if engine == DbEngine::Postgres && b == b'/' && next == Some(b'*') {
                block_depth += 1;
                i += 2;
                continue;
            }
            if b == b'*' && next == Some(b'/') {
                block_depth -= 1;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }

        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }

        if b >= 0x80 {
            if let Some(ch) = stmt[i..].chars().next() {
                if ch.is_whitespace() {
                    i += ch.len_utf8();
                    continue;
                }
            }
            return false;
        }

        if b == b'-' && next == Some(b'-') {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }

        if engine == DbEngine::Mysql && b == b'#' {
            i += 1;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }

        if b == b'/' && next == Some(b'*') {
            if engine == DbEngine::Mysql && i + 2 < len && bytes[i + 2] == b'!' {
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

/// Bulk execution tuning constants.
const INSERT_COALESCE_MAX_STMTS: usize = 500;
const INSERT_COALESCE_MAX_TUPLES_MSSQL: usize = 950;
const INSERT_COALESCE_MAX_BYTES: usize = 1024 * 1024; // 1 MB (safe below MySQL default max_allowed_packet)
const BATCH_EXEC_MAX_STMTS: usize = 100;
const BATCH_EXEC_MAX_BYTES: usize = 512 * 1024; // 512 KB
const CHUNK_COMMIT_STMTS: u64 = 2000;
const CHUNK_COMMIT_BYTES: u64 = 4 * 1024 * 1024; // 4 MB

fn strip_leading_comments_for_bulk(s: &str, engine: DbEngine) -> &str {
    let bytes = s.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    while i < len {
        let b = bytes[i];
        let next = if i + 1 < len { Some(bytes[i + 1]) } else { None };
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b == b'-' && next == Some(b'-') {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if engine == DbEngine::Mysql && b == b'#' {
            i += 1;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && next == Some(b'*') {
            if engine == DbEngine::Mysql && i + 2 < len && bytes[i + 2] == b'!' {
                break;
            }
            let mut depth = 1usize;
            i += 2;
            while i < len && depth > 0 {
                if engine == DbEngine::Postgres
                    && bytes[i] == b'/'
                    && i + 1 < len
                    && bytes[i + 1] == b'*'
                {
                    depth += 1;
                    i += 2;
                } else if bytes[i] == b'*' && i + 1 < len && bytes[i + 1] == b'/' {
                    depth -= 1;
                    i += 2;
                } else {
                    i += 1;
                }
            }
            continue;
        }
        break;
    }

    &s[i..]
}

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$'
}

fn match_ascii_keyword_at(bytes: &[u8], pos: usize, kw: &[u8]) -> bool {
    if pos + kw.len() > bytes.len() {
        return false;
    }
    if pos > 0 && is_ident_byte(bytes[pos - 1]) {
        return false;
    }
    if !bytes[pos..pos + kw.len()].eq_ignore_ascii_case(kw) {
        return false;
    }
    let after = pos + kw.len();
    after == bytes.len() || !is_ident_byte(bytes[after])
}

/// Checks if a statement is a plain `INSERT [IGNORE] [INTO] <tbl> [(cols)] VALUES (...)[, (...)]`
/// without trailing clauses (`ON DUPLICATE KEY`, `ON CONFLICT`, `RETURNING`, etc.).
/// Returns `Some((prefix_including_VALUES, values_tuples, tuple_count))` when safely coalescable.
fn split_coalescable_insert(stmt: &str, engine: DbEngine) -> Option<(&str, &str, usize)> {
    let stripped = strip_leading_comments_for_bulk(stmt, engine);
    let bytes = stripped.as_bytes();
    let len = bytes.len();

    if !match_ascii_keyword_at(bytes, 0, b"INSERT") {
        return None;
    }

    // Scan to top-level VALUES keyword (paren_depth == 0)
    let mut i = 6; // after "INSERT"
    let mut paren_depth = 0usize;
    let mut values_end: Option<usize> = None;

    while i < len {
        let b = bytes[i];
        let next = if i + 1 < len { Some(bytes[i + 1]) } else { None };

        // Skip strings/quoted identifiers/comments
        if b == b'\'' {
            i += 1;
            while i < len {
                if engine == DbEngine::Mysql && bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                } else if bytes[i] == b'\'' {
                    i += 1;
                    if i < len && bytes[i] == b'\'' {
                        i += 1;
                    } else {
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            continue;
        }
        if b == b'"' {
            i += 1;
            while i < len {
                if engine == DbEngine::Mysql && bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                } else if bytes[i] == b'"' {
                    i += 1;
                    if i < len && bytes[i] == b'"' {
                        i += 1;
                    } else {
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            continue;
        }
        if b == b'`' && engine == DbEngine::Mysql {
            i += 1;
            while i < len {
                if bytes[i] == b'`' {
                    i += 1;
                    if i < len && bytes[i] == b'`' {
                        i += 1;
                    } else {
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            continue;
        }
        if b == b'[' && engine == DbEngine::Mssql {
            i += 1;
            while i < len {
                if bytes[i] == b']' {
                    i += 1;
                    if i < len && bytes[i] == b']' {
                        i += 1;
                    } else {
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            continue;
        }
        if b == b'-' && next == Some(b'-') {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if engine == DbEngine::Mysql && b == b'#' {
            i += 1;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && next == Some(b'*') {
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(len);
            continue;
        }

        if b == b'(' {
            paren_depth += 1;
            i += 1;
            continue;
        }
        if b == b')' {
            if paren_depth == 0 {
                return None;
            }
            paren_depth -= 1;
            i += 1;
            continue;
        }

        if paren_depth == 0 {
            if (b == b'S' || b == b's') && match_ascii_keyword_at(bytes, i, b"SELECT") {
                return None;
            }
            if (b == b'V' || b == b'v') && match_ascii_keyword_at(bytes, i, b"VALUES") {
                values_end = Some(i + 6);
                break;
            }
        }
        i += 1;
    }

    let values_end = values_end?;
    let prefix = stripped[..values_end].trim_end();
    let after = stripped[values_end..].trim_start();
    let ab = after.as_bytes();
    let alen = ab.len();
    if alen < 2 || ab[0] != b'(' {
        return None;
    }

    // Validate that `after` consists ONLY of `(...)` tuples separated by `,` (no trailing clauses).
    let mut j = 0usize;
    let mut tuple_count = 0usize;
    let mut last_close_paren = 0usize;
    let mut expect_tuple = true;

    while j < alen {
        // Skip whitespace & comments between tuples
        while j < alen {
            if ab[j].is_ascii_whitespace() {
                j += 1;
            } else if ab[j] == b'-' && j + 1 < alen && ab[j + 1] == b'-' {
                j += 2;
                while j < alen && ab[j] != b'\n' {
                    j += 1;
                }
            } else if engine == DbEngine::Mysql && ab[j] == b'#' {
                j += 1;
                while j < alen && ab[j] != b'\n' {
                    j += 1;
                }
            } else if ab[j] == b'/' && j + 1 < alen && ab[j + 1] == b'*' {
                j += 2;
                while j + 1 < alen && !(ab[j] == b'*' && ab[j + 1] == b'/') {
                    j += 1;
                }
                j = (j + 2).min(alen);
            } else {
                break;
            }
        }
        if j >= alen {
            break;
        }

        if expect_tuple {
            if ab[j] != b'(' {
                return None;
            }
            let mut depth = 1usize;
            j += 1;
            while j < alen && depth > 0 {
                let c = ab[j];
                if c == b'\'' {
                    j += 1;
                    while j < alen {
                        if engine == DbEngine::Mysql && ab[j] == b'\\' && j + 1 < alen {
                            j += 2;
                        } else if ab[j] == b'\'' {
                            j += 1;
                            if j < alen && ab[j] == b'\'' {
                                j += 1;
                            } else {
                                break;
                            }
                        } else {
                            j += 1;
                        }
                    }
                    continue;
                }
                if c == b'"' {
                    j += 1;
                    while j < alen {
                        if engine == DbEngine::Mysql && ab[j] == b'\\' && j + 1 < alen {
                            j += 2;
                        } else if ab[j] == b'"' {
                            j += 1;
                            if j < alen && ab[j] == b'"' {
                                j += 1;
                            } else {
                                break;
                            }
                        } else {
                            j += 1;
                        }
                    }
                    continue;
                }
                if c == b'$' && engine == DbEngine::Postgres {
                    // Reject dollar-quoted literals in fast coalescer to keep scanner simple & exact
                    return None;
                }
                if c == b'(' {
                    depth += 1;
                } else if c == b')' {
                    depth -= 1;
                    if depth == 0 {
                        last_close_paren = j + 1;
                    }
                }
                j += 1;
            }
            if depth != 0 {
                return None;
            }
            tuple_count += 1;
            expect_tuple = false;
        } else if ab[j] == b',' {
            j += 1;
            expect_tuple = true;
        } else {
            // Trailing clause like ON DUPLICATE KEY UPDATE / ON CONFLICT / RETURNING
            return None;
        }
    }

    if expect_tuple || tuple_count == 0 || last_close_paren == 0 {
        return None;
    }

    Some((prefix, &after[..last_close_paren], tuple_count))
}

/// Returns true if `stmt` is a safe standalone DML statement (`INSERT`, `UPDATE`, `DELETE`)
/// suitable for atomic multi-statement batching (e.g., PostgreSQL `batch_execute`).
fn is_safe_batch_dml(stmt: &str, engine: DbEngine) -> bool {
    let stripped = strip_leading_comments_for_bulk(stmt, engine);
    let bytes = stripped.as_bytes();
    match_ascii_keyword_at(bytes, 0, b"INSERT")
        || match_ascii_keyword_at(bytes, 0, b"UPDATE")
        || match_ascii_keyword_at(bytes, 0, b"DELETE")
}

struct PendingStmt {
    sql: String,
    start_line: u64,
    stmt_index: u64,
    bytes_processed: u64,
}

struct InsertCoalesceBuffer {
    prefix: String,
    merged_sql: String,
    items: Vec<PendingStmt>,
    tuple_count: usize,
}

impl InsertCoalesceBuffer {
    fn new() -> Self {
        Self {
            prefix: String::new(),
            merged_sql: String::new(),
            items: Vec::new(),
            tuple_count: 0,
        }
    }

    fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    fn can_accept(
        &self,
        prefix: &str,
        values_len: usize,
        tuple_count: usize,
        engine: DbEngine,
    ) -> bool {
        if self.items.is_empty() {
            return true;
        }
        if self.prefix != prefix {
            return false;
        }
        if self.items.len() >= INSERT_COALESCE_MAX_STMTS {
            return false;
        }
        if engine == DbEngine::Mssql
            && self.tuple_count + tuple_count > INSERT_COALESCE_MAX_TUPLES_MSSQL
        {
            return false;
        }
        self.merged_sql.len() + 1 + values_len <= INSERT_COALESCE_MAX_BYTES
    }

    fn push(&mut self, prefix: &str, values_body: &str, tuple_count: usize, item: PendingStmt) {
        if self.items.is_empty() {
            self.prefix.clear();
            self.prefix.push_str(prefix);
            self.merged_sql.clear();
            self.merged_sql.push_str(prefix);
            self.merged_sql.push(' ');
            self.merged_sql.push_str(values_body);
            self.tuple_count = tuple_count;
        } else {
            self.merged_sql.push(',');
            self.merged_sql.push_str(values_body);
            self.tuple_count += tuple_count;
        }
        self.items.push(item);
    }

    fn clear(&mut self) {
        self.prefix.clear();
        self.merged_sql.clear();
        self.items.clear();
        self.tuple_count = 0;
    }
}

struct DmlBatchBuffer {
    items: Vec<PendingStmt>,
    total_bytes: usize,
}

impl DmlBatchBuffer {
    fn new() -> Self {
        Self {
            items: Vec::new(),
            total_bytes: 0,
        }
    }

    fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    fn can_accept(&self, sql_len: usize) -> bool {
        if self.items.is_empty() {
            return true;
        }
        self.items.len() < BATCH_EXEC_MAX_STMTS
            && self.total_bytes + sql_len + 2 <= BATCH_EXEC_MAX_BYTES
    }

    fn push(&mut self, item: PendingStmt) {
        self.total_bytes += item.sql.len() + 2;
        self.items.push(item);
    }

    fn clear(&mut self) {
        self.items.clear();
        self.total_bytes = 0;
    }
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
            "Starting SQL file import: {} ({}) [engine: {:?}, policy: {:?}{}{}{}]",
            file_name,
            format_bytes(total_bytes),
            engine,
            req.error_policy,
            if req.wrap_in_transaction {
                ", single transaction"
            } else {
                ""
            },
            if req.fast_bulk_mode {
                ", fast bulk mode"
            } else {
                ""
            },
            if req.disable_checks {
                ", disable checks"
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

    let mut chunked_autocommit_active = false;
    if req.fast_bulk_mode || req.disable_checks {
        let use_chunked_autocommit = req.fast_bulk_mode && !req.wrap_in_transaction;
        match session
            .enable_bulk_mode(use_chunked_autocommit, req.disable_checks)
            .await
        {
            Ok(notes) => {
                if use_chunked_autocommit && engine == DbEngine::Mysql && !notes.is_empty() {
                    chunked_autocommit_active = true;
                }
                let mut active_opts = Vec::new();
                if req.fast_bulk_mode {
                    active_opts.push("multi-row INSERT coalescing (up to 500 rows / 1 MB)".to_string());
                    if !req.wrap_in_transaction && session.supports_multi_statement_batch() {
                        active_opts.push("multi-statement DML batching".to_string());
                    }
                }
                active_opts.extend(notes);
                if !active_opts.is_empty() {
                    emit_log(
                        "info",
                        None,
                        None,
                        format!("Bulk optimizations active: {}", active_opts.join(", ")),
                        None,
                    );
                }
            }
            Err(err) => {
                emit_log(
                    "warn",
                    None,
                    None,
                    format!(
                        "Could not enable session-level bulk tuning ({}); continuing with client-side batching.",
                        err
                    ),
                    None,
                );
            }
        }
    }

    if req.wrap_in_transaction {
        if let Err(err) = session.begin_transaction().await {
            session.restore_bulk_mode().await;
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

    let mut reader = BufReader::with_capacity(2 * 1024 * 1024, file);
    let mut parser = SqlStreamParser::new(engine);
    let mut bytes_processed = 0u64;
    let mut last_progress_emit = Instant::now();
    let mut last_milestone_log = Instant::now();

    let mut executed = 0u64;
    let mut failed = 0u64;
    let mut stmt_counter = 0u64;
    let mut stmts_since_commit = 0u64;
    let mut bytes_since_commit = 0u64;
    let mut cancelled = false;
    let mut stopped_on_error = false;
    let mut errors = Vec::new();
    let mut line_buf = String::new();

    let mut insert_buf = InsertCoalesceBuffer::new();
    let mut dml_batch = DmlBatchBuffer::new();
    let use_dml_batch =
        req.fast_bulk_mode && !req.wrap_in_transaction && session.supports_multi_statement_batch();

    // Helper macros to keep borrow checking clean with emit_progress/emit_log closures
    macro_rules! maybe_emit_milestone {
        ($line:expr, $stmt_idx:expr, $bytes_done:expr) => {
            let since_last_log_ms = last_milestone_log.elapsed().as_millis();
            if since_last_log_ms >= 3000 || (executed % 250 == 0 && since_last_log_ms >= 1500) {
                last_milestone_log = Instant::now();
                let pct = (($bytes_done as f64 / total_bytes as f64) * 100.0).min(99.9);
                let elapsed_secs = start.elapsed().as_secs_f64().max(0.001);
                let rate = (executed as f64 / elapsed_secs) as u64;
                emit_log(
                    "info",
                    Some($line),
                    Some($stmt_idx),
                    format!(
                        "Progress: {} stmts ({:.1}%, {} / {}, ~{} stmts/s)",
                        executed,
                        pct,
                        format_bytes($bytes_done),
                        format_bytes(total_bytes),
                        rate
                    ),
                    None,
                );
            }
        };
    }

    macro_rules! maybe_chunk_commit {
        () => {
            if chunked_autocommit_active
                && (stmts_since_commit >= CHUNK_COMMIT_STMTS
                    || bytes_since_commit >= CHUNK_COMMIT_BYTES)
            {
                if let Err(err) = session.commit_transaction().await {
                    emit_log(
                        "warn",
                        None,
                        None,
                        format!("Chunk COMMIT warning: {}", err),
                        None,
                    );
                }
                stmts_since_commit = 0;
                bytes_since_commit = 0;
            }
        };
    }

    macro_rules! exec_single_pending {
        ($item:expr) => {{
            let item: PendingStmt = $item;
            if cancel.load(Ordering::SeqCst) {
                cancelled = true;
            } else {
                if last_progress_emit.elapsed().as_millis() >= 100 {
                    last_progress_emit = Instant::now();
                    let pct =
                        ((item.bytes_processed as f64 / total_bytes as f64) * 100.0).min(99.5);
                    emit_progress(
                        "running",
                        pct,
                        format!(
                            "Executing statement #{} (Line {})...",
                            item.stmt_index, item.start_line
                        ),
                        item.bytes_processed,
                        total_bytes,
                        executed,
                        failed,
                    );
                }
                match session.execute_statement(&item.sql).await {
                    Ok(()) => {
                        executed += 1;
                        stmts_since_commit += 1;
                        bytes_since_commit += item.sql.len() as u64;
                        if last_progress_emit.elapsed().as_millis() >= 100 {
                            last_progress_emit = Instant::now();
                            let pct = ((item.bytes_processed as f64 / total_bytes as f64) * 100.0)
                                .min(99.5);
                            emit_progress(
                                "running",
                                pct,
                                format!(
                                    "Executed {} statement(s) (Line {})",
                                    executed, item.start_line
                                ),
                                item.bytes_processed,
                                total_bytes,
                                executed,
                                failed,
                            );
                        }
                        maybe_emit_milestone!(item.start_line, item.stmt_index, item.bytes_processed);
                        maybe_chunk_commit!();
                    }
                    Err(err) => {
                        if cancel.load(Ordering::SeqCst) {
                            cancelled = true;
                        } else {
                            failed += 1;
                            let err_msg = err.to_string();
                            let snippet = make_sql_snippet(&item.sql, 200);
                            emit_log(
                                "error",
                                Some(item.start_line),
                                Some(item.stmt_index),
                                err_msg.clone(),
                                Some(snippet),
                            );
                            if errors.len() < 100 {
                                errors.push(format!("[Line {}] {}", item.start_line, err_msg));
                            }
                            last_progress_emit = Instant::now();
                            let pct = ((item.bytes_processed as f64 / total_bytes as f64) * 100.0)
                                .min(99.5);
                            emit_progress(
                                "running",
                                pct,
                                format!(
                                    "Error at statement #{} (Line {})",
                                    item.stmt_index, item.start_line
                                ),
                                item.bytes_processed,
                                total_bytes,
                                executed,
                                failed,
                            );
                            if req.error_policy == ImportErrorPolicy::StopOnError {
                                stopped_on_error = true;
                            }
                        }
                    }
                }
            }
        }};
    }

    macro_rules! flush_insert_buf {
        () => {
            if !insert_buf.is_empty() {
                if insert_buf.items.len() == 1 {
                    let item = insert_buf.items.pop().unwrap();
                    insert_buf.clear();
                    exec_single_pending!(item);
                } else {
                    let batch_len = insert_buf.items.len() as u64;
                    let batch_bytes = insert_buf.merged_sql.len() as u64;
                    let last_line = insert_buf.items.last().map(|x| x.start_line).unwrap_or(0);
                    let last_stmt_idx = insert_buf.items.last().map(|x| x.stmt_index).unwrap_or(0);
                    let last_bytes = insert_buf
                        .items
                        .last()
                        .map(|x| x.bytes_processed)
                        .unwrap_or(bytes_processed);

                    if last_progress_emit.elapsed().as_millis() >= 100 {
                        last_progress_emit = Instant::now();
                        let pct = ((last_bytes as f64 / total_bytes as f64) * 100.0).min(99.5);
                        emit_progress(
                            "running",
                            pct,
                            format!(
                                "Executing merged INSERT batch ({} rows, Line {})...",
                                batch_len, last_line
                            ),
                            last_bytes,
                            total_bytes,
                            executed,
                            failed,
                        );
                    }

                    match session.execute_statement(&insert_buf.merged_sql).await {
                        Ok(()) => {
                            insert_buf.clear();
                            executed += batch_len;
                            stmts_since_commit += batch_len;
                            bytes_since_commit += batch_bytes;
                            if last_progress_emit.elapsed().as_millis() >= 100 {
                                last_progress_emit = Instant::now();
                                let pct =
                                    ((last_bytes as f64 / total_bytes as f64) * 100.0).min(99.5);
                                emit_progress(
                                    "running",
                                    pct,
                                    format!(
                                        "Executed {} statement(s) (Line {})",
                                        executed, last_line
                                    ),
                                    last_bytes,
                                    total_bytes,
                                    executed,
                                    failed,
                                );
                            }
                            maybe_emit_milestone!(last_line, last_stmt_idx, last_bytes);
                            maybe_chunk_commit!();
                        }
                        Err(err) => {
                            if cancel.load(Ordering::SeqCst) {
                                insert_buf.clear();
                                cancelled = true;
                            } else if req.wrap_in_transaction && engine == DbEngine::Postgres {
                                // Inside an explicit Postgres transaction, the tx is now aborted;
                                // report error immediately without retrying individual statements.
                                let first = insert_buf.items.remove(0);
                                insert_buf.clear();
                                failed += 1;
                                let err_msg = err.to_string();
                                let snippet = make_sql_snippet(&first.sql, 200);
                                emit_log(
                                    "error",
                                    Some(first.start_line),
                                    Some(first.stmt_index),
                                    err_msg.clone(),
                                    Some(snippet),
                                );
                                if errors.len() < 100 {
                                    errors.push(format!("[Line {}] {}", first.start_line, err_msg));
                                }
                                if req.error_policy == ImportErrorPolicy::StopOnError {
                                    stopped_on_error = true;
                                }
                            } else {
                                // A single merged INSERT is atomic: none of the rows were inserted.
                                // Fall back to 1-by-1 execution to pinpoint the exact failing line!
                                let pending_items: Vec<PendingStmt> =
                                    insert_buf.items.drain(..).collect();
                                insert_buf.clear();
                                for pending in pending_items {
                                    exec_single_pending!(pending);
                                    if cancelled || stopped_on_error {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        };
    }

    macro_rules! flush_dml_batch {
        () => {
            if !dml_batch.is_empty() {
                if dml_batch.items.len() == 1 {
                    let item = dml_batch.items.pop().unwrap();
                    dml_batch.clear();
                    exec_single_pending!(item);
                } else {
                    let batch_len = dml_batch.items.len() as u64;
                    let batch_bytes = dml_batch.total_bytes as u64;
                    let last_line = dml_batch.items.last().map(|x| x.start_line).unwrap_or(0);
                    let last_stmt_idx = dml_batch.items.last().map(|x| x.stmt_index).unwrap_or(0);
                    let last_bytes = dml_batch
                        .items
                        .last()
                        .map(|x| x.bytes_processed)
                        .unwrap_or(bytes_processed);

                    let stmt_refs: Vec<&str> =
                        dml_batch.items.iter().map(|x| x.sql.as_str()).collect();

                    match session.execute_batch(&stmt_refs).await {
                        Ok(()) => {
                            dml_batch.clear();
                            executed += batch_len;
                            stmts_since_commit += batch_len;
                            bytes_since_commit += batch_bytes;
                            if last_progress_emit.elapsed().as_millis() >= 100 {
                                last_progress_emit = Instant::now();
                                let pct =
                                    ((last_bytes as f64 / total_bytes as f64) * 100.0).min(99.5);
                                emit_progress(
                                    "running",
                                    pct,
                                    format!(
                                        "Executed {} statement(s) (Line {})",
                                        executed, last_line
                                    ),
                                    last_bytes,
                                    total_bytes,
                                    executed,
                                    failed,
                                );
                            }
                            maybe_emit_milestone!(last_line, last_stmt_idx, last_bytes);
                        }
                        Err(_) => {
                            if cancel.load(Ordering::SeqCst) {
                                dml_batch.clear();
                                cancelled = true;
                            } else {
                                // Atomic batch failed & rolled back; fall back 1-by-1 for exact line reporting.
                                let pending_items: Vec<PendingStmt> =
                                    dml_batch.items.drain(..).collect();
                                dml_batch.clear();
                                for pending in pending_items {
                                    exec_single_pending!(pending);
                                    if cancelled || stopped_on_error {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        };
    }

    emit_progress(
        "running",
        0.0,
        format!("Reading {}...", file_name),
        0,
        total_bytes,
        0,
        0,
    );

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
                    flush_insert_buf!();
                    if cancelled || stopped_on_error {
                        break 'read_loop;
                    }
                    flush_dml_batch!();
                    if cancelled || stopped_on_error {
                        break 'read_loop;
                    }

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
                        let stmt_sql = sql.clone();

                        if req.fast_bulk_mode && stmt_sql.len() < INSERT_COALESCE_MAX_BYTES {
                            if let Some((prefix, values_body, tuple_count)) =
                                split_coalescable_insert(&stmt_sql, engine)
                            {
                                let prefix_owned = prefix.to_string();
                                let values_owned = values_body.to_string();
                                if !dml_batch.is_empty() {
                                    flush_dml_batch!();
                                    if cancelled || stopped_on_error {
                                        break 'read_loop;
                                    }
                                }
                                if !insert_buf.can_accept(
                                    &prefix_owned,
                                    values_owned.len(),
                                    tuple_count,
                                    engine,
                                ) {
                                    flush_insert_buf!();
                                    if cancelled || stopped_on_error {
                                        break 'read_loop;
                                    }
                                }
                                insert_buf.push(
                                    &prefix_owned,
                                    &values_owned,
                                    tuple_count,
                                    PendingStmt {
                                        sql: stmt_sql,
                                        start_line,
                                        stmt_index: stmt_counter,
                                        bytes_processed,
                                    },
                                );
                                continue;
                            }
                        }

                        // Not a coalescable INSERT: flush any pending INSERT batch first to preserve order
                        if !insert_buf.is_empty() {
                            flush_insert_buf!();
                            if cancelled || stopped_on_error {
                                break 'read_loop;
                            }
                        }

                        if use_dml_batch
                            && stmt_sql.len() < BATCH_EXEC_MAX_BYTES
                            && is_safe_batch_dml(&stmt_sql, engine)
                        {
                            if !dml_batch.can_accept(stmt_sql.len()) {
                                flush_dml_batch!();
                                if cancelled || stopped_on_error {
                                    break 'read_loop;
                                }
                            }
                            dml_batch.push(PendingStmt {
                                sql: stmt_sql,
                                start_line,
                                stmt_index: stmt_counter,
                                bytes_processed,
                            });
                            continue;
                        }

                        if !dml_batch.is_empty() {
                            flush_dml_batch!();
                            if cancelled || stopped_on_error {
                                break 'read_loop;
                            }
                        }

                        exec_single_pending!(PendingStmt {
                            sql: stmt_sql,
                            start_line,
                            stmt_index: stmt_counter,
                            bytes_processed,
                        });
                        if cancelled || stopped_on_error {
                            break 'read_loop;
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

    // Flush any remaining buffered batches on normal EOF
    if !cancelled && !stopped_on_error {
        flush_insert_buf!();
    }
    if !cancelled && !stopped_on_error {
        flush_dml_batch!();
    }
    let _ = (
        last_progress_emit,
        last_milestone_log,
        stmts_since_commit,
        bytes_since_commit,
    );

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
        session.restore_bulk_mode().await;
    } else if stopped_on_error {
        session.cleanup().await;
    } else {
        session.restore_bulk_mode().await;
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

    #[test]
    fn split_coalescable_insert_accepts_plain_and_escaped_inserts() {
        let s1 = "INSERT INTO `users` (`id`, `name`) VALUES (1, 'O\\'Reilly, Jr.')";
        let (prefix, vals, tuples) = split_coalescable_insert(s1, DbEngine::Mysql).unwrap();
        assert_eq!(prefix, "INSERT INTO `users` (`id`, `name`) VALUES");
        assert_eq!(vals, "(1, 'O\\'Reilly, Jr.')");
        assert_eq!(tuples, 1);

        let s2 = "# comment\nINSERT IGNORE INTO users VALUES (1, (2 + 3)), (4, 5)";
        let (p2, v2, t2) = split_coalescable_insert(s2, DbEngine::Mysql).unwrap();
        assert_eq!(p2, "INSERT IGNORE INTO users VALUES");
        assert_eq!(v2, "(1, (2 + 3)), (4, 5)");
        assert_eq!(t2, 2);
    }

    #[test]
    fn split_coalescable_insert_rejects_trailing_clauses_and_select() {
        assert!(split_coalescable_insert(
            "INSERT INTO users VALUES (1, 'a') ON DUPLICATE KEY UPDATE name = 'a'",
            DbEngine::Mysql
        )
        .is_none());
        assert!(split_coalescable_insert(
            "INSERT INTO users (id) VALUES (1) ON CONFLICT (id) DO NOTHING",
            DbEngine::Postgres
        )
        .is_none());
        assert!(split_coalescable_insert(
            "INSERT INTO users (id) VALUES (1) RETURNING id",
            DbEngine::Postgres
        )
        .is_none());
        assert!(split_coalescable_insert(
            "INSERT INTO users (id) SELECT id FROM old_users",
            DbEngine::Mysql
        )
        .is_none());
        assert!(split_coalescable_insert(
            "INSERT INTO users (bio) VALUES ($tag$hello$tag$)",
            DbEngine::Postgres
        )
        .is_none());
    }

    #[test]
    fn insert_coalesce_buffer_merges_same_prefix_only() {
        let mut buf = InsertCoalesceBuffer::new();
        let s1 = "INSERT INTO `t` VALUES (1, 'a')";
        let s2 = "INSERT INTO `t` VALUES (2, 'b')";
        let s3 = "INSERT INTO `other` VALUES (3, 'c')";

        let (p1, v1, t1) = split_coalescable_insert(s1, DbEngine::Mysql).unwrap();
        assert!(buf.can_accept(p1, v1.len(), t1, DbEngine::Mysql));
        buf.push(
            p1,
            v1,
            t1,
            PendingStmt {
                sql: s1.into(),
                start_line: 1,
                stmt_index: 1,
                bytes_processed: 32,
            },
        );

        let (p2, v2, t2) = split_coalescable_insert(s2, DbEngine::Mysql).unwrap();
        assert!(buf.can_accept(p2, v2.len(), t2, DbEngine::Mysql));
        buf.push(
            p2,
            v2,
            t2,
            PendingStmt {
                sql: s2.into(),
                start_line: 2,
                stmt_index: 2,
                bytes_processed: 64,
            },
        );

        assert_eq!(
            buf.merged_sql,
            "INSERT INTO `t` VALUES (1, 'a'),(2, 'b')"
        );
        assert_eq!(buf.items.len(), 2);

        let (p3, v3, t3) = split_coalescable_insert(s3, DbEngine::Mysql).unwrap();
        assert!(!buf.can_accept(p3, v3.len(), t3, DbEngine::Mysql));
    }

    #[test]
    fn safe_batch_dml_filters_ddl_and_tx_control() {
        assert!(is_safe_batch_dml("INSERT INTO t VALUES (1)", DbEngine::Postgres));
        assert!(is_safe_batch_dml("  -- c\nUPDATE t SET a = 1", DbEngine::Postgres));
        assert!(is_safe_batch_dml("DELETE FROM t WHERE id = 1", DbEngine::Postgres));
        assert!(!is_safe_batch_dml("CREATE TABLE t (id INT)", DbEngine::Postgres));
        assert!(!is_safe_batch_dml("BEGIN", DbEngine::Postgres));
        assert!(!is_safe_batch_dml("COMMIT", DbEngine::Postgres));
        assert!(!is_safe_batch_dml("VACUUM ANALYZE t", DbEngine::Postgres));
    }
}

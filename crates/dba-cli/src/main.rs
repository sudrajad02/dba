use clap::{Parser, Subcommand};
use dba_core::{ConnectionManager, DbEngine, RedisCommandRequest, StorageManager};
use std::sync::Arc;

#[derive(Parser)]
#[command(name = "dba-cli", version, about = "Headless CLI runner for DBa")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// List saved connection profiles
    ListConnections,
    /// List saved batch jobs
    ListJobs,
    /// Execute a SQL query against a saved connection ID
    RunQuery {
        #[arg(short, long)]
        connection_id: String,
        #[arg(short, long)]
        database: Option<String>,
        #[arg(short, long)]
        sql: String,
        #[arg(long, default_value_t = false)]
        confirm_safety: bool,
    },
    /// Execute a Redis command against a saved Redis connection ID
    RunRedis {
        #[arg(short, long)]
        connection_id: String,
        #[arg(long, default_value_t = 0)]
        db: u32,
        #[arg(short = 'x', long)]
        command: String,
        #[arg(long, default_value_t = false)]
        confirm_safety: bool,
    },
    /// Execute a scheduled batch job (systemd --user timer target)
    RunJob {
        job_id: String,
        #[arg(long, default_value_t = false)]
        no_notify: bool,
    },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    let cli = Cli::parse();
    let storage = Arc::new(StorageManager::initialize()?);
    let manager = ConnectionManager::new(storage.clone());

    match cli.command {
        Commands::ListConnections => {
            let conns = storage.list_connections()?;
            println!("{}", serde_json::to_string_pretty(&conns)?);
        }
        Commands::ListJobs => {
            let jobs = storage.list_batch_jobs()?;
            println!("{}", serde_json::to_string_pretty(&jobs)?);
        }
        Commands::RunQuery {
            connection_id,
            database,
            sql,
            confirm_safety,
        } => {
            let profile = storage
                .get_connection(&connection_id)?
                .ok_or_else(|| anyhow::anyhow!("Connection '{}' not found", connection_id))?;
            manager.connect(&connection_id).await?;
            if profile.engine == DbEngine::Redis {
                let db = database
                    .as_deref()
                    .and_then(|s| s.trim().strip_prefix("db").unwrap_or(s.trim()).parse::<u32>().ok())
                    .or_else(|| profile.redis.as_ref().map(|r| r.db_index))
                    .unwrap_or(0);
                let resp = manager
                    .redis_execute_command(&RedisCommandRequest {
                        connection_id: connection_id.clone(),
                        db,
                        command_line: sql,
                        confirmed_production: confirm_safety,
                    })
                    .await?;
                println!("{}", serde_json::to_string_pretty(&resp)?);
            } else {
                let resp = manager
                    .execute_query(
                        &connection_id,
                        database.as_deref(),
                        &sql,
                        None,
                        confirm_safety,
                    )
                    .await?;
                println!("{}", serde_json::to_string_pretty(&resp)?);
            }
            manager.disconnect(&connection_id).await?;
        }
        Commands::RunRedis {
            connection_id,
            db,
            command,
            confirm_safety,
        } => {
            manager.connect(&connection_id).await?;
            let resp = manager
                .redis_execute_command(&RedisCommandRequest {
                    connection_id: connection_id.clone(),
                    db,
                    command_line: command,
                    confirmed_production: confirm_safety,
                })
                .await?;
            println!("{}", serde_json::to_string_pretty(&resp)?);
            manager.disconnect(&connection_id).await?;
        }
        Commands::RunJob { job_id, no_notify } => {
            let Some(job) = storage.get_batch_job(&job_id)? else {
                anyhow::bail!("Batch job '{}' not found in workspace/jobs/", job_id);
            };
            let log = manager.run_batch_job(&job, !no_notify).await?;
            println!("{}", log.output);
            if log.status != "success" {
                std::process::exit(1);
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_list_subcommands() {
        let conns = Cli::try_parse_from(["dba-cli", "list-connections"]).unwrap();
        assert!(matches!(conns.command, Commands::ListConnections));

        let jobs = Cli::try_parse_from(["dba-cli", "list-jobs"]).unwrap();
        assert!(matches!(jobs.command, Commands::ListJobs));
    }

    #[test]
    fn parse_run_query_defaults_and_flags() {
        let cli = Cli::try_parse_from([
            "dba-cli",
            "run-query",
            "-c",
            "pg-1",
            "-d",
            "app",
            "-s",
            "SELECT 1",
            "--confirm-safety",
        ])
        .unwrap();

        match cli.command {
            Commands::RunQuery {
                connection_id,
                database,
                sql,
                confirm_safety,
            } => {
                assert_eq!(connection_id, "pg-1");
                assert_eq!(database.as_deref(), Some("app"));
                assert_eq!(sql, "SELECT 1");
                assert!(confirm_safety);
            }
            _ => panic!("expected RunQuery"),
        }
    }

    #[test]
    fn parse_run_redis_defaults() {
        let cli = Cli::try_parse_from([
            "dba-cli",
            "run-redis",
            "--connection-id",
            "redis-1",
            "-x",
            "PING",
        ])
        .unwrap();

        match cli.command {
            Commands::RunRedis {
                connection_id,
                db,
                command,
                confirm_safety,
            } => {
                assert_eq!(connection_id, "redis-1");
                assert_eq!(db, 0);
                assert_eq!(command, "PING");
                assert!(!confirm_safety);
            }
            _ => panic!("expected RunRedis"),
        }
    }

    #[test]
    fn parse_run_job_flags() {
        let cli = Cli::try_parse_from(["dba-cli", "run-job", "job-42", "--no-notify"]).unwrap();
        match cli.command {
            Commands::RunJob { job_id, no_notify } => {
                assert_eq!(job_id, "job-42");
                assert!(no_notify);
            }
            _ => panic!("expected RunJob"),
        }
    }
}

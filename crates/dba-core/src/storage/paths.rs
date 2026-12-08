use crate::error::{DbaError, Result};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct DbaPaths {
    pub data_dir: PathBuf,
    pub sqlite_db: PathBuf,
    pub workspace_dir: PathBuf,
    pub connections_file: PathBuf,
    pub queries_dir: PathBuf,
    pub snippets_dir: PathBuf,
    pub models_dir: PathBuf,
    pub charts_dir: PathBuf,
    pub jobs_dir: PathBuf,
}

impl DbaPaths {
    /// Follows Linux XDG Base Directory Specification (~/.local/share/dba/),
    /// or `DBA_DATA_DIR` when explicitly provided (e.g. in tests or CI).
    pub fn resolve() -> Result<Self> {
        if let Ok(custom) = std::env::var("DBA_DATA_DIR") {
            let trimmed = custom.trim();
            if !trimmed.is_empty() {
                return Ok(Self::for_data_dir(PathBuf::from(trimmed)));
            }
        }
        let base = dirs::data_local_dir()
            .or_else(|| dirs::home_dir().map(|h| h.join(".local/share")))
            .ok_or_else(|| DbaError::Storage("Cannot resolve XDG data directory".into()))?;
        Ok(Self::for_data_dir(base.join("dba")))
    }

    pub fn for_data_dir(data_dir: PathBuf) -> Self {
        let workspace_dir = data_dir.join("workspace");
        Self {
            sqlite_db: data_dir.join("dba.db"),
            connections_file: workspace_dir.join("connections.json"),
            queries_dir: workspace_dir.join("queries"),
            snippets_dir: workspace_dir.join("snippets"),
            models_dir: workspace_dir.join("models"),
            charts_dir: workspace_dir.join("charts"),
            jobs_dir: workspace_dir.join("jobs"),
            workspace_dir,
            data_dir,
        }
    }

    pub fn ensure_dirs(&self) -> Result<()> {
        for dir in [
            &self.data_dir,
            &self.workspace_dir,
            &self.queries_dir,
            &self.snippets_dir,
            &self.models_dir,
            &self.charts_dir,
            &self.jobs_dir,
        ] {
            fs::create_dir_all(dir)?;
        }
        Ok(())
    }
}

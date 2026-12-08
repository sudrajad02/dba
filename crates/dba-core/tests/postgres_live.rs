use chrono::Utc;
use dba_core::drivers::uri::parse_connection_uri;
use dba_core::manager::DuplicateTableRequest;
use dba_core::storage::paths::DbaPaths;
use dba_core::{
    ConnectionManager, ConnectionProfile, ConnectionSaveInput, DbEngine, DbaError, EnvironmentTag,
    ObjectKind, SshConfig, SslConfig, SslMode, StorageManager,
};
use std::sync::Arc;
use uuid::Uuid;

struct CleanupGuard {
    storage: Arc<StorageManager>,
    root: std::path::PathBuf,
    ids: Vec<String>,
}

impl Drop for CleanupGuard {
    fn drop(&mut self) {
        for id in &self.ids {
            let _ = self.storage.delete_connection(id);
        }
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn build_profile(
    id: &str,
    name: &str,
    parsed: &dba_core::ParsedConnectionUri,
    env: EnvironmentTag,
    read_only: bool,
) -> ConnectionProfile {
    let now = Utc::now();
    ConnectionProfile {
        id: id.to_string(),
        name: name.to_string(),
        engine: DbEngine::Postgres,
        host: parsed.host.clone(),
        port: parsed.port,
        database: parsed.database.clone(),
        username: parsed.username.clone(),
        keyring_ref: None,
        group_path: None,
        environment: env,
        color: None,
        read_only,
        ssl: SslConfig {
            mode: parsed.ssl_mode.unwrap_or(SslMode::Disable),
            ..Default::default()
        },
        ssh: SshConfig::default(),
        mongo: None,
        redis: None,
        created_at: now,
        updated_at: now,
    }
}

#[tokio::test]
#[ignore = "Requires live PostgreSQL server passed via DBA_LIVE_POSTGRES_URL (e.g. postgres://dba:dbapassword123@127.0.0.1:15432/dba_test?sslmode=disable)"]
async fn live_postgres_end_to_end() {
    let url = std::env::var("DBA_LIVE_POSTGRES_URL").unwrap_or_else(|_| {
        "postgres://dba:dbapassword123@127.0.0.1:15432/dba_test?sslmode=disable".to_string()
    });
    let parsed = parse_connection_uri(&url).expect("parse DBA_LIVE_POSTGRES_URL");
    assert_eq!(parsed.engine, DbEngine::Postgres);

    let root = std::env::temp_dir().join(format!("dba-pg-live-{}", Uuid::new_v4()));
    let storage = Arc::new(
        StorageManager::initialize_at(DbaPaths::for_data_dir(root.clone()))
            .expect("init StorageManager"),
    );
    let manager = ConnectionManager::new(storage.clone());

    let dev_id = format!("pg-dev-{}", Uuid::new_v4());
    let ro_id = format!("pg-ro-{}", Uuid::new_v4());
    let prod_id = format!("pg-prod-{}", Uuid::new_v4());
    let _cleanup = CleanupGuard {
        storage: storage.clone(),
        root,
        ids: vec![dev_id.clone(), ro_id.clone(), prod_id.clone()],
    };

    // 1. Test connection, save, connect
    let dev_profile = build_profile(&dev_id, "Live PG Dev", &parsed, EnvironmentTag::Local, false);
    let test_res = manager
        .test_connection(ConnectionSaveInput {
            profile: dev_profile.clone(),
            password: parsed.password.clone(),
            ssh_secret: None,
        })
        .await;
    assert!(test_res.ok, "test_connection failed: {}", test_res.message);

    manager
        .save_connection_input(ConnectionSaveInput {
            profile: dev_profile,
            password: parsed.password.clone(),
            ssh_secret: None,
        })
        .await
        .expect("save dev profile");
    manager.connect(&dev_id).await.expect("connect dev");

    let db = parsed.database.as_deref();
    let dbs = manager.list_databases(&dev_id).await.expect("list_databases");
    assert!(!dbs.is_empty());

    let schemas = manager
        .list_schemas(&dev_id, db)
        .await
        .expect("list_schemas");
    assert!(schemas.iter().any(|s| s.name == "public"));

    // 2. DDL & CRUD & duplicate_table
    let suffix = Uuid::new_v4().simple().to_string();
    let tbl = format!("dba_it_pg_{}", &suffix[..8]);
    let copy_tbl = format!("{}_copy", tbl);

    manager
        .execute_query(
            &dev_id,
            db,
            &format!("CREATE TABLE public.\"{tbl}\" (id INT PRIMARY KEY, name TEXT NOT NULL)"),
            None,
            true,
        )
        .await
        .expect("create table");

    manager
        .execute_query(
            &dev_id,
            db,
            &format!("INSERT INTO public.\"{tbl}\" (id, name) VALUES (1, 'alpha'), (2, 'beta')"),
            None,
            false,
        )
        .await
        .expect("insert rows");

    let select_res = manager
        .execute_query(
            &dev_id,
            db,
            &format!("SELECT id, name FROM public.\"{tbl}\" ORDER BY id"),
            None,
            false,
        )
        .await
        .expect("select rows");
    assert_eq!(select_res.result_sets[0].rows.len(), 2);

    let objects = manager
        .list_objects(&dev_id, db, Some("public"))
        .await
        .expect("list_objects");
    assert!(objects.iter().any(|o| o.name == tbl));

    manager
        .duplicate_table(DuplicateTableRequest {
            connection_id: &dev_id,
            database: db,
            schema: Some("public"),
            source: &tbl,
            target: &copy_tbl,
            with_data: true,
            confirmed_production: true,
        })
        .await
        .expect("duplicate_table");

    let copy_res = manager
        .execute_query(
            &dev_id,
            db,
            &format!("SELECT COUNT(*) FROM public.\"{copy_tbl}\""),
            None,
            false,
        )
        .await
        .expect("count copy");
    assert_eq!(copy_res.result_sets[0].rows[0][0], serde_json::json!(2));

    // 3. Read-Only Mode blocks mutations & EXPLAIN ANALYZE DELETE
    let ro_profile = build_profile(&ro_id, "Live PG RO", &parsed, EnvironmentTag::Staging, true);
    manager
        .save_connection_input(ConnectionSaveInput {
            profile: ro_profile,
            password: parsed.password.clone(),
            ssh_secret: None,
        })
        .await
        .expect("save ro profile");
    manager.connect(&ro_id).await.expect("connect ro");

    let ro_insert = manager
        .execute_query(
            &ro_id,
            db,
            &format!("INSERT INTO public.\"{tbl}\" (id, name) VALUES (99, 'blocked')"),
            None,
            true,
        )
        .await;
    assert!(matches!(ro_insert, Err(DbaError::ReadOnlyBlocked(_))));

    let ro_explain_del = manager
        .execute_query(
            &ro_id,
            db,
            &format!("EXPLAIN ANALYZE DELETE FROM public.\"{tbl}\" WHERE id = 1"),
            None,
            true,
        )
        .await;
    assert!(matches!(ro_explain_del, Err(DbaError::ReadOnlyBlocked(_))));

    // 4. Production Safety Guard enforcement
    let prod_profile = build_profile(
        &prod_id,
        "Live PG Prod",
        &parsed,
        EnvironmentTag::Production,
        false,
    );
    manager
        .save_connection_input(ConnectionSaveInput {
            profile: prod_profile,
            password: parsed.password.clone(),
            ssh_secret: None,
        })
        .await
        .expect("save prod profile");
    manager.connect(&prod_id).await.expect("connect prod");

    let unconfirmed_update = manager
        .execute_query(
            &prod_id,
            db,
            &format!("UPDATE public.\"{tbl}\" SET name = 'prod' WHERE id = 1"),
            None,
            false,
        )
        .await;
    assert!(matches!(
        unconfirmed_update,
        Err(DbaError::SafetyGuardBlocked(_))
    ));

    manager
        .execute_query(
            &prod_id,
            db,
            &format!("UPDATE public.\"{tbl}\" SET name = 'prod' WHERE id = 1"),
            None,
            true,
        )
        .await
        .expect("confirmed production update succeeds");

    // Cleanup test tables
    manager
        .drop_object(&dev_id, db, Some("public"), &copy_tbl, ObjectKind::Table, true)
        .await
        .expect("drop copy table");
    manager
        .drop_object(&dev_id, db, Some("public"), &tbl, ObjectKind::Table, true)
        .await
        .expect("drop table");

    for id in [&dev_id, &ro_id, &prod_id] {
        let _ = manager.disconnect(id).await;
    }
}

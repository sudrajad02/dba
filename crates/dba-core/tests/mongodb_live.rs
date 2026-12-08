use chrono::Utc;
use dba_core::drivers::uri::parse_connection_uri;
use dba_core::storage::paths::DbaPaths;
use dba_core::{
    ConnectionManager, ConnectionProfile, ConnectionSaveInput, DbEngine, DbaError, EnvironmentTag,
    MongoApplyChangesRequest, MongoDocChange, MongoDocRequest, MongoQueryRequest, ObjectKind,
    SshConfig, SslConfig, SslMode, StorageManager,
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
        engine: DbEngine::Mongodb,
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
        mongo: parsed.mongo.clone(),
        redis: None,
        created_at: now,
        updated_at: now,
    }
}

#[tokio::test]
#[ignore = "Requires live MongoDB server passed via DBA_LIVE_MONGODB_URL (e.g. mongodb://dba:dbapassword123@127.0.0.1:17017/dba_test?authSource=admin&directConnection=true)"]
async fn live_mongodb_end_to_end() {
    let url = std::env::var("DBA_LIVE_MONGODB_URL").unwrap_or_else(|_| {
        "mongodb://dba:dbapassword123@127.0.0.1:17017/dba_test?authSource=admin&directConnection=true"
            .to_string()
    });
    let parsed = parse_connection_uri(&url).expect("parse DBA_LIVE_MONGODB_URL");
    assert_eq!(parsed.engine, DbEngine::Mongodb);

    let root = std::env::temp_dir().join(format!("dba-mongo-live-{}", Uuid::new_v4()));
    let storage = Arc::new(
        StorageManager::initialize_at(DbaPaths::for_data_dir(root.clone()))
            .expect("init StorageManager"),
    );
    let manager = ConnectionManager::new(storage.clone());

    let dev_id = format!("mongo-dev-{}", Uuid::new_v4());
    let ro_id = format!("mongo-ro-{}", Uuid::new_v4());
    let prod_id = format!("mongo-prod-{}", Uuid::new_v4());
    let _cleanup = CleanupGuard {
        storage: storage.clone(),
        root,
        ids: vec![dev_id.clone(), ro_id.clone(), prod_id.clone()],
    };

    let dev_profile = build_profile(&dev_id, "Live Mongo Dev", &parsed, EnvironmentTag::Local, false);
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

    let db = parsed.database.clone().unwrap_or_else(|| "dba_test".into());
    let suffix = Uuid::new_v4().simple().to_string();
    let coll = format!("dba_it_mg_{}", &suffix[..8]);

    // 1. Insert, update, fetch, aggregate via MQL & document changes
    manager
        .mongo_execute_mql(&MongoQueryRequest {
            connection_id: dev_id.clone(),
            database: db.clone(),
            collection: coll.clone(),
            operation: "insertOne".into(),
            filter_json: None,
            sort_json: None,
            projection_json: None,
            pipeline_json: None,
            document_json: Some(r#"{"name":"alpha","score":10}"#.into()),
            update_json: None,
            limit: None,
            skip: None,
            confirmed_safety: true,
        })
        .await
        .expect("insertOne");

    manager
        .mongo_apply_document_changes(&MongoApplyChangesRequest {
            connection_id: dev_id.clone(),
            database: db.clone(),
            collection: coll.clone(),
            changes: vec![MongoDocChange::Insert {
                document: serde_json::json!({ "name": "beta", "score": 25 }),
            }],
            confirmed_production: true,
        })
        .await
        .expect("apply_document_changes insert");

    let fetched = manager
        .mongo_fetch_documents(&MongoDocRequest {
            connection_id: dev_id.clone(),
            database: db.clone(),
            collection: coll.clone(),
            filter_json: None,
            sort_json: Some(r#"{"score": 1}"#.into()),
            projection_json: None,
            page: 1,
            page_size: 20,
        })
        .await
        .expect("fetch_documents");
    assert_eq!(fetched.total_count, 2);

    let objects = manager
        .list_objects(&dev_id, Some(&db), None)
        .await
        .expect("list_objects");
    assert!(objects.iter().any(|o| o.name == coll));

    let agg = manager
        .mongo_execute_mql(&MongoQueryRequest {
            connection_id: dev_id.clone(),
            database: db.clone(),
            collection: coll.clone(),
            operation: "aggregate".into(),
            filter_json: None,
            sort_json: None,
            projection_json: None,
            pipeline_json: Some(r#"[{"$match":{"score":{"$gte":20}}}]"#.into()),
            document_json: None,
            update_json: None,
            limit: None,
            skip: None,
            confirmed_safety: false,
        })
        .await
        .expect("aggregate");
    assert_eq!(agg.documents.len(), 1);
    assert_eq!(agg.documents[0]["name"], "beta");

    // 2. Read-Only enforcement
    let ro_profile = build_profile(&ro_id, "Live Mongo RO", &parsed, EnvironmentTag::Staging, true);
    manager
        .save_connection_input(ConnectionSaveInput {
            profile: ro_profile,
            password: parsed.password.clone(),
            ssh_secret: None,
        })
        .await
        .expect("save ro profile");
    manager.connect(&ro_id).await.expect("connect ro");

    let ro_write = manager
        .mongo_execute_mql(&MongoQueryRequest {
            connection_id: ro_id.clone(),
            database: db.clone(),
            collection: coll.clone(),
            operation: "insertOne".into(),
            filter_json: None,
            sort_json: None,
            projection_json: None,
            pipeline_json: None,
            document_json: Some(r#"{"name":"blocked"}"#.into()),
            update_json: None,
            limit: None,
            skip: None,
            confirmed_safety: true,
        })
        .await;
    assert!(matches!(ro_write, Err(DbaError::ReadOnlyBlocked(_))));

    // 3. Production Safety Guard enforcement
    let prod_profile = build_profile(
        &prod_id,
        "Live Mongo Prod",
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

    let unconfirmed_del = manager
        .mongo_execute_mql(&MongoQueryRequest {
            connection_id: prod_id.clone(),
            database: db.clone(),
            collection: coll.clone(),
            operation: "deleteMany".into(),
            filter_json: Some(r#"{"name":"alpha"}"#.into()),
            sort_json: None,
            projection_json: None,
            pipeline_json: None,
            document_json: None,
            update_json: None,
            limit: None,
            skip: None,
            confirmed_safety: false,
        })
        .await;
    assert!(matches!(unconfirmed_del, Err(DbaError::SafetyGuardBlocked(_))));

    manager
        .mongo_execute_mql(&MongoQueryRequest {
            connection_id: prod_id.clone(),
            database: db.clone(),
            collection: coll.clone(),
            operation: "deleteMany".into(),
            filter_json: Some(r#"{"name":"alpha"}"#.into()),
            sort_json: None,
            projection_json: None,
            pipeline_json: None,
            document_json: None,
            update_json: None,
            limit: None,
            skip: None,
            confirmed_safety: true,
        })
        .await
        .expect("confirmed deleteMany succeeds");

    manager
        .drop_object(&dev_id, Some(&db), None, &coll, ObjectKind::Table, true)
        .await
        .expect("drop collection");

    for id in [&dev_id, &ro_id, &prod_id] {
        let _ = manager.disconnect(id).await;
    }
}

use chrono::Utc;
use dba_core::drivers::uri::{parse_connection_uri, sanitize_redis_uri};
use dba_core::storage::paths::DbaPaths;
use dba_core::{
    ConnectionManager, ConnectionProfile, ConnectionSaveInput, DbEngine, DbaError, EnvironmentTag,
    RedisCollectionMutateRequest, RedisCollectionMutation, RedisCommandRequest,
    RedisConnectionMode, RedisConnectionOptions, RedisCreateKeyRequest, RedisDeleteKeysRequest,
    RedisFlushDbRequest, RedisHashEntry, RedisKeyDetailRequest, RedisRenameKeyRequest,
    RedisScanRequest, RedisScriptRequest, RedisSetTtlRequest, RedisStringSetRequest,
    RedisZSetEntry, SshConfig, SslConfig, SslMode, StorageManager,
};
use std::sync::Arc;
use uuid::Uuid;

struct RedisProfileSpec<'a> {
    id: &'a str,
    name: &'a str,
    host: &'a str,
    port: u16,
    username: &'a str,
    env: EnvironmentTag,
    read_only: bool,
    redis_opts: RedisConnectionOptions,
}

fn make_redis_profile(spec: RedisProfileSpec<'_>) -> ConnectionProfile {
    let now = Utc::now();
    ConnectionProfile {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        engine: DbEngine::Redis,
        host: spec.host.to_string(),
        port: spec.port,
        database: Some(format!("db{}", spec.redis_opts.db_index)),
        username: spec.username.to_string(),
        keyring_ref: None,
        group_path: None,
        environment: spec.env,
        color: None,
        read_only: spec.read_only,
        ssl: SslConfig {
            mode: SslMode::Disable,
            ..Default::default()
        },
        ssh: SshConfig::default(),
        mongo: None,
        redis: Some(spec.redis_opts),
        created_at: now,
        updated_at: now,
    }
}

#[tokio::test]
#[ignore = "Requires live Redis server passed via DBA_LIVE_REDIS_URL (e.g. redis://:verifypass123@127.0.0.1:16379/0)"]
async fn live_redis_workbench_end_to_end() {
    let url = std::env::var("DBA_LIVE_REDIS_URL")
        .unwrap_or_else(|_| "redis://:verifypass123@127.0.0.1:16379/0".to_string());

    let parsed = parse_connection_uri(&url).expect("parse DBA_LIVE_REDIS_URL");
    assert_eq!(parsed.engine, DbEngine::Redis);

    let root = std::env::temp_dir().join(format!("dba-redis-live-{}", Uuid::new_v4()));
    let storage = Arc::new(
        StorageManager::initialize_at(DbaPaths::for_data_dir(root.clone()))
            .expect("init isolated StorageManager"),
    );
    let manager = ConnectionManager::new(storage.clone());

    let dev_id = format!("redis-dev-{}", Uuid::new_v4());
    let ro_id = format!("redis-ro-{}", Uuid::new_v4());
    let prod_id = format!("redis-prod-{}", Uuid::new_v4());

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

    let _cleanup = CleanupGuard {
        storage: storage.clone(),
        root: root.clone(),
        ids: vec![dev_id.clone(), ro_id.clone(), prod_id.clone()],
    };

    // 1. Test URI connection + Standard save/connect
        let mut dev_redis_opts = parsed.redis.clone().unwrap_or_default();
        dev_redis_opts.scan_count = 5; // Exercise SCAN pagination in small batches
        let (sanitized_uri, _) = sanitize_redis_uri(&url).expect("sanitize URI");
        dev_redis_opts.uri_sanitized = Some(sanitized_uri);

        let dev_profile = make_redis_profile(RedisProfileSpec {
            id: &dev_id,
            name: "Live Redis Dev",
            host: &parsed.host,
            port: parsed.port,
            username: &parsed.username,
            env: EnvironmentTag::Local,
            read_only: false,
            redis_opts: dev_redis_opts,
        });
        let test_res = manager
            .test_connection(ConnectionSaveInput {
                profile: dev_profile.clone(),
                password: parsed.password.clone(),
                ssh_secret: None,
            })
            .await;
        assert!(test_res.ok, "test_connection failed: {}", test_res.message);

        let saved_dev = manager
            .save_connection_input(ConnectionSaveInput {
                profile: dev_profile,
                password: parsed.password.clone(),
                ssh_secret: None,
            })
            .await
            .expect("save dev profile");
        let conn_res = manager.connect(&saved_dev.id).await.expect("connect dev");
        assert!(conn_res.ok);

        // Start clean in db0 and db1
        manager
            .redis_flush_db(&RedisFlushDbRequest {
                connection_id: dev_id.clone(),
                db: 0,
                async_mode: false,
                confirmed_production: true,
            })
            .await
            .expect("flush db0");
        manager
            .redis_flush_db(&RedisFlushDbRequest {
                connection_id: dev_id.clone(),
                db: 1,
                async_mode: false,
                confirmed_production: true,
            })
            .await
            .expect("flush db1");

        // 2. Create & inspect all 6 Redis data types
        // 2a. String with TTL + KEEPTTL update
        manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "user:100:profile".into(),
                key_type: "string".into(),
                ttl_seconds: Some(300),
                string_value: Some(r#"{"name":"Alice","role":"admin"}"#.into()),
                hash_entries: vec![],
                list_items: vec![],
                set_members: vec![],
                zset_entries: vec![],
                stream_id: None,
                stream_fields: vec![],
                overwrite: true,
                confirmed_production: false,
            })
            .await
            .expect("create string key");

        manager
            .redis_set_string(&RedisStringSetRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "user:100:profile".into(),
                value: r#"{"name":"Alice","role":"owner"}"#.into(),
                keep_ttl: true,
                ttl_seconds: None,
                confirmed_production: false,
            })
            .await
            .expect("update string with KEEPTTL");

        let str_detail = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "user:100:profile".into(),
                cursor: None,
                offset: None,
                count: None,
                pattern: None,
                reverse: None,
            })
            .await
            .expect("get string detail");
        assert_eq!(str_detail.key_type, "string");
        assert!(str_detail.ttl_seconds > 100, "KEEPTTL should preserve TTL");
        assert_eq!(
            str_detail.string_value.as_deref(),
            Some(r#"{"name":"Alice","role":"owner"}"#)
        );

        // Update string with keep_ttl=false and explicit new TTL
        manager
            .redis_set_string(&RedisStringSetRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "user:100:profile".into(),
                value: r#"{"name":"Alice","role":"maintainer"}"#.into(),
                keep_ttl: false,
                ttl_seconds: Some(45),
                confirmed_production: false,
            })
            .await
            .expect("update string with explicit ttl");
        let str_updated = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "user:100:profile".into(),
                cursor: None,
                offset: None,
                count: None,
                pattern: None,
                reverse: None,
            })
            .await
            .expect("get updated string detail");
        assert!(
            str_updated.ttl_seconds > 0 && str_updated.ttl_seconds <= 45,
            "keep_ttl=false + ttl_seconds=45 should update TTL, got {}",
            str_updated.ttl_seconds
        );

        // 2a-bis. Binary / non-UTF8 string detection + base64 payload
        let raw_client = redis::Client::open(url.as_str()).expect("raw redis client");
        let mut raw_conn = raw_client
            .get_multiplexed_async_connection()
            .await
            .expect("raw async conn");
        let _: () = redis::cmd("SET")
            .arg("bin:payload")
            .arg(&[0xffu8, 0xfe, 0x00, 0x81, 0x42][..])
            .query_async(&mut raw_conn)
            .await
            .expect("set raw binary bytes");
        let bin_detail = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "bin:payload".into(),
                cursor: None,
                offset: None,
                count: None,
                pattern: None,
                reverse: None,
            })
            .await
            .expect("get binary key detail");
        assert!(bin_detail.is_binary, "non-UTF8 bytes must flag is_binary=true");
        assert_eq!(bin_detail.raw_base64.as_deref(), Some("//4AgUI="));

        // 2b. Hash
        manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "session:abc".into(),
                key_type: "hash".into(),
                ttl_seconds: None,
                string_value: None,
                hash_entries: vec![
                    RedisHashEntry {
                        field: "userId".into(),
                        value: "100".into(),
                    },
                    RedisHashEntry {
                        field: "ip".into(),
                        value: "127.0.0.1".into(),
                    },
                ],
                list_items: vec![],
                set_members: vec![],
                zset_entries: vec![],
                stream_id: None,
                stream_fields: vec![],
                overwrite: true,
                confirmed_production: false,
            })
            .await
            .expect("create hash");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "session:abc".into(),
                mutation: RedisCollectionMutation::HashSet {
                    field: "user_id".into(),
                    value: "101".into(),
                    original_field: Some("userId".into()),
                },
                confirmed_production: false,
            })
            .await
            .expect("rename hash field");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "session:abc".into(),
                mutation: RedisCollectionMutation::HashDel {
                    fields: vec!["ip".into()],
                },
                confirmed_production: false,
            })
            .await
            .expect("del hash field");
        let hash_detail = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "session:abc".into(),
                cursor: None,
                offset: None,
                count: Some(50),
                pattern: None,
                reverse: None,
            })
            .await
            .expect("hash detail");
        assert_eq!(hash_detail.hash_entries.len(), 1);
        assert_eq!(hash_detail.hash_entries[0].field, "user_id");
        assert_eq!(hash_detail.hash_entries[0].value, "101");

        // 2c. List
        manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "queue:jobs".into(),
                key_type: "list".into(),
                ttl_seconds: None,
                string_value: None,
                hash_entries: vec![],
                list_items: vec!["job1".into(), "job2".into()],
                set_members: vec![],
                zset_entries: vec![],
                stream_id: None,
                stream_fields: vec![],
                overwrite: true,
                confirmed_production: false,
            })
            .await
            .expect("create list");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "queue:jobs".into(),
                mutation: RedisCollectionMutation::ListPush {
                    value: "job0".into(),
                    head: true,
                },
                confirmed_production: false,
            })
            .await
            .expect("lpush");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "queue:jobs".into(),
                mutation: RedisCollectionMutation::ListSet {
                    index: 1,
                    value: "job1_edited".into(),
                },
                confirmed_production: false,
            })
            .await
            .expect("lset");
        let list_detail = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "queue:jobs".into(),
                cursor: None,
                offset: Some(0),
                count: Some(20),
                pattern: None,
                reverse: None,
            })
            .await
            .expect("list detail");
        assert_eq!(list_detail.list_items.len(), 3);
        assert_eq!(list_detail.list_items[0].value, "job0");
        assert_eq!(list_detail.list_items[1].value, "job1_edited");

        // 2d. Set
        manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "tags:active".into(),
                key_type: "set".into(),
                ttl_seconds: None,
                string_value: None,
                hash_entries: vec![],
                list_items: vec![],
                set_members: vec!["rust".into(), "redis".into()],
                zset_entries: vec![],
                stream_id: None,
                stream_fields: vec![],
                overwrite: true,
                confirmed_production: false,
            })
            .await
            .expect("create set");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "tags:active".into(),
                mutation: RedisCollectionMutation::SetAdd {
                    members: vec!["tauri".into()],
                },
                confirmed_production: false,
            })
            .await
            .expect("sadd");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "tags:active".into(),
                mutation: RedisCollectionMutation::SetRem {
                    members: vec!["redis".into()],
                },
                confirmed_production: false,
            })
            .await
            .expect("srem");
        let set_detail = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "tags:active".into(),
                cursor: None,
                offset: None,
                count: Some(50),
                pattern: None,
                reverse: None,
            })
            .await
            .expect("set detail");
        assert_eq!(set_detail.length, Some(2));
        assert!(set_detail.set_members.contains(&"tauri".to_string()));

        // 2e. ZSet
        manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "leaderboard:weekly".into(),
                key_type: "zset".into(),
                ttl_seconds: None,
                string_value: None,
                hash_entries: vec![],
                list_items: vec![],
                set_members: vec![],
                zset_entries: vec![
                    RedisZSetEntry {
                        score: 10.5,
                        member: "alice".into(),
                    },
                    RedisZSetEntry {
                        score: 20.0,
                        member: "bob".into(),
                    },
                ],
                stream_id: None,
                stream_fields: vec![],
                overwrite: true,
                confirmed_production: false,
            })
            .await
            .expect("create zset");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "leaderboard:weekly".into(),
                mutation: RedisCollectionMutation::ZsetAdd {
                    entries: vec![RedisZSetEntry {
                        score: 99.0,
                        member: "alice".into(),
                    }],
                    original_member: None,
                },
                confirmed_production: false,
            })
            .await
            .expect("zadd");
        let zset_detail = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "leaderboard:weekly".into(),
                cursor: None,
                offset: Some(0),
                count: Some(50),
                pattern: None,
                reverse: Some(true),
            })
            .await
            .expect("zset detail rev");
        assert_eq!(zset_detail.zset_entries[0].member, "alice");
        assert_eq!(zset_detail.zset_entries[0].score, 99.0);

        // 2f. Stream
        manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "events:orders".into(),
                key_type: "stream".into(),
                ttl_seconds: None,
                string_value: None,
                hash_entries: vec![],
                list_items: vec![],
                set_members: vec![],
                zset_entries: vec![],
                stream_id: Some("*".into()),
                stream_fields: vec![RedisHashEntry {
                    field: "orderId".into(),
                    value: "ORD-1".into(),
                }],
                overwrite: true,
                confirmed_production: false,
            })
            .await
            .expect("create stream");
        manager
            .redis_mutate_collection(&RedisCollectionMutateRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "events:orders".into(),
                mutation: RedisCollectionMutation::StreamAdd {
                    id: None,
                    fields: vec![RedisHashEntry {
                        field: "orderId".into(),
                        value: "ORD-2".into(),
                    }],
                },
                confirmed_production: false,
            })
            .await
            .expect("xadd");
        let stream_detail = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "events:orders".into(),
                cursor: None,
                offset: Some(0),
                count: Some(50),
                pattern: None,
                reverse: Some(false),
            })
            .await
            .expect("stream detail");
        assert_eq!(stream_detail.stream_entries.len(), 2);

        // 3. TTL -> PERSIST, Rename, Delete, and SCAN pagination
        for idx in 0..14 {
            manager
                .redis_create_key(&RedisCreateKeyRequest {
                    connection_id: dev_id.clone(),
                    db: 0,
                    key: format!("batch:item:{:02}", idx),
                    key_type: "string".into(),
                    ttl_seconds: Some(600),
                    string_value: Some(format!("val-{idx}")),
                    hash_entries: vec![],
                    list_items: vec![],
                    set_members: vec![],
                    zset_entries: vec![],
                    stream_id: None,
                    stream_fields: vec![],
                    overwrite: true,
                    confirmed_production: false,
                })
                .await
                .expect("create scan batch key");
        }

        // Persist one key (ttl_seconds: None removes TTL)
        manager
            .redis_set_ttl(&RedisSetTtlRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "batch:item:00".into(),
                ttl_seconds: None,
                confirmed_production: false,
            })
            .await
            .expect("persist ttl");
        let persisted = manager
            .redis_get_key_detail(&RedisKeyDetailRequest {
                connection_id: dev_id.clone(),
                db: 0,
                key: "batch:item:00".into(),
                cursor: None,
                offset: None,
                count: None,
                pattern: None,
                reverse: None,
            })
            .await
            .expect("persisted detail");
        assert_eq!(persisted.ttl_seconds, -1);

        // Rename & delete
        manager
            .redis_rename_key(&RedisRenameKeyRequest {
                connection_id: dev_id.clone(),
                db: 0,
                old_key: "batch:item:01".into(),
                new_key: "batch:item:01_renamed".into(),
                overwrite: false,
                confirmed_production: false,
            })
            .await
            .expect("rename key");
        let deleted = manager
            .redis_delete_keys(&RedisDeleteKeysRequest {
                connection_id: dev_id.clone(),
                db: 0,
                keys: vec!["batch:item:01_renamed".into()],
                confirmed_production: false,
            })
            .await
            .expect("delete key");
        assert_eq!(deleted, 1);

        // SCAN pagination over batch:*
        let mut cursor = 0u64;
        let mut collected = Vec::new();
        loop {
            let page = manager
                .redis_scan_keys(&RedisScanRequest {
                    connection_id: dev_id.clone(),
                    db: 0,
                    cursor,
                    pattern: Some("batch:*".into()),
                    count: Some(5),
                    key_type: Some("string".into()),
                })
                .await
                .expect("scan batch keys");
            collected.extend(page.keys.into_iter().map(|k| k.key));
            if page.finished || page.next_cursor == 0 {
                break;
            }
            cursor = page.next_cursor;
        }
        collected.sort();
        collected.dedup();
        assert_eq!(collected.len(), 13);

        // 4. Multi-DB isolation + REPL + Script + Server Info
        let select_resp = manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: dev_id.clone(),
                db: 0,
                command_line: "SELECT 1".into(),
                confirmed_production: false,
            })
            .await
            .expect("SELECT 1");
        assert_eq!(select_resp.switched_db, Some(1));

        manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: dev_id.clone(),
                db: 1,
                key: "user:100:profile".into(),
                key_type: "string".into(),
                ttl_seconds: None,
                string_value: Some("db1-isolated".into()),
                hash_entries: vec![],
                list_items: vec![],
                set_members: vec![],
                zset_entries: vec![],
                stream_id: None,
                stream_fields: vec![],
                overwrite: true,
                confirmed_production: false,
            })
            .await
            .expect("create same key name in db1");

        let db0_check = manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: dev_id.clone(),
                db: 0,
                command_line: "GET user:100:profile".into(),
                confirmed_production: false,
            })
            .await
            .expect("get db0");
        assert!(db0_check.formatted.contains("Alice"));

        let db1_check = manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: dev_id.clone(),
                db: 1,
                command_line: "GET user:100:profile".into(),
                confirmed_production: false,
            })
            .await
            .expect("get db1");
        assert!(db1_check.formatted.contains("db1-isolated"));

        let script_resp = manager
            .redis_execute_script(&RedisScriptRequest {
                connection_id: dev_id.clone(),
                db: 0,
                script: "# comment line\nSET script:k \"hello world\"\nGET script:k\n".into(),
                stop_on_error: true,
                confirmed_production: false,
            })
            .await
            .expect("execute script");
        assert_eq!(script_resp.succeeded, 2);
        assert_eq!(script_resp.failed, 0);

        let dbs = manager
            .redis_list_databases(&dev_id)
            .await
            .expect("list databases");
        assert!(dbs.len() >= 16);
        assert!(dbs[0].key_count.unwrap_or(0) >= 18);
        assert_eq!(dbs[1].key_count, Some(1));

        let info = manager
            .redis_get_server_info(&dev_id)
            .await
            .expect("get server info");
        assert!(!info.version.is_empty());
        assert!(!info.sections.is_empty());
        assert!(info.keyspaces.iter().any(|k| k.db_index == 0));

        // 5. Strict Safety Guard: Read-only & Production enforcement
        let ro_profile = make_redis_profile(RedisProfileSpec {
            id: &ro_id,
            name: "Live Redis ReadOnly",
            host: &parsed.host,
            port: parsed.port,
            username: &parsed.username,
            env: EnvironmentTag::Staging,
            read_only: true,
            redis_opts: RedisConnectionOptions {
                mode: RedisConnectionMode::Standard,
                ..Default::default()
            },
        });
        manager
            .save_connection_input(ConnectionSaveInput {
                profile: ro_profile,
                password: parsed.password.clone(),
                ssh_secret: None,
            })
            .await
            .expect("save ro profile");
        manager.connect(&ro_id).await.expect("connect ro");

        let ping_ro = manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: ro_id.clone(),
                db: 0,
                command_line: "PING".into(),
                confirmed_production: false,
            })
            .await
            .expect("read command allowed in read-only");
        assert_eq!(ping_ro.formatted, "PONG");

        let set_ro = manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: ro_id.clone(),
                db: 0,
                command_line: "SET blocked_key 1".into(),
                confirmed_production: true,
            })
            .await;
        assert!(
            matches!(set_ro, Err(DbaError::ReadOnlyBlocked(_))),
            "read-only must block SET even when confirmed_production=true: {set_ro:?}"
        );

        let create_ro = manager
            .redis_create_key(&RedisCreateKeyRequest {
                connection_id: ro_id.clone(),
                db: 0,
                key: "blocked".into(),
                key_type: "string".into(),
                ttl_seconds: None,
                string_value: Some("x".into()),
                hash_entries: vec![],
                list_items: vec![],
                set_members: vec![],
                zset_entries: vec![],
                stream_id: None,
                stream_fields: vec![],
                overwrite: false,
                confirmed_production: true,
            })
            .await;
        assert!(matches!(create_ro, Err(DbaError::ReadOnlyBlocked(_))));

        // Production profile blocks mutations unless confirmed_production=true
        let prod_profile = make_redis_profile(RedisProfileSpec {
            id: &prod_id,
            name: "Live Redis Prod",
            host: &parsed.host,
            port: parsed.port,
            username: &parsed.username,
            env: EnvironmentTag::Production,
            read_only: false,
            redis_opts: RedisConnectionOptions::default(),
        });
        manager
            .save_connection_input(ConnectionSaveInput {
                profile: prod_profile,
                password: parsed.password.clone(),
                ssh_secret: None,
            })
            .await
            .expect("save prod profile");
        manager.connect(&prod_id).await.expect("connect prod");

        let keys_star_check = manager
            .redis_check_command_safety(&prod_id, "KEYS *")
            .await
            .expect("safety check KEYS *");
        assert!(keys_star_check.requires_confirmation);

        let unconfirmed_prod = manager
            .redis_set_ttl(&RedisSetTtlRequest {
                connection_id: prod_id.clone(),
                db: 0,
                key: "user:100:profile".into(),
                ttl_seconds: Some(120),
                confirmed_production: false,
            })
            .await;
        assert!(matches!(
            unconfirmed_prod,
            Err(DbaError::SafetyGuardBlocked(_))
        ));

        manager
            .redis_set_ttl(&RedisSetTtlRequest {
                connection_id: prod_id.clone(),
                db: 0,
                key: "user:100:profile".into(),
                ttl_seconds: Some(120),
                confirmed_production: true,
            })
            .await
            .expect("confirmed production mutation succeeds");

        // Destructive FLUSHDB even on dev requires confirmation
        let flush_unconfirmed = manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: dev_id.clone(),
                db: 1,
                command_line: "FLUSHDB".into(),
                confirmed_production: false,
            })
            .await;
        assert!(matches!(
            flush_unconfirmed,
            Err(DbaError::SafetyGuardBlocked(_))
        ));

        // 6. ACL Username + Password authentication test (Redis 6+)
        manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: dev_id.clone(),
                db: 0,
                command_line: "ACL SETUSER dba_acl_user on >aclsecret123 ~* +@all".into(),
                confirmed_production: true,
            })
            .await
            .expect("create ACL test user");

        let acl_profile = make_redis_profile(RedisProfileSpec {
            id: "redis-acl-tmp",
            name: "Live Redis ACL",
            host: &parsed.host,
            port: parsed.port,
            username: "dba_acl_user",
            env: EnvironmentTag::Local,
            read_only: false,
            redis_opts: RedisConnectionOptions::default(),
        });
        let acl_res = manager
            .test_connection(ConnectionSaveInput {
                profile: acl_profile,
                password: Some("aclsecret123".to_string()),
                ssh_secret: None,
            })
            .await;
        assert!(acl_res.ok, "ACL user connection failed: {}", acl_res.message);

        let _ = manager
            .redis_execute_command(&RedisCommandRequest {
                connection_id: dev_id.clone(),
                db: 0,
                command_line: "ACL DELUSER dba_acl_user".into(),
                confirmed_production: true,
            })
            .await;

    for id in [&dev_id, &ro_id, &prod_id] {
        let _ = manager.disconnect(id).await;
    }
}

# Product Requirements Document (PRD) — DBa Improvements v5 (Redis Engine Support & Core Redis Workbench)

> **Status:** Draft — Siap Review & Approval  
> **Dokumen Induk:** [PRD.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD.md) (Phase 1–5 Selesai ✅), [PRD-improvement.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement.md) (Phase 1–4 Selesai ✅), [PRD-improvement-v2.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement-v2.md) (Phase 1–5 Selesai ✅), [PRD-improvement-v3.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement-v3.md) (Phase 1–4 Selesai ✅), & [PRD-improvement-v4.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement-v4.md) (shadcn/ui & Unified Design System ✅)  
> **Target Pengguna:** Personal Daily-Driver (Single-User, Local-First, Cross-Platform Linux/macOS/Windows)  
> **Tujuan Iterasi:** Memperluas DBa dari 4 engine (**PostgreSQL, MySQL/MariaDB, SQL Server, MongoDB**) menjadi **5 engine** dengan menghadirkan **dukungan penuh Redis** (dan server Redis-compatible seperti **Valkey, KeyDB, Redis Cloud, Upstash**) sebagai **Core Redis Workbench** yang cepat, aman untuk produksi, menyatu secara native dengan arsitektur 3-pane shell + Design System `shadcn/ui` DBa, serta terintegrasi ke `dba-cli` dan Saved Queries.

---

## 1. Ringkasan Eksekutif & Cakupan

Saat ini DBa sudah mendukung database **Relational SQL** (PostgreSQL, MySQL/MariaDB, MSSQL) dan **Document NoSQL** (MongoDB), namun belum memiliki konektivitas dan workbench untuk **Key-Value / In-Memory Data Store (Redis)**. Pengguna harian yang bekerja dengan stack backend modern sering harus membuka aplikasi terpisah (*Another Redis Desktop Manager*, *Redis Insight*, atau terminal `redis-cli`) di luar DBa.

Iterasi **v5** menambahkan **Core Redis Workbench** end-to-end dengan **6 pilar utama**:

1. **Redis Connectivity & Profile Management (Standalone + Redis-Compatible):**
   - Mendukung **Standard Mode** (`host`, `port` default `6379`, logical DB default `0`, ACL `username` opsional + `password` / legacy `AUTH`) dan **Connection URI Mode** (`redis://` dan `rediss://`).
   - Mendukung **TLS/SSL** (termasuk `rediss://`, custom CA cert, client cert/key, serta `verify-full` / `require` / `prefer` / `disable`) dan **SSH Tunneling** yang sudah ada di DBa.
   - Kredensial disimpan eksklusif di **OS Keyring** (zero plaintext secret di `connections.json`).
   - Struktur profil (`RedisConnectionOptions`) dirancang extensible untuk **Redis Sentinel** dan **Redis Cluster** di iterasi mendatang.
2. **Hybrid 3-Pane Navigation & Redis Key Browser (`SCAN`-Only):**
   - Di sidebar kiri `ObjectExplorer`, koneksi Redis menampilkan daftar **Logical Databases** (`db0`..`db15` atau sesuai `CONFIG GET databases`) beserta badge jumlah key (`db0 (142)`).
   - Mengklik / double-click `dbN` membuka tab **Redis Key Browser** di area tengah dengan tata letak **Master-Detail Split**:
     - **Panel Kiri (Key Explorer):** Toggle **Tree View** (pengelompokan hierarkis berdasarkan delimiter, default `:`, dapat diubah) dan **Flat List View**, filter pattern glob (`user:*`), filter tipe data (`All`, `String`, `Hash`, `List`, `Set`, `ZSet`, `Stream`), tombol **Load More (`SCAN`)** dengan cursor pagination (tidak pernah menjalankan `KEYS *`), serta aksi **+ New Key**, **Refresh**, dan klik kanan key (**Rename**, **Set TTL**, **Copy Key Name**, **Delete**).
     - **Panel Kanan (Key Value Editor):** Menampilkan header key (tipe badge, TTL live countdown / editor `EXPIRE` / `PERSIST`, ukuran memori/length jika tersedia, tombol Rename/Refresh/Delete) dan editor khusus per tipe data.
3. **Rich Key Value Editor (6 Tipe Data Utama + Smart Formatter):**
   - **`String`:** Explicit Save (`Ctrl+S` + dirty indicator), auto-detect format tampilan **Pretty JSON (Monaco Editor `dba-light`/`dba-dark`)**, **Plain Text**, dan **Hex / Binary Viewer** (otomatis untuk payload non-UTF8 seperti protobuf/msgpack/gzip dengan proteksi agar binary tidak rusak saat hanya diinspeksi).
   - **`Hash`:** Tabel `Field` / `Value` dengan `HSCAN` pagination, filter field lokal/pattern, tambah/edit/hapus field (Direct Apply), serta modal/preview JSON untuk value panjang.
   - **`List`:** Tabel berindeks `Index` / `Value` dengan `LRANGE` pagination, `LPUSH`/`RPUSH`, `LSET` (edit by index), dan hapus item (`LREM`).
   - **`Set`:** Daftar member dengan `SSCAN` pagination, filter, `SADD`, dan `SREM` (Direct Apply).
   - **`Sorted Set (ZSet)`:** Tabel `Score` / `Member` terurut dengan `ZRANGE`/`ZSCAN` pagination, `ZADD` (tambah & update score), dan `ZREM`.
   - **`Stream`:** Viewer entry ID (`1710000000000-0`) + field-value JSON menggunakan `XRANGE`/`XREVRANGE` pagination, `XADD` (auto ID `*` atau custom ID), dan `XDEL`.
4. **Dual-Mode Interactive Redis CLI Console + Saved Queries (`.redis`):**
   - **Mode 1 — Interactive REPL (Default):** Pengalaman terminal ala `redis-cli` dengan input bar (`↑`/`↓` command history, autocomplete command Redis + syntax hint inline seperti `SET key value [EX seconds] [NX|XX]`, switcher logical DB `db0..db15`, toggle output **Formatted RESP** vs **Raw**).
   - **Mode 2 — Script Editor (Monaco):** Tulis beberapa baris command Redis (komentar `#` didukung), tombol **Run All** / **Run Selected (`Ctrl+Enter`)**, dan simpan ke **Saved Queries** sebagai file `.redis` di `workspace/queries/`.
5. **Redis Server Info & Overview Tab:**
   - Dashboard ringkas & informatif (berbasis `INFO ALL` + `DBSIZE`) yang menampilkan **KPI cards** (`Redis/Valkey Version`, `Uptime`, `Connected Clients`, `Used Memory / Peak`, `Ops/sec`, `Keyspace Hit Rate`), **Keyspace Breakdown Table** (`db0..dbN`: keys, expires, avg_ttl), serta accordion/tab section lengkap (`Server`, `Clients`, `Memory`, `Persistence`, `Stats`, `Replication`, `CPU`, `Keyspace`) dengan fitur search filter & auto-refresh opsional.
6. **Strict Safety Guard, Ecosystem Integration (`dba-cli`, Menu Gating, `RightInspector`):**
   - **Strict Safety Guard:**
     - **Read-Only Mode** memblokir semua write/admin command melalui *read-command allowlist* yang ketat.
     - **Production Environment** selalu memunculkan `SafetyConfirmModal` sebelum setiap mutasi (edit key, add/delete/rename/TTL, maupun write command di CLI).
     - **Destructive / Blocking Command Guard** (`FLUSHDB`, `FLUSHALL`, `SHUTDOWN`, `DEBUG`, `SWAPDB`, `CONFIG SET`, `ACL SETUSER/DELUSER`, `SLAVEOF`/`REPLICAOF`, `SAVE`, serta `KEYS *` dengan peringatan server blocking) **selalu** meminta konfirmasi eksplisit meskipun bukan Production.
     - Key Browser **dilarang keras** memanggil `KEYS *`; seluruh eksplorasi menggunakan `SCAN` dengan batch size configurable (default `200`).
   - **Strict Menu/Toolbar Gating:** Saat konteks aktif adalah koneksi Redis, fitur khusus SQL/Relational (`Model/ERD`, `Sync`, `Transfer`, `Import/Export`, `Backup/Dump`, `Visual Query Builder`, `Data Gen`, `View/Function/Trigger`) dinonaktifkan otomatis dengan tooltip informatif, sementara aksi relevan Redis (**Key Browser**, **Redis CLI**, **Server Info**, **New Key**) tersedia langsung.
   - **CLI Runner (`dba-cli`):** Menambahkan dukungan eksekusi command Redis via `dba-cli run-redis` (serta routing aman pada `run-query` jika target adalah profil Redis) dengan menghormati Read-Only & `--confirm-safety`.

### Non-Goals (Di Luar Scope v5 — Disiapkan untuk Iterasi Berikutnya)
- **Redis Cluster (multi-node sharding) & Redis Sentinel (HA failover)** — struktur config disiapkan di `RedisConnectionOptions` (mode `standalone | sentinel | cluster`), implementasi driver penuh dijadwalkan di fase lanjutan.
- **Real-time Pub/Sub Monitor, Live `MONITOR` Stream, Slowlog Viewer, & Deep Memory Analyzer (`MEMORY USAGE` scan massal)** — berada di luar scope Core Workbench v5.
- **Module-specific editors (RedisJSON `ReJSON-RL`, RediSearch, RedisTimeSeries, RedisGraph)** — key dengan tipe modul eksternal tetap terdeteksi aman di Key Browser (badge tipe + fallback inspeksi via CLI).
- **Bulk Export/Import Keys (JSON/RESP) & Scheduled Redis Backup Jobs** — akan masuk iterasi lanjutan setelah Core Workbench stabil.

---

## 2. Arsitektur Sistem & Aliran Data

```mermaid
flowchart TD
    subgraph UI["Frontend (React 19 + TypeScript + shadcn/ui + Zustand)"]
        CM["ConnectionModal\n(Redis Standard / URI / TLS / SSH)"]
        OE["ObjectExplorer\n(Redis Conn -> db0..db15 + Key Count)"]
        NT["NavicatToolbar & App Tabs\n(Engine-Aware Gating + 3 Tab Kinds)"]
        RKB["RedisKeyBrowser\n(Master: Tree/Flat SCAN | Detail: Value Editor)"]
        RCLI["RedisConsole\n(Dual-Mode REPL + Script Editor + .redis Saved)"]
        RINF["RedisServerInfo\n(KPI Cards + Keyspace + INFO Sections)"]
        RI["RightInspector\n(Selected Key Metadata / Redis DB Summary)"]
        SCM["SafetyConfirmModal\n(Strict Guard: Prod + Destructive + KEYS *)"]
    end

    subgraph IPC["Tauri 2 IPC Bridge (src-tauri/src/lib.rs & src/lib/tauri.ts)"]
        CMD["16+ Dedicated redis_* Commands\n+ Shared connect/test/list_databases/saved_queries"]
    end

    subgraph CORE["Rust Core (crates/dba-core)"]
        MGR["ConnectionManager\n(ActiveConnection { driver, mongo, redis, _tunnel })"]
        URI["drivers/uri.rs\n(redis:// & rediss:// Parser & Sanitizer)"]
        SAFE["drivers/safety.rs\n(evaluate_redis_command_safety — Read Allowlist)"]
        DRV["drivers/redis.rs (RedisDriver)\n(redis crate + tokio-native-tls-comp + MultiplexedConnection)"]
        WS["storage/workspace.rs\n(.redis Saved Queries)"]
        KEY["storage/keyring.rs\n(OS Keyring Secrets)"]
    end

    subgraph CLI["Headless CLI (crates/dba-cli)"]
        DCLI["dba-cli run-redis\n(Reuses ConnectionManager + Safety Guard)"]
    end

    CM & OE & NT & RKB & RCLI & RINF & RI & SCM --> IPC
    IPC --> MGR
    DCLI --> MGR
    MGR --> URI & SAFE & DRV & WS & KEY
```

### 2.1 Pemilihan Crate Rust & Pertimbangan Teknis
- **Crate:** `redis` (versi terbaru kompatibel Rust workspace saat ini, mis. `0.27` atau `0.29` — akan diverifikasi saat `cargo check`) dengan fitur:
  - `tokio-comp` (integrasi runtime Tokio workspace)
  - `tokio-native-tls-comp` (konsisten dengan `native-tls = "0.2"` yang sudah dipakai `postgres-native-tls`, `mysql_async`, dan `tiberius` di `crates/dba-core/Cargo.toml` sehingga tidak menambah beban kompilasi `rustls` ganda dan mendukung custom CA / cert lokal)
  - `connection-manager` atau pooling/multiplexed connection per logical DB dengan handling `SELECT <db>` yang aman (setiap operasi Redis menyertakan target `db: u32` dan memastikan koneksi multiplexing tidak mengalami *race condition* `SELECT db` dengan menyimpan cache `HashMap<u32, MultiplexedConnection>` per logical DB — jauh lebih aman daripada berganti `SELECT` pada satu koneksi bersama!).
- **Arsitektur `ActiveConnection` (Mengikuti Pola `MongoDriver`):**
  - `RedisDriver` mengimplementasikan `SqlDriver` untuk operasi lifecycle generik (`server_version`, `list_databases` yang membaca `CONFIG GET databases` + `INFO keyspace`, `list_schemas` -> `vec![]`, `list_objects` -> `vec![]`, dan `UnsupportedEngine` untuk metode SQL-only), serta disimpan di `ActiveConnection.redis: Option<Arc<RedisDriver>>`.
  - Seluruh operasi kaya fitur Redis (SCAN, key detail, string/hash/list/set/zset/stream CRUD, TTL, rename, delete, raw CLI command execution, `INFO` parser) diakses melalui method khusus `ConnectionManager::redis_*`.

### 2.2 Penanganan Logical DB (`db0..db15`) yang Thread-Safe
Pada Redis, `SELECT <db>` bersifat *connection-scoped*. Jika dua request paralel (`db0` dan `db1`) berbagi satu `MultiplexedConnection`, perintah `SELECT` bisa saling menimpa.
- **Solusi Arsitektur:** `RedisDriver` menyimpan `db_conns: RwLock<HashMap<u32, MultiplexedConnection>>`. Setiap kali operasi menargetkan `db: u32`, driver membuka (lazy-connect + `SELECT <db>`) atau mengambil koneksi khusus untuk `db` tersebut. Jika koneksi terputus (*broken pipe* / idle timeout), driver otomatis melakukan *1x reconnect retry*.
- **Managed Redis (Upstash / beberapa Redis Cloud):** Sebagian managed provider hanya mengizinkan `db0` dan menolak `CONFIG GET databases`. Driver menerapkan fallback elegan: jika `CONFIG GET databases` ditolak (permission/ACL/unsupported), driver membaca daftar DB dari `INFO keyspace` (minimal selalu menampilkan `db0`).

---

## 3. Spesifikasi Fitur & Desain UI/UX

Seluruh komponen UI Redis dibangun 100% di atas **Design System DBa v4** (`src/components/ui/*` berbasis `shadcn/ui`, CSS tokens `--surface-*`, `--border-*`, `--text-*`, `--accent`, `--status-*`, mendukung **Light Mode** & **Dark Mode** penuh, zero hardcoded dark-only surfaces, zero native `<select>`/`<input type="checkbox">`).

### 3.1 Connection Profile & `ConnectionModal`
- **Engine Baru:** `DbEngine::Redis` (`"redis"`), default port `6379`, ikon SVG brand Redis di `src/assets/engines/redis.svg` + styling container di `EngineIcon.tsx` (`#DC382D`).
- **Model Baru (`RedisConnectionOptions`):**
  - `mode`: `"standard" | "uri"`
  - `topology`: `"standalone" | "sentinel" | "cluster"` *(v5 aktif: `"standalone"`, opsi lain disiapkan di tipe untuk ekstensi masa depan)*
  - `dbIndex`: `number` (default `0`)
  - `uriSanitized`: `string | null` (URI tanpa password plaintext)
  - `keySeparator`: `string` (default `":"`, dapat dikustomisasi per koneksi)
  - `scanCount`: `number` (default `200`, rentang `50..5000`)
  - `connectTimeoutMs`: `number` (default `10000`)
- **URI Parser (`crates/dba-core/src/drivers/uri.rs`):**
  - Mendukung `redis://[username[:password]@]host[:port][/db][?query]` dan `rediss://...` (otomatis mengaktifkan `SslMode::Require` bila tidak ada query override).
  - Query params yang dikenali: `db`, `tls`/`ssl`, `sslmode`, `timeout`.
  - Sanitizer menghapus password dari `uri_sanitized` dan menyimpannya eksklusif ke OS Keyring (`db-<id>`), sama persis dengan pola MongoDB v3.
- **Connection Modal UX:**
  - Toggle `SegmentedControl`: **Standard** | **Connection URI**.
  - Di Standard Mode: `Host`, `Port (6379)`, `Default DB (0)`, `Username (optional, Redis 6+ ACL)`, `Password (AUTH)` dengan tombol *on-demand reveal*, serta opsi lanjutan `Key Delimiter (:)` dan `SCAN Batch Size (200)`.
  - Tab `TLS / SSL` & `SSH Tunnel` terhubung penuh ke `RedisDriver`.
  - **Test Connection:** Menjalankan `PING` + `INFO server` untuk menampilkan latency (ms) dan versi server (mis. `Redis 7.4.1 (standalone)` atau `Valkey 8.0.2`).

### 3.2 Object Explorer & Hybrid 3-Pane Flow
- **Sidebar Kiri (`ObjectExplorer.tsx`):**
  - Koneksi Redis menampilkan engine icon Redis + environment badge (`PROD`/`STAGING`/`DEV`/`LOCAL`) + status dot connected.
  - Saat di-expand, menampilkan daftar Logical DB: `db0`..`dbN` (dengan badge angka jumlah key, mis. `db0` `[142]`, dan opsi filter/toggle *"Hide empty DBs"* agar cepat melihat DB yang berisi data).
  - **Klik / Double-click `dbN`:** Mengatur `browserContext` (`connectionId`, `database: "db0"`) dan membuka (atau memfokuskan jika sudah terbuka) tab **`redis_browser`** untuk `conn / db0`.
  - **Context Menu Koneksi Redis:**
    - `Open Key Browser (db0)`
    - `Open Redis CLI`
    - `Server Info & Overview`
    - `Refresh Databases`
    - `Edit Connection`, `Duplicate`, `Disconnect`, `Delete`
  - **Context Menu Logical DB (`dbN`):**
    - `Open Key Browser`
    - `New Key...`
    - `Open Redis CLI (dbN)`
    - `Flush Database (FLUSHDB)...` *(dilindungi Strict Safety Guard + konfirmasi ketik nama DB / SafetyConfirmModal)*
    - `Refresh Key Count`
- **Toolbar & Classic Menu Bar (`NavicatToolbar.tsx`):**
  - Tambah `Redis` pada dropdown **Connection -> New Connection -> Redis** & `ObjectsBrowser`.
  - Saat `isRedisContext`:
    - Tombol **New Query** berubah menjadi **Redis CLI** (membuka tab `redis_console`).
    - Tombol **Key Browser** / **Server Info** dapat diakses langsung.
    - Fitur SQL-only (`Model`, `Sync`, `Transfer`, `Import/Export`, `Backup`, `Visual Query Builder`, `Data Gen`, `View/Function/Trigger`) dinonaktifkan rapi dengan tooltip `"Not supported for Redis connections"`.

### 3.3 Tab 1: Redis Key Browser & Value Editor (`RedisKeyBrowser.tsx`)

#### Wireframe Layout Target
```text
+------------------------------------------------------------------------------------------------------+
| [● Local Redis · db0]  [+ New Key]  [>_ CLI]  [ℹ Server Info]              [Refresh ↻] [Keys: 1,248] |
+------------------------------------+-----------------------------------------------------------------+
| [🔍 Pattern: user:*      ] [All v] |  STRING   user:profile:42               [TTL: 3542s ✎] [Persist]|
| [Tree | Flat]  Sep: [:]  Loaded 200|  Size: 412 B · Encoding: embstr         [Rename] [↻] [🗑 Delete]|
+------------------------------------+-----------------------------------------------------------------+
| ▼ 📁 user (84)                     |  Format: [Auto (JSON) | Plain | Hex]       [● Unsaved] [Save ^S]|
|   ▼ 📁 profile (42)                +-----------------------------------------------------------------+
|     • [STR] user:profile:42  <--   |  1 | {                                                          |
|     • [STR] user:profile:43        |  2 |   "id": 42,                                                |
|   ▶ 📁 session (42)                |  3 |   "email": "angg@example.com",                             |
| ▶ 📁 cache (116)                   |  4 |   "roles": ["admin", "dev"]                                |
| • [HASH] app:config                |  5 | }                                                          |
| • [ZSET] leaderboard:daily         |                                                                 |
| • [STRM] events:audit              |                                                                 |
|                                    |                                                                 |
| [   Load More (SCAN cursor: 384)  ]|                                                                 |
+------------------------------------+-----------------------------------------------------------------+
```

#### Spesifikasi Detail Key Explorer (Panel Kiri)
- **SCAN Pagination:** Memanggil `redis_scan_keys(connection_id, db, cursor, pattern, count, key_type)`. Untuk setiap batch hasil `SCAN`, backend melakukan 1 pipeline (`TYPE` + `PTTL`) sehingga daftar key langsung menampilkan badge tipe warna-kodifikasi (`STR`, `HASH`, `LIST`, `SET`, `ZSET`, `STRM`) dan TTL ringkas dalam 1 round-trip!
- **Tree View vs Flat View:**
  - **Tree View:** Memecah key berdasarkan `keySeparator` (default `:`) menjadi folder virtual (`user` -> `profile` -> `user:profile:42`) dengan hitungan jumlah key per folder. Folder bisa di-collapse/expand.
  - **Flat View:** Menampilkan list key datar berurutan dengan badge tipe & TTL.
- **Filter Pattern & Tipe:**
  - Input pattern (`*` default; mendukung glob Redis seperti `session:*` atau `order:2026:*`, tekan `Enter` untuk reset cursor & scan baru).
  - `Select` tipe (`All`, `string`, `hash`, `list`, `set`, `zset`, `stream`).
- **New Key Dialog (`Dialog` shadcn/ui):**
  - Pilih tipe (`String`, `Hash`, `List`, `Set`, `ZSet`, `Stream`), masukkan `Key Name`, `TTL (seconds, kosong = persistent)`, dan nilai awal sesuai tipe.

#### Spesifikasi Detail Value Editor (Panel Kanan)
- **Key Header Bar:**
  - Badge tipe data + nama key monospaced (dengan tombol *Copy Key*).
  - **TTL Control:** Menampilkan status (`No Expiry / Persistent` atau countdown `00:58:12 (3492s)`), popover/dialog **Set TTL** (input detik + preset cepat `60s`, `5m`, `1h`, `24h`, `7d`) dan tombol **Persist** (`PERSIST key`).
  - Metadata ringkas: panjang/cardinality (`Len`/`Fields`/`Members`) + `OBJECT ENCODING` + `MEMORY USAGE` (best-effort, tetap jalan jika server menonaktifkan `MEMORY`).
  - Tombol **Rename** (`RENAMENX` default agar tidak menimpa key lain tanpa sengaja, dengan opsi overwrite jika diminta), **Refresh**, dan **Delete** (`DEL` / `UNLINK`).
- **Editor Per Tipe Data:**
  1. **`String`:**
     - Mode tampilan: `Auto/JSON` (Monaco Editor dengan syntax highlighting + tombol *Format/Minify*), `Plain Text`, dan `Hex` (read-only hex dump + byte length untuk payload biner/non-UTF8 agar data biner tidak rusak).
     - **Explicit Save:** Indikator dirty (`Unsaved changes`) + tombol `Save (Ctrl+S)` + `Revert`. Mempertahankan TTL eksisting (`KEEPTTL` pada Redis 6+ atau `SETEX`/`PSETEX` fallback) sehingga mengedit value tidak menghapus TTL secara tidak sengaja!
  2. **`Hash`:**
     - Pencarian/filter field (`HSCAN` cursor + pattern) + tombol `+ Add Field`.
     - Tabel `Field` | `Value` | `Actions` (Edit inline/modal dengan JSON preview, Copy, Delete `HDEL`) — Direct Apply.
  3. **`List`:**
     - Pagination range (`LRANGE start stop`, mis. 100 item/halaman) + tombol `+ Push Head (LPUSH)` / `+ Push Tail (RPUSH)`.
     - Tabel `Index` | `Value` | `Actions` (Edit `LSET`, Copy, Delete `LREM`) — Direct Apply.
  4. **`Set`:**
     - Pencarian/filter member (`SSCAN` cursor + pattern) + tombol `+ Add Member (SADD)`.
     - Tabel `Member` | `Actions` (Copy, Delete `SREM`) — Direct Apply.
  5. **`Sorted Set (ZSet)`:**
     - Toggle urutan `ASC` / `DESC` (`ZRANGE` / `ZREVRANGE` dengan `WITHSCORES` pagination) + filter (`ZSCAN`) + tombol `+ Add Member (ZADD)`.
     - Tabel `Rank` | `Score` (editable inline `tabular-nums`) | `Member` | `Actions` (Edit score, Copy, Delete `ZREM`) — Direct Apply.
  6. **`Stream`:**
     - Pagination `XREVRANGE` (terbaru di atas, default) / `XRANGE` + tombol `+ Add Entry (XADD)` (mendukung ID `*` auto atau custom + pasangan key-value dinamis).
     - Tabel `Entry ID` | `Fields (JSON preview expandable)` | `Actions` (Copy JSON, Delete `XDEL`) — Direct Apply.
  - **Unsupported / Module Types (mis. `ReJSON-RL`, `TSDB-TYPE`):** Menampilkan badge tipe asli + info ukuran/TTL + tombol *"Inspect in Redis CLI"* agar tetap graceful.

### 3.4 Tab 2: Dual-Mode Interactive Redis CLI Console (`RedisConsole.tsx`)
- **Header Toolbar:**
  - Switcher mode `SegmentedControl`: **REPL** | **Script**.
  - Switcher **Connection** & **Logical DB (`db0..db15`)** menggunakan `Combobox`/`Select` shadcn/ui.
  - Tombol **Save Script** (`.redis`), **Clear Output**, toggle format hasil **Structured** vs **Raw RESP**.
- **Mode REPL (Default):**
  - Area output bergulir (`--surface-code` adaptif Light/Dark) menampilkan setiap command yang dijalankan (`127.0.0.1:6379[0]> GET user:1`), durasi eksekusi (`2.4ms`), dan hasil terformat (String, Integer, Array berindeks, `(nil)`, Error merah kontras tinggi, atau JSON pretty-printed opsional).
  - Input bar di bawah dengan:
    - Navigasi history `↑` / `↓` (disimpan juga ke `QueryHistory` SQLite DBa).
    - **Command Autocomplete Popover** (~120+ command Redis inti: String, Hash, List, Set, ZSet, Stream, Keys, Server, Connection, Pub/Sub, Scripting) lengkap dengan **inline syntax hint** (mis. `HSET key field value [field value ...]`) dan badge kategori `READ` / `WRITE` / `DANGEROUS`.
    - Tokenizer argumen yang benar untuk quoted strings (`SET "my key" "hello \"world\""`).
- **Mode Script (Multi-Line):**
  - Monaco Editor dengan syntax highlighting/comment `#`, tombol **Run All** dan **Run Selected (`Ctrl+Enter`)**.
  - Mendukung eksekusi berurutan per baris command non-komentar, melaporkan hasil per command + total durasi.
  - Terintegrasi penuh ke **Saved Queries** (`workspace/queries/<conn>/<db>/<name>.redis`) dan dapat dibuka ulang dari `ObjectExplorer` / `ObjectsBrowser` / `CommandPalette`.

### 3.5 Tab 3: Redis Server Info & Overview (`RedisServerInfo.tsx`)
- **Top Bar:** Context badge (`● Local Redis`), tombol **Refresh**, toggle **Auto-refresh** (`Off`, `5s`, `15s`, `30s`), dan input search section/property.
- **KPI Summary Strip (6 Cards):**
  1. `Server Version & Mode` (mis. `Redis 7.4.1 · standalone`)
  2. `Uptime` (format manusiawi `12d 4h 30m`)
  3. `Memory Used / Peak` (`42.8 MB / 51.2 MB`, `mem_fragmentation_ratio`)
  4. `Connected Clients` (`14 clients`, `blocked: 0`)
  5. `Throughput` (`1,240 ops/sec`)
  6. `Cache Hit Rate` (`96.4%`, dihitung dari `keyspace_hits / (hits + misses)`)
- **Keyspace Table:** Tabel bersih menampilkan seluruh DB yang memiliki key (`db0`, `db1`, ...) beserta kolom `Keys`, `Expires`, `Avg TTL`, dan tombol aksi cepat `Open Browser`.
- **Detailed INFO Sections:** Tabs/Accordion untuk `Server`, `Clients`, `Memory`, `Persistence`, `Stats`, `Replication`, `CPU`, `Keyspace`, `All Raw` — dengan filter teks instan dan tombol Copy.

### 3.6 Right Inspector Integration (`RightInspector.tsx`)
- Saat berada di tab Redis Key Browser dengan 1 key terpilih, `RightInspector` menampilkan ringkasan metadata key (Nama, Tipe, DB, TTL, Encoding, Memory Usage, Length/Cardinality) dan shortcut aksi cepat.
- Saat tidak ada key terpilih, menampilkan ringkasan koneksi Redis aktif (Host, Port, Version, Total Keys di DB aktif).

---

## 4. Aturan Strict Safety Guard Redis (`crates/dba-core/src/drivers/safety.rs`)

Mengikuti standar keamanan DBa, seluruh mutasi Redis — baik dari tombol UI maupun dari Redis CLI Console & `dba-cli` — harus melewati `evaluate_redis_safety(profile, args)` di backend Rust (bukan hanya validasi frontend!):

| Kategori Command | Contoh Command | Read-Only Mode | Non-Production | Production |
| :--- | :--- | :---: | :---: | :---: |
| **Read-Only Allowlist** | `GET`, `MGET`, `STRLEN`, `EXISTS`, `TYPE`, `TTL`, `PTTL`, `SCAN`, `HGET`, `HGETALL`, `HSCAN`, `HLEN`, `LRANGE`, `LLEN`, `LINDEX`, `SMEMBERS`, `SISMEMBER`, `SSCAN`, `SCARD`, `ZRANGE`, `ZREVRANGE`, `ZSCORE`, `ZSCAN`, `ZCARD`, `XRANGE`, `XREVRANGE`, `XLEN`, `INFO`, `DBSIZE`, `PING`, `ECHO`, `TIME`, `CLIENT LIST`, `CONFIG GET`, `SLOWLOG GET`, `MEMORY USAGE`, `OBJECT ENCODING`, `ACL WHOAMI`, `COMMAND`, `SELECT` | ✅ Diizinkan | ✅ Diizinkan | ✅ Diizinkan |
| **Standard Write / Mutasi** | `SET`, `MSET`, `INCR`, `DECR`, `APPEND`, `DEL`, `UNLINK`, `EXPIRE`, `PEXPIRE`, `PERSIST`, `RENAME`, `RENAMENX`, `HSET`, `HDEL`, `LPUSH`, `RPUSH`, `LSET`, `LREM`, `LPOP`, `RPOP`, `SADD`, `SREM`, `ZADD`, `ZREM`, `XADD`, `XDEL`, `XTRIM`, `EVAL`, `EVALSHA` | 🚫 Diblokir | ✅ Langsung | ⚠️ Wajib `SafetyConfirmModal` |
| **Destructive / Blocking / Admin** | `FLUSHDB`, `FLUSHALL`, `SHUTDOWN`, `DEBUG`, `SWAPDB`, `CONFIG SET`, `CONFIG REWRITE`, `ACL SETUSER`, `ACL DELUSER`, `SLAVEOF`, `REPLICAOF`, `SAVE`, `BGSAVE`, `BGREWRITEAOF`, `MIGRATE`, `RESTORE`, `KEYS` *(blocking warning!)* | 🚫 Diblokir *(kecuali `KEYS` tetap beri warning)* | ⚠️ Wajib `SafetyConfirmModal` | ⚠️ Wajib `SafetyConfirmModal` (peringatan tinggi) |
| **Unknown / Custom Command** | Command modul/tidak dikenal | 🚫 Diblokir (fail-closed) | ✅ Langsung | ⚠️ Wajib `SafetyConfirmModal` |

> **Catatan Keamanan Tambahan:**
> - Pembelahan sub-command 2 kata (`CONFIG GET` vs `CONFIG SET`, `CLIENT LIST` vs `CLIENT KILL`, `ACL WHOAMI` vs `ACL DELUSER`, `SLOWLOG GET` vs `SLOWLOG RESET`, `OBJECT ENCODING` vs lainnya, `MEMORY USAGE` vs `MEMORY PURGE`) ditangani secara eksplisit agar tidak terjadi bypass.
> - Command `SELECT` pada REPL diperbolehkan sebagai read-safe dan otomatis menyinkronkan state DB aktif pada UI tab CLI.

---

## 5. Roadmap Implementasi per Phase

| Phase | Fokus Utama | Deliverable Kunci |
| :---: | :--- | :--- |
| **Phase 1** | **Rust Core Driver, URI Parser, Safety Guard & Connection Manager** | Tambah `DbEngine::Redis`, `RedisConnectionOptions`, `redis` crate (`tokio-native-tls-comp`), `drivers/uri.rs` (`redis://`/`rediss://`), `drivers/safety.rs` (Strict Redis Safety Guard), `drivers/redis.rs` (per-DB multiplexed connections, `SCAN`, full 6-type CRUD, raw CLI, `INFO` parser), `ConnectionManager` wiring, `workspace.rs` (`.redis` saved queries), & unit tests. |
| **Phase 2** | **Tauri IPC Bridge, `dba-cli` & Frontend Connectivity Shell** | Registrasi seluruh `redis_*` commands di `src-tauri/src/lib.rs` + `src/lib/tauri.ts`, `src/types/dba.ts`, `dba-cli run-redis`, ikon `src/assets/engines/redis.svg` + `EngineIcon.tsx`, `ConnectionModal.tsx` (Redis Standard + URI + TLS + SSH), `ObjectExplorer.tsx` (Logical DBs + key badges + context menu), `ObjectsBrowser.tsx`, `NavicatToolbar.tsx` (strict engine gating), & `useWorkbenchStore.ts` (`redis_browser`, `redis_console`, `redis_info`). |
| **Phase 3** | **Redis Key Browser & Rich 6-Type Value Editor** | `RedisKeyBrowser.tsx` (Master-Detail split, Tree/Flat view, delimiter grouping, `SCAN` cursor Load More, pattern/type filter, New Key dialog, TTL/Persist/Rename/Delete), Value Editor untuk `String` (Explicit Save `Ctrl+S`, JSON Monaco / Plain / Hex), `Hash`, `List`, `Set`, `ZSet`, `Stream` (paginated + Direct Apply), serta integrasi `RightInspector.tsx`. |
| **Phase 4** | **Dual-Mode Redis CLI Console, Server Info Dashboard & QA Verification** | `RedisConsole.tsx` (REPL + Script mode, command autocomplete + syntax hints, history `↑`/`↓`, Saved Queries `.redis`, SafetyConfirmModal integration), `RedisServerInfo.tsx` (KPI cards, Keyspace table, searchable INFO sections, auto-refresh), `CommandPalette.tsx` shortcuts, dan verifikasi end-to-end (Rust unit/integration tests + `pnpm build` + uji live terhadap Redis lokal/Docker). |

---

## 6. Kriteria Penerimaan (*Acceptance Criteria*)

1. **Konektivitas & Keamanan Kredensial:**
   - User dapat membuat, menguji (`Test Connection`), menyimpan, dan menyambungkan profil Redis baik via **Standard Mode** maupun **URI Mode (`redis://` / `rediss://`)**, termasuk ACL username+password, legacy password-only, TLS, dan SSH Tunnel.
   - Tidak ada password plaintext tersimpan di `connections.json`; semua password disimpan di OS Keyring.
2. **Eksplorasi Key & Performa:**
   - `ObjectExplorer` menampilkan `db0..dbN` beserta jumlah key (termasuk fallback aman pada server yang membatasi `CONFIG GET databases`).
   - `RedisKeyBrowser` memuat key menggunakan `SCAN` dengan batch default `200`, mendukung **Tree View** (delimiter `:`) dan **Flat View**, filter pattern & tipe, serta tombol **Load More** tanpa pernah mengeksekusi `KEYS *`.
3. **CRUD Lengkap 6 Tipe Data:**
   - User dapat membuat key baru, melihat/mengedit/menghapus data untuk `String` (JSON/Plain/Hex dengan **KEEPTTL** & Explicit Save `Ctrl+S`), `Hash`, `List`, `Set`, `ZSet`, dan `Stream`, serta mengubah TTL, `PERSIST`, dan `RENAME`.
4. **Redis CLI Console & Saved Queries:**
   - User dapat menjalankan command interaktif di REPL (`↑`/`↓` history + autocomplete + syntax hint) dan multi-line script di Script Mode, serta menyimpan/membuka ulang file `.redis` dari Saved Queries.
5. **Strict Safety Guard:**
   - Profil `read_only` menolak semua command tulis/admin dari UI, CLI Console, maupun `dba-cli`.
   - Profil `production` memunculkan `SafetyConfirmModal` sebelum setiap operasi tulis/hapus/TTL/rename.
   - Command berbahaya (`FLUSHDB`, `FLUSHALL`, `SHUTDOWN`, `DEBUG`, `KEYS *`, `CONFIG SET`, dll.) selalu memicu `SafetyConfirmModal` di semua environment.
6. **Server Info & Integrasi Shell:**
   - `RedisServerInfo` menampilkan metrik real-time akurat (`INFO ALL` + `Keyspace`) di Light Mode maupun Dark Mode.
   - Seluruh toolbar/menu SQL-only nonaktif secara konsisten saat konteks aktif adalah Redis.
   - `cargo test --workspace` dan `pnpm build` lulus tanpa error maupun warning regresi.

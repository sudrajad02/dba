# Product Requirements Document (PRD) — DBa Improvements v3 (Connection Gating, 2D Grid Selection, SQL Import Observability & MongoDB Connectivity)

> **Status:** Draft — Siap Review & Implementasi  
> **Dokumen Induk:** [PRD.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD.md) (Phase 1–5 Selesai ✅), [PRD-improvement.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement.md) (Phase 1–4 Selesai ✅), & [PRD-improvement-v2.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement-v2.md) (Phase 1–5 Selesai ✅)  
> **Sumber Kebutuhan:** [improvement-v3.md](file:///home/angg/Projects/Desktop/DBa/doc/improvement-v3.md) (4 Poin Pengembangan) + Audit Codebase Frontend & Backend Rust (`dba-core`)  
> **Target Pengguna:** Personal Daily-Driver (Single-User, Local-First, Cross-Platform Linux/macOS/Windows)  
> **Tujuan Iterasi:** Menuntaskan 4 friksi kritis penggunaan harian — **gating menu ketat saat belum konek/memilih database**, **seleksi blok 2D (vertikal/horizontal + `Shift+Panah`) ala spreadsheet di seluruh grid tabel**, **import file `.sql` yang andal dengan progress bar real-time, live console log & pelaporan error akurat**, serta **perbaikan menyeluruh konektivitas MongoDB** untuk seluruh skenario (Local/Docker, Atlas `mongodb+srv://`, non-admin `authSource`, Replica Set, SSH Tunnel, dan limited-privilege user).

---

## 1. Ringkasan Eksekutif & Cakupan

Setelah iterasi v2 menyelesaikan visual & alur kerja Navicat Premium 3-pane, penggunaan nyata mengidentifikasi **4 masalah konkret** yang langsung menghambat produktivitas harian:

1. **Poin 1 — Gating Menu & Shortcut Saat Belum Terkoneksi ke Database:** Pada startup (sebelum terhubung ke koneksi dan memilih database aktif), tombol seperti `New Query`, `Model`, `Backup`, `Sync`, `Transfer`, `Import/Export`, `Tools`, Quick Jump (`Ctrl+K`), `Ctrl+T`, dan item DB di Classic Menu Bar masih aktif sehingga bisa diklik dalam kondisi konteks kosong. Di v3, seluruh menu/tool DB dan shortcut tersebut dimatikan serempak hingga koneksi aktif **dan** 1 database dipilih; hanya `Connection`, kontrol tampilan (`View`/Theme/Zoom/Panel), `File -> New Connection/Exit`, dan sidebar explorer yang aktif.
2. **Poin 2 — Seleksi Blok 2D (Vertikal/Horizontal) & `Shift + Panah` di Semua Grid Tabel:** Drag mouse di `DataViewer` sebelumnya terbajak oleh native browser text-selection (hanya bisa blok teks horizontal), `Shift + Panah` belum ditangani, dan result grid `QueryEditor` serta `MongoViewer` Table View belum memiliki seleksi sel 2D. Di v3, dibangun mekanisme seleksi 2D terpadu (*spreadsheet-grade*) yang konsisten di **`DataViewer`**, **`QueryEditor`**, dan **`MongoViewer` (Table View)**, lengkap dengan drag vertikal/horizontal/persegi, `Shift+Panah`, `Ctrl+Shift+Panah`, `Ctrl+A`, blok baris via gutter `#`, `Delete`/`Backspace` set `NULL` (di `DataViewer`), `Ctrl+C` / Copy As, dan status bar ringkasan (`Count`/`Sum`/`Avg`).
3. **Poin 3 — Import File `.sql` Transparan, Akurat, & Real-Time:** Saat menjalankan import `.sql`, sebelumnya user tidak tahu apakah proses berjalan, seberapa jauh progress-nya, atau apakah ada error (dipicu oleh *race condition* listener `data-job-progress`, parser `dump.rs` yang rapuh terhadap escape `\'` MySQL / `#` / `$tag$` / `GO` / `COPY`, tombol tanpa spinner, tidak ada live console log, hasil terkubur di bawah scroll, dan absennya `.sql` + progress bar di `Import Wizard`). Di v3, SQL File Runner diperbaiki total di backend & UI, dapat diakses baik dari **`Backup -> Execute SQL File` (dan klik kanan DB)** maupun **`Import/Export -> Import Wizard`**, dilengkapi progress bar `%`/bytes/ETA, live console log dengan nomor baris error, opsi transaksi tunggal, streaming log Native CLI (`psql`/`mysql`), toast notifikasi, dan auto-refresh sidebar.
4. **Poin 4 — Perbaikan Menyeluruh Koneksi MongoDB:** Koneksi MongoDB sebelumnya gagal di banyak skenario nyata karena `uri.rs` membuang skema `mongodb+srv://` dan seluruh query params, `mongodb.rs` memaksa `?authSource=admin` & ping/list ke `admin`, tidak ada `directConnection=true` untuk Docker/SSH Tunnel, serta tidak ada fallback untuk user tanpa izin `listDatabases`. Di v3, `MongoDriver`, `uri.rs`, model profil, dan `ConnectionModal` dirombak agar mendukung **Standard Mode** maupun **Connection URI Mode (`mongodb://` / `mongodb+srv://`)** dengan password tetap aman di OS Keyring dan pesan error diagnostik.

### Status Progres Implementasi per Phase

| Phase | Fokus Utama | Status |
| :---: | :--- | :---: |
| **Phase 1** | Strict Connection & Active-DB Menu/Shortcut Gating (`NavicatToolbar`, `App`, `useWorkbenchStore`) | ⬜ Belum Dimulai |
| **Phase 2** | Unified 2D Spreadsheet Grid Selection (`useTableRangeSelection` di `DataViewer`, `QueryEditor`, `MongoViewer`) | ⬜ Belum Dimulai |
| **Phase 3** | SQL File Import Engine Hardening, Live Progress/Console Log, Import Wizard Integration & Native CLI Streaming | ⬜ Belum Dimulai |
| **Phase 4** | MongoDB Full Connectivity Overhaul (SRV/Atlas, AuthSource, DirectConnection, SSH, Limited-Priv, URI Mode UI) | ⬜ Belum Dimulai |

### Pemetaan Kebutuhan `improvement-v3.md` → Phase

| # | Kebutuhan (`doc/improvement-v3.md`) | Area / Komponen Utama | Target Phase | Status |
| :-: | :--- | :--- | :---: | :---: |
| 1 | Pada awal belum konek apapun semua menu mati yg nyala hanya menu connection *(v3 #1)* | `NavicatToolbar.tsx`, `App.tsx`, `useWorkbenchStore.ts` | **Phase 1** | ⬜ |
| 2 | Di table bisa blok vertical atau horizontal & bisa blok pakai `Shift + arah panah` *(v3 #2)* | `src/hooks/useTableRangeSelection.ts` (baru), `DataViewer.tsx`, `QueryEditor.tsx`, `MongoViewer.tsx` | **Phase 2** | ⬜ |
| 3 | Import pakai file `.sql` jelas jalan/progress/error-nya *(v3 #3)* | `dump.rs`, `import_export.rs`, `native_cli.rs`, `manager.rs`, `src-tauri/src/lib.rs`, `DumpBackupWizard.tsx`, `ImportExportWizard.tsx`, `SqlFileRunnerPanel.tsx` (baru) | **Phase 3** | ⬜ |
| 4 | Perbaikan koneksi ke MongoDB error *(v3 #4)* | `mongodb.rs`, `uri.rs`, `models.rs`, `manager.rs`, `src-tauri/src/lib.rs`, `ConnectionModal.tsx`, `dba.ts` | **Phase 4** | ⬜ |

### Non-Goals (Di Luar Scope Iterasi v3 Ini)
- **User, Role & Privilege Manager** (`CREATE USER`, `GRANT`/`REVOKE` GUI) — tetap di backlog iterasi v4.
- **Server Monitor / Process List / Session Killer** (`SHOW FULL PROCESSLIST`, `pg_stat_activity`, `sys.dm_exec_sessions`) — tetap di backlog iterasi v4.
- **Penambahan engine database baru** di luar 4 engine aktif (PostgreSQL, MySQL/MariaDB, MSSQL, MongoDB).
- **Perubahan visual/layout besar** pada tema charcoal Navicat atau 3-pane workbench yang sudah stabil di v2.

---

## 2. Arsitektur Perubahan & Aliran Data

```mermaid
flowchart TD
    subgraph P1["Phase 1: Connection & Active-DB Menu Gating"]
        CTX["hasActiveDbContext = connectedIds.has(connId) && Boolean(database)"]
        RIB["NavicatToolbar Ribbon & Classic Menu Bar (Disabled except Connection & View/Window)"]
        SH["Global Shortcuts Guard (Ctrl+T & Ctrl+K gated; Disconnect resets context)"]
        CTX --> RIB
        CTX --> SH
    end

    subgraph P2["Phase 2: Unified 2D Grid Selection"]
        HOOK["Shared Hook: useTableRangeSelection (2D Anchor/Focus, Drag, Shift+Arrow, Ctrl+Shift+Arrow, Ctrl+A, Row # Gutter)"]
        DV["DataViewer (+ Delete/Backspace -> Stage NULL + Copy As + Status Summary)"]
        QE["QueryEditor Result Grid (+ 2D Copy/Copy As + Status Summary)"]
        MV["MongoViewer Table View (+ 2D Copy/Copy As + Status Summary)"]
        HOOK --> DV
        HOOK --> QE
        HOOK --> MV
    end

    subgraph P3["Phase 3: SQL File Import & Job Observability"]
        PARSE["Hardened Streaming SQL Parser (MySQL \\'/#, PG $tag$/COPY, MSSQL GO, Line Tracking, Optional Tx)"]
        IPC["Pre-Subscribed IPC Events (data-job-progress + data-job-log + native-cli-log)"]
        UI3["Shared <SqlFileRunnerPanel> (Live Bar %, Bytes, ETA, Console Log, Copy Error, Toast, Auto-Refresh)"]
        IEW["ImportExportWizard (+ .sql Tab & Progress Bar for CSV/JSON/XLSX)"]
        PARSE --> IPC --> UI3
        UI3 --> IEW
    end

    subgraph P4["Phase 4: MongoDB Connectivity Overhaul"]
        MODEL["ConnectionProfile.mongo (Standard vs URI Mode, SRV, authSource, authMechanism, replicaSet, directConnection)"]
        URI["uri.rs Full Mongo URI Parser + Keyring Secret Extraction"]
        DRV["MongoDriver::connect (Smart Auth, SSH auto-directConnection, Safe TLS, Non-Admin Ping & list_databases Fallback)"]
        MOD["ConnectionModal MongoDB UI + Diagnostic Error Hints"]
        MODEL --> URI --> DRV
        MODEL --> MOD
    end

    P1 --> P2 --> P3 --> P4
```

---

## 3. Spesifikasi Fungsional Detail

### 3.1 Strict Menu & Shortcut Gating Saat Belum Konek / Belum Pilih Database (Phase 1)

**Kondisi Saat Ini:**
- Di [NavicatToolbar.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/NavicatToolbar.tsx#L545-L677), tombol `Table`, `View`, `Function`, `Trigger`, `Query` sudah mengecek `hasActiveDb`, tetapi `New Query`, `Model`, `Backup`, `Sync`, `Transfer`, `Import/Export`, `Tools`, tombol `Quick Jump...`, dan menu dropdown `File`/`Edit`/`Tools` masih selalu aktif meski tidak ada koneksi/database yang aktif.
- Di [App.tsx](file:///home/angg/Projects/Desktop/DBa/src/App.tsx#L488-L498), shortcut `Ctrl+K` dan `Ctrl+T` tetap bisa dipicu saat belum ada koneksi aktif.
- Saat user melakukan `disconnectFrom(connectionId)` di [useWorkbenchStore.ts](file:///home/angg/Projects/Desktop/DBa/src/store/useWorkbenchStore.ts), perlu dipastikan `browserContext` dan status aktif langsung dibersihkan bila koneksi yang diputus adalah koneksi aktif.

**Persyaratan:**
1. **Kondisi Gerbang Tunggal (`hasActiveDbContext`):**
   - Definisikan selector/state konsisten:
     ```ts
     const hasActiveDbContext = Boolean(
       browserContext.connectionId &&
       browserContext.database &&
       connectedIds.has(browserContext.connectionId)
     );
     ```
   - Seluruh menu DB & Tool aktif **secara serempak** hanya ketika `hasActiveDbContext === true` (user sudah terhubung ke koneksi **dan** memilih 1 database aktif).
   - Saat `disconnectFrom(connectionId)` dipanggil untuk `browserContext.connectionId`, reset `browserContext` (`connectionId: null, database: null, schema: null`) dan `activeConnectionId: null` (atau fallback ke koneksi lain yang masih terhubung **hanya** jika tidak membingungkan; default aman: reset ke `null` sehingga menu otomatis kembali mati sampai user memilih DB aktif lain).
2. **Matriks Status Menu di [NavicatToolbar.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/NavicatToolbar.tsx):**
   - **Ribbon Toolbar (Tier 2):**
     | Tombol | Saat `!hasActiveDbContext` | Saat `hasActiveDbContext` |
     | :--- | :---: | :---: |
     | `Connection ▾` | **Aktif** | **Aktif** |
     | `New Query` | **Mati (disabled)** | **Aktif** |
     | `Table`, `View`, `Function`, `Trigger`, `Query` | **Mati (disabled)** | **Aktif** *(catatan: untuk MongoDB, `Function`/`Trigger` tetap disabled dengan tooltip "Not applicable for MongoDB")* |
     | `Model`, `Backup`, `Sync`, `Transfer`, `Import/Export`, `Tools ▾` | **Mati (disabled)** | **Aktif** |
   - **Classic Menu Bar (Tier 1) & Title Bar Controls:**
     - `File`: `New Connection` (semua 4 engine) & `Exit` **tetap aktif**; `New Query`, `Save`, `Save As...` **disabled** saat `!hasActiveDbContext` (atau tidak ada tab editor aktif); `Close Tab` / `Close All Tabs` tetap mengikuti keberadaan tab terbuka.
     - `Edit`: `Cut`, `Copy`, `Paste` **tetap aktif** (untuk input di modal koneksi/sidebar search); `Format SQL` & `Find / Quick Jump...` **disabled** saat `!hasActiveDbContext`.
     - `View`: **Tetap aktif penuh** (Navigation Pane, Information Pane, Console & History Drawer, Split View, Theme, Zoom `A-`/`A+`/Reset, Keyboard Shortcuts).
     - `Tools` (Classic Menu Bar): Seluruh item di dalamnya (`Data Transfer`, `Structure & Data Sync`, `Dump & Backup`, `Import / Export`, `ER Diagram Model`, `Visual Query Builder`, `Charts Dashboard`, `Automation`, `Data Generator`) **disabled** saat `!hasActiveDbContext` (atau tombol top-level `Tools` tampil redup & item di dalamnya disabled dengan keterangan *"Connect and select a database first"*).
     - **Title Bar Kanan:** Tombol `Quick Jump... (Ctrl+K)` **disabled** saat `!hasActiveDbContext`. Kontrol `A-/A+`, Split, Theme, Toggle Panel (`Left/Bottom/Right`), dan Window Controls (`Minimize/Maximize/Close`) **tetap aktif**.
   - Setiap tombol yang `disabled` menampilkan `title` (tooltip) yang jelas: `"Connect to a server and select a database first"`.
3. **Global Shortcut Gating di [App.tsx](file:///home/angg/Projects/Desktop/DBa/src/App.tsx):**
   - `Ctrl+T` (New Query) dan `Ctrl+K` (Command Palette / Quick Jump) **tidak dijalankan** (no-op) saat `!hasActiveDbContext`.
   - Shortcut tampilan/navigasi non-DB (`Ctrl+B`, `Ctrl+I`, `Ctrl+J`, `Ctrl+/`, `Ctrl+Shift+E` untuk cari koneksi di sidebar) **tetap aktif**.
   - Pastikan saat `openMenu` terbuka (mis. `ribbon_tools`) lalu koneksi terputus, dropdown langsung tertutup.

---

### 3.2 Seleksi Blok 2D (Vertikal/Horizontal) & `Shift + Panah` di Semua Grid Tabel (Phase 2)

**Kondisi Saat Ini:**
- Di [DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L1402-L1439): `handleCellMouseDown` tidak memanggil `e.preventDefault()` pada klik biasa dan `<td>` tidak memiliki `select-none`, sehingga drag mouse memicu native browser text-selection (hanya menyeleksi teks horizontal baris demi baris).
- Di [DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L1191-L1210): `ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight` tidak mengecek `e.shiftKey` dan selalu memanggil `moveActiveCell()` yang menghapus `cellRange`.
- Di [QueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/QueryEditor.tsx#L1482-L1621) dan [MongoViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoViewer.tsx#L727-L815): belum ada state seleksi sel/blok 2D, navigasi keyboard sel, maupun seleksi via gutter `#`.

**Persyaratan:**
1. **Shared Hook `useTableRangeSelection` (`src/hooks/useTableRangeSelection.ts`):**
   - Buat hook reusable yang memisahkan **Anchor Cell** (`anchor: { row, col }`, titik awal blok) dan **Focus/Head Cell** (`focus: { row, col }`, ujung blok yang bergerak saat `Shift+Panah` atau drag mouse):
     - Normalisasi blok: `rMin = min(anchor.row, focus.row)`, `rMax = max(anchor.row, focus.row)`, `cMin = min(anchor.col, focus.col)`, `cMax = max(anchor.col, focus.col)`.
     - Mendukung 3 mode seleksi yang saling terkoordinasi bersih:
       1. **2D Cell Range** (`anchor` + `focus`) — vertikal (1 kolom × N baris), horizontal (N kolom × 1 baris), atau persegi (R baris × C kolom).
       2. **Full Row Selection** (via klik/drag/`Shift+Klik`/`Ctrl+Klik` pada gutter nomor baris `#`, menghasilkan seleksi seluruh kolom pada baris-baris terpilih).
       3. **Full Column Selection** (via klik/drag/`Shift+Klik`/`Ctrl+Klik` pada header kolom `<th>`, mempertahankan perilaku yang sudah ada di `DataViewer` dan memperluasnya ke `QueryEditor` & `MongoViewer`).
2. **Perilaku Mouse Drag Bebas Text-Selection Hijack:**
   - Tambahkan `select-none` pada elemen `<table>` / `<td>` saat tidak berada dalam mode inline edit `<input>` (elemen `<input>` inline edit tetap `select-text`).
   - Panggil `e.preventDefault()` pada `onMouseDown` sel (kecuali klik pada `<input>`, `<button>`, `<label>` checkbox boolean, atau FK jump icon) sehingga drag mouse ke bawah (vertikal), ke samping (horizontal), maupun diagonal (persegi) 100% mulus tanpa highlight teks biru bawaan browser.
   - **Auto-Scroll Saat Drag:** Saat mouse drag mendekati tepi atas/bawah/kiri/kanan container scroll (`~32px` threshold), jalankan `requestAnimationFrame` scroll otomatis dan perbarui `focus` sel di bawah pointer (`document.elementFromPoint` / koordinat virtualizer) sehingga user bisa memblok melampaui layar (termasuk pada tabel tervirtualisasi `@tanstack/react-virtual`).
3. **Navigasi & Seleksi Keyboard Lengkap:**
   - **Panah biasa (`ArrowUp/Down/Left/Right`):** Pindahkan `anchor` & `focus` bersama-sama 1 langkah, hapus seleksi blok sebelumnya, dan auto-scroll sel aktif ke viewport.
   - **`Shift + ArrowUp/Down/Left/Right`:** Pertahankan `anchor`, geser `focus` 1 langkah ke arah panah, perluas/perkecil blok 2D secara akurat (vertikal, horizontal, maupun persegi), dan auto-scroll `focus` ke viewport.
   - **`Ctrl+Shift + ArrowUp/Down/Left/Right`:** Pertahankan `anchor`, lompatkan `focus` langsung ke tepi grid (`row = 0`, `row = rowCount - 1`, `col = 0`, `col = colCount - 1`).
   - **`Shift + Klik` pada sel lain:** Pertahankan `anchor` saat ini dan set `focus` ke sel yang diklik.
   - **`Ctrl+A` (saat fokus di grid, bukan di `<input>` / Monaco Editor):** Pilih seluruh sel pada halaman/result set aktif (`0..rowCount-1`, `0..colCount-1`).
   - **`Escape`:** Batalkan seleksi blok (kembali ke 1 sel `anchor`) jika sedang memblok > 1 sel.
4. **Aksi pada Area Blok Terpilih:**
   - **`Ctrl+C`:** Copy seluruh area blok terpilih sebagai TSV (tab-separated per kolom, newline per baris — langsung rapi saat di-paste ke Excel / Google Sheets / editor). Jika hanya 1 sel terpilih, copy raw value sel tersebut tanpa tab/quote berlebih.
   - **Klik Kanan Context Menu pada Blok:**
     - Jika klik kanan terjadi **di dalam** area blok terpilih, pertahankan blok (jangan reset ke 1 sel!) dan tampilkan aksi untuk seluruh blok: *Copy Selected (TSV)*, *Copy Selected with Headers*, *Copy Selected as CSV*, *Copy Selected as JSON*, *Copy Selected as INSERT SQL*.
     - Di `DataViewer` (non-read-only): aksi *Set Selected Cells to `NULL`* dan *Set Selected Cells to Empty String `""`*.
   - **`Delete` / `Backspace` (khusus `DataViewer` editable & non-read-only):**
     - Men-stage seluruh sel di dalam blok terpilih menjadi `NULL` (lewat `batchSetSelectedValue` pada `stagedUpdates`, sehingga tetap aman — tidak langsung commit ke DB sebelum user klik Apply / `Ctrl+S`, dan bisa di-discard!).
     - Tidak memicu penghapusan saat sedang mengedit teks di `<input>`, pada mode `readOnly`, atau di `QueryEditor` / `MongoViewer` Table View (read-only grid).
5. **Visual Highlight & Status Bar Ringkasan Seleksi:**
   - **Visual:** Sel dalam blok diberi background highlight konsisten (`bg-indigo-500/20`) dengan border luar/tepi blok yang jelas, sementara sel `focus` aktif memiliki ring kontras (`ring-2 ring-inset ring-indigo-500`). Header kolom & gutter `#` baris yang beririsan dengan blok ikut mendapat penanda halus (ala Excel/Navicat).
   - **Status Bar Ringkasan (Footer `DataViewer`, `QueryEditor`, `MongoViewer` Table View):**
     - Saat jumlah sel terpilih > 1, tampilkan pill ringkasan di footer:
       - `Selected: 12 cells (4×3)`
       - `Non-Null: 10`
       - Jika terdapat ≥ 1 nilai numerik valid dalam blok: `Sum: 1,240 • Avg: 124.00 • Min: 10 • Max: 500` (komputasi dibatasi aman/cepat atau di-memoize agar tidak melambatkan grid ribuan baris).
6. **Penerapan Seragam di 3 Komponen Grid:**
   - [DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx): Migrasi state `cellRange`/`activeCell`/`selectedCols` ke `useTableRangeSelection`, tambah seleksi gutter `#`, `Shift+Panah`, `Ctrl+Shift+Panah`, `Ctrl+A`, `Delete/Backspace -> NULL`, & status bar ringkasan.
   - [QueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/QueryEditor.tsx): Integrasikan `useTableRangeSelection` ke Result Grid tervirtualisasi (pastikan keyboard listener hanya aktif saat fokus di area result grid / bukan di dalam `.monaco-editor` atau `<input>` search!), dukung `Ctrl+C` blok, klik kanan Copy As blok, seleksi gutter `#`, & status bar ringkasan.
   - [MongoViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoViewer.tsx): Integrasikan `useTableRangeSelection` pada `viewMode === "table"`, dukung `Ctrl+C` blok, klik kanan Copy As (TSV/CSV/JSON), seleksi gutter `#`, & status bar ringkasan.

---

### 3.3 Import File `.sql` dengan Progress Real-Time, Live Console Log & Parser Andal (Phase 3)

**Kondisi Saat Ini:**
- Di [DumpBackupWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DumpBackupWizard.tsx#L87-L105) & [L256-L288](file:///home/angg/Projects/Desktop/DBa/src/components/DumpBackupWizard.tsx#L256-L288):
  - `setActiveJobId(jobId)` memicu `useEffect` async `listen("data-job-progress", ...)` **bersamaan/sesudah** `api.executeSqlFile(...)` dipanggil — *race condition* menyebabkan event progress awal atau seluruh event terlewat.
  - Tombol `Execute SQL File` tidak menampilkan spinner/status loading saat berjalan.
  - Hasil `jobResult` dirender di paling bawah container scrollable (sering tidak terlihat tanpa scroll), dan tidak ada live console log, tidak ada toast notifikasi selesai, dan tidak me-refresh sidebar explorer.
- Di [dump.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/engines/dump.rs#L233-L549) & [mysql.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/drivers/mysql.rs#L76-L84):
  - **Bug Kritis Deadlock / Session Loss pada Pool Koneksi:** `run_execute_sql_file` memanggil `driver.execute_query(...)` terpisah per statement, yang di `MysqlDriver` mengambil koneksi acak dari pool (`self.pool.get_conn()`) dan menjalankan `USE <db>` di **setiap** statement. Pada file hasil `mysqldump` yang mengandung `LOCK TABLES ... WRITE; INSERT ...; UNLOCK TABLES;` atau `SET FOREIGN_KEY_CHECKS = 0;` / `SET @OLD_...`: `LOCK TABLES` berjalan di koneksi pool A lalu `INSERT` mengambil koneksi pool B → **deadlock / hang (progress diam tidak naik-naik)**, session variable hilang, dan roundtrip jaringan menjadi 2x lipat!
  - Progress hanya di-emit saat `read_line()` selesai dan `elapsed >= 120ms`, tidak di-emit saat statement selesai/gagal — jika 1 statement lambat atau file 1 baris panjang, progress membeku di `0%`.
  - Parser tidak menangani MySQL backslash escape (`\'`, `\\`), komentar `#`, PG named dollar-quote (`$tag$ ... $tag$`), MSSQL `GO`, UTF-8 BOM, dan `COPY ... FROM stdin`. Jika dump MySQL mengandung string dengan `\'`, `in_single` tersangkut `true` hingga EOF sehingga sisa file diam-diam dilewati tanpa error!
  - Error yang dicatat tidak menyertakan nomor baris file `.sql` maupun potongan query yang gagal.
- Di [ImportExportWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ImportExportWizard.tsx):
  - Opsi format `.sql` disembunyikan di mode Import (`mode === "export" || f.value !== "sql"`), dan **tidak ada progress bar** sama sekali untuk import/export CSV/JSON/Excel.
- Di [native_cli.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/engines/native_cli.rs): `run_native_cli` memakai `.output().await` yang menunggu proses selesai tanpa streaming stdout/stderr.

**Persyaratan:**
1. **Hardening Streaming SQL File Parser & Runner ([dump.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/engines/dump.rs)):**
   - **Dialect-Aware Lexer (`engine: DbEngine` diteruskan ke `run_execute_sql_file`):**
     - Strip UTF-8 BOM (`\u{FEFF}`) pada awal file.
     - **MySQL/MariaDB:** Dukung backslash escape (`\'`, `\"`, `\\`) dalam string literal, komentar baris `# ...`, komentar kondisional `/*!40101 ... */`, identifier backtick `` `...` ``, serta `DELIMITER <token>`.
     - **PostgreSQL:** Dukung dollar-quoting bertag (`$tag$ ... $tag$` dan `$$ ... $$`), komentar blok bersarang `/* ... /* ... */ ... */`, serta deteksi blok `COPY ... FROM stdin;` hingga `\.`:
       - Jika memungkinkan via driver PG, tangani/eksekusi dengan aman, atau jika blok `COPY ... FROM stdin` terdeteksi pada jalur standar yang tidak mendukung `COPY`, langsung emit error informatif di baris terkait (*"Detected PostgreSQL COPY FROM stdin block at line N — use Native CLI (psql) for pg_dump plain COPY files, or dump with --inserts"*) daripada gagal sintaks membingungkan.
     - **MSSQL:** Dukung batch separator `GO` (case-insensitive pada baris tersendiri, termasuk `GO <count>`) dan bracketed identifiers `[...]`.
     - **Umum:** Pastikan `is_only_comments()` mengenali komentar blok `/* ... */` dan komentar `#` sehingga blok komentar murni tidak dikirim sebagai query kosong ke database.
   - **Line Number Tracking & Rich Error Context:**
     - Catat `stmt_start_line` (nomor baris 1-based di file `.sql`) untuk setiap statement.
     - Saat statement gagal, buat entri log terstruktur: `line: u64`, `statement_index: u64`, `sql_snippet: String` (dipotong rapi maks ~200 karakter), dan `error_message: String`.
   - **Dedicated Pinned Single-Session Execution (Anti-Deadlock & 2x Lebih Cepat):**
     - Tambahkan abstraksi sesi tunggal (mis. `SqlScriptSession` / `open_script_session(database)` pada `SqlDriver` untuk MySQL, PostgreSQL, dan MSSQL) sehingga seluruh statement dari awal hingga akhir file `.sql` berjalan pada **1 koneksi database yang sama (pinned session)**:
       - `USE <db>` cukup dijalankan **1x di awal sesi** (bukan per statement).
       - `LOCK TABLES ... WRITE` + `INSERT` + `UNLOCK TABLES`, `SET FOREIGN_KEY_CHECKS = 0`, `SET SQL_MODE`, `SET @OLD_...`, `CREATE TEMPORARY TABLE`, dan `BEGIN`/`COMMIT` seluruhnya 100% konsisten di sesi yang sama — **menghilangkan deadlock total pada file `mysqldump`**.
       - Saat `Cancel` ditekan, sesi dapat mengirim `KILL QUERY` / `pg_cancel_backend` ke koneksi sesi aktif tersebut dan melakukan cleanup (`UNLOCK TABLES` / `ROLLBACK`) sebelum dilepas.
   - **Opsi Transaksi Tunggal (`wrap_in_transaction: bool`, default `false`):**
     - Tambah field opsional `#[serde(default)] pub wrap_in_transaction: bool` di `ExecuteSqlFileRequest`.
     - Saat aktif: jalankan `BEGIN` / `BEGIN TRANSACTION` sebelum statement pertama pada pinned session tersebut, `COMMIT` bila sukses 100% (dan tidak dibatalkan), atau `ROLLBACK` otomatis bila terjadi error atau cancel.
   - **Emit Progress & Live Log Andal:**
     - Tambah field di `DataJobProgress` (backwards-compatible `#[serde(default)]`): `phase` (`"preparing" | "running" | "finalizing" | "completed" | "failed" | "cancelled"`), `bytes_processed`, `total_bytes`, `failed_items`, `eta_ms`.
     - Tambah event baru **`data-job-log`** (`DataJobLogEvent`: `{ jobId, timestamp, level: "info" | "warn" | "error" | "success", line?, statementIndex?, message, sqlSnippet? }`).
     - Emit `data-job-progress` saat start, setiap ~100ms **atau** saat statement baru selesai/gagal (termasuk heartbeat bila 1 statement sedang berjalan lama), dan **paksa emit 100% / final state** tepat sebelum fungsi return.
     - Validasi awal file (file tidak ditemukan, file kosong `0 bytes`, atau 0 statement valid yang dieksekusi → beri warning eksplisit *"No executable SQL statements found in file"* agar tidak pernah tampak sukses palsu!).
2. **Progress Bar untuk Import/Export Tabular & Streaming Native CLI:**
   - Tambahkan `Option<ProgressCallback>` pada `import_table_data` dan `export_table_data` di [import_export.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/engines/import_export.rs), [manager.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/manager.rs), dan [src-tauri/src/lib.rs](file:///home/angg/Projects/Desktop/DBa/src-tauri/src/lib.rs) agar `ImportExportWizard` juga memancarkan event `data-job-progress` (bytes/rows/%).
   - Ubah `run_native_cli` di [native_cli.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/engines/native_cli.rs) untuk men-spawn child process dengan `Stdio::piped()` dan membaca `stdout`/`stderr` secara async baris-demi-baris, memancarkan event **`data-job-log`** secara real-time selama `psql`, `mysql`, `pg_restore`, `pg_dump`, `mysqldump`, `mongodump`, `mongorestore` berjalan (plus dukungan `Cancel` untuk membunuh child process!).
3. **Zero Race-Condition Event Subscription & Reusable `<SqlFileRunnerPanel>`:**
   - Buat komponen terdedikasi `src/components/SqlFileRunnerPanel.tsx` yang dipakai bersama oleh:
     - **`DumpBackupWizard` -> Tab `Execute SQL File`** (juga dibuka dari klik kanan Database -> `Execute SQL File...`), dan
     - **`ImportExportWizard` -> Tab `Import Wizard`** saat user memilih format **`SQL Script (.sql)`** (format `.sql` kini **tampil** di dropdown Import Wizard; saat dipilih, bagian Column Mapping tabular otomatis digantikan oleh `<SqlFileRunnerPanel>` dengan koneksi, database, dan file path yang tetap tersinkronisasi!).
   - **Urutan Eksekusi Wajib (Anti-Race Condition):**
     1. Generate `jobId`.
     2. `const unlistenProgress = await listen<DataJobProgress>("data-job-progress", ...)` dan `const unlistenLog = await listen<DataJobLogEvent>("data-job-log", ...)` **terlebih dahulu (`await`)**.
     3. Set state UI `status = "running"` + reset log buffer.
     4. Baru panggil `await api.executeSqlFile(...)`.
     5. Di blok `finally`: cleanup `unlistenProgress()` & `unlistenLog()`, namun **jangan hapus banner ringkasan akhir & live console log** — biarkan tetap tampil jelas sampai user menjalankan job baru atau menekan *Clear*.
4. **Tampilan Progress, Live Console Log & Notifikasi Post-Import:**
   - **Status & Progress Banner (Pinned di Atas Form, Selalu Terlihat Tanpa Scroll):**
     - Badge status berwarna: `Running` (biru beranimasi), `Completed` (hijau), `Completed with Warnings` (kuning), `Failed` (merah), `Cancelled` (abu).
     - Progress bar `%` dengan animasi halus + metrik real-time: `4.2 MB / 12.8 MB (32.8%) • 1,240 stmts • 0 errors • 00:08 elapsed • ~00:16 ETA`.
     - Jika sedang menjalankan 1 statement besar yang lama, tampilkan indikator aktif (`Executing statement #42 (Line 1,205)...`) dengan timer `elapsed` yang terus berdetak setiap detik di frontend.
   - **Live Console Log Panel:**
     - Panel monospace gelap dengan auto-scroll ke bawah (berhenti auto-scroll jika user scroll ke atas), ring buffer maks 1.000 entri terakhir (dengan counter total entri agar RAM/DOM tetap ringan pada file 100MB+).
     - Filter cepat: `All` vs `Errors Only (N)`.
     - Setiap baris error menampilkan `[Line 214] ERROR: ...` disertai potongan SQL yang gagal.
     - Tombol **Copy Log** & **Clear Log**.
   - **Checkbox Opsi:** Error Policy (`Stop on first error` / `Continue & log errors`) + checkbox **`Wrap in single transaction (Rollback on error)`** (default unchecked, dengan tooltip penjelasan).
   - **Post-Import Feedback:**
     - Munculkan **Toast Notification** (`addLog(..., true)`) saat job selesai/gagal/dibatalkan (terutama penting jika user berpindah ke tab lain saat import sedang berjalan!).
     - Setelah job selesai dengan ≥ 1 statement berhasil, panggil otomatis `loadObjects` (dan `loadSchemas` untuk PG/MSSQL) untuk database target agar tabel/view/trigger baru langsung muncul di `ObjectExplorer` & `ObjectsBrowser`.

---

### 3.4 Perbaikan Menyeluruh Koneksi MongoDB (Phase 4)

**Kondisi Saat Ini:**
- Di [uri.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/drivers/uri.rs#L9-L65): `parse_connection_uri` membuang skema `mongodb+srv://`, membuang multi-host seed list, dan mengabaikan seluruh query params MongoDB (`authSource`, `replicaSet`, `directConnection`, `tls`, `authMechanism`, `retryWrites`).
- Di [mongodb.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/drivers/mongodb.rs#L19-L76):
  - Hardcode `?authSource=admin` saat `username` diisi (gagal untuk user yang diautentikasi terhadap DB aplikasi seperti `authSource=mydb`).
  - Selalu menjalankan `ping` pada database `"admin"` dan `list_databases()` tanpa fallback (gagal dengan `Unauthorized` untuk user dengan izin per-database).
  - Tidak mendukung `directConnection=true` (koneksi Docker replica set lokal / port-forward / SSH Tunnel `127.0.0.1:<local_port>` gagal dengan *Server selection timeout*).
  - Pengaturan TLS pada `mongodb.rs` lines 50–65 tidak membedakan TLS bawaan `mongodb+srv://` vs `SslMode::Disable`/`Prefer`/`Require`/`VerifyCa`/`VerifyFull`.
- Di [ConnectionModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ConnectionModal.tsx): tidak ada mode URI langsung maupun field khusus MongoDB (`Auth Source`, `Auth Mechanism`, `Replica Set`, `Direct Connection`, `Use DNS SRV`).

**Persyaratan:**
1. **Model Konfigurasi MongoDB Backwards-Compatible ([models.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/models.rs), [dba.ts](file:///home/angg/Projects/Desktop/DBa/src/types/dba.ts)):**
   - Tambahkan struct opsional `MongoConnectionOptions` pada `ConnectionProfile` dengan `#[serde(default)]` agar seluruh file `connections.json` eksisting tetap valid tanpa migrasi destruktif:
     ```rust
     #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
     #[serde(rename_all = "lowercase")]
     pub enum MongoConnectionMode {
         #[default]
         Standard,
         Uri,
     }

     #[derive(Debug, Clone, Default, Serialize, Deserialize)]
     #[serde(rename_all = "camelCase")]
     pub struct MongoConnectionOptions {
         #[serde(default)]
         pub mode: MongoConnectionMode,
         #[serde(default)]
         pub use_srv: bool,
         pub auth_source: Option<String>,
         pub auth_mechanism: Option<String>, // DEFAULT, SCRAM-SHA-256, SCRAM-SHA-1, MONGODB-X509
         pub replica_set: Option<String>,
         #[serde(default)]
         pub direct_connection: bool,
         /// URI ter-sanitasi tanpa password (password disimpan eksklusif di OS Keyring).
         pub uri_sanitized: Option<String>,
     }
     ```
   - Perluas `ParsedConnectionUri` agar mengembalikan field opsional `mongo: Option<MongoConnectionOptions>` (meliputi `useSrv`, `authSource`, `authMechanism`, `replicaSet`, `directConnection`, `uriSanitized`, serta mapping `tls=true`/`ssl=true` & `tlsAllowInvalidCertificates=true` ke `sslMode`).
2. **Keamanan Secret untuk Connection URI Mode (Zero Plaintext Password):**
   - Ketika user memasukkan URI seperti `mongodb+srv://alice:s3cr3t@cluster0.abc.mongodb.net/app?retryWrites=true&w=majority`:
     - Saat disimpan, backend/frontend **memisahkan password** dari URI → password disimpan ke OS Keyring (`keyring_ref`), sedangkan yang ditulis ke `connections.json` hanyalah `uri_sanitized` (`mongodb+srv://alice@cluster0.abc.mongodb.net/app?retryWrites=true&w=majority` tanpa password).
     - Saat `connect()` / `test_connection()`, password diambil dari OS Keyring (atau `override_password`) dan disuntikkan secara aman ke `ClientOptions.credential` (dengan percent-encoding yang benar bila karakter khusus `@`, `:`, `/`, `#`, `%` ada di password).
3. **Perbaikan Menyeluruh `MongoDriver::connect` & Runtime ([mongodb.rs](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/src/drivers/mongodb.rs)):**
   - **Standard Mode & URI Mode:**
     - **URI Mode** (atau `host` dimulai `mongodb://` / `mongodb+srv://`): Parse langsung dengan `ClientOptions::parse(uri)` sambil menyuntikkan password dari keyring bila belum terisi di URI, serta hormati seluruh query parameter asli (`replicaSet`, `authSource`, `readPreference`, `retryWrites`, `tls`, `directConnection`, dll.).
     - **Standard Mode:**
       - Jika `use_srv == true`: gunakan skema `mongodb+srv://<host>/<default_db>` (tanpa port `:27017`, karena SRV melarang nomor port!).
       - Jika `use_srv == false`: dukung single host (`host:port`) maupun comma-separated seed list (`host1:27017,host2:27017`).
       - Set `Credential` secara terstruktur (`username`, `password`, `source = auth_source`, `mechanism`):
         - Jika `auth_source` diisi user → gunakan nilai tersebut.
         - Jika `auth_source` kosong → gunakan `default_db` bila user mengisi database spesifik (bukan kosong), atau biarkan fallback driver (`admin`) bila database kosong — plus fallback retry cerdas: jika auth gagal pada `default_db` (non-admin) saat `auth_source` tidak ditentukan eksplisit, coba autentikasi dengan `authSource=admin` sekali sebelum melaporkan error!
       - Set `opts.repl_set_name = replica_set` jika diisi.
       - Set `opts.direct_connection = Some(true)` jika `mongo.direct_connection == true` **ATAU** jika koneksi menggunakan **SSH Tunnel** (`ssh.enabled == true`, sehingga koneksi ke `127.0.0.1:<local_port>` tidak mencoba me-resolve hostname internal replica set!).
   - **Perbaikan TLS / SSL:**
     - Untuk `mongodb+srv://`, TLS default aktif sesuai spesifikasi MongoDB (hanya nonaktifkan jika URI eksplisit `tls=false` / `ssl=false` atau user eksplisit memilih `SslMode::Disable` di Standard mode).
     - Untuk `SslMode::Disable`: jangan aktifkan TLS (kecuali URI eksplisit meminta TLS).
     - Untuk `SslMode::Prefer`: jangan paksa TLS jika server lokal/Docker tidak pakai TLS (tetap biarkan default URI bila mode URI).
     - Untuk `SslMode::Require` / `VerifyCa` / `VerifyFull`: aktifkan `Tls::Enabled` dengan `allow_invalid_certificates = Some(mode == SslMode::Require)` dan `ca_file_path` bila diisi.
   - **Connectivity Check & Limited-Privilege User Support:**
     - **Ping:** Jalankan `ping: 1` ke `default_db` terlebih dahulu (jika gagal karena auth/izin pada `default_db` dan `default_db != "admin"`, coba `admin`).
     - **`list_databases()`:** Jika `client.list_databases()` gagal karena error otorisasi (`Unauthorized` / error code `13` / `18`), **jangan gagalkan koneksi** — fallback gracefully mengembalikan `vec![DatabaseInfo { name: self.default_db.clone(), size_bytes: None }]` sehingga user non-admin langsung bisa melihat database & koleksinya!
     - **`server_version()`:** Jika `buildInfo` pada `admin` ditolak, coba pada `default_db`, dan jika tetap ditolak kembalikan `Ok("MongoDB".into())` (jangan gagalkan `connect()`).
   - **Timeout & Pesan Error Diagnostik (`map_mongo_error`):**
     - Perbaiki `map_mongo_error` agar memetakan error driver MongoDB menjadi pesan yang jelas + saran solusi terarah:
       - **Authentication failed (code 18):** Sertakan hint *"Periksa username/password dan field Auth Source (mis. `admin` atau nama database target)."*
       - **Server selection timeout:** Sertakan hint *"Server tidak dapat dijangkau. Jika memakai Docker/replica set lokal atau SSH Tunnel, coba aktifkan opsi Direct Connection."*
       - **DNS / SRV resolution failed:** Sertakan hint *"Gagal resolve DNS SRV (`mongodb+srv://`). Periksa koneksi internet, DNS resolver, atau gunakan standard connection string."*
       - **TLS / Handshake error:** Sertakan hint *"TLS handshake gagal. Periksa pengaturan tab SSL/TLS (mis. Disable untuk lokal tanpa TLS, atau Require/CA Cert untuk Atlas/remote)."*
     - Cek & pastikan fitur crate `mongodb = "3"` di [crates/dba-core/Cargo.toml](file:///home/angg/Projects/Desktop/DBa/crates/dba-core/Cargo.toml) kompatibel penuh di Linux (DNS SRV + TLS) melalui unit/integration check saat implementasi.
4. **UI `ConnectionModal.tsx` Khusus MongoDB:**
   - Saat `engine === "mongodb"`, tampilkan toggle mode di atas form General:
     - **`Standard (Host / Port)`**:
       - Host (placeholder `127.0.0.1` atau `cluster0.xxx.mongodb.net`), Port (otomatis disabled/disembunyikan saat `Use DNS SRV (mongodb+srv://)` dicentang), Default Database, Username, Password.
       - Seksi **MongoDB Options**:
         - `Auth Source` (placeholder `admin (or target DB)`),
         - `Auth Mechanism` dropdown (`Default`, `SCRAM-SHA-256`, `SCRAM-SHA-1`, `MONGODB-X509`),
         - `Replica Set` (opsional, placeholder `rs0`),
         - Checkbox `Use DNS SRV (mongodb+srv://)`,
         - Checkbox `Direct Connection (recommended for Docker / single-node / SSH Tunnel)`.
     - **`Connection URI`**:
       - Input URI penuh (`mongodb://...` atau `mongodb+srv://...`) + tombol mata (*Show/Hide*) untuk password/URI sensitif + indikator keamanan *"Password extracted & stored in OS Keyring (never saved in plaintext JSON)"*.
       - Saat user beralih antara mode `URI` ↔ `Standard` atau memakai `Quick URI Import` di atas modal, seluruh field MongoDB (`useSrv`, `authSource`, `replicaSet`, `directConnection`, `sslMode`) ikut tersinkronisasi tanpa hilang!
   - Saat **Test Connection** gagal pada MongoDB, tampilkan kotak error merah lengkap dengan pesan diagnostik + hint solusi agar user langsung tahu apa yang harus disesuaikan.

---

## 4. Pengujian & Edge Cases

### 4.1 Skenario Uji Kunci & Edge Cases
1. **Menu Gating (Phase 1):**
   - Startup awal tanpa koneksi aktif: hanya `Connection ▾`, `View`/Theme/Zoom/Panel, `File -> New Connection/Exit`, dan sidebar yang aktif; `New Query`, `Table/View/Function/Trigger/Query`, `Model`, `Backup`, `Sync`, `Transfer`, `Import/Export`, `Tools`, `Quick Jump`, `Ctrl+T`, `Ctrl+K` seluruhnya mati.
   - Setelah klik **Connect** ke server PostgreSQL/MySQL/MSSQL/MongoDB tetapi **belum** mengklik/memilih 1 database: menu DB/Tool tetap mati sampai user memilih 1 database di sidebar (atau double-click DB).
   - Setelah memilih 1 database: seluruh menu DB/Tool + `Ctrl+T` + `Ctrl+K` langsung menyala serempak.
   - Saat user klik **Disconnect** pada koneksi aktif: seluruh menu DB/Tool + `Ctrl+T` + `Ctrl+K` otomatis kembali mati.
2. **2D Grid Selection (Phase 2):**
   - Drag mouse lurus ke bawah di 1 kolom (vertikal), lurus ke kanan di 1 baris (horizontal), dan diagonal (persegi 5×4) di `DataViewer`, `QueryEditor`, dan `MongoViewer` Table View — 0 teks biru native browser ter-highlight.
   - `Shift + ArrowDown` 5x lalu `Shift + ArrowRight` 2x lalu `Shift + ArrowLeft` 1x: anchor tetap di sel awal, fokus menyusut/meluas akurat; `Ctrl+C` lalu paste ke editor teks menghasilkan matriks TSV 6×2 yang presisi.
   - Virtualized grid (`10.000+` baris): tekan `Ctrl+Shift+ArrowDown` atau drag ke tepi bawah container → container auto-scroll mulus dan seleksi mencakup baris tervirtualisasi.
   - `DataViewer`: blok 3×2 sel lalu tekan `Delete` → 6 sel di-stage menjadi `(Null)` berwarna kuning (staged), belum commit ke DB; klik *Discard* mengembalikan nilai asli; di koneksi `readOnly`, `Delete` tidak melakukan apa-apa.
   - Klik kanan di dalam area blok tidak menghapus seleksi blok; klik kanan di luar blok memindahkan seleksi ke sel target.
   - Di `QueryEditor`: mengetik atau tekan `Shift+Panah` di dalam Monaco SQL Editor **tidak** menggerakkan seleksi di Result Grid; seleksi keyboard grid hanya aktif saat fokus di area Result Grid.
3. **Import File `.sql` (Phase 3):**
   - Import file `.sql` MySQL berisi string dengan escape `\'` (mis. `'O\'Reilly'`), backslash `'C:\\temp\\'`, komentar `#`, dan `DELIMITER $$ ... CREATE TRIGGER ... $$`: semua statement tereksekusi 100%, tidak ada statement yang diam-diam terlewati.
   - Import file `.sql` berukuran besar (`10–50 MB`): progress bar `%`, bytes terbaca, counter statement, elapsed time, dan ETA bergerak mulus sejak detik pertama (tidak ada missed event); menekan `Cancel` menghentikan proses segera dan melaporkan jumlah statement yang sudah dieksekusi.
   - Import file `.sql` dengan syntax error di baris 42: dengan `Stop on first error`, proses berhenti di baris 42, live console log menampilkan `[Line 42]` + pesan error DB + potongan SQL, banner berubah merah (`Failed`), toast error muncul. Dengan `Continue & log errors`, proses lanjut sampai selesai dengan status warning dan daftar error terfilter di `Errors Only`.
   - Import dengan checkbox `Wrap in single transaction` aktif lalu terjadi error di statement ke-5 → seluruh perubahan dari statement 1–4 ter-rollback bersih.
   - Import file `.sql` dari pintu `Import/Export -> Import Wizard` dengan memilih format `SQL Script (.sql)` berjalan identik dengan `Backup -> Execute SQL File`, dan selesai import otomatis me-refresh daftar tabel di sidebar.
   - Import/Export CSV/JSON/Excel di `Import Wizard` menampilkan progress bar `%` dan rows processed secara live.
4. **MongoDB Connectivity (Phase 4):**
   - MongoDB lokal tanpa auth (`127.0.0.1:27017`) → Test Connection & Connect sukses.
   - MongoDB Docker single-node replica set dengan auth (`authSource=admin` atau `authSource=myapp`) + `Direct Connection` aktif → Test Connection & Connect sukses tanpa *Server selection timeout*.
   - MongoDB Atlas (`mongodb+srv://user:p@ss#1@cluster.mongodb.net/mydb?retryWrites=true&w=majority`) lewat mode **Connection URI** maupun **Quick URI Import** → tersimpan tanpa plaintext password di `connections.json`, password aman di OS Keyring, Test Connection & Connect sukses.
   - MongoDB user dengan izin terbatas (hanya `readWrite` pada `mydb`, tidak punya izin `listDatabases` atau `buildInfo` pada `admin`) → Connect sukses, sidebar menampilkan `mydb` beserta seluruh koleksinya tanpa error `Unauthorized`.
   - MongoDB lewat SSH Tunnel → `directConnection` aktif otomatis, Test Connection & Connect sukses.
   - Password salah / host mati → Test Connection menampilkan pesan error diagnostik + saran solusi yang tepat.

### 4.2 Verifikasi Teknis Wajib Setiap Phase
- `pnpm build` (TypeScript typecheck + Vite production bundle — 0 error).
- `cargo check --workspace` (0 warning/error pada `dba-core`, `dba-cli`, `src-tauri`).
- `cargo test --workspace` (seluruh unit test lama + unit test baru untuk SQL file lexer/parser `dump.rs` dan MongoDB URI/options builder `uri.rs` / `mongodb.rs` lulus 100%).

---

## 5. Rencana Implementasi Bertahap (Phased Implementation Plan)

### Phase 1 — Strict Connection & Active-DB Menu/Shortcut Gating
*Target: Saat aplikasi baru dibuka (belum konek & belum memilih database), seluruh menu DB/Tool dan shortcut `Ctrl+T`/`Ctrl+K` mati serempak; yang aktif hanya `Connection`, kontrol tampilan/window, `File -> New Connection/Exit`, dan sidebar.*

- [ ] **Context Cleanup on Disconnect (`src/store/useWorkbenchStore.ts`):**
  - [ ] Pastikan `disconnectFrom(connectionId)` mereset `browserContext` (`connectionId: null, database: null, schema: null`) dan `activeConnectionId: null` jika koneksi yang diputus adalah koneksi aktif.
- [ ] **NavicatToolbar Gating (`src/components/NavicatToolbar.tsx`):**
  - [ ] Gunakan `hasActiveDbContext` secara seragam untuk menonaktifkan `New Query`, `Table`, `View`, `Function`, `Trigger`, `Query`, `Model`, `Backup`, `Sync`, `Transfer`, `Import/Export`, `Tools ▾`, tombol `Quick Jump...`, item DB di menu `File` (`New Query`, `Save`, `Save As...`), `Edit` (`Format SQL`, `Find / Quick Jump...`), dan seluruh item di menu `Tools`.
  - [ ] Biarkan tetap aktif: `Connection ▾`, `File -> New Connection` & `Exit`, `Edit -> Cut/Copy/Paste`, seluruh menu `View`, kontrol Zoom/Split/Theme/Panel, dan Window Controls.
  - [ ] Tambahkan tooltip informatif pada tombol/item disabled dan tutup dropdown aktif bila `hasActiveDbContext` berubah menjadi `false`.
- [ ] **Global Shortcut Guard (`src/App.tsx`):**
  - [ ] Guard `Ctrl+T` dan `Ctrl+K` agar hanya berjalan saat `hasActiveDbContext === true`.

**Kriteria Selesai (Acceptance Criteria) Phase 1:**
- Pada startup sebelum konek & memilih database, hanya `Connection`, `View`/Theme/Zoom/Panel, `File -> New Connection/Exit`, dan window controls yang dapat diklik; `Ctrl+T` dan `Ctrl+K` tidak membuka tab/modal.
- Begitu user connect **dan** memilih 1 database aktif, seluruh menu DB/Tool & shortcut menyala serempak; saat disconnect, semuanya kembali mati otomatis.

---

### Phase 2 — Unified 2D Spreadsheet Grid Selection (`DataViewer`, `QueryEditor`, `MongoViewer`)
*Target: Blok sel vertikal, horizontal, maupun persegi dengan mouse drag & `Shift + Panah` berjalan mulus dan seragam di ketiga grid tabel, lengkap dengan fitur spreadsheet harian.*

- [ ] **Shared Selection Hook (`src/hooks/useTableRangeSelection.ts`):**
  - [ ] Implementasikan state `anchor`, `focus`, `selectedRows` (gutter `#`), `selectedCols` (header), normalisasi matriks terpilih, `isCellSelected`, `getSelectionBounds`, `getSelectionStats` (count, non-null, sum, avg, min, max).
  - [ ] Implementasikan mouse drag handler (dengan `preventDefault` anti text-selection hijack + auto-scroll `rAF` saat mendekati tepi container), `Shift+Klik`, klik/drag gutter nomor baris `#`, serta keyboard handler (`Arrow`, `Shift+Arrow`, `Ctrl+Shift+Arrow`, `Ctrl+A`, `Escape`).
- [ ] **Integrasi `DataViewer.tsx`:**
  - [ ] Terapkan `select-none` pada grid non-editing & migrasikan seleksi ke `useTableRangeSelection`.
  - [ ] Tambahkan klik/drag gutter `#` untuk blok baris penuh, `Delete`/`Backspace` untuk batch-stage `NULL` (non-read-only), pertahankan blok saat klik kanan di dalam seleksi, dan tampilkan pill ringkasan seleksi di footer.
- [ ] **Integrasi `QueryEditor.tsx` & `MongoViewer.tsx` (Table View):**
  - [ ] Pasang `useTableRangeSelection` di result grid `QueryEditor` (scoped agar tidak bentrok dengan Monaco Editor & input filter) dan di `MongoViewer` Table View.
  - [ ] Tambahkan `Ctrl+C` (TSV/raw), klik kanan Copy As (TSV, TSV w/ Headers, CSV, JSON, INSERT SQL untuk SQL) pada area blok terpilih, seleksi gutter `#`, serta pill ringkasan seleksi di footer.

**Kriteria Selesai (Acceptance Criteria) Phase 2:**
- Drag vertikal, horizontal, maupun persegi dengan mouse dan `Shift + Panah` bekerja mulus di `DataViewer`, `QueryEditor` Result Grid, dan `MongoViewer` Table View tanpa terganggu native text-selection.
- `Ctrl+Shift+Panah`, `Ctrl+A`, blok baris via gutter `#`, `Ctrl+C` / Copy As blok, `Delete` set `NULL` (di `DataViewer`), dan status bar `Selected: N cells (R×C) • Sum/Avg` seluruhnya berfungsi akurat.

---

### Phase 3 — SQL File Import Hardening, Live Progress/Log & Import Wizard Integration
*Target: Menjalankan import file `.sql` (maupun import tabular & Native CLI) selalu jelas status, progress, log real-time, dan detail error per barisnya, serta dapat diakses dari `Backup` maupun `Import Wizard`.*

- [ ] **Backend SQL Parser, Pinned Session, Progress & Streaming Logs (`crates/dba-core`, `src-tauri/src/lib.rs`):**
  - [ ] Tambahkan dedicated pinned single-session (`open_script_session` di `SqlDriver` untuk MySQL/PG/MSSQL) agar `LOCK TABLES`/`UNLOCK TABLES`, `SET FOREIGN_KEY_CHECKS=0`, `SET @var`, `USE db`, dan `BEGIN`/`COMMIT`/`ROLLBACK` berjalan pada 1 sesi yang sama (anti-deadlock & tanpa `USE` berulang).
  - [ ] Perbarui `run_execute_sql_file` di `dump.rs`: dialect-aware lexer (MySQL `\'`/`\\`/`#`/`/*!...*/`/backtick/`DELIMITER`, PG `$tag$`/nested comment/deteksi `COPY ... FROM stdin`, MSSQL `GO`/`[...]`, UTF-8 BOM), pelacakan nomor baris `stmt_start_line`, warning 0-statement, dan opsi `wrap_in_transaction` (BEGIN/COMMIT/ROLLBACK).
  - [ ] Perkaya `DataJobProgress` (`phase`, `bytesProcessed`, `totalBytes`, `failedItems`, `etaMs`) dan tambah event **`data-job-log`** (`DataJobLogEvent`) yang di-emit per error/milestone + progress per statement/throttled.
  - [ ] Tambah `ProgressCallback` ke `import_table_data` & `export_table_data` (`import_export.rs`), dan ubah `run_native_cli` (`native_cli.rs`) ke async streaming stdout/stderr via `data-job-log` + dukungan cancel child process.
  - [ ] Tulis unit test Rust di `dump.rs` untuk MySQL escaped quotes `\'`, `DELIMITER`, `#` comments, PG `$func$`, MSSQL `GO`, line number tracking, dan UTF-8 BOM.
- [ ] **Reusable `<SqlFileRunnerPanel>` & Wizard Integration (`src/components/`):**
  - [ ] Buat `src/components/SqlFileRunnerPanel.tsx` dengan anti-race-condition `await listen(...)` sebelum invoke, pinned status/progress banner (`%`, bytes, executed/failed, elapsed + ETA), live console log (ring buffer 1.000 entri, filter `All`/`Errors Only`, tombol `Copy Log`), checkbox `Wrap in single transaction`, spinner tombol, toast notifikasi selesai/gagal, dan auto-refresh sidebar `loadObjects`/`loadSchemas`.
  - [ ] Integrasikan `<SqlFileRunnerPanel>` ke `DumpBackupWizard.tsx` (tab `Execute SQL File`) dan tambahkan streaming log view pada tab `Native CLI Tools`.
  - [ ] Aktifkan opsi format `SQL Script (.sql)` di `ImportExportWizard.tsx` (mode Import) yang me-render `<SqlFileRunnerPanel>`, serta tambahkan live progress bar (`data-job-progress`) untuk import/export CSV, JSON, JSONL, dan Excel `.xlsx`.

**Kriteria Selesai (Acceptance Criteria) Phase 3:**
- Menjalankan file `.sql` (dari `Backup -> Execute SQL File`, klik kanan DB, maupun `Import/Export -> Import Wizard`) langsung menampilkan progress bar `%`, bytes, jumlah statement, elapsed/ETA, dan live console log sejak awal tanpa event terlewat.
- File dump MySQL dengan `\'`/`#`/`DELIMITER`, PG `$tag$`, dan MSSQL `GO` tereksekusi akurat; jika ada error, nomor baris & potongan SQL langsung terlihat di live log + toast notifikasi; setelah sukses, objek baru otomatis ter-refresh di sidebar.

---

### Phase 4 — MongoDB Full Connectivity Overhaul
*Target: Koneksi MongoDB berjalan andal di seluruh skenario (Local/Docker, Atlas `mongodb+srv://`, non-admin `authSource`, Replica Set, SSH Tunnel, dan limited-privilege user) dengan penyimpanan secret tetap aman di OS Keyring.*

- [ ] **Model, URI Parser & Keyring Secret Handling (`models.rs`, `uri.rs`, `manager.rs`, `dba.ts`):**
  - [ ] Tambah `MongoConnectionOptions` (`mode`, `useSrv`, `authSource`, `authMechanism`, `replicaSet`, `directConnection`, `uriSanitized`) pada `ConnectionProfile` dengan `#[serde(default)]`.
  - [ ] Perbaiki `parse_connection_uri` di `uri.rs` agar menjaga skema `mongodb+srv://`, multi-host, dan seluruh query parameter MongoDB, serta pisahkan password ke OS Keyring (zero plaintext password di `connections.json`).
  - [ ] Tulis unit test Rust di `uri.rs` untuk URI lokal, Atlas `mongodb+srv://`, multi-host replica set, karakter khusus pada password, dan query params TLS/`authSource`/`directConnection`.
- [ ] **Driver & Error Diagnostics (`crates/dba-core/src/drivers/mongodb.rs`):**
  - [ ] Rombak `MongoDriver::connect`: dukung URI Mode & Standard Mode, `useSrv`, `authSource` fleksibel (dengan smart fallback jika tidak diset), `authMechanism`, `replicaSet`, `directConnection` (otomatis `true` saat lewat SSH Tunnel), dan TLS handling aman (termasuk default TLS untuk `mongodb+srv://`).
  - [ ] Perbaiki ping ke `default_db`, fallback `list_databases()` ke `[default_db]` saat user tidak punya izin `listDatabases`, dan fallback `server_version()`.
  - [ ] Perkaya `map_mongo_error` dengan kategori & saran solusi diagnostik (Auth/AuthSource, ServerSelectionTimeout/DirectConnection, DNS SRV, TLS).
- [ ] **UI `ConnectionModal.tsx` untuk MongoDB:**
  - [ ] Tambahkan toggle `Standard (Host / Port)` vs `Connection URI` saat engine = `MongoDB`, field `Auth Source`, `Auth Mechanism`, `Replica Set`, `Use DNS SRV`, `Direct Connection`, sinkronisasi dua arah dengan `Quick URI Import`, dan tampilan error diagnostik saat `Test Connection`.

**Kriteria Selesai (Acceptance Criteria) Phase 4:**
- Koneksi MongoDB lokal/Docker (dengan/tanpa auth & replica set), Atlas `mongodb+srv://`, user terbatas non-admin, dan lewat SSH Tunnel seluruhnya berhasil *Test Connection* dan *Connect* tanpa error.
- Tidak ada password plaintext yang tersimpan di `connections.json` pada mode Standard maupun mode Connection URI.
- `pnpm build`, `cargo check --workspace`, dan `cargo test --workspace` seluruhnya lulus bersih.

---

## 6. Langkah Selanjutnya

PRD v3 telah difinalisasi berdasarkan diskusi seluruh 4 poin [improvement-v3.md](file:///home/angg/Projects/Desktop/DBa/doc/improvement-v3.md) dan audit langsung codebase DBa. Siap dieksekusi bertahap mulai dari **Phase 1** hingga **Phase 4** dengan verifikasi build & test di akhir setiap phase.

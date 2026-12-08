# DBa Release Readiness Audit & Action Plan

- **Versi diaudit:** `v0.3.1` (diperbarui pasca P0/P1/P2)
- **Tanggal audit:** 2026-12-02 (diperbarui 2026-12-08)
- **Verdict:** **Siap menuju rilis publik (`v1.0.0`)** — seluruh item **P0**, **P1**, dan **P2** telah selesai dan terverifikasi (tinggal mengisi secret signing/updater di GitHub Actions saat rilis).

---

## Ringkasan Hasil Pemeriksaan Teknis

| Pemeriksaan | Status | Catatan |
| --- | --- | --- |
| `pnpm build` (`tsc && vite build`) | Pass | 0 TS error; entry chunk `index-*.js` turun menjadi `754.70 kB` (`201.61 kB` gzip) dengan `React.lazy` & deferred local Monaco |
| `pnpm test` (Vitest) | Pass | 14 unit/smoke tests across 5 test files lulus |
| `cargo test --workspace` | Pass | 55 unit tests `dba-core` + 8 tests `dba-cli` (4 unit + 4 binary E2E) lulus; 5 live DB integration tests (`postgres_live`, `mysql_live`, `mssql_live`, `mongodb_live`, `redis_live`) lulus via Docker |
| `cargo clippy --workspace --all-targets -- -D warnings` | Pass | 0 warnings |
| CI/CD Workflows (`.github/workflows/`) | Tersedia | `ci.yml` (Vitest + build + sidecar + Clippy `-D warnings` + Rust tests), `integration.yml` (5-engine Docker tests), `release.yml` (signing, notarization, updater) |

---

## P0 — Release Blockers (Wajib Diperbaiki Sebelum Rilis)

### 1. Bundle Monaco Editor Secara Lokal (Hapus Ketergantungan CDN)
- [x] Install package `monaco-editor` dan konfigurasi `@monaco-editor/react` agar memuat asset & worker secara lokal (tidak dari `cdn.jsdelivr.net`). *(Selesai: `monaco-editor` terpasang dan dikonfigurasi di `src/lib/monacoSetup.ts` + `src/lib/monacoTheme.ts` dengan local Vite workers.)*
- **Lokasi:**
  - `package.json` (hanya ada `@monaco-editor/react`, tidak ada `monaco-editor`)
  - `src/lib/monacoTheme.ts` (`loader.init()` memakai default CDN)
- **Dampak:** SQL Editor, MongoDB Query Editor, dan Object Script Designer gagal dimuat saat offline, air-gapped, atau di balik firewall korporat; selain itu menjadi risiko supply-chain di dalam WebView desktop.
- **Rekomendasi Perbaikan:**
  1. Jalankan `pnpm add monaco-editor`.
  2. Konfigurasi `loader.config({ monaco })` dan setup Vite worker (`MonacoEnvironment.getWorker`) di modul inisialisasi Monaco.
  3. Verifikasi aplikasi berjalan normal dalam kondisi tanpa koneksi internet.

### 2. Aktifkan Content Security Policy (CSP) yang Ketat
- [x] Ganti `"csp": null` dengan policy CSP yang ketat setelah Monaco di-bundle lokal. *(Selesai: inline theme script dipindah ke `public/theme-init.js` dan CSP ketat diaktifkan di `src-tauri/tauri.conf.json`.)*
- **Lokasi:** `src-tauri/tauri.conf.json` (`app.security.csp`)
- **Dampak:** `csp: null` menonaktifkan proteksi CSP sepenuhnya. Jika terjadi celah XSS (mis. melalui `dangerouslySetInnerHTML`), skrip dapat mengakses seluruh Tauri IPC termasuk `get_connection_secret` (`src-tauri/src/lib.rs`) yang mengembalikan kredensial plaintext.
- **Rekomendasi Perbaikan:**
  1. Setel CSP di `src-tauri/tauri.conf.json`, contoh:
     `"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:"`
  2. Uji seluruh fitur (Monaco Editor, Chart SVG/PNG export, ER Diagram, Radix modals) agar tidak ada resource yang terblokir CSP.

### 3. Perbaiki Command Injection / Metakarakter pada SSH Askpass di Windows
- [x] Perbaiki generasi helper script `SSH_ASKPASS` untuk target `#[cfg(windows)]`. *(Selesai: Windows askpass memakai file `.secret` terpisah + `type "%~dp0..."` tanpa `echo` interpolation, validasi kontrol/flag, dan `--` sebelum `&target` di `crates/dba-core/src/drivers/ssh.rs`.)*
- **Lokasi:** `crates/dba-core/src/drivers/ssh.rs` (`create_askpass_script`, blok `#[cfg(windows)]`)
- **Dampak:** Saat ini hanya `%` yang di-escape (`%%`), lalu ditulis ke `echo <secret>` di file `.cmd`. Password/passphrase SSH yang berisi `&`, `|`, `>`, `<`, `^`, `(`, `)`, atau `!` akan gagal autentikasi atau mengeksekusi perintah shell tak terduga di Windows.
- **Rekomendasi Perbaikan:**
  1. Hindari interpolasi secret mentah ke batch `echo` (gunakan escaping batch penuh atau helper executable/PowerShell yang membaca secret dari file/env secara aman).
  2. Tambahkan `--` sebelum argumen `&target` saat memanggil `ssh` agar hostname/username yang diawali `-` tidak ditafsirkan sebagai flag.

### 4. Enkripsi Fallback Credential Vault (`.vault.local`)
- [x] Enkripsi isi `.vault.local` dan gunakan atomic temp file yang unik. *(Selesai: payload dienkripsi dengan `XChaCha20-Poly1305` + key `.vault.key` (`0600` di Unix, DPAPI di Windows), migrasi otomatis vault plaintext lama, dan atomic write berbasis UUID.)*
- **Lokasi:** `crates/dba-core/src/storage/keyring.rs` (`load_fallback_map`, `save_fallback_map`)
- **Dampak:** Jika OS Keyring tidak tersedia (umum di Linux WM minimal/headless), semua password DB dan passphrase SSH disimpan sebagai JSON plaintext di `.vault.local`, dan di Windows file dibuat tanpa restriksi ACL. Selain itu, nama file sementara `.vault.local.tmp` bersifat statis sehingga rawan race condition.
- **Rekomendasi Perbaikan:**
  1. Enkripsi payload fallback menggunakan AEAD (mis. `chacha20poly1305` atau `aes-gcm`) dengan key lokal berizin `0600` (atau DPAPI di Windows).
  2. Gunakan suffix UUID untuk nama temp file sebelum `fs::rename`.

### 5. Bundle `dba-cli` di Installer Rilis
- [x] Sertakan `dba-cli` sebagai sidecar (`externalBin`) atau artefak rilis resmi. *(Selesai: `bundle.externalBin` dikonfigurasi di `src-tauri/tauri.conf.json`, `scripts/prepare-sidecar.mjs` + sinkronisasi AppImage di `automation.rs`, serta terintegrasi di `ci.yml` & `release.yml`.)*
- **Lokasi:**
  - `src-tauri/tauri.conf.json` (belum ada `bundle.externalBin`)
  - `.github/workflows/release.yml` (belum mem-build / mengemas `dba-cli`)
  - `crates/dba-core/src/engines/automation.rs` (`resolve_cli_binary`)
- **Dampak:** Fitur scheduled batch job (`systemd --user` timer) dan headless CLI yang dipromosikan di `README.md` tidak akan berfungsi untuk pengguna yang menginstal DBa dari GitHub Releases.
- **Rekomendasi Perbaikan:**
  1. Build `dba-cli` di `release.yml` sesuai target triple platform dan konfigurasikan `externalBin` di `tauri.conf.json` (atau sertakan dalam paket installer & update `resolve_cli_binary`).

---

## P1 — High Priority (Sangat Disarankan Sebelum Rilis Publik)

### 6. Code Signing & Notarization (macOS & Windows)
- [x] Konfigurasikan Apple Developer Signing + Notarization dan Windows Authenticode Signing di `.github/workflows/release.yml`. *(Selesai: `src-tauri/Entitlements.plist`, konfigurasi `bundle.macOS`/`bundle.windows` di `src-tauri/tauri.conf.json`, workflow kondisional di `.github/workflows/release.yml`, dan panduan setup secrets di `doc/release-signing-setup.md`.)*
- **Dampak:** Tanpa signing, macOS Gatekeeper memblokir aplikasi ("damaged / cannot be verified") dan Windows SmartScreen memunculkan peringatan berbahaya.

### 7. Tambahkan React `ErrorBoundary`
- [x] Bungkus root `<App />` (dan idealnya per-tab content) dengan `ErrorBoundary` yang menyediakan fallback UI & tombol reload/recovery. *(Selesai: `src/components/ErrorBoundary.tsx` membungkus root `<App />` di `src/main.tsx` serta setiap tab & split pane di `src/App.tsx` dengan opsi Retry, Reload, Close Tab, dan Copy Error Details.)*
- **Lokasi:** `src/main.tsx`, `src/App.tsx`, `src/components/ErrorBoundary.tsx`
- **Dampak:** Saat ini satu error render di komponen mana pun akan menjatuhkan seluruh aplikasi ke layar kosong.

### 8. Ganti `window.prompt()` dengan Modal Custom
- [x] Ganti panggilan `window.prompt(...)` dengan `InputPromptModal` yang sudah tersedia. *(Selesai: `InputPromptModalState` global di `src/store/useWorkbenchStore.ts` + render di `src/App.tsx`, menggantikan `window.prompt` pada aksi paste/duplicate tabel.)*
- **Lokasi:** `src/store/useWorkbenchStore.ts` (`pasteCopiedObject`), `src/App.tsx`
- **Dampak:** `window.prompt()` sering gagal atau langsung mengembalikan `null` pada WebKitGTK (Linux) dan WKWebView (macOS).

### 9. Tambahkan File `LICENSE`
- [x] Buat file `LICENSE` di root repositori (tentukan lisensi: MIT / Apache-2.0 / GPL / Proprietary). *(Selesai: `LICENSE` MIT tersedia di root.)*
- **Dampak:** Wajib ada untuk kejelasan hukum distribusi aplikasi open-source maupun komersial.

### 10. Tambahkan Mekanisme Auto-Update (`tauri-plugin-updater`)
- [x] Integrasikan `tauri-plugin-updater` + publikasi `latest.json` pada workflow rilis. *(Selesai: `tauri-plugin-updater` & `tauri-plugin-process` di `src-tauri/`, `src/lib/updater.ts`, `src/components/UpdateModal.tsx`, menu `Help -> Check for Updates...` + silent check startup, overlay `src-tauri/tauri.updater.conf.json`, serta `uploadUpdaterJson` di `.github/workflows/release.yml` — tinggal mengisi `pubkey` & secret `TAURI_SIGNING_PRIVATE_KEY` saat rilis.)*
- **Dampak:** Memudahkan pengguna menerima perbaikan bug & security patch tanpa download manual setiap rilis.

### 11. Tutup Edge Case `EXPLAIN ANALYZE` pada Production Safety Guard
- [x] Deteksi `EXPLAIN ANALYZE` yang membungkus operasi write (`INSERT`/`UPDATE`/`DELETE`/`MERGE`) sebagai operasi write/destructive. *(Selesai: `extract_explain_analyze_inner` dan `evaluate_single_statement` di `crates/dba-core/src/drivers/safety.rs` beserta unit tests untuk sintaks legacy dan parenthesized PostgreSQL.)*
- **Lokasi:** `crates/dba-core/src/drivers/safety.rs` (`evaluate_sql_safety`, `extract_explain_analyze_inner`)
- **Dampak:** Di PostgreSQL, `EXPLAIN ANALYZE DELETE FROM ...` benar-benar mengeksekusi `DELETE`, sehingga saat ini bisa melewati Read-Only Mode dan Production Guard.

---

## P2 — Medium / Polish & Engineering Hygiene

- [x] **Hapus file sisa development dari Git:** Hapus `src-tauri/db_recruitment_dev_dump.sql` (file 0-byte yang ter-commit). *(Selesai: file dihapus dari repositori.)*
- [x] **Hapus plugin `shell` yang tidak digunakan:** Hapus `@tauri-apps/plugin-shell` (`package.json`), `tauri-plugin-shell` (`src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`), dan `"shell:default"` (`src-tauri/capabilities/default.json`) untuk memperkecil attack surface. *(Selesai: seluruh referensi plugin shell dihapus.)*
- [x] **Code-splitting frontend:** Pecah bundle tunggal menggunakan `React.lazy` untuk tab/wizard berat (ER Diagram, Chart Dashboard, Data Transfer, Sync Wizard, Import/Export, Automation, editor/viewer/designer, dan modal berat) guna mempercepat cold start. *(Selesai: `src/main.tsx`, `src/App.tsx`, dan `src/components/ObjectScriptDesigner.tsx` diperbarui; entry `index-*.js` turun menjadi 754.70 kB / 201.61 kB gzip dengan Monaco tetap 100% lokal & deferred.)*
- [x] **Bersihkan warning Clippy & unused dependency:**
  - [x] Hapus dependency `anyhow` yang tidak terpakai di `crates/dba-core/Cargo.toml`.
  - [x] Perbaiki seluruh warning `cargo clippy --workspace --all-targets` (0 warnings).
  - [x] Tambahkan langkah `cargo clippy --workspace --all-targets -- -D warnings` di `.github/workflows/ci.yml`.
- [x] **Hindari `Mutex::lock().unwrap()` di storage:** Ganti `.lock().unwrap()` di `crates/dba-core/src/storage/mod.rs` agar lock poisoning ditangani sebagai `DbaError::Storage` (bukan panic), serta amankan `JobCancelRegistry` di `crates/dba-core/src/engines/mod.rs`. *(Selesai + unit test `poisoned_db_mutex_returns_storage_error`.)*
- [x] **Perluas cakupan pengujian:**
  - [x] Tambahkan integration test untuk 4 engine (PostgreSQL, MySQL, MSSQL, MongoDB) menggunakan container/Docker (`docker-compose.test.yml`, `postgres_live.rs`, `mysql_live.rs`, `mssql_live.rs`, `mongodb_live.rs`, melengkapi `redis_live.rs`) + `.github/workflows/integration.yml`.
  - [x] Tambahkan minimal smoke/unit test frontend (`vitest.config.ts`, 14 tests di 5 file) dan test CLI (`crates/dba-cli` unit + binary E2E tests dengan isolasi `DBA_DATA_DIR`).

---

## Roadmap Rilis yang Disarankan

### Target 1: Rilis Beta / Early Access (`v0.3.0-beta`)
Fokus pada reliabilitas offline, keamanan dasar, dan stabilitas UI:
1. Bundle `monaco-editor` lokal (P0 #1)
2. Aktifkan CSP di `tauri.conf.json` (P0 #2)
3. Perbaiki Windows SSH askpass (P0 #3)
4. Tambahkan React `ErrorBoundary` (P1 #7) & ganti `window.prompt()` (P1 #8)
5. Perbaiki `EXPLAIN ANALYZE` di safety guard (P1 #11)
6. Hapus `src-tauri/db_recruitment_dev_dump.sql` & plugin `shell` yang tidak terpakai (P2)

### Target 2: Rilis Publik / Production (`v1.0.0`)
Seluruh item Target 1 ditambah:
1. Enkripsi `.vault.local` fallback vault (P0 #4)
2. Bundle `dba-cli` di installer rilis (P0 #5)
3. Code signing & notarization macOS/Windows (P1 #6)
4. File `LICENSE` (P1 #9) & Auto-Updater (P1 #10)
5. Clippy bersih di CI + integration tests lintas-database (P2)

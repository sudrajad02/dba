# Product Requirements Document (PRD) — DBa Improvements v4 (Modern UI/UX Redesign, Unified Design System & shadcn/ui Migration)

> **Status:** Draft — Siap Review & Implementasi  
> **Dokumen Induk:** [PRD.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD.md) (Phase 1–5 Selesai ✅), [PRD-improvement.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement.md) (Phase 1–4 Selesai ✅), [PRD-improvement-v2.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement-v2.md) (Phase 1–5 Selesai ✅), & [PRD-improvement-v3.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement-v3.md) (Phase 1–4 Selesai ✅)  
> **Sumber Kebutuhan:** Review visual langsung oleh pengguna (3 screenshot: dropdown `Character Set`, halaman `Execute SQL File`, dan halaman Table Data Grid `projects`) + Arahan arsitektur UI (**100% migrasi kontrol native ke Tailwind CSS + resmi mengadopsi `shadcn/ui`**) + Riset Benchmark UI/UX Modern Developer Tools (**Linear**, **Supabase Studio**, **Vercel Geist**, **TablePlus**, **JetBrains DataGrip New UI**) + Audit Codebase Frontend DBa (Tauri 2 + React 19 + Tailwind CSS v4)  
> **Target Pengguna:** Personal Daily-Driver (Single-User, Local-First, Cross-Platform Linux/macOS/Windows)  
> **Tujuan Iterasi:** Mentransformasi DBa dari tampilan utilitas desktop yang masih terasa "tempelan" (kontrol form native OS yang tidak menyatu, warna aksen saling bertabrakan, layout terpotong di kiri dengan ruang kosong lebar, kontras Light Mode rendah) menjadi **modern desktop-web developer workbench** yang kohesif, presisi, nyaman di **Light Mode** maupun **Dark Mode**, dengan **100% komponen UI dibangun di atas Tailwind CSS v4 + `shadcn/ui` (`src/components/ui/`)**.

---

## 1. Audit Masalah UI/UX Aktual & Temuan Codebase

Berdasarkan evaluasi visual langsung dari dua screenshot pengguna serta audit statis seluruh komponen di `src/`, ditemukan **4 akar masalah struktural** yang membuat antarmuka DBa belum terasa menyatu dan modern:

### 1.1 Masalah 1 — Kontrol Form Native Tidak Menyatu (Screenshot 1: `Character Set` di `ObjectExplorer.tsx`)
- Pada dialog *New Database* ([ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx#L2730-L2755)), elemen `<select>` untuk `Character Set` (`utf8mb4`) menggunakan elemen `<select>` bawaan HTML.
- Pada runtime Tauri Linux (WebKitGTK), `<select>` native merender panah segitiga hitam bawaan OS, font/padding tidak konsisten dengan input lain, dan **popup daftar opsi dikontrol oleh GTK/OS** sehingga mengabaikan tema Light/Dark, radius, bayangan, serta tidak mendukung pencarian (*type-ahead search*).
- **Skala Masalah di Codebase:** Audit statis menemukan **95 elemen `<select>` native** tersebar di **20 file komponen** dan **48 `<input type="checkbox">` native** di seluruh `src/components/`:

| Komponen | Jumlah `<select>` Native | Contoh Penggunaan |
| :--- | :---: | :--- |
| [VisualQueryBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/VisualQueryBuilder.tsx) | **12** | Operator filter, agregasi, tipe join, sort |
| [DataTransferWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataTransferWizard.tsx) | **8** | Source/Target connection, DB, schema, mode, error policy |
| [ErDiagramDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ErDiagramDesigner.tsx) | **8** | Kardinalitas relasi, ON DELETE/UPDATE, tipe kolom |
| [DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx) | **7** | Filter kolom/operator, page size limit, export/view mode |
| [ImportExportWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ImportExportWizard.tsx) | **6** | Connection, DB, table, format, SQL mode, error policy |
| [SyncWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SyncWizard.tsx) | **6** | Source/Target connection, DB, schema |
| [ObjectScriptDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectScriptDesigner.tsx) | **6** | Parameter direction, return type, trigger timing/event |
| [ConnectionModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ConnectionModal.tsx) | **5** | Environment, TLS/SSL mode, auth mechanism, SSH auth |
| [ChartDashboardBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ChartDashboardBuilder.tsx) | **5** | Chart type, X/Y axis column, aggregation |
| [DataGenWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataGenWizard.tsx) | **5** | Connection, DB, table, generator strategy |
| [TableDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/TableDesigner.tsx) | **4** | Data type, engine, character set, collation |
| [AutomationWorkbench.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/AutomationWorkbench.tsx) | **4** | Job type, schedule preset, target connection/DB |
| [MongoQueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoQueryEditor.tsx) | **4** | Collection, operation, sort/limit presets |
| [MongoViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoViewer.tsx) | **4** | Page size, view mode, filter operator |
| [DumpBackupWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DumpBackupWizard.tsx) | **3** | Header connection, database, native CLI tool |
| [ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx) | **2** | `Character Set` (MySQL) & `Encoding` (PostgreSQL) |
| [QueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/QueryEditor.tsx) | **2** | Connection & database switcher |
| [MongoCollectionDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoCollectionDesigner.tsx) | **2** | Validation level & action |
| [RightInspector.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/RightInspector.tsx) | **1** | Snippet / object filter |
| [SqlFileRunnerPanel.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SqlFileRunnerPanel.tsx) | **1** | `Error Policy` (`Stop on first error` / `Continue & log errors`) |

---

### 1.2 Masalah 2 — Layout Terputus, Ruang Kosong Mati & Hirarki Visual Kacau (Screenshot 2: `Execute SQL File`)
Pada halaman `Backup -> Execute SQL File` ([DumpBackupWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DumpBackupWizard.tsx) + [SqlFileRunnerPanel.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SqlFileRunnerPanel.tsx)):
1. **Layout Terjepit ke Kiri dengan Ruang Kosong Lebar:** Kontainer memakai `max-w-4xl` rata kiri (tanpa `mx-auto` dan tidak memanfaatkan lebar penuh layar — terlihat di [DumpBackupWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DumpBackupWizard.tsx#L439), L581, L592, L808), sehingga menyisakan ruang kosong ~25–35% di sebelah kanan layar, sementara `Live Console Log` dikunci pada tinggi tetap `h-56` (`224px`) dan tidak mengisi sisa ruang vertikal viewport. Pola `max-w-*` rata kiri serupa juga ditemukan di `AutomationWorkbench.tsx`, `MongoCollectionDesigner.tsx`, dan `DataViewer.tsx`.
2. **Duplikasi Tombol Aksi Destruktif:** Saat eksekusi berjalan, muncul **dua tombol merah identik fungsi** secara bersamaan — tombol `Cancel` di kanan progress banner ([SqlFileRunnerPanel.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SqlFileRunnerPanel.tsx#L406-L412)) dan tombol `Stop` di bawah kartu konfigurasi ([SqlFileRunnerPanel.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SqlFileRunnerPanel.tsx#L548-L556)).
3. **Tabrakan 5+ Warna Aksen dalam Satu Layar:** Dalam satu viewport `Execute SQL File`, muncul bersamaan:
   - Hijau solid `bg-emerald-600` pada tab aktif `Execute SQL File` **dan** tombol `Executing... (8%)`;
   - Biru langit `sky-500` pada border/badge `Running` dan bar progress;
   - Merah solid `bg-red-600` pada tombol `Cancel` **dan** `Stop`;
   - Indigo solid `bg-indigo-600` pada tombol filter `All (43)`;
   - Kotak terminal hitam pekat hardcoded `bg-[#16171a]` ([SqlFileRunnerPanel.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SqlFileRunnerPanel.tsx#L627)) yang menempel kaku di tengah halaman Light Mode terang sehingga terlihat seperti komponen dari aplikasi lain.

---

### 1.3 Masalah 3 — Fragmentasi Token Warna & Kontras Light Mode Rendah
- File token utama [src/index.css](file:///home/angg/Projects/Desktop/DBa/src/index.css#L5-L22) saat ini hanya mendefinisikan **6 CSS custom properties** (`--surface-canvas`, `--surface-panel`, `--surface-elevated`, `--surface-hover`, `--border-subtle`, `--border-strong`), tanpa token teks, tanpa token brand aksen tunggal, tanpa token status semantik, dan tanpa token elevasi/radius/focus ring.
- Akibatnya, komponen menulis warna secara ad-hoc: audit codebase menemukan **244 pemakaian `bg-[#...]`** dan **186 pemakaian `dark:bg-[#...]`** tersebar di seluruh `src/components/`, serta pemakaian warna teks redup seperti `text-zinc-400` di atas permukaan terang (contoh pada tombol `Clear` dan `Errors Only (0)` di Screenshot 2) yang gagal memenuhi rasio kontras minimum **WCAG AA (≥ 4.5:1)**.

---

### 1.4 Masalah 4 — Inkonsistensi Geometri Komponen & Modal Chrome
- Radius modal bercampur antara `rounded-md` ([ConnectionModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ConnectionModal.tsx#L446), [CommandPalette.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/CommandPalette.tsx#L257), [SafetyConfirmModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SafetyConfirmModal.tsx#L24), [ShortcutsModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ShortcutsModal.tsx#L87)) dan `rounded-xl` ([ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx#L2687), [SaveQueryModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SaveQueryModal.tsx#L132), [InputPromptModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/InputPromptModal.tsx#L85), [ExecuteRoutineModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ExecuteRoutineModal.tsx#L339)).
- Tinggi kontrol dalam satu baris bervariasi acak antara `h-6` (`24px`), `h-7` (`28px`), dan `h-8` (`32px`), serta belum ada standar `focus-visible:ring` yang konsisten untuk navigasi keyboard.

---

### 1.5 Masalah 5 — Anomali & Redundansi UI pada Table Data Grid (Screenshot 3: `DataViewer.tsx` & `MongoViewer.tsx`)
Pada screenshot halaman tabel `projects` ([DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx)), terlihat **5 kejanggalan UI/UX** yang membuat tampilan tabel tidak terlihat seperti database client modern:
1. **Ikon Tong Sampah (`🗑`) di Dalam Kolom Nomor Baris `#` ([DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L2007-L2026)):** Setiap baris menampilkan tombol `<Trash2>` tepat di samping angka baris (`1 🗑`). Pola ini tidak lazim di database client modern (TablePlus / Navicat / DataGrip / Supabase Studio), membuat gutter `#` lebar dan berantakan, mengganggu drag blok baris via gutter `#`, serta berisiko salah klik hapus.
2. **Duplikasi Kontrol CRUD di Top Toolbar vs Bottom Record Bar ([DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L1460-L1602) vs [L2750-L2815](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L2750-L2815)):**
   - `+ Add Row` muncul di toolbar atas **dan** tombol `+` muncul lagi di bar bawah.
   - Refresh `↻` muncul di toolbar atas **dan** muncul lagi di bar bawah.
   - Delete `🗑` muncul di setiap baris gutter `#` **dan** muncul lagi di bar bawah.
   - `Apply / Discard` muncul di toolbar atas saat ada perubahan **dan** ikon `✓ / ✕` permanen ada di bar bawah.
3. **Dropdown Connection & Database Mutable Terpotong di Dalam Tab Tabel ([DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L1604-L1657), [MongoViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoViewer.tsx#L728-L763)):** Tab tabel yang sudah terikat pada 1 tabel spesifik (`projects`) menampilkan 2 `<select>` native terpotong (`Local Mysql (MYS... ▾` & `ai_explorator... ▾`), padahal konteks koneksi/DB sudah jelas di breadcrumb atas dan sidebar kiri. Switcher koneksi/DB hanya relevan di `QueryEditor` / `MongoQueryEditor` / Wizard.
4. **Over-Highlighting Seleksi & Header Kolom + Gridline Terlalu Samar ([DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L1845-L1851), [L1984-L2088](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L1984-L2088)):** Mengklik 1 sel sekaligus memberi tint ungu di seluruh baris (`bg-indigo-500/10`), sel aktif (`bg-indigo-500/20` + `ring-2`), gutter `#`, **dan** header kolom `PK id int` (`bg-indigo-500/10`) sehingga header tampak ikut terseleksi; sementara toggle Grid/Form memakai blok solid `bg-indigo-600` mencolok dan garis vertikal antar kolom sangat samar di Light Mode.
5. **Kontrol Kecil Pendukung Tidak Rapi:** Dropdown `100 / page ▾` di footer pagination ([DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L2819-L2830)) masih `<select>` native, dan placeholder `Filter objects... (Ctrl+Shift+E` di sidebar kiri ([ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx#L1323)) terpotong hurufnya saat lebar sidebar default.

---

### 1.6 Audit Menyeluruh Seluruh 34 File UI (Temuan Tambahan di Luar Screenshot)

Audit statis & inspeksi manual terhadap seluruh **34 file UI** (`src/App.tsx` + 33 komponen di `src/components/`) mengungkap **5 kelompok masalah tersembunyi** yang belum tampak dari 3 screenshot awal — sebagian besar berdampak fatal pada **Light Mode**:

| Kategori Temuan | Cakupan Codebase | Contoh Nyata & Dampak |
| :--- | :---: | :--- |
| **A. Teks Putih/Terang Tanpa `dark:` (Tak Terbaca di Light Mode)** | **17 file** | • [BottomDrawer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/BottomDrawer.tsx#L35-L107): log level `info` memakai `text-zinc-300` di atas panel terang `#f5f6f8` (nyaris hilang), tombol tab/close hover `hover:text-zinc-300`.<br>• [DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L2953-L2966) & [MongoViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoViewer.tsx#L1211-L1253): judul modal *Preview SQL*, *Edit Document*, & *Staged MongoDB Operations* memakai `text-zinc-100` (putih di atas header terang → **hilang total**!), serta banner error memakai `text-zinc-200`.<br>• [TableDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/TableDesigner.tsx#L630): nama kolom terpilih memakai `text-zinc-200` (tak terbaca di Light Mode). |
| **B. 13 Komponen Hardcoded Dark-Only (`bg-[#16171a]` / `bg-*-950`)** | **13 file** | • [ToastContainer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ToastContainer.tsx#L14-L21): toast `success`/`warn`/`error` hardcoded `bg-emerald-950/95`, `bg-amber-950/95`, `bg-red-950/95` meski di Light Mode.<br>• [ErDiagramDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ErDiagramDesigner.tsx#L233), [VisualQueryBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/VisualQueryBuilder.tsx#L448), & [ChartDashboardBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ChartDashboardBuilder.tsx#L590): seluruh kanvas diagram, kartu tabel, kontainer grafik, dan modal DDL hardcoded gelap.<br>• 15+ blok `<pre>` preview SQL/DDL/JSON/Error di [SafetyConfirmModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SafetyConfirmModal.tsx#L49), [TableDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/TableDesigner.tsx#L962), [SyncWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SyncWizard.tsx#L706), [AutomationWorkbench.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/AutomationWorkbench.tsx#L630), [DumpBackupWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DumpBackupWizard.tsx#L758), & [ImportExportWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ImportExportWizard.tsx#L800) hardcoded hitam pekat. |
| **C. Teks Pastel Dark-Mode (`text-*-300/400`) di Light Mode** | **31 dari 34 file (~380+ titik)** | • Badge `PK` & sel staged edit `text-amber-300/400`, daftar warning di [SafetyConfirmModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SafetyConfirmModal.tsx#L39), badge environment di [ObjectsBrowser.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectsBrowser.tsx#L871-L878), serta teks ikon di [EngineIcon.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/EngineIcon.tsx) terlalu pucat di atas background putih Light Mode (gagal kontras WCAG AA). |
| **D. Dialog Browser Native `window.confirm()`** | **3 titik** | • [DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx#L652) & [MongoViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoViewer.tsx#L261) (plus L296) masih memakai `window.confirm(...)` bawaan GTK/OS saat switch DB/koneksi dengan perubahan belum disimpan. |
| **E. Anomali UX Spesifik Komponen Inti** | **7 komponen** | • [ObjectsBrowser.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectsBrowser.tsx#L837-L838): kartu koneksi memasang `onClick` + `onDoubleClick` ke `connectTo(c.id)` (double-click memicu 2x connect & tidak bisa single-click pilih kartu), serta empty state tanpa CTA.<br>• [RightInspector.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/RightInspector.tsx#L234): judul empty state masih menyebut `"Navicat Information Pane"` (bukan `"Object Inspector"`).<br>• [monacoTheme.ts](file:///home/angg/Projects/Desktop/DBa/src/lib/monacoTheme.ts#L4-L14): memakai theme bawaan `"vs-dark"` (`#1e1e1e`) & `"light"` yang belang dengan `--surface-canvas` (`#16171a`).<br>• [QueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/QueryEditor.tsx#L1219-L1236): tombol `Run` (`emerald-600`) vs `Run Selected` (`teal-600`) bentrok warna + over-highlighting header kolom ([L1633–L1638](file:///home/angg/Projects/Desktop/DBa/src/components/QueryEditor.tsx#L1633-L1638)).<br>• [CommandPalette.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/CommandPalette.tsx#L253-L306): tanpa `backdrop-blur`, radius `rounded-md`, active row blok solid berat.<br>• [ContextMenu.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ContextMenu.tsx): belum mendukung navigasi keyboard `ArrowUp/ArrowDown/Enter`.<br>• [NavicatToolbar.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/NavicatToolbar.tsx#L322-L520): 10+ warna ikon pelangi di ribbon & kontrol zoom `A- 17 A+` memakan ruang title bar permanen. |

---

## 2. Riset UI/UX Modern & 6 Prinsip Desain Target

Berdasarkan benchmark aplikasi developer modern kelas terbaik (**Linear**, **Supabase Studio**, **Vercel Geist**, **TablePlus**, dan **JetBrains DataGrip New UI**), standar industri untuk *web-powered desktop developer tools* saat ini bertumpu pada **6 hukum desain**:

1. **Layered Neutral Monochrome + Single Intentional Brand Accent**
   - Seluruh permukaan (canvas, sidebar, panel, card, input) dibangun dari gradasi netral berlapis lembut (Light Mode: clean off-white & cool slate `#ffffff` / `#f8f9fb` / `#f1f3f6`; Dark Mode: low-glare graphite `#16171a` / `#1c1d21` / `#23252a` — menghindari `#000000` murni agar tidak menyebabkan *OLED smearing* dan kontras menyilaukan).
   - Gunakan **hanya 1 warna aksen brand** (`Indigo / Electric Blue` via CSS token `--accent`) untuk penanda aktif, fokus, dan CTA utama. Warna **Hijau, Kuning/Amber, dan Merah** dicadangkan **eksklusif untuk status semantik** (*Success, Warning, Error/Production*).
2. **Hairline `1px` Borders & Subtle Surface Shifts (No Loud Boxes)**
   - Alih-alih blok warna solid besar atau shadow tebal, pemisahan antar area memakai garis batas tipis `1px` (`--border-subtle` / `--border-default`) dan pergeseran elevasi permukaan yang halus. Bayangan (`--shadow-popover`, `--shadow-modal`) hanya dipakai pada layer mengambang (*dropdown menu, combobox popover, dialog, tooltip, command palette*).
3. **Adaptive Theme-Aware Surfaces (Termasuk Console Log & Code Preview)**
   - Tidak ada komponen yang "dipaksa hitam" di tengah Light Mode. Komponen seperti `ConsoleLogViewer`, preview SQL/JSON, dan card diagnostik mengikuti tema aktif secara penuh (permukaan kode terang bersih `#f6f8fa` dengan token log berkontras tinggi di Light Mode, dan `#121316` di Dark Mode — opsional dilengkapi toggle *Dark Console* bila user menginginkan mode terminal gelap).
4. **Full-Viewport Responsive Workspace Patterns (Zero Dead-Space)**
   - Halaman workbench/wizard bukan dokumen blog yang dibatasi `max-w-4xl` rata kiri. Halaman operasional seperti `Execute SQL File`, `Backup`, `Import/Export`, `Data Transfer`, `Schema Sync`, dan `Automation` harus mengisi viewport secara penuh melalui struktur **Workspace Header + Responsive Split/Stacked Pane + Flex-1 Output Stage** (`flex-1 min-h-0`) sehingga log, tabel mapping, maupun diff tree memanfaatkan ruang layar secara proporsional.
5. **Adopsi Resmi `shadcn/ui` (New York Style, Tailwind CSS v4 + Radix UI + `cva`)**
   - Seluruh kontrol UI native (`<select>`, `<input type="checkbox">`, `<input type="number">` dengan spinner OS, dialog `window.confirm()`, dropdown manual, tooltip `title="..."`) diganti total menggunakan komponen resmi **`shadcn/ui`** (`components.json` style `new-york`, path alias `@/*`, helper `cn()` di `src/lib/utils.ts`, dan `class-variance-authority`) di atas primitive **Radix UI** + `cmdk`. Hasilnya: 100% menyatu dengan Tailwind CSS v4, mendukung navigasi keyboard penuh (`ArrowUp/Down`, `Enter`, `Escape`, *type-ahead*), *auto-flip* terhadap tepi viewport, dan identik di Linux, macOS, maupun Windows.
6. **Precision Typography, `tabular-nums` & Desktop Ergonomics**
   - Skala tipografi terukur yang mengikuti `--dv-root-font-size`, `font-variant-numeric: tabular-nums` pada semua angka metrik/persentase/timer/baris tabel, `select-none` pada chrome UI (sidebar, toolbar, tab, header), transisi mikro cepat (`120–150ms`), serta *empty states* yang informatif dengan aksi CTA jelas.

---

## 3. Arsitektur Design System & `shadcn/ui` (`src/index.css` + `src/components/ui/`)

```mermaid
flowchart TD
    subgraph TOKENS["Layer 1: shadcn/ui Variables + DBa Tokens (src/index.css)"]
        LIGHT["Light Mode Palette + @theme inline (--background, --primary, --border...)"]
        DARK["Dark Mode Palette (Low-Glare Graphite + Crisp WCAG AA Contrast)"]
        SCALE["Geometry, Elevation, Focus Ring & Control Density Scale"]
    end

    subgraph UTILS["Layer 2: Config & Utility Layer"]
        CFG["components.json (new-york) + @/* Alias (tsconfig.json & vite.config.ts)"]
        CN["src/lib/utils.ts: cn() = twMerge(clsx(...)) + cva variants"]
    end

    subgraph PRIMS["Layer 3: shadcn/ui & Domain Components (src/components/ui/)"]
        FORM["button, input, textarea, label, select, command + combobox, checkbox, switch"]
        NAV["tabs, badge, progress, separator, tooltip, skeleton, sonner/toast"]
        CONT["card, dialog, alert-dialog, popover, dropdown-menu, context-menu"]
        DOM["DBa Extensions: console-log-viewer, code-preview, empty-state"]
    end

    subgraph DOMAINS["Layer 4: Redesigned Application Domains (0 Native OS Controls)"]
        PILOT["Pilot: DumpBackupWizard, SqlFileRunnerPanel, ImportExportWizard, Create DB Modal"]
        SHELL["Shell & Modals: App, NavicatToolbar, Explorer, ObjectsBrowser, Inspector, Modals"]
        GRIDS["Grids & Designers: DataViewer, QueryEditor, MongoViewer, Table/Script Designers"]
        WIZARDS["Wizards & Visual Tools: DataTransfer, Sync, Automation, DataGen, VQB, ERD, Charts"]
    end

    TOKENS --> UTILS --> PRIMS --> DOMAINS
```

### 3.1 Spesifikasi Semantic Design Tokens & `shadcn/ui` Variables (`src/index.css`)

#### Integrasi Tailwind CSS v4 `@theme inline` + Standard `shadcn/ui` CSS Variables
Agar seluruh komponen `shadcn/ui` bekerja natural tanpa override rumit, [src/index.css](file:///home/angg/Projects/Desktop/DBa/src/index.css) mendefinisikan blok `@theme inline` yang memetakan variabel standar `shadcn/ui` ke palet netral + aksen tunggal DBa:
- **Standard shadcn Tokens:** `--background` (`--surface-canvas`), `--foreground` (`--text-primary`), `--card` (`--surface-card`), `--card-foreground`, `--popover` (`--surface-card`), `--popover-foreground`, `--primary` (`--accent`), `--primary-foreground` (`--text-on-accent`), `--secondary` (`--surface-elevated`), `--secondary-foreground`, `--muted` (`--surface-panel`), `--muted-foreground` (`--text-muted`), `--accent` (`--surface-hover`), `--accent-foreground`, `--destructive` (`--status-danger`), `--destructive-foreground`, `--border` (`--border-default`), `--input` (`--border-strong`), `--ring` (`--border-focus`), dan `--radius` (`0.5rem`).
- **Normalisasi Input Angka (`type="number"`):** 12 input numerik di wizard/modal (`ConnectionModal`, `DataGenWizard`, `DumpBackupWizard`, `ImportExportWizard`, `DataTransferWizard`, `MongoQueryEditor`) diberi styling Tailwind penuh (`appearance-none` untuk menghilangkan panah spinner WebKitGTK yang tidak menyatu dengan tema, plus `tabular-nums`).

| Kategori Token | Nama Variable | Light Mode Value | Dark Mode Value | Kegunaan Utama |
| :--- | :--- | :--- | :--- | :--- |
| **Surface** | `--surface-canvas` | `#ffffff` | `#16171a` | Latar utama editor, tabel data, workspace canvas |
| | `--surface-sidebar` | `#f7f8fa` | `#1a1b1f` | Sidebar kiri (`ObjectExplorer`), inspector kanan |
| | `--surface-panel` | `#f3f4f7` | `#1e2025` | Top chrome, ribbon, toolbar, panel drawer |
| | `--surface-card` | `#ffffff` | `#1e2025` | Kartu konfigurasi, modal body, section panel |
| | `--surface-elevated` | `#eceef3` | `#25272d` | Segmented track, popover header, table header, badge netral |
| | `--surface-hover` | `#e6e9f0` | `#2c2f37` | Hover item menu, row list, ghost button |
| | `--surface-active` | `#dde2ec` | `#323640` | Pressed / selected neutral state |
| | `--surface-input` | `#ffffff` | `#141518` | Latar `<Input>`, `<Select>`, `<Combobox>`, `<Textarea>` |
| | `--surface-code` | `#f6f8fa` | `#121316` | Latar `ConsoleLogViewer`, SQL preview, JSON snippet |
| **Border** | `--border-subtle` | `#e4e7ec` | `#282a30` | Divider tipis antar pane, baris tabel, hairline section |
| | `--border-default` | `#d4d8e1` | `#32353d` | Border kartu, segmented control, toolbar badge |
| | `--border-strong` | `#bcc2cf` | `#40444f` | Border kontrol form (`Input`, `Select`, `Button outline`) |
| | `--border-focus` | `#4f46e5` | `#6366f1` | Focus border kontrol aktif |
| **Text** | `--text-primary` | `#111827` | `#f3f4f6` | Judul, label utama, nilai sel data (rasio > 12:1) |
| | `--text-secondary` | `#4b5563` | `#a1a7b3` | Deskripsi, subheader, metadata (rasio > 6:1) |
| | `--text-muted` | `#6b7280` | `#7b8290` | Placeholder, timestamp, hint non-kritis (rasio ≥ 4.5:1) |
| | `--text-disabled` | `#9ca3af` | `#525763` | Kontrol disabled (dipakai hanya saat `disabled`) |
| | `--text-on-accent` | `#ffffff` | `#ffffff` | Teks di atas tombol/badge `--accent` |
| **Brand Accent** | `--accent` | `#4f46e5` | `#6366f1` | CTA utama, tab/segmented highlight, active ring |
| | `--accent-hover` | `#4338ca` | `#818cf8` | Hover state tombol primary |
| | `--accent-subtle` | `rgba(79,70,229,0.10)` | `rgba(99,102,241,0.16)` | Active pill, 2D cell selection fill, active tree item |
| | `--accent-border` | `rgba(79,70,229,0.32)` | `rgba(99,102,241,0.42)` | Border active item / selection box |
| | `--accent-text` | `#4338ca` | `#a5b4fc` | Teks aksen kontras tinggi di atas `--accent-subtle` |
| **Status: Success** | `--status-success` | `#059669` | `#10b981` | Bar selesai, ikon sukses, status connected |
| | `--status-success-subtle` | `rgba(5,150,105,0.10)` | `rgba(16,185,129,0.14)` | Latar badge / banner sukses |
| | `--status-success-text` | `#047857` | `#34d399` | Teks status sukses (WCAG AA) |
| **Status: Warning** | `--status-warning` | `#d97706` | `#f59e0b` | Staged `NULL`/dirty, warning icon |
| | `--status-warning-subtle` | `rgba(217,119,6,0.10)` | `rgba(245,158,11,0.14)` | Latar badge warning / completed with warnings |
| | `--status-warning-text` | `#b45309` | `#fbbf24` | Teks status warning (WCAG AA) |
| **Status: Danger** | `--status-danger` | `#dc2626` | `#ef4444` | Tombol Cancel/Delete, Production tag, error bar |
| | `--status-danger-subtle` | `rgba(220,38,38,0.09)` | `rgba(239,68,68,0.14)` | Latar error alert, error filter pill |
| | `--status-danger-text` | `#b91c1c` | `#f87171` | Teks error / log error (WCAG AA) |
| **Status: Info** | `--status-info` | `#2563eb` | `#3b82f6` | Progress bar running, info dot |
| | `--status-info-subtle` | `rgba(37,99,235,0.09)` | `rgba(59,130,246,0.14)` | Latar running pill / info notice |
| | `--status-info-text` | `#1d4ed8` | `#60a5fa` | Teks info / running badge (WCAG AA) |
| **Geometry & Ring** | `--radius-xs` .. `--radius-xl` | `4px, 6px, 8px, 10px, 12px` | sama | Konsistensi sudut antar kontrol, card, dan dialog |
| | `--shadow-popover` | `0 8px 24px -4px rgba(15,23,42,0.12)` | `0 10px 28px -4px rgba(0,0,0,0.48)` | Popover `Select`, `Combobox`, `ContextMenu`, `Tooltip` |
| | `--shadow-modal` | `0 20px 48px -12px rgba(15,23,42,0.20)` | `0 24px 56px -12px rgba(0,0,0,0.62)` | `Dialog`, `CommandPalette` |
| | `--ring-focus` | `0 0 0 2px rgba(79,70,229,0.22)` | `0 0 0 2px rgba(99,102,241,0.30)` | Focus visible ring keyboard |

#### Skala Kepadatan Kontrol (*Control Density Scale*)
- **`xs` (`h-6` / `24px`):** Kontrol inline di dalam grid sel, badge aksi mikro, tombol header drawer.
- **`sm` (`h-7` / `28px`):** Toolbar padat (`DataViewer`, `QueryEditor`, `ObjectsBrowser`, header sub-workspace).
- **`md` (`h-8` / `32px` — *Default*):** Seluruh kontrol form di modal, wizard konfigurasi (`Character Set`, `Error Policy`, `Input` path, tombol sekunder).
- **`lg` (`h-9` / `36px`):** Primary Hero CTA di halaman wizard (`Execute SQL File`, `Start Dump`, `Run Transfer`).

---

### 3.2 Katalog Komponen `shadcn/ui` & Ekstensi Domain (`src/components/ui/`)

Seluruh komponen di bawah mengikuti konvensi resmi **`shadcn/ui` (New York style)** di `src/components/ui/`, dikustomisasi untuk kepadatan desktop DBa (`xs/sm/md/lg`), menggunakan `cn()` dari `@/lib/utils`, `cva`, dan token di atas:

| File Komponen (`@/components/ui/*`) | Base Engine | Variasi & Fitur Kunci | Menggantikan |
| :--- | :--- | :--- | :--- |
| `button.tsx` | `@radix-ui/react-slot` + `cva` | Variants: `default` (primary `--primary`), `secondary`, `outline`, `ghost`, `destructive`, `destructive-outline`; Sizes: `xs` (`24px`), `sm` (`28px`), `md` (`32px`), `lg` (`36px`), `icon`; prop `loading` dengan spinner terintegrasi. | Semua tombol warna ad-hoc (`bg-emerald-600`, `bg-indigo-600`, `bg-red-600`) |
| `select.tsx` | `@radix-ui/react-select` | Custom chevron halus, height `xs/sm/md`, trigger menyatu dengan `--surface-input`, Portal popover dengan `--shadow-popover`, checkmark item aktif, collision auto-flip, keyboard navigation penuh. | `<select>` native untuk daftar pendek (< 10 opsi, mis. `Error Policy`, `Encoding`, `SSL Mode`, `100 / page`) |
| `command.tsx` & `combobox.tsx` | `cmdk` + `@radix-ui/react-popover` | Trigger identik visual dengan `Select`, pencarian real-time berbasis `cmdk`, keyboard `ArrowUp/Down/Enter/Esc`, highlight item aktif, serta slot deskripsi/badge opsional (mis. `utf8mb4` + `Full Unicode`). | `<select>` native untuk daftar panjang/dinamis (Connections, Databases, Tables, `Character Set`, `Collation`, SQL Data Types) & list `CommandPalette` |
| `input.tsx`, `textarea.tsx`, `label.tsx` | Tailwind + `@radix-ui/react-label` | Sizes `xs/sm/md`, props `mono`, `leftIcon`, `rightAddon`, `invalid`, normalisasi `type="number"` tanpa spinner OS, focus border + `--ring-focus` konsisten. | Input border/tinggi campur aduk (`h-6`/`h-7`/`h-8`) & native label |
| `checkbox.tsx` & `switch.tsx` | `@radix-ui/react-checkbox` / `react-switch` | Kotak checkbox `16px` crisp dengan border `--border-strong`, fill `--primary` saat checked + ikon check SVG halus; `Switch` pill modern untuk toggle boolean (mis. *Wrap in single transaction*). | Seluruh **48 `<input type="checkbox">` native** |
| `tabs.tsx` (termasuk `SegmentedControl`) | `@radix-ui/react-tabs` | Track `--surface-elevated` dengan active pill `--surface-card` + subtle border & shadow; opsi icon + counter badge. | Tab/mode switcher warna tabrakan di `DumpBackupWizard`, `ImportExportWizard`, `SyncWizard`, `SqlFileRunnerPanel`, `ConnectionModal` |
| `dialog.tsx` & `alert-dialog.tsx` | `@radix-ui/react-dialog` / `react-alert-dialog` | Overlay `bg-black/50 backdrop-blur-[2px]`, container `rounded-xl` dengan `--card` & `--shadow-modal`, slot `Header`/`Body`/`Footer`, focus trap & `Escape` otomatis. `AlertDialog` menggantikan `window.confirm()`. | Wrapper modal manual inkonsisten (`rounded-md` vs `rounded-xl`) & **3 `window.confirm()`** |
| `popover.tsx`, `dropdown-menu.tsx`, `context-menu.tsx` | `@radix-ui/react-popover` / `dropdown-menu` / `context-menu` | Portal mengambang terpadu dengan auto-flip collision, animasi `tw-animate-css`, dan navigasi keyboard `ArrowUp/Down/Enter` penuh. | Dropdown & context menu manual |
| `badge.tsx` & `card.tsx` (+ `StatusPill`) | `cva` + Tailwind | `Badge` variants: `neutral`, `accent`, `success`, `warning`, `destructive`, `info`; `Card` hairline (`border-[var(--border-default)] bg-[var(--surface-card)] rounded-lg`). | Tag/badge kontras rendah & kartu `dark:bg-[#25262a]` hardcoded |
| `progress.tsx` & `separator.tsx` | `@radix-ui/react-progress` / `separator` | `Progress` track `6px` (`h-1.5 rounded-full`), transisi width mulus, mode determinate & indeterminate; `Separator` hairline konsisten. | Bar progress ad-hoc & divider manual |
| `tooltip.tsx` & `skeleton.tsx` | `@radix-ui/react-tooltip` | Tooltip konsisten delay cepat (`250ms`); `Skeleton` loader saat fetch metadata. | `title="..."` browser & loading polos |
| `console-log-viewer.tsx` | Ekstensi DBa di atas `ui/` | **Theme-adaptive** (`--surface-code` terang di Light Mode, gelap di Dark Mode, plus toggle *Dark Terminal* opsional), sticky header dengan `Tabs` (`All` / `Errors`), search filter log, auto-scroll lock/resume pill, `Copy` & `Clear` kontras tinggi, `[Line N]` badge, dan expandable SQL snippet. | Log terminal hitam pekat hardcoded di `SqlFileRunnerPanel` & `DumpBackupWizard` |
| `code-preview.tsx` | Ekstensi DBa di atas `ui/` | Blok preview SQL/DDL/JSON **theme-adaptive** (`--surface-code`, border `--border-subtle`, teks `--text-primary` kontras tinggi di Light & Dark Mode) dengan tombol Copy pojok kanan atas. | 15+ `<pre className="bg-[#1e1f22] text-emerald-300">` hardcoded di modal & wizard |
| `empty-state.tsx` | Ekstensi DBa di atas `ui/` | Empty state berikon + judul + deskripsi + tombol CTA terarah. | Empty state teks polos |

> **Sinkronisasi Monaco Editor ([src/lib/monacoTheme.ts](file:///home/angg/Projects/Desktop/DBa/src/lib/monacoTheme.ts)):** Registrasikan tema kustom `dba-light` dan `dba-dark` via `monaco.editor.defineTheme` agar latar editor SQL/MQL/JSON menyatu persis dengan `--surface-canvas` (`#ffffff` / `#16171a`), gutter `#` selaras dengan `--surface-sidebar`, dan highlight seleksi memakai `--accent`.

### 3.3 Setup & Dependensi `shadcn/ui` (Tailwind CSS v4 + Vite 6 + React 19)
- **Konfigurasi Path Alias `@/*`:** Tambahkan `"baseUrl": "."` dan `"paths": { "@/*": ["./src/*"] }` di [tsconfig.json](file:///home/angg/Projects/Desktop/DBa/tsconfig.json), serta `resolve.alias: { "@": path.resolve(__dirname, "./src") }` di [vite.config.ts](file:///home/angg/Projects/Desktop/DBa/vite.config.ts).
- **File `components.json`:** `style: "new-york"`, `rsc: false`, `tsx: true`, `tailwind: { config: "", css: "src/index.css", baseColor: "zinc", cssVariables: true }`, `iconLibrary: "lucide"`, `aliases: { components: "@/components", utils: "@/lib/utils", ui: "@/components/ui" }`.
- **Dependensi yang Ditambahkan (`package.json`):**
  - Utility & Animasi Tailwind v4: `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css` (dev: `@types/node` untuk `vite.config.ts`)
  - Searchable Command / Combobox: `cmdk`
  - Radix UI Primitives (`shadcn/ui`): `@radix-ui/react-slot`, `@radix-ui/react-select`, `@radix-ui/react-checkbox`, `@radix-ui/react-switch`, `@radix-ui/react-dialog`, `@radix-ui/react-alert-dialog`, `@radix-ui/react-popover`, `@radix-ui/react-tabs`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-context-menu`, `@radix-ui/react-tooltip`, `@radix-ui/react-separator`, `@radix-ui/react-label`, `@radix-ui/react-progress`

---

## 4. Blueprint Redesign Per Area Aplikasi (Before → After)

### 4.1 Pilot 1: Redesign Halaman `DumpBackupWizard` & `SqlFileRunnerPanel` (Perbaikan Total Screenshot 2)

#### Perubahan Utama Before → After
- **Header Sub-Workspace Terpadu:** `SegmentedControl` netral-modern (`Built-in SQL Dump` | `Execute SQL File` | `Native CLI Tools`) menggantikan tombol hijau solid `bg-emerald-600`, dipasangkan dengan `Combobox` Connection + Database berikon engine di sisi kanan.
- **Full-Viewport Split Workspace (`Execute SQL File`):** Menghapus batas `max-w-4xl` rata kiri. Pada layar desktop standar/lebar (`lg+`), tata letak terbagi secara proporsional menjadi **Panel Konfigurasi Kiri (360–400px)** + **Stage Eksekusi & Live Console Kanan (`flex-1 min-w-0 flex flex-col`)** yang mengisi 100% tinggi dan lebar area kerja (dan otomatis tersusun vertikal rapi pada window sempit).
- **Single Cancel/Stop Action (Zero Duplication):** Menghilangkan tombol merah ganda. Saat idle hanya ada satu CTA `Execute SQL File` (variant `primary`); saat berjalan tombol tersebut atau tombol tunggal di header status berubah menjadi satu aksi `Cancel Execution` (`danger-outline`/`danger`).
- **Kohesi 1 Warna Aksen + Console Adaptif:** Seluruh elemen aktif (mode switcher, checkbox/switch, filter `All`, fokus input) memakai `--accent` tunggal; status bar (`Running`/`Completed`/`Failed`) memakai hairline card netral dengan `StatusPill` & `ProgressBar` ramping; `ConsoleLogViewer` menyatu mulus dengan Light Mode maupun Dark Mode.

#### Wireframe Layout Target (`Execute SQL File`)
```text
+---------------------------------------------------------------------------------------------------+
| [ Built-in SQL Dump | (Execute SQL File) | Native CLI Tools ]      [db Local Mysql v] [db_rec v]|
+------------------------------------+--------------------------------------------------------------+
| CONFIGURATION                      | EXECUTION TELEMETRY                                          |
|                                    | (•) Running  Executing statement 7,446 (Line 7521)  [Cancel] |
| SQL Script File                    | [=====>---------------------------------------------]  7.8%  |
| [/run/media/.../prod.sql] [Browse] | 79.36 MB / 1.01 GB • 7,446 stmts • 0 errors • 01:08 • ~13:22 |
| 1.01 GB • UTF-8 SQL                +--------------------------------------------------------------+
|                                    | >_ Live Console Log    [ All (43) | Errors (0) ] [Search] [🌙] |
| Error Policy                       |                        [Copy] [Clear]                        |
| [ Stop on first error          v ] +--------------------------------------------------------------+
|                                    | 21:24:06  L6325  INFO   Progress: 6250 statements (7.2%...)   |
| [●] Wrap in single transaction     | 21:24:09  L6561  INFO   Progress: 6486 statements (7.3%...)   |
|     Rollback all on error/cancel   | 21:24:12  L6816  INFO   Progress: 6741 statements (7.5%...)   |
|                                    | 21:24:15  L7062  INFO   Progress: 6987 statements (7.6%...)   |
| +--------------------------------+ | 21:24:18  L7312  INFO   Progress: 7237 statements (7.8%...)   |
| |     ▶ Execute SQL File         | |                                                              |
| +--------------------------------+ | (flex-1 full height mengisi viewport sampai bawah)            |
+------------------------------------+--------------------------------------------------------------+
```

---

### 4.2 Pilot 2: Redesign Modal & Form Controls (Perbaikan Total Screenshot 1 — `New Database` & Semua Modal)
- **Dialog *New Database* ([ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx#L2680-L2800)):**
  - Dibungkus komponen `Dialog` (`rounded-xl`, `--shadow-modal`, padding teratur).
  - Dropdown `Character Set` dan `Encoding` diganti `Combobox` / `Select` kustom setinggi `md (32px)` yang menampilkan opsi + deskripsi singkat (mis. `utf8mb4` — *4-byte UTF-8 Unicode (Recommended)*) dengan chevron halus, focus ring seragam, dan popup tema Light/Dark terintegrasi.
  - Field `Collation` ditingkatkan menjadi `Combobox` searchable berisi daftar collation sesuai charset yang dipilih (tetap mengizinkan custom input).
- **Standarisasi Seluruh Modal:** `ConnectionModal.tsx`, `CommandPalette.tsx`, `SafetyConfirmModal.tsx`, `ExecuteRoutineModal.tsx`, `SaveQueryModal.tsx`, `InputPromptModal.tsx`, `ShortcutsModal.tsx`, dan modal *Unsaved Changes* di `App.tsx` dimigrasikan ke primitive `Dialog`, `Button`, `Input`, `Select`, `Combobox`, `Checkbox`, dan `SegmentedControl`.

---

### 4.3 Redesign Top Chrome, Tab Bar & 3-Pane Shell
- **[NavicatToolbar.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/NavicatToolbar.tsx):**
  - Menjaga seluruh struktur menu & aturan gating v3 (`hasActiveDbContext`), namun memodernisasi gaya visual: Classic Menu Bar lebih bersih, Ribbon button memakai padding/hover pill lembut (`--surface-hover`), active state menggunakan `--accent-subtle` + `--accent-text` tanpa ring kasar, pemisah vertikal hairline, dan tombol Quick Jump (`Ctrl+K`) bergaya *Linear/Raycast command bar* (`⌘K / Ctrl+K` keycap badge).
- **[App.tsx](file:///home/angg/Projects/Desktop/DBa/src/App.tsx) Tab Bar & Split Pane:**
  - Tab bar bersih tanpa border kasar; tab aktif ditandai permukaan `--surface-canvas` + hairline accent indicator `2px`; badge koneksi Production tetap jelas dengan token `--status-danger-subtle`; `<select>` di Split Pane diganti primitive `Select`.
- **[ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx), [ObjectsBrowser.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectsBrowser.tsx), [RightInspector.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/RightInspector.tsx), [BottomDrawer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/BottomDrawer.tsx), [ToastContainer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ToastContainer.tsx):**
  - Menghilangkan hardcoded `bg-[#...]` / `text-zinc-400` kontras rendah; memperjelas indent guides, hover pill `rounded-md`, serta *EmptyState* terarah saat belum ada koneksi atau folder kosong.

---

### 4.4 Redesign Data Grids, Query Studio & Schema Designers

- **Perbaikan Total `DataViewer.tsx` & `MongoViewer.tsx` (Menuntaskan Screenshot 3):**
  1. **Bersihkan Kolom Gutter `#` (Tanpa Ikon `🗑`):** Gutter `#` hanya menampilkan nomor baris rata-kanan/tengah dengan lebar ramping (`w-11`), bersih saat di-drag untuk blok baris penuh, dan hanya memunculkan indikator titik/garis tipis semantik bila baris memiliki *staged edit* (`amber`) atau *staged delete* (`red` + teks coret). Aksi hapus baris dilakukan via tombol Delete di bottom record bar, klik kanan row, atau tombol `Delete`.
  2. **Eliminasi Duplikasi Toolbar (Single Source of Truth):**
     - **Top Bar (`h-9`, Fokus pada View, Filter & Konteks):** Kiri = `Filter` (`Button` + badge jumlah filter aktif), `SegmentedControl` Grid/Form netral-modern (bukan kotak solid ungu), toggle `Staged / Instant Mode`, `Export`; Kanan = *Staged Changes Pill* (muncul hanya saat `totalStagedCount > 0`: `N staged`, `Preview SQL`, `Discard`, `Apply Ctrl+S`) + **Read-Only Context Badge** ringkas (`● Local Mysql · ai_exploratory_testing`) menggantikan 2 dropdown `<select>` mutable yang terpotong (sama juga pada `MongoViewer.tsx`).
     - **Bottom Record & Pagination Bar (`h-9`, ala TablePlus / Navicat Modern):** Kiri = satu grup kontrol record terpadu (`+` Add Row, `−` Delete Selected Row, `✓` Apply, `✕` Discard, `↻` Refresh) + metrik `tabular-nums` (`1 rows / 1 • 13ms`) + `SelectionStatsPill`; Kanan = primitive `Select` (`100 / page`) + pagination `« ‹ Page [1] / 1 › »`.
  3. **Visual Craft Grid & Seleksi 2D:**
     - Garis batas kolom & baris menggunakan `border-[var(--border-subtle)]` yang tegas namun lembut di Light & Dark Mode.
     - Memisahkan indikator *active cell*, *selected range*, dan *column header*: sel aktif memakai crisp `1.5px` ring `--accent` + fill halus tanpa menumpuk opacity dengan row highlight; header kolom hanya menampilkan *hairline indicator* `2px` di tepi bawah header alih-alih mewarnai seluruh kotak header menjadi ungu pekat (kecuali seluruh kolom memang diblok via klik header).
  4. **Sidebar Filter Polish ([ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx#L1323)):** Mengubah placeholder menjadi `Filter objects...` dengan keycap `Ctrl+Shift+E` opsional yang auto-hide saat panel sempit agar tidak terpotong.

```text
+---------------------------------------------------------------------------------------------------+
| [Filter]   [ Grid | Form ]   [⚡ Staged Mode]   [Export]          ● Local Mysql · ai_exploratory  |
+----+--------------------+-------------------------------+------------------+----------------------+
|  # | PK id  int       ⇅ | public_id  varchar          ⇅ | name  varchar  ⇅ | base_url  varchar  ⇅ |
+----+--------------------+-------------------------------+------------------+----------------------+
|  1 | [                1]| c7580578-c0e6-4151-a24d-85... | QuBisa Enterp... | https://enterpris... |
|  2 |                 2  | 8a91b220-19af-4d02-98c1-12... | Portal Akademik  | (NULL)               |
+----+--------------------+-------------------------------+------------------+----------------------+
| [+] [🗑] [✓] [✕] [↻]  2 rows / 2 • 13ms  [Selected: 1]      [ 100 / page v ]  « ‹ Page [1] / 1 › »|
| </> SELECT * FROM `ai_exploratory_testing`.`projects` LIMIT 100 OFFSET 0         [Copy] [Query]   |
+---------------------------------------------------------------------------------------------------+
```

- **[QueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/QueryEditor.tsx) & [MongoQueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoQueryEditor.tsx):**
  - Seluruh connection/DB switcher (yang memang dibutuhkan di query tab), format selector, dan limit control bermigrasi ke `Select`/`Combobox`/`Input`/`Button` ukuran `sm (28px)` yang sejajar rapi dalam toolbar `36px`.
  - Mempertahankan penuh fungsionalitas **2D Spreadsheet Selection** (`useTableRangeSelection`) dengan token `--accent-subtle` / `--accent-border` di Result Grid.
- **[TableDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/TableDesigner.tsx), [ObjectScriptDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectScriptDesigner.tsx), [MongoCollectionDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoCollectionDesigner.tsx):**
  - Mengganti 12 `<select>` & seluruh checkbox native (Nullable, Primary Key, Auto Increment, Unsigned, Character Set, Data Type) dengan `Combobox` (searchable untuk tipe data SQL!) dan `Checkbox` primitive.

---

### 4.5 Redesign Remaining Wizards & Visual Tools
- **[ImportExportWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ImportExportWizard.tsx), [DataTransferWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataTransferWizard.tsx), [SyncWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SyncWizard.tsx), [AutomationWorkbench.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/AutomationWorkbench.tsx), [DataGenWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataGenWizard.tsx), [VisualQueryBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/VisualQueryBuilder.tsx), [ErDiagramDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ErDiagramDesigner.tsx), [ChartDashboardBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ChartDashboardBuilder.tsx):**
  - Menghapus jebakan `max-w-*` rata kiri; memakai layout full-viewport (2-pane comparison untuk `DataTransferWizard` & `SyncWizard`, full-bleed workspace untuk `ImportExportWizard`, `AutomationWorkbench`, `DataGenWizard`).
  - Mengganti 100% sisa `<select>` dan `<input type="checkbox">` native serta warna aksen bentrok ke primitive `src/components/ui/`.

---

## 5. Non-Goals & Batasan Scope

- **Tidak mengubah logika backend Rust** (`crates/dba-core`, `crates/dba-cli`, `src-tauri`) maupun payload IPC Tauri yang sudah stabil.
- **Tidak mengurangi atau merusak fitur v1–v3:** tab keep-alive tanpa auto-refresh, 2D spreadsheet grid selection (`Shift+Arrow`, mouse drag, `Ctrl+C`, `Delete` -> `NULL`), streaming SQL file parser + progress/log event, gating menu sebelum koneksi/DB dipilih, maupun dukungan MongoDB URI/SRV.
- **Tidak mengubah arsitektur 3-pane workbench** (Left Explorer, Center Tab Workspace, Right Inspector, Bottom Drawer) yang menjadi inti alur kerja harian.

---

## 6. Strategi Verifikasi & Kriteria Kualitas

### 6.1 Audit Otomatis Codebase (Grep Quality Gates)
Setiap phase (dan di akhir Phase 5) diverifikasi dengan pengecekan statis berikut:
1. **Zero Native `<select>`:** `grep -rn "<select" src/components/` menghasilkan **0 temuan** (turun dari 95).
2. **Zero Native Checkbox Ad-Hoc:** `grep -rn 'type="checkbox"' src/components/` menghasilkan **0 temuan** di luar `src/components/ui/checkbox.tsx` (turun dari 48).
3. **Zero Browser Native Dialogs:** `grep -rn -E "\b(window\.)?(alert|confirm|prompt)\(" src/components/` menghasilkan **0 temuan** (turun dari 3).
4. **Zero Dark-Only Unpaired Backgrounds:** `grep -rn -E "(^| )bg-(zinc-900|zinc-950|\[#1[0-9a-fA-F]{5}\]|\[#2[0-9a-fA-F]{5}\])" src/components/` menghasilkan **0 temuan** (kecuali mode opsional *Dark Terminal* yang dikontrol state di `console-log-viewer.tsx`).
5. **Zero Unpaired Light Text in Light Mode:** `grep -rn -E '(^| )text-(zinc|slate|neutral)-(100|200|300)\b' src/components/` menghasilkan **0 temuan**.
6. **Zero Unpaired Pastel Light-Mode Text:** Pemakaian `text-*-300/400` tanpa prefix `dark:` dimigrasikan ke token `--status-*-text` / `--accent-text` agar seluruh teks memenuhi WCAG AA di Light & Dark Mode.
7. **Clean Build:** `pnpm build` (`tsc && vite build`) selesai dengan **0 error**.

### 6.2 Checklist Uji Visual & Interaksi (Light Mode & Dark Mode pada `1280×720` & `1920×1080`)
- [ ] **Verifikasi Screenshot 1 (`New Database` & Dropdown Form):** Dropdown `Character Set` dan `Collation` tampil dengan UI kustom yang menyatu dengan input di atasnya, mendukung pencarian ketik, navigasi `Arrow/Enter/Esc`, serta popup mengikuti tema Light/Dark tanpa panah segitiga native OS.
- [ ] **Verifikasi Screenshot 2 (`Backup -> Execute SQL File`):** Layout memanfaatkan 100% lebar & tinggi viewport (0 ruang kosong mati di kanan/bawah), hanya ada **1 warna aksen brand** konsisten + warna status semantik, **1 tombol Cancel** saat proses berjalan, dan `ConsoleLogViewer` menyatu secara visual baik di Light Mode maupun Dark Mode.
- [ ] **Verifikasi Screenshot 3 (`DataViewer` & `MongoViewer` Table Grid):** Tidak ada ikon `🗑` di dalam gutter `#`, tidak ada duplikasi tombol Add/Refresh/Delete antara toolbar atas dan bar bawah, tidak ada dropdown Connection/DB mutable terpotong di dalam tab tabel, seleksi sel + header kolom bersih tanpa *over-highlighting*, gridline jelas di Light/Dark Mode, serta `100 / page` memakai primitive `Select`.
- [ ] **Verifikasi Kontras & Aksesibilitas:** Seluruh label, tombol sekunder (`Clear`, `Errors Only`), badge status, dan placeholder terbaca jelas (WCAG AA ≥ 4.5:1) di Light Mode maupun Dark Mode (termasuk placeholder sidebar `Filter objects...` tidak terpotong).
- [ ] **Regression Check:** Menu gating saat belum konek, `Ctrl+K`, tab keep-alive, 2D cell selection di 3 grid, SQL import live progress/cancel, dan edit tabel `TableDesigner` tetap berfungsi normal.

---

## 7. Rencana Implementasi Bertahap (Phased Implementation Plan)

### Phase 1 — Design Token Foundation & `shadcn/ui` Setup ✅
*Target: Mengonfigurasi resmi `shadcn/ui` (New York, Tailwind CSS v4), path alias `@/*`, semantic tokens Light/Dark Mode, serta seluruh komponen UI dasar di `src/components/ui/`.*

- [x] **Konfigurasi `shadcn/ui`, Alias & Dependensi:**
  - [x] Konfigurasi path alias `@/*` di [tsconfig.json](file:///home/angg/Projects/Desktop/DBa/tsconfig.json) dan [vite.config.ts](file:///home/angg/Projects/Desktop/DBa/vite.config.ts) (+ `@types/node`).
  - [x] Buat `components.json` (`style: "new-york"`, Tailwind CSS v4, `cssVariables: true`, `lucide` icons) dan helper `src/lib/utils.ts` (`cn()`).
  - [x] Tambahkan `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css`, `cmdk`, dan paket `@radix-ui/react-*` ke `package.json`.
- [x] **Tailwind v4 `@theme inline` & Semantic Tokens ([src/index.css](file:///home/angg/Projects/Desktop/DBa/src/index.css)):**
  - [x] Definisikan `@theme inline` + standard shadcn CSS variables (`--background`, `--foreground`, `--primary`, `--card`, `--popover`, `--border`, `--destructive`, dll.) dan token DBa (Surface, Text WCAG AA, Status semantik, Radius, Shadow, Focus Ring, `tabular-nums`, dan normalisasi `<input type="number">`).
- [x] **Komponen `shadcn/ui` + Ekstensi DBa (`src/components/ui/` & Monaco Theme):**
  - [x] Scaffold & kustomisasi (dense desktop `xs/sm/md/lg`): `button.tsx`, `input.tsx`, `textarea.tsx`, `label.tsx`, `select.tsx`, `command.tsx`, `combobox.tsx`, `checkbox.tsx`, `switch.tsx`.
  - [x] Scaffold & kustomisasi: `tabs.tsx` (+ `SegmentedControl`), `dialog.tsx`, `alert-dialog.tsx`, `popover.tsx`, `dropdown-menu.tsx`, `context-menu.tsx`, `badge.tsx`, `card.tsx`, `progress.tsx`, `separator.tsx`, `tooltip.tsx`, `skeleton.tsx`.
  - [x] Buat ekstensi DBa di atas `shadcn/ui`: `console-log-viewer.tsx` (theme-aware + filter + search + dark console toggle), `code-preview.tsx`, `empty-state.tsx`, dan barrel export `src/components/ui/index.ts`.
  - [x] Tambahkan custom theme `dba-light` & `dba-dark` di [monacoTheme.ts](file:///home/angg/Projects/Desktop/DBa/src/lib/monacoTheme.ts).

**Acceptance Criteria Phase 1:**
- Seluruh primitives di `src/components/ui/` terkompilasi bersih (`pnpm build` lulus) dan seluruh token warna bekerja mulus di mode `.dark` maupun Light Mode.

---

### Phase 2 — Pilot Redesign: `DumpBackupWizard`, `SqlFileRunnerPanel`, `ImportExportWizard` & `New Database` Modal ✅
*Target: Menyelesaikan langsung dua kasus utama pada screenshot pengguna (Screenshot 1 & 2) sebagai benchmark kualitas visual untuk seluruh aplikasi.*

- [x] **Redesign `DumpBackupWizard.tsx` & `SqlFileRunnerPanel.tsx`:**
  - [x] Terapkan header sub-workspace penuh dengan `SegmentedControl` netral-modern + `Combobox` Connection & Database.
  - [x] Ubah `Execute SQL File` menjadi **Full-Viewport Split/Flex Layout** (tanpa `max-w-4xl` rata kiri), hapus tombol merah duplikat menjadi **1 aksi Cancel**, satukan palet ke 1 warna aksen + status semantik, dan pasang `ConsoleLogViewer` adaptif full-height.
  - [x] Perbarui juga tab `Built-in SQL Dump` dan `Native CLI Tools` agar konsisten menggunakan `SectionPanel`, `Checkbox`, `Select`, `ProgressBar`, dan `ConsoleLogViewer`.
- [x] **Redesign `ImportExportWizard.tsx` & Modal `New Database` (`ObjectExplorer.tsx`):**
  - [x] Migrasikan seluruh kontrol di `ImportExportWizard.tsx` ke `src/components/ui/` dan layout full-viewport proporsional.
  - [x] Migrasikan dialog *New Database* di `ObjectExplorer.tsx` ke `Dialog` + `Combobox` searchable untuk `Character Set` (dengan deskripsi) dan `Collation` serta `Select` `Encoding`.

**Acceptance Criteria Phase 2:**
- Halaman `Execute SQL File` dan dialog `New Database -> Character Set` terlihat seperti aplikasi developer modern yang kohesif di Light Mode maupun Dark Mode, tanpa dead-space dan tanpa `<select>` native.

---

### Phase 3 — Core Workbench Shell & All Modals
*Target: Menyatukan tampilan chrome utama (Top Bar, Ribbon, Tab Bar, Sidebar, Inspector, Bottom Drawer, Toast) dan seluruh modal/dialog.*

- [ ] **Top Chrome & Shell ([NavicatToolbar.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/NavicatToolbar.tsx), [App.tsx](file:///home/angg/Projects/Desktop/DBa/src/App.tsx), [ContextMenu.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ContextMenu.tsx)):**
  - [ ] Polish visual Classic Menu Bar, kurangi noise warna pelangi ikon ribbon, ringkaskan kontrol zoom `A- 17 A+`, modernisasi Quick Jump trigger (`Ctrl+K`), tab bar, Split Pane `Select`, Unsaved Changes `Dialog`, dan tambah navigasi keyboard `ArrowUp/Down/Enter` di `ContextMenu.tsx`.
- [ ] **3-Pane Panels ([ObjectExplorer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectExplorer.tsx), [ObjectsBrowser.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectsBrowser.tsx), [RightInspector.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/RightInspector.tsx), [BottomDrawer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/BottomDrawer.tsx), [ToastContainer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ToastContainer.tsx)):**
  - [ ] Fix Light Mode fatal: ubah `ToastContainer.tsx` menjadi theme-aware Light/Dark (hapus hardcoded `bg-*-950`), perbaiki log `info` `text-zinc-300` & hover di `BottomDrawer.tsx`, dan bersihkan `bg-[#...]` serta `text-*-300/400` di seluruh panel.
  - [ ] Rapikan `ObjectsBrowser.tsx` (pisahkan single-click select vs double-click connect pada kartu koneksi, tambah CTA di empty state), ganti teks `"Navicat Information Pane"` di `RightInspector.tsx` menjadi `"Object Inspector"`, dan rapikan placeholder `Filter objects...` di `ObjectExplorer.tsx`.
- [ ] **All Modals ([ConnectionModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ConnectionModal.tsx), [CommandPalette.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/CommandPalette.tsx), [SafetyConfirmModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SafetyConfirmModal.tsx), [ExecuteRoutineModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ExecuteRoutineModal.tsx), [SaveQueryModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SaveQueryModal.tsx), [InputPromptModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/InputPromptModal.tsx), [ShortcutsModal.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ShortcutsModal.tsx)):**
  - [ ] Migrasikan seluruh modal ke `Dialog`, `Input`, `Select`, `Combobox`, `Checkbox`, `Switch`, `SegmentedControl`, `CodePreview`, dan `Button`; modernisasi `CommandPalette.tsx` (`backdrop-blur`, `rounded-xl`, highlight `--accent-subtle` + keycap `↵`).

**Acceptance Criteria Phase 3:**
- Seluruh navigasi shell, sidebar, dan seluruh modal memiliki radius, tinggi kontrol, fokus ring, dan kontras seragam tanpa satu pun `<select>`/`checkbox` native tersisa di kelompok file ini.

---

### Phase 4 — Data Grids, Query Studio & Schema Designers
*Target: Memodernisasi ruang kerja harian utama (DataViewer, QueryEditor, MongoViewer, Designers) sambil menjaga stabilitas 2D grid selection dan inline editing.*

- [ ] **Grid & Query Editors ([DataViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataViewer.tsx), [QueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/QueryEditor.tsx), [MongoViewer.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoViewer.tsx), [MongoQueryEditor.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoQueryEditor.tsx)):**
  - [ ] Hapus tombol `<Trash2>` dari gutter `#` di `DataViewer.tsx` dan bersihkan duplikasi Add/Refresh/Delete antara top bar dan bottom record bar.
  - [ ] Ganti dropdown Connection/DB mutable di tab `DataViewer` & `MongoViewer` menjadi Read-Only Context Badge ringkas (`● Connection · Database`).
  - [ ] Fix bug Light Mode & dialog native: perbaiki judul modal & error banner `text-zinc-100/200` yang tak terbaca di Light Mode, ganti 3 `window.confirm()` dengan `AlertDialog`, dan ganti `<pre bg-[#1e1f22]>` dengan `CodePreview`.
  - [ ] Perbaiki visual seleksi sel, header kolom (hapus over-highlighting ungu penuh di `DataViewer.tsx` & `QueryEditor.tsx`), satukan tombol `Run`/`Run Selected` di `QueryEditor.tsx` ke `--accent`, gridline `1px` Light/Dark, `SegmentedControl` Grid/Form netral, dan `SelectionStatsPill` dengan token `--accent-*` & `--status-warning-*`.
  - [ ] Ganti seluruh `<select>` (termasuk `100 / page` & filter operator) dan checkbox inline boolean dengan `Select`/`Combobox`/`Checkbox` primitive.
- [ ] **Schema & Routine Designers ([TableDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/TableDesigner.tsx), [ObjectScriptDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ObjectScriptDesigner.tsx), [MongoCollectionDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/MongoCollectionDesigner.tsx)):**
  - [ ] Fix `selectedCol.name` `text-zinc-200` yang tak terbaca di Light Mode & panel SQL preview `bg-[#1e1f22]` di `TableDesigner.tsx`.
  - [ ] Ganti 12 `<select>` & checkbox properti kolom (termasuk SQL Type, Character Set, Collation, Nullable, PK, Auto Increment) dengan `Combobox`/`Select`/`Checkbox`, dan hapus `max-w-*` rata kiri yang memotong layar.

**Acceptance Criteria Phase 4:**
- Seluruh toolbar grid & designer sejajar presisi, searchable combobox bekerja di `TableDesigner`, dan regresi 2D grid selection + `ALTER TABLE` + query execution nihil.

---

### Phase 5 — Remaining Wizards, Visual Tools & Final Design QA
*Target: Menuntaskan seluruh komponen wizard/visual tersisa dan lolos seluruh audit statis & visual Light/Dark Mode.*

- [ ] **Wizards & Visual Tools ([DataTransferWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataTransferWizard.tsx), [SyncWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/SyncWizard.tsx), [AutomationWorkbench.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/AutomationWorkbench.tsx), [DataGenWizard.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/DataGenWizard.tsx), [VisualQueryBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/VisualQueryBuilder.tsx), [ErDiagramDesigner.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ErDiagramDesigner.tsx), [ChartDashboardBuilder.tsx](file:///home/angg/Projects/Desktop/DBa/src/components/ChartDashboardBuilder.tsx)):**
  - [ ] Migrasikan seluruh sisa `<select>` (39 elemen di kelompok ini) dan checkbox native ke `src/components/ui/`.
  - [ ] Buat `ErDiagramDesigner.tsx`, `VisualQueryBuilder.tsx`, dan `ChartDashboardBuilder.tsx` 100% theme-aware (Light & Dark canvas, node cards, chart surface, serta modal DDL/SQL menggunakan `Dialog` & `CodePreview`).
  - [ ] Terapkan full-viewport responsive layout (split-pane source vs target di `DataTransferWizard` & `SyncWizard`, fluid workspace di `AutomationWorkbench` & `DataGenWizard`).
- [ ] **Final Sweep & QA:**
  - [ ] Jalankan seluruh 7 Grep Quality Gates (`<select` = 0, native `type="checkbox"` = 0, `window.confirm` = 0, unpaired dark-only bg = 0, unpaired light text = 0, pastel Light-Mode text selesai dimigrasikan).
  - [ ] Jalankan `pnpm build` hingga 0 error & verifikasi visual penuh di Light Mode dan Dark Mode.

**Acceptance Criteria Phase 5:**
- **0 native `<select>`**, **0 native ad-hoc checkboxes**, **0 `window.confirm()`**, **0 teks tak terbaca di Light Mode**, dan **0 layar hardcoded dark-only** di seluruh `src/components/`.
- Seluruh halaman di Light Mode dan Dark Mode tampil kohesif, proporsional, modern, dan `pnpm build` lulus bersih.

---

## 8. Langkah Selanjutnya

Silakan review [PRD-improvement-v4.md](file:///home/angg/Projects/Desktop/DBa/doc/PRD-improvement-v4.md). Setelah disetujui, implementasi dapat langsung dimulai dari **Phase 1** (Design Tokens & Owned UI Primitives) diikuti **Phase 2** (Pilot Redesign halaman `Execute SQL File` & modal `New Database`).

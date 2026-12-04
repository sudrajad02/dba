# DBa

[![Latest Release](https://img.shields.io/github/v/release/sudrajad02/dba?label=Release&style=flat-square)](https://github.com/sudrajad02/dba/releases/latest)
[![Platforms](https://img.shields.io/badge/Platform-Linux%20%7C%20macOS%20%7C%20Windows-blue?style=flat-square)](https://github.com/sudrajad02/dba/releases/latest)
[![Built with Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-DEA584?style=flat-square&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)

**DBa** is a fast, cross-platform desktop database management client built with **Tauri v2**, **Rust**, and **React**. Designed as a modern, lightweight alternative to Navicat Premium, DBa provides a unified workbench for managing relational and NoSQL databases across **Linux, macOS, and Windows**.

---

## Supported Databases

- **PostgreSQL**
- **MySQL / MariaDB**
- **Microsoft SQL Server (MSSQL)**
- **MongoDB** (including `mongodb+srv://`, `authSource`, replica sets, and authentication checks)

---

## Key Features

### Workbench & Navigation
- **Navicat-Style 3-Pane Layout**: Object Explorer sidebar, multi-tab workspace with draggable tabs, and a toggleable Right Object Inspector + Console/History drawer.
- **Unified Context Menus**: Right-click actions across connections, databases, tables, views, routines, triggers, and saved queries — including object copy/paste and quick DDL inspection.
- **Command Palette & Shortcuts**: Jump to any database object or action with `Ctrl+K`, and view all keybindings anytime with `Ctrl+/`.
- **Modern UI**: Built with Tailwind CSS v4, Radix UI / shadcn components, custom SVG engine icons, and smooth processing states.

### Connection & Security
- **Multi-Engine Connection Manager**: URI import, show/hide password toggle, connection grouping, and environment tagging (`Development`, `Staging`, `Production`).
- **SSH Tunneling & TLS/SSL**: Private key & jump host tunneling, plus custom CA certificate support.
- **OS Native Keyring**: Integrates with Linux Secret Service / KWallet, macOS Keychain, and Windows Credential Manager (with a restricted local fallback vault).
- **Production Safety Guard & Read-Only Mode**: Warns or blocks destructive operations (`DROP`, `TRUNCATE`, `DELETE`/`UPDATE` without `WHERE`) on production connections.

### Querying, Data Grid & Designers
- **SQL Query Editor**: Powered by Monaco Editor with dialect-aware and schema-aware autocomplete, SQL formatting, local saved queries, multi-tab & split view, context-sensitive **Run / Run Selected Query**, query cancellation, and **EXPLAIN / Execution Plan** viewer.
- **MongoDB Query & Aggregation Editor**: JSON document viewer, collection designer, and inline CRUD editing.
- **Spreadsheet-Style Data Viewer**: Virtualized grid rendering, 2D cell & range selection (mouse drag and `Shift+Arrow`), keyboard navigation, server-side pagination, filtering, sorting, right-click actions (`Set NULL`, copy column names/cells), and staged inline editing.
- **Visual & Hybrid Object Designers**: Design Tables, Collections, Views, Materialized Views, Functions, Procedures, and Triggers with live dialect-safe DDL preview and parameterized routine execution.

### Migration, Sync, Bulk SQL & Backup
- **Fast Bulk SQL File Runner**: Stream and execute large `.sql` files with real-time progress telemetry, live console log viewer, cancellation, and configurable error handling policies.
- **Data Transfer (Navicat-Style)**: Copy **Tables / Collections** (structure + data or structure-only) as well as **Views, Materialized Views, Functions, Procedures, Triggers, Events, Sequences, and Enum Types** between databases, with customizable cross-engine type mapping and saved transfer profiles.
- **Structure Synchronization**: Compare source and target schemas, inspect column/index/foreign-key diffs, and apply selective DDL updates.
- **Data Synchronization**: Row-level diffing (`INSERT`, `UPDATE`, `DELETE`) with primary/custom key matching and reviewable SQL scripts.
- **Import & Export**: Supports CSV, JSON, SQL, and Excel (`.xlsx`) with error handling policies.
- **Dump & Backup**: Built-in SQL dump/restore plus auto-detection and integration with native CLI tools (`pg_dump`, `pg_restore`, `psql`, `mysqldump`, `mysql`, `mongodump`, `mongorestore`, `bcp`, `sqlpackage`).

### Visual Tools & Automation
- **ER Diagram Designer**: Reverse-engineer schemas into interactive, smooth pan-and-zoom (`Ctrl+Wheel` / `Ctrl+/-`) diagrams and forward-engineer DDL scripts.
- **Visual Query Builder**: Build `SELECT`, `JOIN`, `WHERE`, and aggregate queries visually.
- **Charts & BI Dashboard**: Turn query results into visual charts and dashboards.
- **Data Generator**: Generate realistic, deterministic mock data for testing and seeding.
- **Batch Jobs & Automation**: Chain backup, export, transfer, sync, and data generation steps into reusable jobs, runnable manually or via the headless CLI (`dba-cli`) and `systemd --user` timers on Linux.

---

## Keyboard Shortcuts

On macOS, use `Cmd` instead of `Ctrl`. Press `Ctrl+/` in the app to view the full list.

| Action | Shortcut |
| --- | --- |
| Command Palette / Quick Jump | `Ctrl+K` |
| New SQL Query Tab / Close Tab | `Ctrl+T` / `Ctrl+W` |
| Toggle Sidebar / Inspector / Console | `Ctrl+B` / `Ctrl+I` / `Ctrl+J` |
| Run Query / Selected Text | `Ctrl+Enter` or `Ctrl+R` |
| Run Statement at Cursor | `Ctrl+Shift+Enter` |
| Format SQL / JSON | `Ctrl+Shift+F` |
| Save Query / Apply Staged Grid Changes | `Ctrl+S` |
| Set Active Grid Cell to `NULL` | `Ctrl+Shift+N` |
| Refresh Active View | `F5` |

---

## Download

[![Download Latest](https://img.shields.io/github/v/release/sudrajad02/dba?label=Download%20Latest&style=for-the-badge)](https://github.com/sudrajad02/dba/releases/latest)

Pre-built binaries and installers for **Linux**, **macOS**, and **Windows** are available on the [**GitHub Releases**](https://github.com/sudrajad02/dba/releases/latest) page:

| Platform | Architecture | Formats | Download |
| --- | --- | --- | --- |
| **Linux** | `x86_64` | `.AppImage`, `.deb`, `.rpm` | [Download for Linux](https://github.com/sudrajad02/dba/releases/latest) |
| **macOS** | Apple Silicon (`aarch64`) & Intel (`x86_64`) | `.dmg` | [Download for macOS](https://github.com/sudrajad02/dba/releases/latest) |
| **Windows** | `x86_64` | `.msi`, `.exe` (NSIS) | [Download for Windows](https://github.com/sudrajad02/dba/releases/latest) |

Download the installer for your operating system from the [latest release](https://github.com/sudrajad02/dba/releases/latest) (or browse [all releases](https://github.com/sudrajad02/dba/releases)), install, and launch **DBa** — no additional runtime or setup required.

---

## Cross-Platform Support

DBa runs natively on **Linux**, **macOS**, and **Windows**:
- Uses each OS's native webview (WebKitGTK, WKWebView, WebView2) and native credential store.
- Automatically resolves database CLI tools (including `.exe` / `.cmd` / `.bat` on Windows).
- Stores local workspace data in the standard OS application data directory (`~/.local/share`, `~/Library/Application Support`, `%LOCALAPPDATA%`).

---

## Development & Building from Source

### Prerequisites
- **Rust** (stable toolchain)
- **Node.js** `24+` and **pnpm** `10+`
- **Linux system libraries** (Ubuntu/Debian):
  ```bash
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev \
    patchelf libssl-dev pkg-config
  ```

### Project Structure
```text
.
├── src/                # React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui frontend
├── src-tauri/          # Tauri v2 desktop shell & IPC commands
├── crates/
│   ├── dba-core/       # Database drivers, transfer/sync/dump engines, storage & keyring
│   └── dba-cli/        # Headless CLI runner for queries and scheduled batch jobs
└── scripts/            # Release helper scripts
```

### Common Commands
```bash
# Install frontend dependencies
pnpm install

# Start desktop app in development mode
pnpm tauri dev

# Build frontend & desktop installers
pnpm tauri build

# Run Rust workspace tests
cargo test --workspace

# Run the headless CLI
cargo run -p dba-cli -- --help
```

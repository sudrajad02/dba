# DBa Release Signing, Notarization & Auto-Updater Setup

Dokumen ini menjelaskan cara menyiapkan **Code Signing (macOS & Windows)**, **Apple Notarization**, serta **Tauri Auto-Updater** untuk workflow rilis [release.yml](file:///home/angg/Projects/Desktop/DBa/.github/workflows/release.yml).

Pipeline dirancang secara **graceful opt-in**:
- Jika secrets belum diisi, build rilis tetap berjalan dan menghasilkan artefak tanpa error (dengan peringatan di log dan ringkasan di GitHub Actions Summary).
- Setelah secrets diisi, seluruh signing, notarization, `.sig`, dan `latest.json` aktif otomatis.

---

## 1. Tauri Auto-Updater (Wajib agar update otomatis berjalan)

`tauri-plugin-updater` memverifikasi paket pembaruan menggunakan pasangan kunci Minisign.

### Langkah Setup
1. Generate pasangan kunci secara lokal (jangan pernah commit private key ke Git):
   ```bash
   pnpm tauri signer generate -w ~/.tauri/dba.key
   ```
2. Salin isi file publik (`~/.tauri/dba.key.pub`) ke field `plugins.updater.pubkey` di [tauri.conf.json](file:///home/angg/Projects/Desktop/DBa/src-tauri/tauri.conf.json).
3. Tambahkan **GitHub Repository Secrets** di **Settings -> Secrets and variables -> Actions**:
   - `TAURI_SIGNING_PRIVATE_KEY`: seluruh isi file `~/.tauri/dba.key`.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: password kunci privat (jika ada; kosongkan jika tanpa passphrase).

Saat rilis berjalan dengan kedua hal di atas terisi:
- Workflow otomatis menambahkan `--config src-tauri/tauri.updater.conf.json` (`bundle.createUpdaterArtifacts: true`).
- `tauri-apps/tauri-action` menandatangani installer dan mengunggah `.sig` serta `latest.json` ke GitHub Release.

---

## 2. macOS Code Signing & Apple Notarization

Diperlukan akun **Apple Developer Program** aktif dengan sertifikat **Developer ID Application** (untuk distribusi di luar Mac App Store).

### Langkah Setup
1. Export sertifikat `Developer ID Application` dari **Keychain Access** sebagai `.p12` beserta passwordnya, lalu encode ke Base64 satu baris:
   ```bash
   openssl base64 -A -in developer_id.p12 -o developer_id_base64.txt
   ```
2. Tambahkan secrets berikut di GitHub Repository Secrets:
   - `APPLE_CERTIFICATE`: isi file `developer_id_base64.txt` (Base64 satu baris).
   - `APPLE_CERTIFICATE_PASSWORD`: password file `.p12`.
   - `APPLE_SIGNING_IDENTITY`: nama identitas lengkap, mis. `Developer ID Application: Nama Anda (TEAMID)`.
3. Pilih salah satu metode **Notarization**:
   - **Opsi A — App Store Connect API Key (Direkomendasikan):**
     - Buat API Key di App Store Connect -> *Users and Access* -> *Integrations* -> *Keys* (role *Developer* atau *App Manager*).
     - Encode file `.p8` ke Base64 satu baris:
       ```bash
       openssl base64 -A -in AuthKey_XXXXXXXXXX.p8 -o authkey_base64.txt
       ```
     - Isi secrets: `APPLE_API_KEY` (Key ID), `APPLE_API_ISSUER` (Issuer ID), `APPLE_API_KEY_BASE64` (isi `authkey_base64.txt`).
   - **Opsi B — Apple ID + App-Specific Password:**
     - Buat App-Specific Password di `appleid.apple.com`.
     - Isi secrets: `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`.

### Verifikasi Lokal macOS Bundle
```bash
codesign -dv --verbose=4 "DBa.app"
codesign -dv --verbose=4 "DBa.app/Contents/MacOS/dba-cli"
spctl --assess -vv "DBa.app"
```

---

## 3. Windows Authenticode Signing

Mendukung dua mode (pilih salah satu sesuai sertifikat yang dimiliki):

### Mode A — Sertifikat `.pfx` / `.p12`
1. Encode sertifikat `.pfx` ke Base64 satu baris:
   ```powershell
   [System.Convert]::ToBase64String([System.IO.File]::ReadAllBytes("codesign.pfx")) | Set-Clipboard
   ```
2. Tambahkan secrets di GitHub:
   - `WINDOWS_CERTIFICATE`: string Base64 `.pfx`.
   - `WINDOWS_CERTIFICATE_PASSWORD`: password `.pfx`.
   - `WINDOWS_CERTIFICATE_THUMBPRINT`: SHA-1 thumbprint sertifikat tanpa spasi.

### Mode B — EV Token / Azure Trusted Signing / SignPath (`signCommand`)
Jika menggunakan layanan cloud signing seperti Azure Trusted Signing atau SignPath:
- Tambahkan secret `WINDOWS_SIGN_COMMAND` dengan template perintah Tauri v2, misalnya:
  ```text
  azure-codesign-tool ... "{{path}}"
  ```
- Saat `WINDOWS_SIGN_COMMAND` terisi, workflow otomatis menerapkannya via `bundle.windows.signCommand`.

### Verifikasi Lokal Installer Windows
```powershell
signtool.exe verify /pa /v DBa_x64-setup.exe
```

import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";

export const SKIPPED_UPDATE_STORAGE_KEY = "dv_skipped_update_version";

export interface UpdateDownloadProgress {
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getCurrentAppVersion(): Promise<string> {
  if (!isTauriRuntime()) {
    return "dev";
  }
  try {
    return await getVersion();
  } catch {
    return "unknown";
  }
}

export function getSkippedUpdateVersion(): string | null {
  try {
    return localStorage.getItem(SKIPPED_UPDATE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setSkippedUpdateVersion(version: string | null): void {
  try {
    if (!version) {
      localStorage.removeItem(SKIPPED_UPDATE_STORAGE_KEY);
    } else {
      localStorage.setItem(SKIPPED_UPDATE_STORAGE_KEY, version);
    }
  } catch {
    // ignore storage errors
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatUpdaterError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes("pubkey") || lower.includes("public key") || lower.includes("minisign")) {
    return "Auto-updater signing public key is not configured yet for this build.";
  }
  if (lower.includes("404") || lower.includes("not found")) {
    return "No published update manifest (latest.json) was found on GitHub Releases yet.";
  }
  if (
    lower.includes("network") ||
    lower.includes("dns") ||
    lower.includes("connect") ||
    lower.includes("timed out") ||
    lower.includes("error sending request")
  ) {
    return "Unable to reach the update server. Check your internet connection and try again.";
  }
  return raw;
}

export async function checkAppUpdate(): Promise<Update | null> {
  if (!isTauriRuntime()) {
    throw new Error("Auto-updates are only available in the DBa desktop application.");
  }
  return await check();
}

export async function downloadAndInstallUpdate(
  update: Update,
  onProgress?: (progress: UpdateDownloadProgress) => void
): Promise<void> {
  let downloadedBytes = 0;
  let totalBytes: number | null = null;

  await update.downloadAndInstall((event: DownloadEvent) => {
    if (event.event === "Started") {
      downloadedBytes = 0;
      totalBytes = event.data.contentLength ?? null;
      onProgress?.({
        downloadedBytes,
        totalBytes,
        percent: totalBytes && totalBytes > 0 ? 0 : null,
      });
    } else if (event.event === "Progress") {
      downloadedBytes += event.data.chunkLength;
      const percent =
        totalBytes && totalBytes > 0
          ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
          : null;
      onProgress?.({
        downloadedBytes,
        totalBytes,
        percent,
      });
    } else if (event.event === "Finished") {
      onProgress?.({
        downloadedBytes: totalBytes ?? downloadedBytes,
        totalBytes,
        percent: 100,
      });
    }
  });
}

export async function relaunchAfterUpdate(): Promise<void> {
  await relaunch();
}

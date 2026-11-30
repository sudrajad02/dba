import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Shield,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore } from "../store/useWorkbenchStore";
import type {
  ConnectionProfile,
  ConnectionTestResult,
  DbEngine,
  EnvironmentTag,
  SshAuthMethod,
  SslMode,
} from "../types/dba";

const DEFAULT_PORTS: Record<DbEngine, number> = {
  postgres: 5432,
  mysql: 3306,
  mssql: 1433,
  mongodb: 27017,
};

export const ConnectionModal: React.FC = () => {
  const {
    connectionModalOpen,
    editingConnection,
    initialConnectionEngine,
    closeConnectionModal,
    refreshConnections,
    connectTo,
  } = useWorkbenchStore();

  const [tab, setTab] = useState<"general" | "ssh" | "ssl">("general");
  const [uriInput, setUriInput] = useState("");
  const [name, setName] = useState("");
  const [engine, setEngine] = useState<DbEngine>("postgres");
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState(5432);
  const [database, setDatabase] = useState("postgres");
  const [username, setUsername] = useState("postgres");
  const [password, setPassword] = useState("");
  const [groupPath, setGroupPath] = useState("");
  const [environment, setEnvironment] = useState<EnvironmentTag>("local");
  const [readOnly, setReadOnly] = useState(false);

  // SSL
  const [sslMode, setSslMode] = useState<SslMode>("prefer");
  const [caCertPath, setCaCertPath] = useState("");

  // SSH
  const [sshEnabled, setSshEnabled] = useState(false);
  const [sshHost, setSshHost] = useState("");
  const [sshPort, setSshPort] = useState(22);
  const [sshUsername, setSshUsername] = useState("");
  const [sshAuthMethod, setSshAuthMethod] = useState<SshAuthMethod>("privatekey");

  useEffect(() => {
    if (!connectionModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeConnectionModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [connectionModalOpen, closeConnectionModal]);
  const [sshKeyPath, setSshKeyPath] = useState("~/.ssh/id_ed25519");
  const [sshJumpHost, setSshJumpHost] = useState("");
  const [sshSecret, setSshSecret] = useState("");

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Password visibility & on-demand keyring reveal state
  const [showPassword, setShowPassword] = useState(false);
  const [showSshSecret, setShowSshSecret] = useState(false);
  const [passwordDirty, setPasswordDirty] = useState(false);
  const [sshSecretDirty, setSshSecretDirty] = useState(false);
  const [passwordRevealed, setPasswordRevealed] = useState(false);
  const [sshSecretRevealed, setSshSecretRevealed] = useState(false);
  const [loadingPassword, setLoadingPassword] = useState(false);
  const [loadingSshSecret, setLoadingSshSecret] = useState(false);

  const resetSecrets = () => {
    setPassword("");
    setSshSecret("");
    setShowPassword(false);
    setShowSshSecret(false);
    setPasswordDirty(false);
    setSshSecretDirty(false);
    setPasswordRevealed(false);
    setSshSecretRevealed(false);
    setLoadingPassword(false);
    setLoadingSshSecret(false);
  };

  useEffect(() => {
    resetSecrets();
    if (!connectionModalOpen) return;
    setTab("general");
    setUriInput("");
    setTestResult(null);
    setError(null);

    if (editingConnection) {
      setName(editingConnection.name);
      setEngine(editingConnection.engine);
      setHost(editingConnection.host);
      setPort(editingConnection.port);
      setDatabase(editingConnection.database ?? "");
      setUsername(editingConnection.username);
      setGroupPath(editingConnection.groupPath ?? "");
      setEnvironment(editingConnection.environment);
      setReadOnly(editingConnection.readOnly);
      setSslMode(editingConnection.ssl?.mode ?? "prefer");
      setCaCertPath(editingConnection.ssl?.caCertPath ?? "");
      setSshEnabled(editingConnection.ssh?.enabled ?? false);
      setSshHost(editingConnection.ssh?.host ?? "");
      setSshPort(editingConnection.ssh?.port || 22);
      setSshUsername(editingConnection.ssh?.username ?? "");
      setSshAuthMethod(editingConnection.ssh?.authMethod ?? "privatekey");
      setSshKeyPath(editingConnection.ssh?.privateKeyPath ?? "~/.ssh/id_ed25519");
      setSshJumpHost(editingConnection.ssh?.jumpHost ?? "");
    } else {
      const targetEngine: DbEngine = initialConnectionEngine ?? "postgres";
      setName("");
      setEngine(targetEngine);
      setHost("127.0.0.1");
      setPort(DEFAULT_PORTS[targetEngine]);
      setDatabase(
        targetEngine === "postgres"
          ? "postgres"
          : targetEngine === "mssql"
          ? "master"
          : targetEngine === "mongodb"
          ? "admin"
          : ""
      );
      setUsername(
        targetEngine === "postgres"
          ? "postgres"
          : targetEngine === "mysql"
          ? "root"
          : targetEngine === "mssql"
          ? "sa"
          : ""
      );
      setGroupPath("");
      setEnvironment("local");
      setReadOnly(false);
      setSslMode("prefer");
      setCaCertPath("");
      setSshEnabled(false);
      setSshHost("");
      setSshPort(22);
      setSshUsername("");
      setSshAuthMethod("privatekey");
      setSshKeyPath("~/.ssh/id_ed25519");
      setSshJumpHost("");
    }
  }, [connectionModalOpen, editingConnection, initialConnectionEngine]);

  if (!connectionModalOpen) return null;

  const buildProfile = (): ConnectionProfile => {
    const now = new Date().toISOString();
    return {
      id: editingConnection?.id ?? "",
      name: name.trim() || `${engine}@${host}`,
      engine,
      host: host.trim(),
      port: Number(port) || DEFAULT_PORTS[engine],
      database: database.trim() || null,
      username: username.trim(),
      keyringRef: editingConnection?.keyringRef ?? null,
      groupPath: groupPath.trim() || null,
      environment,
      color: null,
      readOnly,
      ssl: {
        mode: sslMode,
        caCertPath: caCertPath.trim() || null,
        clientCertPath: null,
        clientKeyPath: null,
      },
      ssh: {
        enabled: sshEnabled,
        host: sshHost.trim(),
        port: Number(sshPort) || 22,
        username: sshUsername.trim(),
        authMethod: sshAuthMethod,
        privateKeyPath: sshKeyPath.trim() || null,
        jumpHost: sshJumpHost.trim() || null,
        keyringRef: editingConnection?.ssh?.keyringRef ?? null,
      },
      createdAt: editingConnection?.createdAt ?? now,
      updatedAt: now,
    };
  };

  const handleImportUri = async () => {
    if (!uriInput.trim()) return;
    setError(null);
    try {
      const parsed = await api.parseUri(uriInput.trim());
      setEngine(parsed.engine);
      setHost(parsed.host);
      setPort(parsed.port);
      setUsername(parsed.username);
      if (parsed.password) {
        setPassword(parsed.password);
        setPasswordDirty(true);
      }
      setDatabase(parsed.database ?? "");
      if (parsed.sslMode) setSslMode(parsed.sslMode);
      if (!name) setName(`${parsed.engine}-${parsed.host}`);
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const handleClose = () => {
    resetSecrets();
    closeConnectionModal();
  };

  const handleToggleShowPassword = async () => {
    if (showPassword) {
      setShowPassword(false);
      return;
    }
    if (editingConnection?.keyringRef && !passwordDirty && !passwordRevealed) {
      setLoadingPassword(true);
      setError(null);
      try {
        const secret = await api.getConnectionSecret(editingConnection.id, "db");
        setPassword(secret ?? "");
        setPasswordRevealed(true);
        setShowPassword(true);
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setLoadingPassword(false);
      }
      return;
    }
    setShowPassword(true);
  };

  const handleToggleShowSshSecret = async () => {
    if (showSshSecret) {
      setShowSshSecret(false);
      return;
    }
    if (editingConnection?.ssh?.keyringRef && !sshSecretDirty && !sshSecretRevealed) {
      setLoadingSshSecret(true);
      setError(null);
      try {
        const secret = await api.getConnectionSecret(editingConnection.id, "ssh");
        setSshSecret(secret ?? "");
        setSshSecretRevealed(true);
        setShowSshSecret(true);
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setLoadingSshSecret(false);
      }
      return;
    }
    setShowSshSecret(true);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await api.testConnection({
        profile: buildProfile(),
        password: !editingConnection || passwordDirty ? password || null : null,
        sshSecret: !editingConnection || sshSecretDirty ? sshSecret || null : null,
      });
      setTestResult(res);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (connectNow: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveConnection({
        profile: buildProfile(),
        password: !editingConnection || passwordDirty ? password || null : null,
        sshSecret: !editingConnection || sshSecretDirty ? sshSecret || null : null,
      });
      await refreshConnections();
      resetSecrets();
      closeConnectionModal();
      if (connectNow) {
        await connectTo(saved.id);
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60  flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-md border border-[var(--border-strong)] bg-[var(--surface-panel)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {editingConnection ? "Edit Connection Profile" : "New Database Connection"}
            </h2>
            <p className="text-[0.8rem] text-zinc-500">
              Secrets are stored securely in Linux OS Keyring (never plaintext JSON).
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 rounded hover:bg-[var(--surface-hover)] text-zinc-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick URI Import */}
        <div className="px-5 py-2.5 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] flex items-center gap-2">
          <Link2 className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
          <input
            value={uriInput}
            onChange={(e) => setUriInput(e.target.value)}
            placeholder="Quick URI Import: postgres://user:pass@host:5432/dbname?sslmode=require"
            className="flex-1 h-7 px-2.5 text-xs rounded bg-[var(--surface-panel)] border border-[var(--border-strong)] focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono"
          />
          <button
            onClick={handleImportUri}
            className="h-7 px-3 rounded text-xs font-medium bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200"
          >
            Parse URI
          </button>
        </div>

        {/* Engine Selector */}
        <div className="px-5 pt-3 flex items-center gap-2">
          {(
            [
              { id: "postgres", label: "PostgreSQL", ready: true },
              { id: "mysql", label: "MySQL / MariaDB", ready: true },
              { id: "mssql", label: "SQL Server", ready: true },
              { id: "mongodb", label: "MongoDB", ready: true },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setEngine(item.id);
                setPort(DEFAULT_PORTS[item.id]);
                if (item.id === "postgres" && ["root", "sa", ""].includes(username)) setUsername("postgres");
                if (item.id === "mysql" && ["postgres", "sa", ""].includes(username)) setUsername("root");
                if (item.id === "mssql" && ["postgres", "root", ""].includes(username)) setUsername("sa");
                if (item.id === "mongodb" && ["postgres", "root", "sa"].includes(username)) setUsername("");
                if (item.id === "postgres" && ["", "master", "admin"].includes(database)) setDatabase("postgres");
                if (item.id === "mysql" && ["postgres", "master", "admin"].includes(database)) setDatabase("");
                if (item.id === "mssql" && ["postgres", "admin", ""].includes(database)) setDatabase("master");
                if (item.id === "mongodb" && ["postgres", "master", ""].includes(database)) setDatabase("admin");
              }}
              className={`flex-1 py-2 px-2.5 rounded-lg border text-xs font-medium transition ${
                engine === item.id
                  ? "border-indigo-500 bg-indigo-500/15 text-indigo-500 dark:text-indigo-400"
                  : "border-[var(--border-subtle)] text-zinc-500 hover:border-zinc-400"
              }`}
            >
              <div>{item.label}</div>
            </button>
          ))}
        </div>

        {/* Sub Tabs */}
        <div className="px-5 pt-3 flex gap-4 border-b border-[var(--border-subtle)] text-xs">
          {(
            [
              { id: "general", label: "General", icon: KeyRound },
              { id: "ssh", label: "SSH Tunnel", icon: Terminal },
              { id: "ssl", label: "SSL / TLS", icon: Lock },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setShowPassword(false);
                  setShowSshSecret(false);
                }}
                className={`pb-2 flex items-center gap-1.5 border-b-2 transition ${
                  tab === t.id
                    ? "border-indigo-500 text-indigo-500 dark:text-indigo-400 font-medium"
                    : "border-transparent text-zinc-500 hover:text-zinc-300"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Form Body */}
        <div className="p-5 overflow-y-auto space-y-3.5 text-xs">
          {tab === "general" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-500 mb-1">Connection Name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Local Postgres"
                    className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                  />
                </div>
                <div>
                  <label className="block text-zinc-500 mb-1">Folder / Group</label>
                  <input
                    value={groupPath}
                    onChange={(e) => setGroupPath(e.target.value)}
                    placeholder="e.g. Work / Production"
                    className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-zinc-500 mb-1">Host</label>
                  <input
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zinc-500 mb-1">Port</label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(Number(e.target.value))}
                    className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-500 mb-1">Username</label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zinc-500 mb-1">
                    Password {editingConnection?.keyringRef ? "(saved in Keyring)" : ""}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setPasswordDirty(true);
                      }}
                      placeholder={editingConnection?.keyringRef ? "•••••••• (unchanged)" : ""}
                      className="w-full h-8 pl-2.5 pr-8 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                    />
                    <button
                      type="button"
                      onClick={handleToggleShowPassword}
                      disabled={loadingPassword}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      title={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
                    >
                      {loadingPassword ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : showPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-500 mb-1">Default Database</label>
                  <input
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder="Optional"
                    className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zinc-500 mb-1">Environment Tag</label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value as EnvironmentTag)}
                    className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                  >
                    <option value="local">Local (Green)</option>
                    <option value="dev">Development (Green)</option>
                    <option value="staging">Staging (Amber)</option>
                    <option value="production">Production (Red + Safety Guard)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={readOnly}
                  onChange={(e) => setReadOnly(e.target.checked)}
                  className="rounded border-zinc-600"
                />
                <Shield className="w-3.5 h-3.5 text-sky-400" />
                <span className="text-zinc-700 dark:text-zinc-300">
                  Enable <strong>Read-Only Mode</strong> (blocks all INSERT/UPDATE/DELETE/DDL)
                </span>
              </label>
            </>
          )}

          {tab === "ssh" && (
            <>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sshEnabled}
                  onChange={(e) => setSshEnabled(e.target.checked)}
                />
                <span className="font-medium">Connect through SSH Tunnel</span>
              </label>
              {sshEnabled && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-2">
                      <label className="block text-zinc-500 mb-1">SSH Host</label>
                      <input
                        value={sshHost}
                        onChange={(e) => setSshHost(e.target.value)}
                        placeholder="bastion.example.com"
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-500 mb-1">SSH Port</label>
                      <input
                        type="number"
                        value={sshPort}
                        onChange={(e) => setSshPort(Number(e.target.value))}
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-zinc-500 mb-1">SSH Username</label>
                      <input
                        value={sshUsername}
                        onChange={(e) => setSshUsername(e.target.value)}
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-500 mb-1">Auth Method</label>
                      <select
                        value={sshAuthMethod}
                        onChange={(e) => setSshAuthMethod(e.target.value as SshAuthMethod)}
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                      >
                        <option value="privatekey">Private Key (id_ed25519 / id_rsa)</option>
                        <option value="password">Password</option>
                      </select>
                    </div>
                  </div>
                  {sshAuthMethod === "privatekey" && (
                    <div>
                      <label className="block text-zinc-500 mb-1">Private Key Path</label>
                      <input
                        value={sshKeyPath}
                        onChange={(e) => setSshKeyPath(e.target.value)}
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-zinc-500 mb-1">
                        Jump / Bastion Host (optional)
                      </label>
                      <input
                        value={sshJumpHost}
                        onChange={(e) => setSshJumpHost(e.target.value)}
                        placeholder="user@jump.host"
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-500 mb-1">
                        SSH Passphrase / Password{" "}
                        {editingConnection?.ssh?.keyringRef ? "(saved in Keyring)" : ""}
                      </label>
                      <div className="relative">
                        <input
                          type={showSshSecret ? "text" : "password"}
                          value={sshSecret}
                          onChange={(e) => {
                            setSshSecret(e.target.value);
                            setSshSecretDirty(true);
                          }}
                          placeholder={
                            editingConnection?.ssh?.keyringRef ? "•••••••• (unchanged)" : ""
                          }
                          className="w-full h-8 pl-2.5 pr-8 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                        />
                        <button
                          type="button"
                          onClick={handleToggleShowSshSecret}
                          disabled={loadingSshSecret}
                          aria-label={showSshSecret ? "Hide password" : "Show password"}
                          title={showSshSecret ? "Hide password" : "Show password"}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
                        >
                          {loadingSshSecret ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : showSshSecret ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === "ssl" && (
            <div className="space-y-3">
              <div>
                <label className="block text-zinc-500 mb-1">SSL / TLS Mode</label>
                <select
                  value={sslMode}
                  onChange={(e) => setSslMode(e.target.value as SslMode)}
                  className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                >
                  <option value="disable">Disable</option>
                  <option value="prefer">Prefer (Default)</option>
                  <option value="require">Require</option>
                  <option value="verify-ca">Verify CA</option>
                  <option value="verify-full">Verify Full</option>
                </select>
              </div>
              <div>
                <label className="block text-zinc-500 mb-1">Custom CA Certificate Path (PEM)</label>
                <input
                  value={caCertPath}
                  onChange={(e) => setCaCertPath(e.target.value)}
                  placeholder="/path/to/ca-cert.pem"
                  className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
              {error}
            </div>
          )}

          {testResult && (
            <div
              className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                testResult.ok
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                  : "bg-red-500/10 border-red-500/30 text-red-400"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-medium">
                  {testResult.message} ({testResult.latencyMs}ms)
                </div>
                {testResult.serverVersion && (
                  <div className="opacity-80 mt-0.5 font-mono text-[0.8rem]">
                    {testResult.serverVersion}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] flex items-center justify-between">
          <button
            onClick={handleTest}
            disabled={testing}
            className="h-8 px-3.5 rounded-md text-xs font-medium border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1.5"
          >
            {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Test Connection
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={() => handleSave(false)}
              disabled={saving}
              className="h-8 px-3.5 rounded-md text-xs font-medium bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700"
            >
              Save
            </button>
            <button
              onClick={() => handleSave(true)}
              disabled={saving}
              className="h-8 px-4 rounded-md text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Save & Connect
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

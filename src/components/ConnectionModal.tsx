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
  MongoConnectionMode,
  ParsedConnectionUri,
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

  // MongoDB
  const [mongoMode, setMongoMode] = useState<MongoConnectionMode>("standard");
  const [mongoUseSrv, setMongoUseSrv] = useState(false);
  const [mongoAuthSource, setMongoAuthSource] = useState("");
  const [mongoAuthMechanism, setMongoAuthMechanism] = useState("");
  const [mongoReplicaSet, setMongoReplicaSet] = useState("");
  const [mongoDirectConnection, setMongoDirectConnection] = useState(false);
  const [mongoUri, setMongoUri] = useState("");
  const [showMongoUri, setShowMongoUri] = useState(true);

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
      setMongoMode(editingConnection.mongo?.mode ?? "standard");
      setMongoUseSrv(editingConnection.mongo?.useSrv ?? false);
      setMongoAuthSource(editingConnection.mongo?.authSource ?? "");
      setMongoAuthMechanism(editingConnection.mongo?.authMechanism ?? "");
      setMongoReplicaSet(editingConnection.mongo?.replicaSet ?? "");
      setMongoDirectConnection(editingConnection.mongo?.directConnection ?? false);
      setMongoUri(editingConnection.mongo?.uriSanitized ?? "");
      setShowMongoUri(true);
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
      setMongoMode("standard");
      setMongoUseSrv(false);
      setMongoAuthSource("");
      setMongoAuthMechanism("");
      setMongoReplicaSet("");
      setMongoDirectConnection(false);
      setMongoUri("");
      setShowMongoUri(true);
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

  const synthesizeMongoUri = (): string => {
    const scheme = mongoUseSrv ? "mongodb+srv://" : "mongodb://";
    const userPart = username.trim() ? `${encodeURIComponent(username.trim())}@` : "";
    const rawHost = host.trim() || "127.0.0.1";
    let hostPart = rawHost;
    if (mongoUseSrv) {
      hostPart = rawHost.replace(/:\d+$/, "");
    } else if (!rawHost.includes(",") && !rawHost.includes(":")) {
      hostPart = `${rawHost}:${Number(port) || 27017}`;
    }
    const dbPart = database.trim() ? `/${encodeURIComponent(database.trim())}` : "/";
    const params = new URLSearchParams();
    if (mongoAuthSource.trim()) params.set("authSource", mongoAuthSource.trim());
    if (mongoAuthMechanism.trim()) params.set("authMechanism", mongoAuthMechanism.trim());
    if (mongoReplicaSet.trim()) params.set("replicaSet", mongoReplicaSet.trim());
    if (mongoDirectConnection && !mongoUseSrv) params.set("directConnection", "true");
    if (sslMode === "disable") params.set("tls", "false");
    else if (sslMode === "require") {
      params.set("tls", "true");
      params.set("tlsAllowInvalidCertificates", "true");
    } else if (sslMode === "verify-ca" || sslMode === "verify-full") {
      params.set("tls", "true");
    }
    const qs = params.toString();
    return `${scheme}${userPart}${hostPart}${dbPart}${qs ? `?${qs}` : ""}`;
  };

  const applyParsedMongoUri = (parsed: ParsedConnectionUri, fallbackRaw?: string) => {
    setHost(parsed.host);
    setPort(parsed.port);
    setUsername(parsed.username);
    if (parsed.password) {
      setPassword(parsed.password);
      setPasswordDirty(true);
    }
    setDatabase(parsed.database ?? "");
    if (parsed.sslMode) setSslMode(parsed.sslMode);
    if (parsed.mongo) {
      setMongoUseSrv(parsed.mongo.useSrv);
      setMongoAuthSource(parsed.mongo.authSource ?? "");
      setMongoAuthMechanism(parsed.mongo.authMechanism ?? "");
      setMongoReplicaSet(parsed.mongo.replicaSet ?? "");
      setMongoDirectConnection(parsed.mongo.directConnection);
      setMongoUri(parsed.mongo.uriSanitized ?? fallbackRaw ?? "");
    } else if (fallbackRaw) {
      setMongoUri(fallbackRaw);
    }
  };

  const handleSwitchMongoMode = async (nextMode: MongoConnectionMode) => {
    if (nextMode === mongoMode) return;
    setError(null);
    if (nextMode === "uri") {
      if (!mongoUri.trim()) {
        setMongoUri(synthesizeMongoUri());
      }
      setMongoMode("uri");
    } else {
      if (mongoUri.trim()) {
        try {
          const parsed = await api.parseUri(mongoUri.trim());
          applyParsedMongoUri(parsed, mongoUri.trim());
        } catch (err) {
          setError(formatApiError(err));
          return;
        }
      }
      setMongoMode("standard");
    }
  };

  const buildProfile = (): ConnectionProfile => {
    const now = new Date().toISOString();
    const isMongo = engine === "mongodb";
    const defaultName =
      isMongo && mongoMode === "uri"
        ? `mongodb-${host.trim() || "cluster"}`
        : `${engine}@${host}`;
    return {
      id: editingConnection?.id ?? "",
      name: name.trim() || defaultName,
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
      mongo: isMongo
        ? {
            mode: mongoMode,
            useSrv: mongoUseSrv,
            authSource: mongoAuthSource.trim() || null,
            authMechanism: mongoAuthMechanism.trim() || null,
            replicaSet: mongoReplicaSet.trim() || null,
            directConnection: mongoUseSrv ? false : mongoDirectConnection,
            uriSanitized: mongoMode === "uri" ? mongoUri.trim() || null : null,
          }
        : null,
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
      if (parsed.engine === "mongodb") {
        applyParsedMongoUri(parsed, uriInput.trim());
        setMongoMode("uri");
      } else {
        setHost(parsed.host);
        setPort(parsed.port);
        setUsername(parsed.username);
        if (parsed.password) {
          setPassword(parsed.password);
          setPasswordDirty(true);
        }
        setDatabase(parsed.database ?? "");
        if (parsed.sslMode) setSslMode(parsed.sslMode);
      }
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
            placeholder="Quick URI Import: postgres://user:pass@host:5432/db or mongodb+srv://user:pass@cluster.mongodb.net/db"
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
                if (item.id === "mongodb" && ["postgres", "master"].includes(database)) setDatabase("");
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
              {engine === "mongodb" && (
                <div className="flex items-center justify-between gap-2 p-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => handleSwitchMongoMode("standard")}
                    className={`flex-1 h-7 rounded-md text-xs font-medium transition cursor-pointer ${
                      mongoMode === "standard"
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                    }`}
                  >
                    Standard (Host / Port)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchMongoMode("uri")}
                    className={`flex-1 h-7 rounded-md text-xs font-medium transition cursor-pointer ${
                      mongoMode === "uri"
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                    }`}
                  >
                    Connection URI (mongodb:// / mongodb+srv://)
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-500 mb-1">Connection Name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={engine === "mongodb" ? "e.g. Local MongoDB / Atlas" : "e.g. Local Postgres"}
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

              {engine === "mongodb" && mongoMode === "uri" ? (
                <>
                  <div>
                    <label className="block text-zinc-500 mb-1">
                      MongoDB Connection URI
                    </label>
                    <div className="relative">
                      <input
                        type={showMongoUri ? "text" : "password"}
                        value={mongoUri}
                        onChange={(e) => setMongoUri(e.target.value)}
                        placeholder="mongodb+srv://user:password@cluster0.xxx.mongodb.net/mydb?retryWrites=true&w=majority"
                        className="w-full h-8 pl-2.5 pr-8 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowMongoUri((v) => !v)}
                        aria-label={showMongoUri ? "Hide URI" : "Show URI"}
                        title={showMongoUri ? "Hide URI" : "Show URI"}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        {showMongoUri ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <p className="mt-1 text-[0.72rem] text-emerald-500 dark:text-emerald-400">
                      Password is extracted and stored securely in OS Keyring (never saved in plaintext JSON).
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-zinc-500 mb-1">
                        Password Override {editingConnection?.keyringRef ? "(saved in Keyring)" : "(optional if in URI)"}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setPasswordDirty(true);
                          }}
                          placeholder={editingConnection?.keyringRef ? "•••••••• (stored in Keyring)" : "Extracted automatically from URI"}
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
                </>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-2">
                      <label className="block text-zinc-500 mb-1">Host</label>
                      <input
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                        placeholder={
                          engine === "mongodb"
                            ? mongoUseSrv
                              ? "cluster0.xxx.mongodb.net"
                              : "127.0.0.1 or host1:27017,host2:27017"
                            : "127.0.0.1"
                        }
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-500 mb-1">Port</label>
                      <input
                        type="number"
                        value={port}
                        disabled={engine === "mongodb" && mongoUseSrv}
                        title={
                          engine === "mongodb" && mongoUseSrv
                            ? "DNS SRV (mongodb+srv://) does not use a port number"
                            : undefined
                        }
                        onChange={(e) => setPort(Number(e.target.value))}
                        className="w-full h-8 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono disabled:opacity-50 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-zinc-500 mb-1">Username</label>
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={engine === "mongodb" ? "Optional" : ""}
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
                        placeholder={engine === "mongodb" ? "Optional (defaults to admin)" : "Optional"}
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

                  {engine === "mongodb" && (
                    <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] space-y-2.5">
                      <div className="text-[0.74rem] font-semibold text-zinc-700 dark:text-zinc-300">
                        MongoDB Options
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-zinc-500 mb-1">Auth Source</label>
                          <input
                            value={mongoAuthSource}
                            onChange={(e) => setMongoAuthSource(e.target.value)}
                            placeholder="admin (or target DB)"
                            className="w-full h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-zinc-500 mb-1">Auth Mechanism</label>
                          <select
                            value={mongoAuthMechanism}
                            onChange={(e) => setMongoAuthMechanism(e.target.value)}
                            className="w-full h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                          >
                            <option value="">Default</option>
                            <option value="SCRAM-SHA-256">SCRAM-SHA-256</option>
                            <option value="SCRAM-SHA-1">SCRAM-SHA-1</option>
                            <option value="MONGODB-X509">MONGODB-X509</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-zinc-500 mb-1">Replica Set</label>
                          <input
                            value={mongoReplicaSet}
                            onChange={(e) => setMongoReplicaSet(e.target.value)}
                            placeholder="rs0 (optional)"
                            className="w-full h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5 pt-0.5">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mongoUseSrv}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setMongoUseSrv(checked);
                              if (checked) setMongoDirectConnection(false);
                            }}
                            className="rounded border-zinc-600"
                          />
                          <span>
                            Use DNS SRV (<code className="font-mono">mongodb+srv://</code>)
                          </span>
                        </label>
                        <label
                          className={`flex items-center gap-2 ${
                            mongoUseSrv ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={mongoDirectConnection}
                            disabled={mongoUseSrv}
                            onChange={(e) => setMongoDirectConnection(e.target.checked)}
                            className="rounded border-zinc-600"
                          />
                          <span>
                            Direct Connection (recommended for Docker / single-node / SSH Tunnel)
                          </span>
                        </label>
                      </div>
                    </div>
                  )}
                </>
              )}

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
              <div className="min-w-0 flex-1">
                <div className="font-medium whitespace-pre-line break-words">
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

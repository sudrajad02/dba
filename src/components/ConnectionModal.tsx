import React, { useLayoutEffect, useState } from "react";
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
  XCircle,
} from "lucide-react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore } from "../store/useWorkbenchStore";
import type {
  ConnectionProfile,
  ConnectionTestResult,
  DbEngine,
  EnvironmentTag,
  MongoConnectionMode,
  ParsedConnectionUri,
  RedisConnectionMode,
  SshAuthMethod,
  SslMode,
} from "../types/dba";
import { EngineIcon } from "./EngineIcon";

const DEFAULT_PORTS: Record<DbEngine, number> = {
  postgres: 5432,
  mysql: 3306,
  mssql: 1433,
  mongodb: 27017,
  redis: 6379,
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
  const [clientCertPath, setClientCertPath] = useState("");
  const [clientKeyPath, setClientKeyPath] = useState("");

  // MongoDB
  const [mongoMode, setMongoMode] = useState<MongoConnectionMode>("standard");
  const [mongoUseSrv, setMongoUseSrv] = useState(false);
  const [mongoAuthSource, setMongoAuthSource] = useState("");
  const [mongoAuthMechanism, setMongoAuthMechanism] = useState("");
  const [mongoReplicaSet, setMongoReplicaSet] = useState("");
  const [mongoDirectConnection, setMongoDirectConnection] = useState(false);
  const [mongoUri, setMongoUri] = useState("");
  const [showMongoUri, setShowMongoUri] = useState(true);

  // Redis
  const [redisMode, setRedisMode] = useState<RedisConnectionMode>("standard");
  const [redisDbIndex, setRedisDbIndex] = useState(0);
  const [redisKeySeparator, setRedisKeySeparator] = useState(":");
  const [redisScanCount, setRedisScanCount] = useState(200);
  const [redisUseTlsScheme, setRedisUseTlsScheme] = useState(false);
  const [redisUri, setRedisUri] = useState("");
  const [showRedisUri, setShowRedisUri] = useState(true);

  // SSH
  const [sshEnabled, setSshEnabled] = useState(false);
  const [sshHost, setSshHost] = useState("");
  const [sshPort, setSshPort] = useState(22);
  const [sshUsername, setSshUsername] = useState("");
  const [sshAuthMethod, setSshAuthMethod] = useState<SshAuthMethod>("privatekey");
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

  useLayoutEffect(() => {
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
      setClientCertPath(editingConnection.ssl?.clientCertPath ?? "");
      setClientKeyPath(editingConnection.ssl?.clientKeyPath ?? "");
      setMongoMode(editingConnection.mongo?.mode ?? "standard");
      setMongoUseSrv(editingConnection.mongo?.useSrv ?? false);
      setMongoAuthSource(editingConnection.mongo?.authSource ?? "");
      setMongoAuthMechanism(editingConnection.mongo?.authMechanism ?? "");
      setMongoReplicaSet(editingConnection.mongo?.replicaSet ?? "");
      setMongoDirectConnection(editingConnection.mongo?.directConnection ?? false);
      setMongoUri(editingConnection.mongo?.uriSanitized ?? "");
      setShowMongoUri(true);
      setRedisMode(editingConnection.redis?.mode ?? "standard");
      setRedisDbIndex(editingConnection.redis?.dbIndex ?? 0);
      setRedisKeySeparator(editingConnection.redis?.keySeparator || ":");
      setRedisScanCount(editingConnection.redis?.scanCount || 200);
      setRedisUseTlsScheme(editingConnection.redis?.useTlsScheme ?? false);
      setRedisUri(editingConnection.redis?.uriSanitized ?? "");
      setShowRedisUri(true);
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
          : targetEngine === "redis"
          ? "db0"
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
      setSslMode(targetEngine === "redis" ? "disable" : "prefer");
      setCaCertPath("");
      setClientCertPath("");
      setClientKeyPath("");
      setMongoMode("standard");
      setMongoUseSrv(false);
      setMongoAuthSource("");
      setMongoAuthMechanism("");
      setMongoReplicaSet("");
      setMongoDirectConnection(false);
      setMongoUri("");
      setShowMongoUri(true);
      setRedisMode("standard");
      setRedisDbIndex(0);
      setRedisKeySeparator(":");
      setRedisScanCount(200);
      setRedisUseTlsScheme(false);
      setRedisUri("");
      setShowRedisUri(true);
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

  const synthesizeRedisUri = (): string => {
    const useTls =
      redisUseTlsScheme ||
      sslMode === "require" ||
      sslMode === "verify-ca" ||
      sslMode === "verify-full";
    const scheme = useTls ? "rediss://" : "redis://";
    const userPart = username.trim() ? `${encodeURIComponent(username.trim())}@` : "";
    const rawHost = host.trim() || "127.0.0.1";
    const effPort = Number(port) || 6379;
    const dbIdx = Math.max(0, Number(redisDbIndex) || 0);
    return `${scheme}${userPart}${rawHost}:${effPort}/${dbIdx}`;
  };

  const applyParsedRedisUri = (parsed: ParsedConnectionUri, fallbackRaw?: string) => {
    setHost(parsed.host);
    setPort(parsed.port);
    setUsername(parsed.username);
    if (parsed.password) {
      setPassword(parsed.password);
      setPasswordDirty(true);
    }
    if (parsed.sslMode) setSslMode(parsed.sslMode);
    if (parsed.redis) {
      setRedisDbIndex(parsed.redis.dbIndex ?? 0);
      setDatabase(`db${parsed.redis.dbIndex ?? 0}`);
      setRedisUseTlsScheme(parsed.redis.useTlsScheme);
      setRedisUri(parsed.redis.uriSanitized ?? fallbackRaw ?? "");
    } else {
      setDatabase(parsed.database ?? "db0");
      if (fallbackRaw) setRedisUri(fallbackRaw);
    }
  };

  const handleSwitchRedisMode = async (nextMode: RedisConnectionMode) => {
    if (nextMode === redisMode) return;
    setError(null);
    if (nextMode === "uri") {
      if (!redisUri.trim()) {
        setRedisUri(synthesizeRedisUri());
      }
      setRedisMode("uri");
    } else {
      if (redisUri.trim()) {
        try {
          const parsed = await api.parseUri(redisUri.trim());
          applyParsedRedisUri(parsed, redisUri.trim());
        } catch (err) {
          setError(formatApiError(err));
          return;
        }
      }
      setRedisMode("standard");
    }
  };

  const buildProfile = (): ConnectionProfile => {
    const now = new Date().toISOString();
    const isMongo = engine === "mongodb";
    const isRedis = engine === "redis";
    const defaultName =
      isMongo && mongoMode === "uri"
        ? `mongodb-${host.trim() || "cluster"}`
        : isRedis && redisMode === "uri"
        ? `redis-${host.trim() || "node"}`
        : `${engine}@${host}`;
    const clampedDbIndex = Math.max(0, Math.floor(Number(redisDbIndex) || 0));
    const clampedScanCount = Math.max(10, Math.min(5000, Math.floor(Number(redisScanCount) || 200)));
    return {
      id: editingConnection?.id ?? "",
      name: name.trim() || defaultName,
      engine,
      host: host.trim(),
      port: Number(port) || DEFAULT_PORTS[engine],
      database: isRedis ? `db${clampedDbIndex}` : database.trim() || null,
      username: username.trim(),
      keyringRef: editingConnection?.keyringRef ?? null,
      groupPath: groupPath.trim() || null,
      environment,
      color: null,
      readOnly,
      ssl: {
        mode: sslMode,
        caCertPath: caCertPath.trim() || null,
        clientCertPath: clientCertPath.trim() || null,
        clientKeyPath: clientKeyPath.trim() || null,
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
      redis: isRedis
        ? {
            mode: redisMode,
            topology: editingConnection?.redis?.topology ?? "standalone",
            dbIndex: clampedDbIndex,
            uriSanitized: redisMode === "uri" ? redisUri.trim() || null : null,
            keySeparator: redisKeySeparator || ":",
            scanCount: clampedScanCount,
            connectTimeoutMs: editingConnection?.redis?.connectTimeoutMs ?? 10000,
            useTlsScheme:
              redisMode === "uri"
                ? redisUseTlsScheme || redisUri.trim().toLowerCase().startsWith("rediss://") || redisUri.trim().toLowerCase().startsWith("valkeys://")
                : false,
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
      } else if (parsed.engine === "redis") {
        applyParsedRedisUri(parsed, uriInput.trim());
        setRedisMode("uri");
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
    <Dialog
      open={connectionModalOpen}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editingConnection ? "Edit Connection Profile" : "New Database Connection"}
          </DialogTitle>
          <DialogDescription>
            Secrets are stored securely in Linux OS Keyring (never plaintext JSON).
          </DialogDescription>
        </DialogHeader>

        {/* Quick URI Import */}
        <div className="px-5 py-2.5 bg-[var(--surface-panel)] border-b border-[var(--border-subtle)] flex items-center gap-2 shrink-0">
          <Link2 className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
          <Input
            inputSize="sm"
            mono
            value={uriInput}
            onChange={(e) => setUriInput(e.target.value)}
            placeholder="Quick URI Import: postgres://..., mongodb+srv://..., or rediss://..."
            className="flex-1"
          />
          <Button type="button" variant="secondary" size="sm" onClick={handleImportUri}>
            Parse URI
          </Button>
        </div>

        {/* Engine Selector */}
        <div className="px-5 pt-3 grid grid-cols-5 gap-2 shrink-0">
          {(
            [
              { id: "postgres", label: "PostgreSQL" },
              { id: "mysql", label: "MySQL" },
              { id: "mssql", label: "SQL Server" },
              { id: "mongodb", label: "MongoDB" },
              { id: "redis", label: "Redis" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setEngine(item.id);
                setPort(DEFAULT_PORTS[item.id]);
                if (item.id === "postgres" && ["root", "sa", ""].includes(username)) setUsername("postgres");
                if (item.id === "mysql" && ["postgres", "sa", ""].includes(username)) setUsername("root");
                if (item.id === "mssql" && ["postgres", "root", ""].includes(username)) setUsername("sa");
                if ((item.id === "mongodb" || item.id === "redis") && ["postgres", "root", "sa"].includes(username)) {
                  setUsername("");
                }
                if (item.id === "postgres" && ["", "master", "admin", "db0"].includes(database)) setDatabase("postgres");
                if (item.id === "mysql" && ["postgres", "master", "admin", "db0"].includes(database)) setDatabase("");
                if (item.id === "mssql" && ["postgres", "admin", "db0", ""].includes(database)) setDatabase("master");
                if (item.id === "mongodb" && ["postgres", "master", "db0"].includes(database)) setDatabase("");
                if (item.id === "redis") {
                  setDatabase("db0");
                  setRedisDbIndex(0);
                  if (!editingConnection) setSslMode("disable");
                }
              }}
              className={`py-2 px-2 rounded-[var(--radius-md)] border text-xs font-medium transition-colors cursor-pointer select-none flex items-center justify-center gap-1.5 ${
                engine === item.id
                  ? "border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              }`}
            >
              <EngineIcon engine={item.id} size="sm" />
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>

        {/* Sub Tabs */}
        <div className="px-5 pt-3 flex gap-4 border-b border-[var(--border-subtle)] text-xs shrink-0 select-none">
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
                className={`pb-2 flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  tab === t.id
                    ? "border-[var(--accent)] text-[var(--accent-text)] font-medium"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Form Body */}
        <DialogBody className="space-y-3.5 text-xs">
          {tab === "general" && (
            <>
              {engine === "mongodb" && (
                <SegmentedControl
                  size="sm"
                  className="w-full grid grid-cols-2"
                  value={mongoMode}
                  onValueChange={(v) => handleSwitchMongoMode(v as MongoConnectionMode)}
                  options={[
                    { value: "standard", label: "Standard (Host / Port)" },
                    { value: "uri", label: "Connection URI (mongodb:// / mongodb+srv://)" },
                  ]}
                />
              )}

              {engine === "redis" && (
                <SegmentedControl
                  size="sm"
                  className="w-full grid grid-cols-2"
                  value={redisMode}
                  onValueChange={(v) => handleSwitchRedisMode(v as RedisConnectionMode)}
                  options={[
                    { value: "standard", label: "Standard (Host / Port)" },
                    { value: "uri", label: "Connection URI (redis:// / rediss://)" },
                  ]}
                />
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Connection Name</Label>
                  <Input
                    inputSize="md"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      engine === "mongodb"
                        ? "e.g. Local MongoDB / Atlas"
                        : engine === "redis"
                        ? "e.g. Local Redis / Valkey Cache"
                        : "e.g. Local Postgres"
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label>Folder / Group</Label>
                  <Input
                    inputSize="md"
                    value={groupPath}
                    onChange={(e) => setGroupPath(e.target.value)}
                    placeholder="e.g. Work / Production"
                  />
                </div>
              </div>

              {engine === "redis" && redisMode === "uri" ? (
                <>
                  <div className="space-y-1">
                    <Label>Redis Connection URI</Label>
                    <div className="relative">
                      <Input
                        inputSize="md"
                        mono
                        type={showRedisUri ? "text" : "password"}
                        value={redisUri}
                        onChange={(e) => setRedisUri(e.target.value)}
                        placeholder="rediss://default:password@redis.example.com:6379/0"
                        className="pr-8"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRedisUri((v) => !v)}
                        aria-label={showRedisUri ? "Hide URI" : "Show URI"}
                        title={showRedisUri ? "Hide URI" : "Show URI"}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        {showRedisUri ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <p className="text-[0.72rem] text-[var(--status-success-text)]">
                      Supports redis://, rediss://, valkey://, valkeys://. Password is stored securely in OS Keyring.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>
                        Password Override {editingConnection?.keyringRef ? "(saved in Keyring)" : "(optional if in URI)"}
                      </Label>
                      <div className="relative">
                        <Input
                          inputSize="md"
                          type={showPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setPasswordDirty(true);
                          }}
                          placeholder={editingConnection?.keyringRef ? "•••••••• (stored in Keyring)" : "Extracted automatically from URI"}
                          className="pr-8"
                        />
                        <button
                          type="button"
                          onClick={handleToggleShowPassword}
                          disabled={loadingPassword}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          title={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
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
                    <div className="space-y-1">
                      <Label>Environment Tag</Label>
                      <Select
                        value={environment}
                        onValueChange={(v) => setEnvironment(v as EnvironmentTag)}
                      >
                        <SelectTrigger size="md">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="local">Local (Green)</SelectItem>
                          <SelectItem value="dev">Development (Green)</SelectItem>
                          <SelectItem value="staging">Staging (Amber)</SelectItem>
                          <SelectItem value="production">Production (Red + Safety Guard)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </>
              ) : engine === "mongodb" && mongoMode === "uri" ? (
                <>
                  <div className="space-y-1">
                    <Label>MongoDB Connection URI</Label>
                    <div className="relative">
                      <Input
                        inputSize="md"
                        mono
                        type={showMongoUri ? "text" : "password"}
                        value={mongoUri}
                        onChange={(e) => setMongoUri(e.target.value)}
                        placeholder="mongodb+srv://user:password@cluster0.xxx.mongodb.net/mydb?retryWrites=true&w=majority"
                        className="pr-8"
                      />
                      <button
                        type="button"
                        onClick={() => setShowMongoUri((v) => !v)}
                        aria-label={showMongoUri ? "Hide URI" : "Show URI"}
                        title={showMongoUri ? "Hide URI" : "Show URI"}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        {showMongoUri ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <p className="text-[0.72rem] text-[var(--status-success-text)]">
                      Password is extracted and stored securely in OS Keyring (never saved in plaintext JSON).
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>
                        Password Override {editingConnection?.keyringRef ? "(saved in Keyring)" : "(optional if in URI)"}
                      </Label>
                      <div className="relative">
                        <Input
                          inputSize="md"
                          type={showPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setPasswordDirty(true);
                          }}
                          placeholder={editingConnection?.keyringRef ? "•••••••• (stored in Keyring)" : "Extracted automatically from URI"}
                          className="pr-8"
                        />
                        <button
                          type="button"
                          onClick={handleToggleShowPassword}
                          disabled={loadingPassword}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          title={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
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
                    <div className="space-y-1">
                      <Label>Environment Tag</Label>
                      <Select
                        value={environment}
                        onValueChange={(v) => setEnvironment(v as EnvironmentTag)}
                      >
                        <SelectTrigger size="md">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="local">Local (Green)</SelectItem>
                          <SelectItem value="dev">Development (Green)</SelectItem>
                          <SelectItem value="staging">Staging (Amber)</SelectItem>
                          <SelectItem value="production">Production (Red + Safety Guard)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-2 space-y-1">
                      <Label>Host</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                        placeholder={
                          engine === "mongodb"
                            ? mongoUseSrv
                              ? "cluster0.xxx.mongodb.net"
                              : "127.0.0.1 or host1:27017,host2:27017"
                            : "127.0.0.1"
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Port</Label>
                      <Input
                        inputSize="md"
                        mono
                        type="number"
                        value={port}
                        disabled={engine === "mongodb" && mongoUseSrv}
                        title={
                          engine === "mongodb" && mongoUseSrv
                            ? "DNS SRV (mongodb+srv://) does not use a port number"
                            : undefined
                        }
                        onChange={(e) => setPort(Number(e.target.value))}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Username</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={
                          engine === "mongodb"
                            ? "Optional"
                            : engine === "redis"
                            ? "Optional (Redis 6+ ACL user)"
                            : ""
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>
                        Password {editingConnection?.keyringRef ? "(saved in Keyring)" : ""}
                      </Label>
                      <div className="relative">
                        <Input
                          inputSize="md"
                          type={showPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setPasswordDirty(true);
                          }}
                          placeholder={editingConnection?.keyringRef ? "•••••••• (unchanged)" : ""}
                          className="pr-8"
                        />
                        <button
                          type="button"
                          onClick={handleToggleShowPassword}
                          disabled={loadingPassword}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          title={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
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
                    <div className="space-y-1">
                      <Label>
                        {engine === "redis" ? "Default Logical DB Index (0–15)" : "Default Database"}
                      </Label>
                      {engine === "redis" ? (
                        <Input
                          inputSize="md"
                          mono
                          type="number"
                          min={0}
                          max={63}
                          value={redisDbIndex}
                          onChange={(e) => {
                            const val = Math.max(0, Math.floor(Number(e.target.value) || 0));
                            setRedisDbIndex(val);
                            setDatabase(`db${val}`);
                          }}
                          placeholder="0"
                        />
                      ) : (
                        <Input
                          inputSize="md"
                          mono
                          value={database}
                          onChange={(e) => setDatabase(e.target.value)}
                          placeholder={engine === "mongodb" ? "Optional (defaults to admin)" : "Optional"}
                        />
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label>Environment Tag</Label>
                      <Select
                        value={environment}
                        onValueChange={(v) => setEnvironment(v as EnvironmentTag)}
                      >
                        <SelectTrigger size="md">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="local">Local (Green)</SelectItem>
                          <SelectItem value="dev">Development (Green)</SelectItem>
                          <SelectItem value="staging">Staging (Amber)</SelectItem>
                          <SelectItem value="production">Production (Red + Safety Guard)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {engine === "redis" && (
                    <div className="p-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="text-[0.74rem] font-semibold text-[var(--text-primary)]">
                          Redis Browser Options
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Standalone · Redis / Valkey / KeyDB / Upstash
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <Label>Tree Delimiter</Label>
                          <Input
                            inputSize="sm"
                            mono
                            value={redisKeySeparator}
                            onChange={(e) => setRedisKeySeparator(e.target.value)}
                            placeholder=":"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>SCAN Batch Size</Label>
                          <Input
                            inputSize="sm"
                            mono
                            type="number"
                            min={10}
                            max={5000}
                            value={redisScanCount}
                            onChange={(e) =>
                              setRedisScanCount(
                                Math.max(10, Math.min(5000, Number(e.target.value) || 200))
                              )
                            }
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {engine === "mongodb" && (
                    <div className="p-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-2.5">
                      <div className="text-[0.74rem] font-semibold text-[var(--text-primary)]">
                        MongoDB Options
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="space-y-1">
                          <Label>Auth Source</Label>
                          <Input
                            inputSize="sm"
                            mono
                            value={mongoAuthSource}
                            onChange={(e) => setMongoAuthSource(e.target.value)}
                            placeholder="admin (or target DB)"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Auth Mechanism</Label>
                          <Select
                            value={mongoAuthMechanism || "__default__"}
                            onValueChange={(v) =>
                              setMongoAuthMechanism(v === "__default__" ? "" : v)
                            }
                          >
                            <SelectTrigger size="sm">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__default__">Default</SelectItem>
                              <SelectItem value="SCRAM-SHA-256">SCRAM-SHA-256</SelectItem>
                              <SelectItem value="SCRAM-SHA-1">SCRAM-SHA-1</SelectItem>
                              <SelectItem value="MONGODB-X509">MONGODB-X509</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>Replica Set</Label>
                          <Input
                            inputSize="sm"
                            mono
                            value={mongoReplicaSet}
                            onChange={(e) => setMongoReplicaSet(e.target.value)}
                            placeholder="rs0 (optional)"
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 pt-0.5">
                        <label className="flex items-center gap-2 cursor-pointer select-none text-[var(--text-primary)]">
                          <Checkbox
                            checked={mongoUseSrv}
                            onCheckedChange={(v) => {
                              const checked = v === true;
                              setMongoUseSrv(checked);
                              if (checked) setMongoDirectConnection(false);
                            }}
                          />
                          <span>
                            Use DNS SRV (<code className="font-mono">mongodb+srv://</code>)
                          </span>
                        </label>
                        <label
                          className={`flex items-center gap-2 select-none text-[var(--text-primary)] ${
                            mongoUseSrv ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                          }`}
                        >
                          <Checkbox
                            checked={mongoDirectConnection}
                            disabled={mongoUseSrv}
                            onCheckedChange={(v) => setMongoDirectConnection(v === true)}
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

              <div className="flex items-center justify-between gap-3 pt-1 px-3 py-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                <div className="flex items-center gap-2 min-w-0">
                  <Shield className="w-4 h-4 text-[var(--status-info-text)] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)]">Read-Only Mode</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {engine === "redis"
                        ? "Blocks all Redis write, TTL, rename, delete, flush, and admin commands"
                        : "Blocks all INSERT, UPDATE, DELETE, and DDL statements"}
                    </div>
                  </div>
                </div>
                <Switch checked={readOnly} onCheckedChange={setReadOnly} />
              </div>
            </>
          )}

          {tab === "ssh" && (
            <>
              <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                <div>
                  <div className="font-medium text-[var(--text-primary)]">
                    Connect through SSH Tunnel
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Forward database traffic securely via a bastion or jump host
                  </div>
                </div>
                <Switch checked={sshEnabled} onCheckedChange={setSshEnabled} />
              </div>
              {sshEnabled && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-2 space-y-1">
                      <Label>SSH Host</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={sshHost}
                        onChange={(e) => setSshHost(e.target.value)}
                        placeholder="bastion.example.com"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>SSH Port</Label>
                      <Input
                        inputSize="md"
                        mono
                        type="number"
                        value={sshPort}
                        onChange={(e) => setSshPort(Number(e.target.value))}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>SSH Username</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={sshUsername}
                        onChange={(e) => setSshUsername(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Auth Method</Label>
                      <Select
                        value={sshAuthMethod}
                        onValueChange={(v) => setSshAuthMethod(v as SshAuthMethod)}
                      >
                        <SelectTrigger size="md">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="privatekey">
                            Private Key (id_ed25519 / id_rsa)
                          </SelectItem>
                          <SelectItem value="password">Password</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {sshAuthMethod === "privatekey" && (
                    <div className="space-y-1">
                      <Label>Private Key Path</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={sshKeyPath}
                        onChange={(e) => setSshKeyPath(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Jump / Bastion Host (optional)</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={sshJumpHost}
                        onChange={(e) => setSshJumpHost(e.target.value)}
                        placeholder="user@jump.host"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>
                        SSH Passphrase / Password{" "}
                        {editingConnection?.ssh?.keyringRef ? "(saved in Keyring)" : ""}
                      </Label>
                      <div className="relative">
                        <Input
                          inputSize="md"
                          type={showSshSecret ? "text" : "password"}
                          value={sshSecret}
                          onChange={(e) => {
                            setSshSecret(e.target.value);
                            setSshSecretDirty(true);
                          }}
                          placeholder={
                            editingConnection?.ssh?.keyringRef ? "•••••••• (unchanged)" : ""
                          }
                          className="pr-8"
                        />
                        <button
                          type="button"
                          onClick={handleToggleShowSshSecret}
                          disabled={loadingSshSecret}
                          aria-label={showSshSecret ? "Hide password" : "Show password"}
                          title={showSshSecret ? "Hide password" : "Show password"}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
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
              <div className="space-y-1">
                <Label>SSL / TLS Mode</Label>
                <Select
                  value={sslMode}
                  onValueChange={(v) => setSslMode(v as SslMode)}
                >
                  <SelectTrigger size="md">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="disable">Disable</SelectItem>
                    <SelectItem value="prefer">Prefer (Default)</SelectItem>
                    <SelectItem value="require">Require</SelectItem>
                    <SelectItem value="verify-ca">Verify CA</SelectItem>
                    <SelectItem value="verify-full">Verify Full</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Custom CA Certificate Path (PEM)</Label>
                <Input
                  inputSize="md"
                  mono
                  value={caCertPath}
                  onChange={(e) => setCaCertPath(e.target.value)}
                  placeholder="/path/to/ca-cert.pem"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Client Certificate Path (mTLS PEM, optional)</Label>
                  <Input
                    inputSize="md"
                    mono
                    value={clientCertPath}
                    onChange={(e) => setClientCertPath(e.target.value)}
                    placeholder="/path/to/client-cert.pem"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Client Key Path (mTLS PEM, optional)</Label>
                  <Input
                    inputSize="md"
                    mono
                    value={clientKeyPath}
                    onChange={(e) => setClientKeyPath(e.target.value)}
                    placeholder="/path/to/client-key.pem"
                  />
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-[var(--radius-md)] bg-[var(--status-danger-subtle)] border border-[var(--status-danger)]/35 text-[var(--status-danger-text)] text-xs">
              {error}
            </div>
          )}

          {testResult && (
            <div
              className={`p-2.5 rounded-[var(--radius-md)] border text-xs flex items-start gap-2 ${
                testResult.ok
                  ? "bg-[var(--status-success-subtle)] border-[var(--status-success)]/35 text-[var(--status-success-text)]"
                  : "bg-[var(--status-danger-subtle)] border-[var(--status-danger)]/35 text-[var(--status-danger-text)]"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium whitespace-pre-line break-words tabular-nums">
                  {testResult.message} ({testResult.latencyMs}ms)
                </div>
                {testResult.serverVersion && (
                  <div className="opacity-85 mt-0.5 font-mono text-[0.75rem]">
                    {testResult.serverVersion}
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <Button
            type="button"
            variant="outline"
            size="md"
            loading={testing}
            onClick={handleTest}
          >
            Test Connection
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={saving}
              onClick={() => handleSave(false)}
            >
              Save
            </Button>
            <Button
              type="button"
              size="md"
              loading={saving}
              onClick={() => handleSave(true)}
            >
              Save &amp; Connect
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

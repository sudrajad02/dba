import React from "react";
import type { DbEngine } from "../types/dba";
import postgresLogo from "../assets/engines/postgres.svg";
import mysqlLogo from "../assets/engines/mysql.svg";
import mssqlLogo from "../assets/engines/mssql.svg";
import mongodbLogo from "../assets/engines/mongodb.svg";
import redisLogo from "../assets/engines/redis.svg";

interface EngineIconProps {
  engine: DbEngine;
  connected?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLS: Record<"sm" | "md" | "lg", string> = {
  sm: "w-4 h-4 rounded-[4px] p-[1.5px]",
  md: "w-5 h-5 rounded-[5px] p-[2px]",
  lg: "w-10 h-10 rounded-[var(--radius-md)] p-1.5",
};

const ACTIVE_CONTAINER: Record<DbEngine, string> = {
  postgres:
    "bg-[#336791]/10 dark:bg-[#336791]/20 border-[#336791]/25 dark:border-sky-400/30",
  mysql:
    "bg-[#00758F]/10 dark:bg-[#00758F]/20 border-[#00758F]/25 dark:border-cyan-400/30",
  mssql:
    "bg-[#CC2927]/10 dark:bg-[#CC2927]/20 border-[#CC2927]/25 dark:border-red-400/30",
  mongodb:
    "bg-[#00684A]/10 dark:bg-[#00ED64]/12 border-[#00684A]/25 dark:border-emerald-400/30",
  redis:
    "bg-[#DC382D]/10 dark:bg-[#DC382D]/20 border-[#DC382D]/25 dark:border-rose-400/30",
};

const INACTIVE_CONTAINER =
  "bg-[var(--surface-elevated)] border-[var(--border-default)]";

const ENGINE_META: Record<DbEngine, { label: string; src: string }> = {
  postgres: { label: "PostgreSQL", src: postgresLogo },
  mysql: { label: "MySQL", src: mysqlLogo },
  mssql: { label: "SQL Server", src: mssqlLogo },
  mongodb: { label: "MongoDB", src: mongodbLogo },
  redis: { label: "Redis", src: redisLogo },
};

export const EngineIcon: React.FC<EngineIconProps> = ({
  engine,
  connected = true,
  size = "sm",
  className = "",
}) => {
  const { label, src } = ENGINE_META[engine];
  const containerStyle = connected
    ? ACTIVE_CONTAINER[engine]
    : INACTIVE_CONTAINER;
  const imgTone = connected ? "opacity-100" : "opacity-60 grayscale-[35%]";
  const sz = SIZE_CLS[size];

  return (
    <span
      title={`${label} (${connected ? "Connected" : "Disconnected"})`}
      className={`inline-flex items-center justify-center border shrink-0 transition-colors select-none ${sz} ${containerStyle} ${className}`}
    >
      <img
        src={src}
        alt={label}
        draggable={false}
        className={`w-full h-full object-contain transition-opacity ${imgTone}`}
      />
    </span>
  );
};

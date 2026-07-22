import {
  CaretDown,
  CheckCircle,
  Desktop,
  Hourglass,
  ShieldWarning,
  WarningCircle,
  WifiSlash,
} from "@phosphor-icons/react";

export interface ManagedClient {
  id: string;
  name: string;
  usbStorageEnabled: boolean;
  policyState: string;
  policyVersion?: number;
  lastSeenAt?: string | null;
}

interface ClientPolicyCardProps {
  client: ManagedClient;
  onChange: (id: string, enabled: boolean) => void;
  onAuthorizeUninstall?: (client: ManagedClient) => void;
  pending?: boolean;
  uninstallPending?: boolean;
}

const failureStates = new Set(["enable_failed", "disable_pending_busy"]);
const pendingStates = new Set(["enabling", "disabling"]);

export type ClientHealth = "healthy" | "warning" | "offline" | "pending";

export function getClientHealth(client: ManagedClient, now = Date.now()): ClientHealth {
  if (failureStates.has(client.policyState)) return "warning";
  if (pendingStates.has(client.policyState)) return "pending";
  if (!client.lastSeenAt || now - new Date(client.lastSeenAt).getTime() > 60 * 60 * 1000) return "offline";
  const applied = client.usbStorageEnabled ? client.policyState === "enabled" : client.policyState === "disabled";
  return applied ? "healthy" : "warning";
}

export function formatLastSeen(lastSeenAt?: string | null, now = Date.now()) {
  if (!lastSeenAt) return "等待首次连接";
  const difference = Math.max(0, now - new Date(lastSeenAt).getTime());
  const minutes = Math.floor(difference / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" }).format(new Date(lastSeenAt));
}

function PolicyStatus({ client }: { client: ManagedClient }) {
  const health = getClientHealth(client);
  if (health === "offline") return <span className="status-pill neutral"><WifiSlash />离线</span>;
  if (health === "pending") return <span className="status-pill pending"><Hourglass />同步中</span>;
  if (health === "warning") {
    const label = client.policyState === "enable_failed" ? "启用失败" : client.policyState === "disable_pending_busy" ? "设备占用" : "策略异常";
    return <span className="status-pill warning"><WarningCircle weight="fill" />{label}</span>;
  }
  return <span className="status-pill healthy"><CheckCircle weight="fill" />合规</span>;
}

export function ClientPolicyCard({ client, onChange, onAuthorizeUninstall, pending = false, uninstallPending = false }: ClientPolicyCardProps) {
  const enabled = client.usbStorageEnabled;
  const health = getClientHealth(client);
  return <article className="client-row" role="row">
    <div className="client-identity" role="cell">
      <span className="device-icon"><Desktop /></span>
      <div><strong>{client.name}</strong><small>策略版本 {client.policyVersion ?? 1}</small></div>
    </div>
    <div className="usb-control" role="cell">
      <button
        type="button"
        className={`policy-switch ${health === "warning" ? "warning" : ""}`}
        role="switch"
        aria-checked={enabled}
        aria-label={`${client.name} USB 存储${enabled ? "已启用" : "已禁用"}`}
        disabled={pending}
        onClick={() => onChange(client.id, !enabled)}
      ><span /></button>
      <span>{enabled ? "开" : "关"}</span>
      <span className="sr-only">{enabled ? "USB 存储已启用" : "USB 存储已禁用"}</span>
    </div>
    <div role="cell"><PolicyStatus client={client} /></div>
    <div className={`last-seen ${health === "warning" || health === "offline" ? "at-risk" : ""}`} role="cell">{formatLastSeen(client.lastSeenAt)}</div>
    <div className="row-actions" role="cell">
      {onAuthorizeUninstall && <button
        type="button"
        className="secondary-button uninstall-action"
        disabled={uninstallPending}
        aria-label={`生成 ${client.name} 的卸载授权码`}
        title="生成一次性卸载授权码"
        onClick={() => onAuthorizeUninstall(client)}
      ><ShieldWarning />{uninstallPending ? "生成中…" : "卸载授权"}</button>}
      <button
        type="button"
        className="secondary-button policy-action"
        disabled={pending}
        aria-label={enabled ? "禁用 USB 存储" : "启用 USB 存储"}
        onClick={() => onChange(client.id, !enabled)}
      >{pending ? "更新中…" : "策略设置"}<CaretDown /></button>
    </div>
  </article>;
}

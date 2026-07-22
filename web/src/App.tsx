import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowsClockwise,
  CheckCircle,
  Clock,
  Desktop,
  MagnifyingGlass,
  Password,
  ShieldCheck,
  SignOut,
  WarningCircle,
  WifiSlash,
} from "@phosphor-icons/react";
import { api, apiBase, type Session } from "./api";
import {
  ClientPolicyCard,
  getClientHealth,
  type ClientHealth,
  type ManagedClient,
} from "./components/ClientPolicyCard";
import { ClientRegistrationForm } from "./components/ClientRegistrationForm";
import { ChangePasswordDialog } from "./components/ChangePasswordDialog";
import { UninstallAuthorizationDialog } from "./components/UninstallAuthorizationDialog";
import "./styles.css";

type ClientFilter = "all" | ClientHealth;

const filterOptions: Array<{ value: ClientFilter; label: string }> = [
  { value: "all", label: "全部状态" },
  { value: "healthy", label: "合规" },
  { value: "warning", label: "异常" },
  { value: "offline", label: "离线" },
  { value: "pending", label: "同步中" },
];

function DashboardMetric({ icon, label, value, detail, tone }: {
  icon: React.ReactNode;
  label: string;
  value: number;
  detail?: string;
  tone: "blue" | "green" | "amber" | "red";
}) {
  return <div className={`summary-metric ${tone}`}>
    <span className="metric-icon">{icon}</span>
    <div><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>
  </div>;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [clients, setClients] = useState<ManagedClient[]>([]);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ClientFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [pendingClientId, setPendingClientId] = useState<string | null>(null);
  const [uninstallPendingClientId, setUninstallPendingClientId] = useState<string | null>(null);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [successNotice, setSuccessNotice] = useState("");
  const [uninstallAuthorization, setUninstallAuthorization] = useState<{ clientName: string; token: string; expiresAt: string } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    if (!session) return;
    setRefreshing(true);
    try {
      setClients(await api.clients());
      setLastUpdated(new Date());
      setError("");
    } finally {
      setRefreshing(false);
    }
  }, [session]);

  useEffect(() => {
    void api.session()
      .then(setSession)
      .catch(() => setSession(null))
      .finally(() => setSessionLoading(false));
  }, []);

  useEffect(() => {
    void refresh().catch((caught: Error) => setError(caught.message));
  }, [refresh]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    try {
      setSession(await api.login(String(fields.get("username")), String(fields.get("password"))));
      setSessionLoading(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "登录失败");
    }
  }

  async function changePolicy(id: string, enabled: boolean) {
    if (!session) return;
    setPendingClientId(id);
    setError("");
    try {
      await api.changePolicy(id, enabled);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "策略更新失败");
    } finally {
      setPendingClientId(null);
    }
  }

  async function registerClient(name: string) {
    if (!session) throw new Error("登录状态已失效");
    const registered = await api.registerClient(name);
    await refresh();
    return registered;
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    if (!session) throw new Error("登录状态已失效");
    const replacement = await api.changePassword(currentPassword, newPassword);
    setSession(replacement);
    setPasswordDialogOpen(false);
    setSuccessNotice("密码已修改，其他设备上的旧登录会话已失效。");
  }

  async function authorizeUninstall(client: ManagedClient) {
    if (!session) return;
    setUninstallPendingClientId(client.id);
    setError("");
    try {
      const authorization = await api.createUninstallAuthorization(client.id);
      setUninstallAuthorization({ clientName: client.name, ...authorization });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "卸载授权码生成失败");
    } finally {
      setUninstallPendingClientId(null);
    }
  }

  const clientStats = useMemo(() => clients.reduce((stats, client) => {
    stats[getClientHealth(client)] += 1;
    return stats;
  }, { healthy: 0, warning: 0, offline: 0, pending: 0 }), [clients]);

  const filteredClients = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return clients.filter((client) => {
      const matchesQuery = !normalizedQuery || client.name.toLocaleLowerCase("zh-CN").includes(normalizedQuery);
      const matchesFilter = filter === "all" || getClientHealth(client) === filter;
      return matchesQuery && matchesFilter;
    });
  }, [clients, filter, query]);

  const latestClient = useMemo(() => clients
    .filter((client) => client.lastSeenAt)
    .sort((a, b) => new Date(b.lastSeenAt!).getTime() - new Date(a.lastSeenAt!).getTime())[0], [clients]);

  async function logout() {
    try {
      await api.logout();
    } finally {
      setSession(null);
      setClients([]);
    }
  }

  if (sessionLoading) return <main className="login-page"><section className="login-panel session-loading" aria-live="polite"><div className="brand-lockup"><span><ShieldCheck weight="fill" /></span><div><h1>USB Control</h1><p>正在恢复安全会话…</p></div></div></section></main>;

  if (!session) return <main className="login-page">
    <section className="login-panel">
      <div className="brand-lockup"><span><ShieldCheck weight="fill" /></span><div><h1>USB Control</h1><p>Windows USB 存储安全管理</p></div></div>
      <div className="login-copy"><h2>欢迎回来</h2><p>登录管理客户端策略与设备配置。</p></div>
      <form onSubmit={login}>
        <label>用户名<input name="username" defaultValue="admin" required autoComplete="username" /></label>
        <label>密码<input name="password" type="password" required autoComplete="current-password" /></label>
        <button className="primary-button full-width">登录管理台</button>
        {error && <p className="inline-alert" role="alert">{error}</p>}
      </form>
      <small className="login-security"><ShieldCheck weight="fill" />仅限授权管理员访问</small>
    </section>
  </main>;

  const canChange = session.user.role === "admin";
  const defaultServerUrl = apiBase || window.location.origin;
  const complianceRate = clients.length ? Math.round(clientStats.healthy / clients.length * 100) : 0;
  const initials = session.user.username.slice(0, 2).toUpperCase();

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><span className="brand-shield"><ShieldCheck weight="fill" /></span><strong>USB 设备管理台</strong></div>
      <div className="topbar-actions"><span className="avatar">{initials}</span><div className="user-meta"><strong>{session.user.username}</strong><small>{session.user.role === "admin" ? "管理员" : session.user.role}</small></div><button className="icon-button" aria-label="修改密码" title="修改密码" onClick={() => setPasswordDialogOpen(true)}><Password /></button><button className="icon-button" aria-label="退出登录" onClick={() => void logout()}><SignOut /></button></div>
    </header>

    <main className="dashboard">
      <section className="summary-strip" aria-labelledby="summary-title">
        <div className="summary-intro"><h1 id="summary-title">安全态势摘要</h1><p>数据更新于 {lastUpdated ? lastUpdated.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "--:--:--"}</p></div>
        <div className="summary-metrics">
          <DashboardMetric icon={<Desktop />} label="客户端总数" value={clients.length} tone="blue" />
          <DashboardMetric icon={<CheckCircle />} label="合规" value={clientStats.healthy} detail={`${complianceRate}%`} tone="green" />
          <DashboardMetric icon={<WarningCircle />} label="异常" value={clientStats.warning + clientStats.pending} tone="amber" />
          <DashboardMetric icon={<WifiSlash />} label="离线" value={clientStats.offline} tone="red" />
        </div>
        <div className="recent-client"><Clock /><div><span>最近联机</span><strong>{latestClient?.name ?? "暂无联机设备"}</strong></div></div>
      </section>

      {error && <div className="global-alert" role="alert"><WarningCircle weight="fill" /><span>{error}</span><button onClick={() => setError("")}>关闭</button></div>}
      {successNotice && <div className="global-alert success" role="status"><CheckCircle weight="fill" /><span>{successNotice}</span><button onClick={() => setSuccessNotice("")}>关闭</button></div>}

      <div className="dashboard-grid">
        <section className="client-panel" aria-labelledby="clients-title">
          <div className="section-heading"><div><h2 id="clients-title">客户端策略清单</h2><p>管理 Windows 设备的 USB 大容量存储访问</p></div><button className="secondary-button refresh-button" disabled={refreshing} onClick={() => void refresh().catch((caught: Error) => setError(caught.message))}><ArrowsClockwise className={refreshing ? "spin" : ""} />{refreshing ? "刷新中" : "刷新"}</button></div>
          <div className="table-toolbar">
            <label className="search-field"><MagnifyingGlass /><span className="sr-only">搜索客户端</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索客户端名称" /></label>
            <label className="filter-field"><span className="sr-only">筛选状态</span><select value={filter} onChange={(event) => setFilter(event.target.value as ClientFilter)}>{filterOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          </div>

          <div className="client-table" role="table" aria-label="客户端 USB 策略">
            <div className="client-table-header" role="row"><span role="columnheader">客户端名称</span><span role="columnheader">USB 存储访问</span><span role="columnheader">策略状态</span><span role="columnheader">最后联机时间</span><span role="columnheader">操作</span></div>
            <div className="client-table-body" role="rowgroup">
              {filteredClients.length ? filteredClients.map((client) => <ClientPolicyCard key={client.id} client={client} pending={pendingClientId === client.id} uninstallPending={uninstallPendingClientId === client.id} onChange={canChange ? changePolicy : () => setError("只有管理员可以修改策略")} onAuthorizeUninstall={canChange ? authorizeUninstall : undefined} />) : <div className="empty-state"><Desktop /><strong>{clients.length ? "没有符合条件的客户端" : "暂无已注册客户端"}</strong><p>{clients.length ? "调整搜索词或筛选条件后重试。" : "请使用右侧流程添加第一台 Windows 客户端。"}</p></div>}
            </div>
            <div className="table-footer"><span>共 {filteredClients.length} 条</span><div className="pagination"><button disabled aria-label="上一页">‹</button><button className="current-page">1</button><button disabled aria-label="下一页">›</button></div><span>10 条/页</span></div>
          </div>

          {(clientStats.warning + clientStats.pending) > 0 && <div className="anomaly-callout"><WarningCircle weight="fill" /><div><strong>发现 {clientStats.warning + clientStats.pending} 台异常客户端</strong><p>策略状态未完成同步，请优先检查设备连接并重试。</p><button type="button" className="text-button" onClick={() => setFilter("warning")}>查看异常客户端</button></div></div>}
        </section>

        {canChange ? <ClientRegistrationForm defaultServerUrl={defaultServerUrl} onRegister={registerClient} /> : <aside className="registration-panel readonly-panel"><ShieldCheck weight="fill" /><h2>只读访问</h2><p>当前角色可以查看客户端策略，但只有管理员可以注册客户端或修改策略。</p></aside>}
      </div>
    </main>
    {passwordDialogOpen && <ChangePasswordDialog onClose={() => setPasswordDialogOpen(false)} onSubmit={changePassword} />}
    {uninstallAuthorization && <UninstallAuthorizationDialog {...uninstallAuthorization} onClose={() => setUninstallAuthorization(null)} />}
    <footer className="app-footer"><span>© 2026 USB Control</span><span>Windows USB 存储安全管理</span></footer>
  </div>;
}

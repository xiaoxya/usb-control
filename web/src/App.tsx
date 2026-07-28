import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowsClockwise,
  CaretDown,
  CheckCircle,
  Clock,
  Desktop,
  MagnifyingGlass,
  Password,
  ShieldCheck,
  SignOut,
  Users,
  WarningCircle,
  WifiSlash,
} from "@phosphor-icons/react";
import { api, apiBase, type AuditEvent, type AuditFilters, type CopyApproval, type ManagedUser, type Session, type UserRole } from "./api";
import { AuditLogPanel } from "./components/AuditLogPanel";
import { CopyApprovalPanel } from "./components/CopyApprovalPanel";
import {
  ClientPolicyCard,
  getClientHealth,
  type ClientHealth,
  type ManagedClient,
} from "./components/ClientPolicyCard";
import { buildClientConfiguration, ClientRegistrationForm } from "./components/ClientRegistrationForm";
import { ChangePasswordDialog } from "./components/ChangePasswordDialog";
import { UninstallAuthorizationDialog } from "./components/UninstallAuthorizationDialog";
import { roleLabel, UserManagementPanel } from "./components/UserManagementPanel";
import "./styles.css";

type ClientFilter = "all" | ClientHealth;
const clientPageSize = 10;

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
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [auditFilters, setAuditFilters] = useState<AuditFilters>({ category: "all", from: "", to: "" });
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [copyApprovals, setCopyApprovals] = useState<CopyApproval[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ClientFilter>("all");
  const [clientPage, setClientPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingClientId, setPendingClientId] = useState<string | null>(null);
  const [uninstallPendingClientId, setUninstallPendingClientId] = useState<string | null>(null);
  const [approvalPendingId, setApprovalPendingId] = useState<string | null>(null);
  const [userPendingId, setUserPendingId] = useState<string | null>(null);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [userManagementOpen, setUserManagementOpen] = useState(false);
  const [successNotice, setSuccessNotice] = useState("");
  const [uninstallAuthorization, setUninstallAuthorization] = useState<{ clientName: string; token: string; expiresAt: string } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const automaticRefreshInFlight = useRef(false);

  const refresh = useCallback(async (showRefreshing = true) => {
    if (!session) return;
    if (showRefreshing) setRefreshing(true);
    try {
      const canApprove = session.user.role === "admin" || session.user.role === "approver";
      const [latestClients, latestAuditEvents, latestApprovals, latestUsers] = await Promise.all([
        api.clients(),
        api.auditEvents(auditFilters, auditPage),
        canApprove ? api.pendingCopyApprovals() : Promise.resolve([]),
        session.user.role === "admin" ? api.users() : Promise.resolve([]),
      ]);
      setClients(latestClients);
      setAuditEvents(latestAuditEvents.items);
      setAuditTotal(latestAuditEvents.total);
      setCopyApprovals(latestApprovals);
      setUsers(latestUsers);
      setLastUpdated(new Date());
      setError("");
    } finally {
      if (showRefreshing) setRefreshing(false);
    }
  }, [auditFilters, auditPage, session]);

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

  async function changeWriteProtection(id: string, enabled: boolean) {
    if (!session) return;
    setPendingClientId(id);
    setError("");
    try {
      await api.changeWriteProtection(id, enabled);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "只读控制更新失败");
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

  async function createUser(username: string, password: string, role: UserRole) {
    if (!session) throw new Error("登录状态已失效");
    await api.createUser(username, password, role);
    await refresh(false);
    setSuccessNotice(`已创建 ${roleLabel(role)}“${username}”。`);
  }

  async function updateUser(id: string, changes: Partial<Pick<ManagedUser, "role" | "active">>) {
    if (!session) return;
    setUserPendingId(id);
    setError("");
    try {
      const updated = await api.updateUser(id, changes);
      await refresh(false);
      setSuccessNotice(`已更新用户“${updated.username}”。`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "用户更新失败");
    } finally {
      setUserPendingId(null);
    }
  }

  async function deleteUser(id: string) {
    if (!session) return;
    const user = users.find((item) => item.id === id);
    if (!user) return;
    if (!window.confirm(`删除用户“${user.username}”？该用户将无法再登录，但已有操作日志会被保留。`)) return;
    setUserPendingId(id);
    setError("");
    try {
      await api.deleteUser(id);
      await refresh(false);
      setSuccessNotice(`已删除用户“${user.username}”，其历史操作日志已保留。`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "用户删除失败");
    } finally {
      setUserPendingId(null);
    }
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

  async function regenerateClientConfiguration(client: ManagedClient) {
    setError("");
    try {
      if (!window.confirm(`重新生成 ${client.name} 的完整配置会立即使旧客户端配置失效。是否继续？`)) return;
      const registered = await api.regenerateClientConfiguration(client.id);
      const configuration = buildClientConfiguration(registered, apiBase || window.location.origin, 30);
      const url = URL.createObjectURL(new Blob([configuration], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "appsettings.json";
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setSuccessNotice(`${client.name} 的完整配置已下载。请用新版安装包覆盖安装。`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "客户端配置生成失败");
    }
  }

  async function deleteClient(client: ManagedClient) {
    if (!window.confirm(`删除从未联机的客户端“${client.name}”？此操作不可恢复。`)) return;
    setError("");
    try {
      await api.deleteClient(client.id);
      await refresh();
      setSuccessNotice(`已删除 ${client.name}。`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "客户端删除失败");
    }
  }

  async function decideCopyRequest(id: string, approved: boolean) {
    setApprovalPendingId(id);
    setError("");
    try {
      if (approved) await api.approveTask(id);
      else await api.rejectTask(id);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "审批操作失败");
    } finally {
      setApprovalPendingId(null);
    }
  }

  const clientStats = useMemo(() => clients.reduce((stats, client) => {
    stats[getClientHealth(client)] += 1;
    return stats;
  }, { healthy: 0, warning: 0, offline: 0, pending: 0 }), [clients]);

  useEffect(() => {
    if (!session) return;
    const refreshAutomatically = () => {
      if (document.visibilityState !== "visible" || automaticRefreshInFlight.current) return;
      automaticRefreshInFlight.current = true;
      void refresh(false)
        .catch((caught: Error) => setError(caught.message))
        .finally(() => { automaticRefreshInFlight.current = false; });
    };
    const timer = window.setInterval(() => {
      refreshAutomatically();
    }, clientStats.pending > 0 ? 3_000 : 10_000);
    document.addEventListener("visibilitychange", refreshAutomatically);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshAutomatically);
    };
  }, [clientStats.pending, refresh, session]);

  const filteredClients = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return clients.filter((client) => {
      const matchesQuery = !normalizedQuery || client.name.toLocaleLowerCase("zh-CN").includes(normalizedQuery);
      const matchesFilter = filter === "all" || getClientHealth(client) === filter;
      return matchesQuery && matchesFilter;
    });
  }, [clients, filter, query]);

  const clientPageCount = Math.max(1, Math.ceil(filteredClients.length / clientPageSize));
  const visibleClientPages = useMemo(() => {
    if (clientPageCount <= 5) return Array.from({ length: clientPageCount }, (_, index) => index + 1);
    const start = Math.max(2, Math.min(clientPage - 1, clientPageCount - 3));
    const end = Math.min(clientPageCount - 1, start + 2);
    const pages: Array<number | null> = [1];
    if (start > 2) pages.push(null);
    for (let page = start; page <= end; page += 1) pages.push(page);
    if (end < clientPageCount - 1) pages.push(null);
    pages.push(clientPageCount);
    return pages;
  }, [clientPage, clientPageCount]);
  const visibleClients = useMemo(() => {
    const start = (clientPage - 1) * clientPageSize;
    return filteredClients.slice(start, start + clientPageSize);
  }, [clientPage, filteredClients]);

  useEffect(() => {
    if (clientPage > clientPageCount) setClientPage(clientPageCount);
  }, [clientPage, clientPageCount]);

  const latestClient = useMemo(() => clients
    .filter((client) => client.lastSeenAt)
    .sort((a, b) => new Date(b.lastSeenAt!).getTime() - new Date(a.lastSeenAt!).getTime())[0], [clients]);

  async function logout() {
    try {
      await api.logout();
    } finally {
      setSession(null);
      setClients([]);
      setAuditEvents([]);
      setAuditFilters({ category: "all", from: "", to: "" });
      setAuditPage(1);
      setAuditTotal(0);
      setCopyApprovals([]);
      setUsers([]);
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
      <div className="topbar-actions">
        <div className="account-menu">
          <button className="account-menu-trigger" type="button" aria-haspopup="menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen((open) => !open)}>
            <span className="avatar">{initials}</span>
            <span className="user-meta"><strong>{session.user.username}</strong><small>{roleLabel(session.user.role)}</small></span>
            <CaretDown className={accountMenuOpen ? "account-menu-caret open" : "account-menu-caret"} weight="bold" />
          </button>
          {accountMenuOpen && <div className="account-menu-popover" role="menu" aria-label="账户菜单">
            <div className="account-menu-summary"><strong>{session.user.username}</strong><span>{roleLabel(session.user.role)}</span></div>
            {session.user.role === "admin" && <button type="button" role="menuitem" onClick={() => { setAccountMenuOpen(false); setUserManagementOpen(true); }}><Users />用户管理</button>}
            <button type="button" role="menuitem" onClick={() => { setAccountMenuOpen(false); setPasswordDialogOpen(true); }}><Password />修改密码</button>
            <button type="button" role="menuitem" className="account-menu-logout" onClick={() => void logout()}><SignOut />退出登录</button>
          </div>}
        </div>
      </div>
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
            <label className="search-field"><MagnifyingGlass /><span className="sr-only">搜索客户端</span><input value={query} onChange={(event) => { setQuery(event.target.value); setClientPage(1); }} placeholder="搜索客户端名称" /></label>
            <label className="filter-field"><span className="sr-only">筛选状态</span><select value={filter} onChange={(event) => { setFilter(event.target.value as ClientFilter); setClientPage(1); }}>{filterOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          </div>

          <div className="client-table" role="table" aria-label="客户端 USB 策略">
            <div className="client-table-header" role="row"><span role="columnheader">客户端名称</span><span role="columnheader">USB 存储访问</span><span role="columnheader">策略状态</span><span role="columnheader">最后联机时间</span><span role="columnheader">操作</span></div>
            <div className="client-table-body" role="rowgroup">
              {filteredClients.length ? visibleClients.map((client) => <ClientPolicyCard key={client.id} client={client} pending={pendingClientId === client.id} uninstallPending={uninstallPendingClientId === client.id} onChange={canChange ? changePolicy : () => setError("只有管理员可以修改策略")} onChangeWriteProtection={canChange ? changeWriteProtection : () => setError("只有管理员可以修改策略")} onAuthorizeUninstall={canChange ? authorizeUninstall : undefined} onRegenerateConfiguration={canChange ? regenerateClientConfiguration : undefined} onDelete={canChange ? deleteClient : undefined} />) : <div className="empty-state"><Desktop /><strong>{clients.length ? "没有符合条件的客户端" : "暂无已注册客户端"}</strong><p>{clients.length ? "调整搜索词或筛选条件后重试。" : "请使用右侧流程添加第一台 Windows 客户端。"}</p></div>}
            </div>
            <div className="table-footer"><span>共 {filteredClients.length} 条</span><div className="pagination" aria-label="客户端列表分页"><button type="button" disabled={clientPage <= 1} onClick={() => setClientPage((page) => page - 1)} aria-label="上一页">‹</button>{visibleClientPages.map((page, index) => page === null ? <span className="pagination-ellipsis" key={`ellipsis-${index}`} aria-hidden="true">…</span> : <button type="button" key={page} className={page === clientPage ? "current-page" : ""} aria-current={page === clientPage ? "page" : undefined} aria-label={`第 ${page} 页（共 ${clientPageCount} 页）`} onClick={() => setClientPage(page)}>{page}</button>)}<button type="button" disabled={clientPage >= clientPageCount} onClick={() => setClientPage((page) => page + 1)} aria-label="下一页">›</button></div><span>{clientPageSize} 条/页</span></div>
          </div>

          {clientStats.pending > 0 && <div className="sync-callout"><Clock weight="fill" /><div><strong>{clientStats.pending} 台客户端正在同步策略</strong><p>通常需要 5–10 秒；如持续显示同步中，请检查客户端服务是否正在运行。</p></div></div>}
          {clientStats.warning > 0 && <div className="anomaly-callout"><WarningCircle weight="fill" /><div><strong>发现 {clientStats.warning} 台异常客户端</strong><p>策略未能完成同步，请检查设备连接和 Windows 客户端服务。</p><button type="button" className="text-button" onClick={() => { setFilter("warning"); setClientPage(1); }}>查看异常客户端</button></div></div>}
        </section>

        {canChange ? <ClientRegistrationForm defaultServerUrl={defaultServerUrl} onRegister={registerClient} /> : <aside className="registration-panel readonly-panel"><ShieldCheck weight="fill" /><h2>只读访问</h2><p>当前角色可以查看客户端策略，但只有管理员可以注册客户端或修改策略。</p></aside>}
      </div>
      {(session.user.role === "admin" || session.user.role === "approver") && <CopyApprovalPanel approvals={copyApprovals} pendingId={approvalPendingId} onApprove={(id) => void decideCopyRequest(id, true)} onReject={(id) => void decideCopyRequest(id, false)} />}
      <AuditLogPanel events={auditEvents} filters={auditFilters} total={auditTotal} page={auditPage} onFiltersChange={(filters) => { setAuditFilters(filters); setAuditPage(1); }} onPageChange={setAuditPage} />
    </main>
    {userManagementOpen && <UserManagementPanel users={users} currentUserId={session.user.id} pendingId={userPendingId} onClose={() => setUserManagementOpen(false)} onCreate={createUser} onUpdate={updateUser} onDelete={deleteUser} />}
    {passwordDialogOpen && <ChangePasswordDialog onClose={() => setPasswordDialogOpen(false)} onSubmit={changePassword} />}
    {uninstallAuthorization && <UninstallAuthorizationDialog {...uninstallAuthorization} onClose={() => setUninstallAuthorization(null)} />}
    <footer className="app-footer"><span>© 2026 USB Control</span><span>Windows USB 存储安全管理</span></footer>
  </div>;
}

import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, type Session } from "./api";
import { ClientPolicyCard, type ManagedClient } from "./components/ClientPolicyCard";
import "./styles.css";

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [clients, setClients] = useState<ManagedClient[]>([]);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => { if (session) setClients(await api.clients(session.token)); }, [session]);
  useEffect(() => { void refresh().catch((e: Error) => setError(e.message)); }, [refresh]);
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const fields = new FormData(event.currentTarget);
    try { setSession(await api.login(String(fields.get("username")), String(fields.get("password")))); }
    catch (e) { setError(e instanceof Error ? e.message : "登录失败"); }
  }
  async function changePolicy(id: string, enabled: boolean) {
    if (!session) return;
    try { await api.changePolicy(session.token, id, enabled); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "策略更新失败"); }
  }
  if (!session) return <main className="login"><h1>USB Control</h1><p>集中管理 Windows USB 存储访问</p><form onSubmit={login}><label>用户名<input name="username" defaultValue="admin" required /></label><label>密码<input name="password" type="password" required /></label><button className="primary-button">登录</button>{error && <p role="alert">{error}</p>}</form></main>;
  const canChange = session.user.role === "admin";
  return <main><header><div><h1>USB Control</h1><p>已登录：{session.user.username}（{session.user.role}）</p></div><button onClick={() => setSession(null)}>退出</button></header><section><h2>客户端 USB 存储策略</h2><p>禁用仅影响 USB 大容量存储，不会禁用键盘、鼠标等外设。</p>{error && <p role="alert">{error}</p>}{clients.length ? clients.map((client) => <ClientPolicyCard key={client.id} client={client} onChange={canChange ? changePolicy : () => setError("只有管理员可以修改策略")} />) : <p>暂无已注册客户端。</p>}</section></main>;
}

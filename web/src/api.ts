import type { ManagedClient } from "./components/ClientPolicyCard";
const base = import.meta.env.VITE_API_URL ?? "http://localhost:3000";
export type Session = { token: string; user: { id: string; username: string; role: "admin" | "operator" | "approver" } };
async function request<T>(path: string, token?: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base}${path}`, { ...init, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...init?.headers } });
  if (!response.ok) throw new Error((await response.json().catch(() => ({ message: response.statusText }))).message ?? "请求失败");
  return response.json() as Promise<T>;
}
export const api = {
  login: (username: string, password: string) => request<Session>("/api/auth/login", undefined, { method: "POST", body: JSON.stringify({ username, password }) }),
  clients: (token: string) => request<ManagedClient[]>("/api/clients", token),
  changePolicy: (token: string, id: string, usbStorageEnabled: boolean) => request<ManagedClient>(`/api/clients/${id}/policy`, token, { method: "POST", body: JSON.stringify({ usbStorageEnabled }) }),
};

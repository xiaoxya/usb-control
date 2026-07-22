import type { ManagedClient } from "./components/ClientPolicyCard";
export const apiBase = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
export type Session = { user: { id: string; username: string; role: "admin" | "operator" | "approver" } };
export type RegisteredClient = { clientId: string; name: string; apiKey: string };
export type UninstallAuthorization = { token: string; expiresAt: string };
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, { ...init, credentials: "include", headers: { "content-type": "application/json", ...init?.headers } });
  if (!response.ok) throw new Error((await response.json().catch(() => ({ message: response.statusText }))).message ?? "请求失败");
  return response.json() as Promise<T>;
}
export const api = {
  login: (username: string, password: string) => request<Session>("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  session: () => request<Session>("/api/auth/session"),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST", body: JSON.stringify({}) }),
  changePassword: (currentPassword: string, newPassword: string) => request<Session>("/api/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),
  clients: () => request<ManagedClient[]>("/api/clients"),
  registerClient: (name: string) => request<RegisteredClient>("/api/clients/register", { method: "POST", body: JSON.stringify({ name }) }),
  changePolicy: (id: string, usbStorageEnabled: boolean) => request<ManagedClient>(`/api/clients/${id}/policy`, { method: "POST", body: JSON.stringify({ usbStorageEnabled }) }),
  createUninstallAuthorization: (id: string) => request<UninstallAuthorization>(`/api/clients/${id}/uninstall-token`, { method: "POST", body: JSON.stringify({}) }),
};

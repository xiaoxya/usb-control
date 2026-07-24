import type { ManagedClient } from "./components/ClientPolicyCard";
export const apiBase = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
export type UserRole = "admin" | "approver" | "auditor";
export type Session = { user: { id: string; username: string; role: UserRole } };
export type ManagedUser = { id: string; username: string; role: UserRole; active: boolean; createdAt: string; lastLoginAt: string | null };
export type RegisteredClient = { clientId: string; name: string; apiKey: string; requestToken: string };
export type UninstallAuthorization = { token: string; expiresAt: string };
export type AuditEvent = {
  id: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
  clientId: string | null;
  clientName: string | null;
  actorUsername: string | null;
};
export type CopyApproval = {
  id: string;
  clientId: string;
  clientName: string;
  kind: "usb_copy" | "usb_write_access";
  sourcePath: string | null;
  destinationPath: string | null;
  createdAt: string;
};
export type AuditFilters = {
  category: "all" | "policy" | "copy" | "device" | "write";
  from: string;
  to: string;
};
export type AuditEventPage = { items: AuditEvent[]; total: number; page: number; pageSize: number };
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(`${apiBase}${path}`, { ...init, credentials: "include", headers });
  if (!response.ok) throw new Error((await response.json().catch(() => ({ message: response.statusText }))).message ?? "请求失败");
  return response.json() as Promise<T>;
}
export const api = {
  login: (username: string, password: string) => request<Session>("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  session: () => request<Session>("/api/auth/session"),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST", body: JSON.stringify({}) }),
  changePassword: (currentPassword: string, newPassword: string) => request<Session>("/api/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),
  users: () => request<ManagedUser[]>("/api/users"),
  createUser: (username: string, password: string, role: UserRole) => request<ManagedUser>("/api/users", { method: "POST", body: JSON.stringify({ username, password, role }) }),
  updateUser: (id: string, changes: Partial<Pick<ManagedUser, "role" | "active">>) => request<ManagedUser>(`/api/users/${id}`, { method: "PATCH", body: JSON.stringify(changes) }),
  deleteUser: (id: string) => request<{ ok: true }>(`/api/users/${id}`, { method: "DELETE" }),
  clients: () => request<ManagedClient[]>("/api/clients"),
  auditEvents: (filters: AuditFilters, page: number) => {
    const query = new URLSearchParams({ page: String(page), category: filters.category });
    if (filters.from) query.set("from", filters.from);
    if (filters.to) query.set("to", filters.to);
    return request<AuditEventPage>(`/api/audit-events?${query}`);
  },
  pendingCopyApprovals: () => request<CopyApproval[]>("/api/tasks/pending-copy-approvals"),
  registerClient: (name: string) => request<RegisteredClient>("/api/clients/register", { method: "POST", body: JSON.stringify({ name }) }),
  changePolicy: (id: string, usbStorageEnabled: boolean) => request<ManagedClient>(`/api/clients/${id}/policy`, { method: "POST", body: JSON.stringify({ usbStorageEnabled }) }),
  changeWriteProtection: (id: string, usbWriteProtected: boolean) => request<{ id: string; usbWriteProtected: boolean; policyVersion: number }>(`/api/clients/${id}/write-protection`, { method: "POST", body: JSON.stringify({ usbWriteProtected }) }),
  createUninstallAuthorization: (id: string) => request<UninstallAuthorization>(`/api/clients/${id}/uninstall-token`, { method: "POST", body: JSON.stringify({}) }),
  regenerateClientConfiguration: (id: string) => request<RegisteredClient>(`/api/clients/${id}/regenerate-configuration`, { method: "POST", body: JSON.stringify({}) }),
  deleteClient: (id: string) => request<{ ok: true }>(`/api/clients/${id}`, { method: "DELETE" }),
  approveTask: (id: string) => request<{ state: "queued" }>(`/api/tasks/${id}/approve`, { method: "POST", body: JSON.stringify({}) }),
  rejectTask: (id: string, reason?: string) => request<{ state: "rejected" }>(`/api/tasks/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }),
};

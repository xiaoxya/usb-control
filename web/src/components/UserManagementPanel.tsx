import { FormEvent, useEffect, useState } from "react";
import { CheckCircle, Trash, UserPlus, Users, X, XCircle } from "@phosphor-icons/react";
import type { ManagedUser, UserRole } from "../api";

interface UserManagementPanelProps {
  users: ManagedUser[];
  currentUserId: string;
  pendingId?: string | null;
  onClose: () => void;
  onCreate: (username: string, password: string, role: UserRole) => Promise<void>;
  onUpdate: (id: string, changes: Partial<Pick<ManagedUser, "role" | "active">>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const roleOptions: Array<{ value: UserRole; label: string; description: string }> = [
  { value: "admin", label: "管理员", description: "管理用户、客户端和策略" },
  { value: "approver", label: "审批员", description: "仅审批 USB 写入申请" },
  { value: "auditor", label: "只读审计员", description: "仅查看客户端与日志" },
];

export function roleLabel(role: UserRole) {
  return roleOptions.find((option) => option.value === role)?.label ?? role;
}

export function UserManagementPanel({ users, currentUserId, pendingId, onClose, onCreate, onUpdate, onDelete }: UserManagementPanelProps) {
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setError("");
    setCreating(true);
    try {
      await onCreate(String(fields.get("username")).trim(), String(fields.get("password")), String(fields.get("role")) as UserRole);
      form.reset();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "创建用户失败");
    } finally {
      setCreating(false);
    }
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal-card user-management-dialog" role="dialog" aria-modal="true" aria-labelledby="users-title">
      <div className="modal-heading">
        <span className="modal-icon"><Users weight="fill" /></span>
        <div><h2 id="users-title">用户与权限</h2><p>创建账号、分配角色或立即停用账号。</p></div>
        <button type="button" className="icon-button" aria-label="关闭用户管理" onClick={onClose}><X /></button>
      </div>
      <div className="user-management-content">
        <div className="user-management-toolbar"><p>仅管理员可管理用户。当前启用 <strong>{users.filter((user) => user.active).length}</strong> 个账号。</p></div>
        <div className="role-guide">{roleOptions.map((role) => <div key={role.value}><strong>{role.label}</strong><span>{role.description}</span></div>)}</div>
        <div className="user-management-grid">
      <form className="user-create-form" onSubmit={createUser}>
        <h3><UserPlus weight="fill" />添加用户</h3>
        <label>用户名<input name="username" required minLength={2} maxLength={64} pattern="[\u4E00-\u9FFFA-Za-z0-9._·-]{2,64}" autoComplete="username" placeholder="例如：张伟 或 security.approver" /></label>
        <label>初始密码<input name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" placeholder="至少 8 位" /></label>
        <label>角色<select name="role" defaultValue="approver">{roleOptions.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}</select></label>
        {error && <p className="inline-alert" role="alert">{error}</p>}
        <button className="primary-button" disabled={creating}>{creating ? "正在创建…" : <><UserPlus weight="fill" />创建用户</>}</button>
      </form>
      <div className="user-list" role="list" aria-label="用户列表">
        {users.map((user) => {
          const isSelf = user.id === currentUserId;
          const pending = pendingId === user.id;
          return <article className={`user-row ${user.active ? "" : "inactive"}`} key={user.id} role="listitem">
            <span className="user-avatar">{user.username.slice(0, 2).toUpperCase()}</span>
            <div className="user-main"><div><strong>{user.username}{isSelf && <small>当前账号</small>}</strong><span>{user.active ? "已启用" : "已停用"} · 最近登录：{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("zh-CN") : "从未"}</span></div></div>
            <div className="user-controls">
              <label className="user-role-select"><span className="sr-only">{user.username} 的角色</span><select value={user.role} disabled={pending || isSelf} aria-busy={pending || undefined} title={isSelf ? "当前登录账号不能修改自己的角色" : pending ? "正在保存角色…" : undefined} onChange={(event) => void onUpdate(user.id, { role: event.target.value as UserRole })}>{roleOptions.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}</select></label>
              <div className="user-actions">
                <button type="button" className={`secondary-button user-status-button ${user.active ? "danger" : ""}`} disabled={pending || isSelf} aria-busy={pending || undefined} title={isSelf ? "当前登录账号不能停用自己" : pending ? "正在保存…" : undefined} onClick={() => void onUpdate(user.id, { active: !user.active })}>{user.active ? <><XCircle />停用</> : <><CheckCircle />启用</>}</button>
                <button type="button" className="secondary-button user-delete-button" aria-label={`删除 ${user.username}`} disabled={pending || isSelf} title={isSelf ? "当前登录账号不能删除自己" : pending ? "正在保存…" : "删除用户，但保留其历史操作日志"} onClick={() => void onDelete(user.id)}><Trash />删除</button>
              </div>
            </div>
          </article>;
        })}
      </div>
        </div>
      </div>
    </section>
  </div>;
}

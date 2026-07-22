import { FormEvent, useState } from "react";
import { Key, X } from "@phosphor-icons/react";

interface ChangePasswordDialogProps {
  onClose: () => void;
  onSubmit: (currentPassword: string, newPassword: string) => Promise<void>;
}

export function ChangePasswordDialog({ onClose, onSubmit }: ChangePasswordDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const currentPassword = String(fields.get("currentPassword"));
    const newPassword = String(fields.get("newPassword"));
    const confirmPassword = String(fields.get("confirmPassword"));
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setPending(true);
    setError("");
    try {
      await onSubmit(currentPassword, newPassword);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "密码修改失败");
      setPending(false);
    }
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="password-dialog-title">
      <div className="modal-heading"><span className="modal-icon"><Key weight="fill" /></span><div><h2 id="password-dialog-title">修改登录密码</h2><p>修改成功后，其他设备上的登录会话将立即失效。</p></div><button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X /></button></div>
      <form className="modal-form" onSubmit={submit}>
        <label>当前密码<input name="currentPassword" type="password" required autoComplete="current-password" /></label>
        <label>新密码<input name="newPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /><small>至少 12 个字符，建议使用不重复的长密码。</small></label>
        <label>确认新密码<input name="confirmPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /></label>
        {error && <p className="inline-alert" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={pending}>取消</button><button className="primary-button" disabled={pending}>{pending ? "正在修改…" : "确认修改"}</button></div>
      </form>
    </section>
  </div>;
}

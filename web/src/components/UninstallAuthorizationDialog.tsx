import { useState } from "react";
import { Check, Copy, ShieldWarning, X } from "@phosphor-icons/react";

interface UninstallAuthorizationDialogProps {
  clientName: string;
  token: string;
  expiresAt: string;
  onClose: () => void;
}

export function UninstallAuthorizationDialog({ clientName, token, expiresAt, onClose }: UninstallAuthorizationDialogProps) {
  const [copied, setCopied] = useState(false);

  async function copyToken() {
    await navigator.clipboard.writeText(token);
    setCopied(true);
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="uninstall-dialog-title">
      <div className="modal-heading warning"><span className="modal-icon"><ShieldWarning weight="fill" /></span><div><h2 id="uninstall-dialog-title">客户端卸载授权</h2><p>仅用于卸载“{clientName}”，使用一次后立即失效。</p></div><button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X /></button></div>
      <div className="authorization-body">
        <p className="security-callout">请只将此授权码提供给负责卸载的管理员。关闭窗口后，管理台不会再次显示该授权码。</p>
        <label>一次性卸载授权码</label>
        <div className="token-display"><code>{token}</code><button type="button" className="secondary-button" onClick={() => void copyToken()}>{copied ? <Check /> : <Copy />}{copied ? "已复制" : "复制"}</button></div>
        <small>有效期至 {new Date(expiresAt).toLocaleString("zh-CN")}（约 10 分钟）</small>
      </div>
      <div className="modal-actions"><button type="button" className="primary-button" onClick={onClose}>我已保存，关闭</button></div>
    </section>
  </div>;
}

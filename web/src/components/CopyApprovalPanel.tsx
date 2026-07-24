import { CheckCircle, Copy, XCircle } from "@phosphor-icons/react";
import type { CopyApproval } from "../api";

interface CopyApprovalPanelProps {
  approvals: CopyApproval[];
  pendingId?: string | null;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}

export function CopyApprovalPanel({ approvals, pendingId, onApprove, onReject }: CopyApprovalPanelProps) {
  return <section className="approval-panel" aria-labelledby="approval-title">
    <div className="section-heading approval-heading">
      <div><h2 id="approval-title">USB 写入审批</h2><p>只读控制启用时，批准会临时开放该客户端的 USB 写入权限 10 分钟。</p></div>
      <span className="approval-count">{approvals.length} 项待办</span>
    </div>
    {approvals.length ? <div className="approval-list">{approvals.map((approval) => <article className="approval-row" key={approval.id}>
      <span className="approval-icon"><Copy weight="fill" /></span>
      <div className="approval-main">
        <strong>客户端：{approval.clientName}</strong>
        {approval.kind === "usb_write_access" ? <span>申请临时 USB 写入权限</span> : <><code title={approval.sourcePath ?? ""}>{approval.sourcePath}</code><span>复制到</span><code title={approval.destinationPath ?? ""}>{approval.destinationPath}</code></>}
        <small>{new Date(approval.createdAt).toLocaleString("zh-CN")}</small>
      </div>
      <div className="approval-actions">
        <button className="secondary-button" type="button" disabled={pendingId === approval.id} onClick={() => onReject(approval.id)}><XCircle />拒绝</button>
        <button className="primary-button" type="button" disabled={pendingId === approval.id} onClick={() => onApprove(approval.id)}><CheckCircle weight="fill" />{pendingId === approval.id ? "处理中…" : "批准"}</button>
      </div>
    </article>)}</div> : <p className="approval-empty">当前没有待审批的 USB 写入请求。</p>}
  </section>;
}

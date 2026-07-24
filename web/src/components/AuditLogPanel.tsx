import {
  CheckCircle,
  ClockCounterClockwise,
  Power,
  WarningCircle,
  Usb,
} from "@phosphor-icons/react";
import type { AuditEvent, AuditFilters } from "../api";

const appliedStateLabels: Record<string, string> = {
  enabled: "客户端已启用 USB 存储",
  disabled: "客户端已禁用 USB 存储",
  enable_failed: "客户端启用 USB 存储失败",
  disable_pending_busy: "USB 设备占用，等待禁用",
};

export function describeAuditEvent(event: AuditEvent) {
  if (event.eventType === "usb_policy_requested") {
    return event.payload.usbStorageEnabled === true ? "请求启用 USB 存储" : "请求禁用 USB 存储";
  }
  if (event.eventType === "usb_write_protection_requested") return event.payload.usbWriteProtected === true ? "请求启用 USB 只读控制" : "请求关闭 USB 只读控制";
  if (event.eventType === "usb_copy_requested") return "用户请求 USB 文件复制";
  if (event.eventType === "usb_copy_approved") return "已批准 USB 文件复制";
  if (event.eventType === "usb_copy_rejected") return "已拒绝 USB 文件复制";
  if (event.eventType === "usb_copy_completed") return event.payload.state === "succeeded" ? "USB 文件复制完成" : "USB 文件复制失败";
  if (event.eventType === "usb_write_access_requested") return `客户端 ${String(event.payload.clientName ?? "未知客户端")} 申请临时 USB 写入`;
  if (event.eventType === "usb_write_access_approved") return "已批准临时 USB 写入";
  if (event.eventType === "usb_write_access_rejected") return "已拒绝临时 USB 写入";
  if (event.eventType === "usb_write_access_granted") return event.payload.state === "succeeded" ? "客户端已临时开放 USB 写入" : "临时 USB 写入开放失败";
  if (event.eventType === "user_created") return `创建用户：${String(event.payload.username ?? "未知用户")}`;
  if (event.eventType === "user_updated") return `更新用户：${String(event.payload.username ?? "未知用户")}`;
  if (event.eventType === "usb_file_written") return `检测到 USB 文件写入：${String(event.payload.fileName ?? "未知文件")}`;
  if (event.eventType === "usb_device_inserted") return `检测到 USB 存储接入：${String(event.payload.deviceName ?? "未知设备")}`;
  if (event.eventType === "usb_device_removed") return `检测到 USB 存储拔出：${String(event.payload.deviceName ?? "未知设备")}`;
  const state = typeof event.payload.state === "string" ? event.payload.state : "unknown";
  return appliedStateLabels[state] ?? `客户端上报未知状态：${state}`;
}

function eventTone(event: AuditEvent) {
  if (event.eventType === "usb_policy_requested" || event.eventType === "usb_write_protection_requested" || event.eventType === "usb_copy_requested" || event.eventType === "usb_write_access_requested") return "requested";
  if (event.eventType === "usb_copy_approved" || event.eventType === "usb_write_access_approved" || (event.eventType === "usb_copy_completed" && event.payload.state === "succeeded") || (event.eventType === "usb_write_access_granted" && event.payload.state === "succeeded")) return "succeeded";
  if (event.eventType === "usb_device_inserted" || event.eventType === "usb_device_removed") return "requested";
  if (event.eventType === "usb_file_written") return "succeeded";
  return event.payload.state === "enabled" || event.payload.state === "disabled" ? "succeeded" : "warning";
}

function EventIcon({ event }: { event: AuditEvent }) {
  const tone = eventTone(event);
  if (event.eventType === "usb_device_inserted" || event.eventType === "usb_device_removed") return <Usb weight="fill" />;
  if (tone === "succeeded") return <CheckCircle weight="fill" />;
  if (tone === "warning") return <WarningCircle weight="fill" />;
  return <Power weight="fill" />;
}

export function AuditLogPanel({ events, filters, total, page, onFiltersChange, onPageChange }: { events: AuditEvent[]; filters: AuditFilters; total: number; page: number; onFiltersChange: (filters: AuditFilters) => void; onPageChange: (page: number) => void }) {
  const pageSize = 30;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  return <section className="audit-panel" aria-labelledby="audit-title">
    <div className="section-heading audit-heading">
      <div>
        <h2 id="audit-title">USB 操作日志</h2>
        <p>记录管理员策略操作和 Windows 客户端执行结果，显示全部日志，每页最多 30 条</p>
      </div>
      <span className="audit-count">共 {total} 条记录</span>
    </div>
    <div className="audit-filters" aria-label="日志筛选">
      <label>操作分类<select value={filters.category} onChange={(event) => onFiltersChange({ ...filters, category: event.target.value as AuditFilters["category"] })}><option value="all">全部操作</option><option value="policy">策略操作</option><option value="copy">复制审批</option><option value="device">设备拔插</option><option value="write">文件写入</option></select></label>
      <label>开始日期<input type="date" value={filters.from} onChange={(event) => onFiltersChange({ ...filters, from: event.target.value })} /></label>
      <label>结束日期<input type="date" value={filters.to} onChange={(event) => onFiltersChange({ ...filters, to: event.target.value })} /></label>
      <button type="button" className="secondary-button audit-reset" disabled={filters.category === "all" && !filters.from && !filters.to} onClick={() => onFiltersChange({ category: "all", from: "", to: "" })}>清除筛选</button>
    </div>

    {events.length ? <div className="audit-list">
      {events.map((event) => {
        const detail = typeof event.payload.detail === "string" ? event.payload.detail : event.eventType === "usb_file_written"
          ? `文件格式：${String(event.payload.extension || "无扩展名")} · 路径：${String(event.payload.relativePath ?? "未知")}`
          : "";
        const tone = eventTone(event);
        return <article className="audit-row" key={event.id}>
          <span className={`audit-icon ${tone}`}><EventIcon event={event} /></span>
          <div className="audit-main">
            <div className="audit-title-line">
              <strong>{describeAuditEvent(event)}</strong>
              <span className={`audit-badge ${tone}`}>{event.eventType.includes("copy") || event.eventType.includes("write_access") ? "写入审批" : event.eventType === "usb_file_written" ? "文件写入" : event.eventType.startsWith("usb_device_") ? "设备事件" : event.eventType === "usb_policy_requested" || event.eventType === "usb_write_protection_requested" ? "策略下发" : "执行结果"}</span>
            </div>
            <p><span>{event.clientName ?? "已删除客户端"}</span><span>操作来源：{event.actorUsername ?? "Windows 客户端"}</span></p>
            {(detail || Array.isArray(event.payload.volumes)) && <small title={detail}>{detail || `卷：${(event.payload.volumes as string[]).join("、") || "未识别"}`}</small>}
          </div>
          <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString("zh-CN", {
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })}</time>
        </article>;
      })}
    </div> : <div className="audit-empty"><ClockCounterClockwise /><strong>暂无 USB 操作日志</strong><p>修改客户端 USB 策略后，操作和执行结果会显示在这里。</p></div>}
    {total > 0 && <nav className="audit-pagination" aria-label="USB 操作日志分页">
      <button type="button" className="secondary-button" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>上一页</button>
      <span>第 {page} / {pageCount} 页</span>
      <button type="button" className="secondary-button" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>下一页</button>
    </nav>}
  </section>;
}

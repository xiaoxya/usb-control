import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AuditEvent, AuditFilters } from "../api";
import { AuditLogPanel, describeAuditEvent } from "./AuditLogPanel";

const baseEvent: AuditEvent = {
  id: "event-1",
  eventType: "usb_policy_requested",
  payload: { usbStorageEnabled: false },
  createdAt: "2026-07-23T04:00:00.000Z",
  clientId: "client-1",
  clientName: "财务部-PC-01",
  actorUsername: "admin",
};
const defaultFilters: AuditFilters = { category: "all", from: "", to: "" };

describe("AuditLogPanel", () => {
  it("describes an administrator policy request", () => {
    expect(describeAuditEvent(baseEvent)).toBe("请求禁用 USB 存储");
    render(<AuditLogPanel events={[baseEvent]} filters={defaultFilters} total={1} page={1} onFiltersChange={() => {}} onPageChange={() => {}} />);
    expect(screen.getByText("财务部-PC-01")).toBeInTheDocument();
    expect(screen.getByText("操作来源：admin")).toBeInTheDocument();
  });

  it("shows a client failure and its detail", () => {
    const failure: AuditEvent = {
      ...baseEvent,
      id: "event-2",
      eventType: "usb_policy_applied",
      actorUsername: null,
      payload: { state: "disable_pending_busy", detail: "E: volume is busy" },
    };
    render(<AuditLogPanel events={[failure]} filters={defaultFilters} total={1} page={1} onFiltersChange={() => {}} onPageChange={() => {}} />);
    expect(screen.getByText("USB 设备占用，等待禁用")).toBeInTheDocument();
    expect(screen.getByText("E: volume is busy")).toBeInTheDocument();
    expect(screen.getByText("操作来源：Windows 客户端")).toBeInTheDocument();
  });
});

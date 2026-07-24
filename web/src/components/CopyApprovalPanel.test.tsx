import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CopyApprovalPanel } from "./CopyApprovalPanel";

describe("CopyApprovalPanel", () => {
  it("shows the approved paths and forwards an approval decision", () => {
    const onApprove = vi.fn();
    render(<CopyApprovalPanel approvals={[{
      id: "task-1", clientId: "client-1", clientName: "Finance PC",
      kind: "usb_copy", sourcePath: "E:\\report.xlsx", destinationPath: "C:\\Users\\Finance\\Documents", createdAt: "2026-07-24T01:00:00.000Z",
    }]} onApprove={onApprove} onReject={vi.fn()} />);

    expect(screen.getByText("E:\\report.xlsx")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "批准" }));
    expect(onApprove).toHaveBeenCalledWith("task-1");
  });
});

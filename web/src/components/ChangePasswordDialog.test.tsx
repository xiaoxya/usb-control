import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChangePasswordDialog } from "./ChangePasswordDialog";

describe("ChangePasswordDialog", () => {
  afterEach(cleanup);

  it("rejects mismatched confirmation before submitting", async () => {
    const onSubmit = vi.fn();
    render(<ChangePasswordDialog onClose={vi.fn()} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByLabelText("当前密码"), { target: { value: "old-password-123" } });
    fireEvent.change(screen.getByLabelText(/^新密码/), { target: { value: "new-password-123" } });
    fireEvent.change(screen.getByLabelText("确认新密码"), { target: { value: "different-password" } });
    fireEvent.click(screen.getByRole("button", { name: "确认修改" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("两次输入的新密码不一致");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits the current and replacement passwords", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ChangePasswordDialog onClose={vi.fn()} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByLabelText("当前密码"), { target: { value: "old-password-123" } });
    fireEvent.change(screen.getByLabelText(/^新密码/), { target: { value: "new-password-123" } });
    fireEvent.change(screen.getByLabelText("确认新密码"), { target: { value: "new-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "确认修改" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("old-password-123", "new-password-123"));
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ClientPolicyCard } from "./ClientPolicyCard";

describe("ClientPolicyCard", () => {
  it("shows the current storage policy and sends a toggle", () => {
    const onChange = vi.fn();
    render(
      <ClientPolicyCard
        client={{ id: "c-1", name: "Packing PC", usbStorageEnabled: true, usbWriteProtected: false, policyState: "enabled" }}
        onChange={onChange}
        onChangeWriteProtection={vi.fn()}
      />,
    );

    expect(screen.getByText("USB 存储已启用")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Packing PC USB 存储已启用" }));
    expect(onChange).toHaveBeenCalledWith("c-1", false);
    expect(screen.queryByRole("button", { name: "策略设置" })).not.toBeInTheDocument();
  });

  it("requests a one-time uninstall authorization", () => {
    const client = { id: "c-1", name: "Packing PC", usbStorageEnabled: true, usbWriteProtected: false, policyState: "enabled" };
    const onAuthorizeUninstall = vi.fn();
    render(<ClientPolicyCard client={client} onChange={vi.fn()} onChangeWriteProtection={vi.fn()} onAuthorizeUninstall={onAuthorizeUninstall} />);

    fireEvent.click(screen.getByRole("button", { name: "生成 Packing PC 的卸载授权码" }));
    expect(onAuthorizeUninstall).toHaveBeenCalledWith(client);
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ClientPolicyCard } from "./ClientPolicyCard";

describe("ClientPolicyCard", () => {
  it("shows the current storage policy and sends a toggle", () => {
    const onChange = vi.fn();
    render(
      <ClientPolicyCard
        client={{ id: "c-1", name: "Packing PC", usbStorageEnabled: true, policyState: "enabled" }}
        onChange={onChange}
      />,
    );

    expect(screen.getByText("USB 存储已启用")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "禁用 USB 存储" }));
    expect(onChange).toHaveBeenCalledWith("c-1", false);
  });

  it("requests a one-time uninstall authorization", () => {
    const client = { id: "c-1", name: "Packing PC", usbStorageEnabled: true, policyState: "enabled" };
    const onAuthorizeUninstall = vi.fn();
    render(<ClientPolicyCard client={client} onChange={vi.fn()} onAuthorizeUninstall={onAuthorizeUninstall} />);

    fireEvent.click(screen.getByRole("button", { name: "生成 Packing PC 的卸载授权码" }));
    expect(onAuthorizeUninstall).toHaveBeenCalledWith(client);
  });
});

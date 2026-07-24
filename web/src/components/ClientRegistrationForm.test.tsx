import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildClientConfiguration, ClientRegistrationForm } from "./ClientRegistrationForm";

describe("ClientRegistrationForm", () => {
  it("registers a client and generates its appsettings configuration", async () => {
    const onRegister = vi.fn().mockResolvedValue({
      clientId: "d0eb6f4a-fc4f-49a8-b404-013998a54f2c",
      name: "Finance PC",
      apiKey: "generated-client-api-key-that-is-long-enough",
      requestToken: "generated-request-token-that-is-long-enough",
    });
    render(<ClientRegistrationForm defaultServerUrl="https://usb.example.test" onRegister={onRegister} />);

    fireEvent.change(screen.getByLabelText("客户端名称"), { target: { value: "Finance PC" } });
    fireEvent.click(screen.getByRole("button", { name: "生成客户端配置" }));

    await waitFor(() => expect(onRegister).toHaveBeenCalledWith("Finance PC"));
    expect(await screen.findByText("注册成功：Finance PC")).toBeInTheDocument();
    expect((screen.getByLabelText("客户端配置") as HTMLTextAreaElement).value).toContain("https://usb.example.test");
  });

  it("normalizes the server URL in downloaded configuration", () => {
    const configuration = buildClientConfiguration(
      { clientId: "client-id", name: "PC", apiKey: "api-key", requestToken: "request-token" },
      "https://usb.example.test/",
      30,
    );
    expect(JSON.parse(configuration).UsbControl).toEqual({
      ServerUrl: "https://usb.example.test",
      ClientId: "client-id",
      ApiKey: "api-key",
      RequestToken: "request-token",
      PolicyPollSeconds: 30,
    });
  });
});

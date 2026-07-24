import { FormEvent, useState } from "react";
import {
  CaretDown,
  CaretUp,
  Check,
  DownloadSimple,
  Info,
  LockSimple,
} from "@phosphor-icons/react";
import type { RegisteredClient } from "../api";

interface ClientRegistrationFormProps {
  defaultServerUrl: string;
  onRegister: (name: string) => Promise<RegisteredClient>;
}

export function buildClientConfiguration(
  client: RegisteredClient,
  serverUrl: string,
  policyPollSeconds: number,
) {
  return JSON.stringify({
    UsbControl: {
      ServerUrl: serverUrl.replace(/\/$/, ""),
      ClientId: client.clientId,
      ClientName: client.name,
      ApiKey: client.apiKey,
      RequestToken: client.requestToken,
      PolicyPollSeconds: policyPollSeconds,
    },
  }, null, 2);
}

export function ClientRegistrationForm({ defaultServerUrl, onRegister }: ClientRegistrationFormProps) {
  const [registered, setRegistered] = useState<RegisteredClient | null>(null);
  const [configuration, setConfiguration] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setRegistered(null);
    setConfiguration("");
    setDownloaded(false);
    setSubmitting(true);
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name")).trim();
    const serverUrl = String(fields.get("serverUrl")).trim();
    const policyPollSeconds = Number(fields.get("policyPollSeconds"));
    try {
      const client = await onRegister(name);
      setRegistered(client);
      setConfiguration(buildClientConfiguration(client, serverUrl, policyPollSeconds));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "客户端注册失败");
    } finally {
      setSubmitting(false);
    }
  }

  function downloadConfiguration() {
    const blob = new Blob([configuration], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "appsettings.json";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setDownloaded(true);
  }

  function startAnother() {
    setRegistered(null);
    setConfiguration("");
    setDownloaded(false);
    setError("");
  }

  return <aside className="registration-panel" aria-labelledby="registration-title">
    <div className="panel-heading">
      <div><h2 id="registration-title">添加客户端</h2><span>3 步完成</span></div>
    </div>

    <section className={`setup-step ${registered ? "completed" : "active"}`}>
      <div className="step-marker">{registered ? <Check weight="bold" /> : "1"}</div>
      <div className="step-content">
        <div className="step-title"><div><strong>填写客户端信息</strong><small>生成 Windows 客户端配置</small></div>{registered ? <CaretDown /> : <CaretUp />}</div>
        {!registered && <form onSubmit={submit}>
          <label><span className="field-label">客户端名称<span className="required">*</span></span><input aria-label="客户端名称" name="name" maxLength={100} placeholder="例如：财务部-PC-01" required autoComplete="off" /></label>
          <label><span className="field-label">服务端地址<span className="required">*</span></span><input aria-label="服务端地址" name="serverUrl" type="url" defaultValue={defaultServerUrl} required /></label>
          <label><span className="field-label">轮询间隔（秒）<span className="required">*</span></span><input aria-label="轮询间隔（秒）" name="policyPollSeconds" type="number" min={10} max={3600} defaultValue={30} required /><small className="field-help">建议设置为 30–300 秒</small></label>
          <button className="primary-button full-width" disabled={submitting}>{submitting ? "正在生成…" : "生成客户端配置"}</button>
        </form>}
        {registered && <p className="step-summary">已注册 {registered.name}</p>}
      </div>
    </section>

    <section className={`setup-step ${registered && !downloaded ? "active" : registered ? "completed" : "inactive"}`}>
      <div className="step-marker">{downloaded ? <Check weight="bold" /> : "2"}</div>
      <div className="step-content">
        <div className="step-title"><div><strong>生成凭据</strong><small>API Key 仅显示一次</small></div>{registered && !downloaded ? <CaretUp /> : <CaretDown />}</div>
        {registered && !downloaded && <div className="credential-panel" aria-live="polite">
          <h3>注册成功：{registered.name}</h3>
          <div className="security-note"><LockSimple weight="fill" /><p>配置包含客户端身份凭据，请立即下载并安全保存。</p></div>
          <label>Client ID<input aria-label="Client ID" value={registered.clientId} readOnly /></label>
          <label className="configuration-label">客户端配置<textarea aria-label="客户端配置" value={configuration} rows={7} readOnly /></label>
          <button type="button" className="primary-button full-width" onClick={downloadConfiguration}><DownloadSimple />下载配置文件</button>
        </div>}
      </div>
    </section>

    <section id="client-installation-step" className={`setup-step ${downloaded ? "active" : "inactive"}`}>
      <div className="step-marker">3</div>
      <div className="step-content">
        <div className="step-title"><div><strong>下载并安装</strong><small>部署到 Windows 客户端</small></div>{downloaded ? <CaretUp /> : <CaretDown />}</div>
        {downloaded && <div className="installation-complete"><p><Check weight="bold" />配置已下载</p><ol><li>将 appsettings.json 与 EXE 安装包放在同一目录</li><li>以管理员身份运行安装程序</li><li>用户重新登录后，任务栏会显示 USB Control 图标</li></ol><button type="button" className="text-button" onClick={startAnother}>继续添加客户端</button></div>}
      </div>
    </section>

    {error && <p className="inline-alert" role="alert">{error}</p>}
    <div className="install-help"><Info weight="fill" /><div><strong>如何安装？</strong><p>只需将下载的 appsettings.json 与安装包放在同一目录。安装程序会自动为任务栏功能生成所需的受限配置。</p><a href="#client-installation-step">查看部署说明</a></div></div>
  </aside>;
}

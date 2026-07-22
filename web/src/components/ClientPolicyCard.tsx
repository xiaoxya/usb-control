export interface ManagedClient { id: string; name: string; usbStorageEnabled: boolean; policyState: string }
interface ClientPolicyCardProps { client: ManagedClient; onChange: (id: string, enabled: boolean) => void }
export function ClientPolicyCard({ client, onChange }: ClientPolicyCardProps) {
  const enabled = client.usbStorageEnabled;
  return <article className="client-card">
    <div><strong>{client.name}</strong><p className={enabled ? "good" : "danger"}>{enabled ? "USB 存储已启用" : "USB 存储已禁用"}</p><small>状态：{client.policyState}</small></div>
    <button className={enabled ? "danger-button" : "primary-button"} onClick={() => onChange(client.id, !enabled)}>{enabled ? "禁用 USB 存储" : "启用 USB 存储"}</button>
  </article>;
}

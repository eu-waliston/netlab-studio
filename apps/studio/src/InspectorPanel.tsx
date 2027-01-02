import { useState } from "react";
import type { StudioLink, StudioNode } from "./model";
type Tab = "overview" | "interfaces" | "vlans" | "routing" | "logs";
const tabs: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "interfaces", label: "Interfaces" },
  { id: "vlans", label: "VLANs" },
  { id: "routing", label: "Routing" },
  { id: "logs", label: "Logs" },
];
export function InspectorPanel({
  selected,
  nodes,
  links,
  valid,
  message,
  notice,
  onUpdate,
  onRemove,
}: {
  selected: StudioNode | null;
  nodes: StudioNode[];
  links: StudioLink[];
  valid: boolean;
  message: string;
  notice: string;
  onUpdate: (id: string, patch: Partial<StudioNode>) => void;
  onRemove: () => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const connected = selected
    ? links.filter((l) => l.source === selected.id || l.target === selected.id)
    : [];
  const peers = connected
    .map((l) =>
      nodes.find(
        (n) => n.id === (l.source === selected?.id ? l.target : l.source),
      ),
    )
    .filter((n): n is StudioNode => !!n);
  return (
    <aside className="inspector">
      <div className="panel-heading">
        <div>
          <small>PROPERTIES / DEVICE CONTROL</small>
          <h2>Inspetor</h2>
        </div>
        <span className="panel-dots">···</span>
      </div>
      {!selected ? (
        <div className="inspector-empty">
          <span>⌖</span>
          <p>
            Selecione um dispositivo no canvas para inspecionar suas
            propriedades.
          </p>
        </div>
      ) : (
        <>
          <div className="inspector-device-head">
            <div className={"inspector-icon node-" + selected.kind}>
              {selected.kind === "pc"
                ? "▣"
                : selected.kind === "server"
                  ? "▤"
                  : selected.kind === "switch"
                    ? "◈"
                    : "◎"}
            </div>
            <div className="selected-title">
              <strong>{selected.name}</strong>
              <small>
                {selected.kind.toUpperCase()} · {selected.id}
              </small>
            </div>
            <span
              className={
                valid ? "device-state state-ready" : "device-state state-error"
              }
            >
              {valid ? "READY" : "INVALID"}
            </span>
          </div>
          <nav className="inspector-tabs">
            {tabs.map((t) => (
              <button
                key={t.id}
                className={tab === t.id ? "active" : ""}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="inspector-content inspector-tab-content">
            {tab === "overview" && (
              <>
                <label>
                  Nome do dispositivo
                  <input
                    value={selected.name}
                    onChange={(e) =>
                      onUpdate(selected.id, { name: e.target.value })
                    }
                  />
                </label>
                <div className="property-row">
                  <span>Tipo</span>
                  <strong>{selected.kind.toUpperCase()}</strong>
                </div>
                <div className="property-row">
                  <span>Conexões</span>
                  <strong>{connected.length}</strong>
                </div>
                <b className="subsection-title">Vizinhos conectados</b>
                {peers.length ? (
                  peers.map((p) => (
                    <div className="peer-row" key={p.id}>
                      <i className="peer-dot" />
                      <span>{p.name}</span>
                      <small>{p.kind}</small>
                    </div>
                  ))
                ) : (
                  <p className="inspector-hint">Nenhum enlace conectado.</p>
                )}
              </>
            )}
            {tab === "interfaces" && (
              <>
                {(selected.kind === "pc" ||
                  selected.kind === "server" ||
                  selected.kind === "router") && (
                  <>
                    <label>
                      Endereço IPv4
                      <input
                        value={selected.ip || ""}
                        onChange={(e) =>
                          onUpdate(selected.id, { ip: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Máscara de sub-rede
                      <input
                        value={selected.subnetMask || "255.255.255.0"}
                        onChange={(e) =>
                          onUpdate(selected.id, { subnetMask: e.target.value })
                        }
                      />
                    </label>
                    {(selected.kind === "pc" || selected.kind === "server") && (
                      <>
                        <label>
                          Gateway padrão
                          <input
                            value={selected.defaultGateway || ""}
                            onChange={(e) =>
                              onUpdate(selected.id, {
                                defaultGateway: e.target.value,
                              })
                            }
                          />
                        </label>
                        <label>
                          Servidor DNS
                          <input
                            value={selected.dnsServer || ""}
                            onChange={(e) =>
                              onUpdate(selected.id, {
                                dnsServer: e.target.value,
                              })
                            }
                          />
                        </label>
                      </>
                    )}
                  </>
                )}
                {selected.kind === "switch" &&
                  (selected.switchPorts?.length ? (
                    selected.switchPorts.map((port) => (
                      <div className="interface-row" key={port.name}>
                        <span>{port.name}</span>
                        <b>
                          {port.mode === "access"
                            ? `ACCESS · VLAN ${port.accessVlan}`
                            : `TRUNK · VLANs ${port.allowedVlans.join(", ")}`}
                        </b>
                        <small
                          className={
                            port.adminStatus === "up"
                              ? "interface-state-up"
                              : "interface-state-down"
                          }
                        >
                          {port.adminStatus === "up"
                            ? "ADMIN UP"
                            : "ADMIN DOWN"}
                        </small>
                      </div>
                    ))
                  ) : (
                    <p className="inspector-hint">
                      Nenhuma porta foi configurada pela CLI ainda.
                    </p>
                  ))}
                {selected.kind === "router" &&
                  selected.routerInterfaces?.map((iface) => (
                    <div className="interface-row" key={iface.name}>
                      <span>{iface.name}</span>
                      <b>
                        {iface.ip}/{iface.subnetMask}
                      </b>
                      <small
                        className={
                          iface.status === "down"
                            ? "interface-state-down"
                            : "interface-state-up"
                        }
                      >
                        {iface.status === "down" ? "ADMIN DOWN" : "ADMIN UP"}
                        {iface.vlanId ? ` · VLAN ${iface.vlanId}` : ""}
                      </small>
                    </div>
                  ))}
                {connected.map((l, i) => (
                  <div className="interface-row" key={l.id}>
                    <span>LINK-{String(i + 1).padStart(2, "0")}</span>
                    <b>
                      {nodes.find(
                        (n) =>
                          n.id ===
                          (l.source === selected.id ? l.target : l.source),
                      )?.name || "—"}
                    </b>
                    <small className="interface-state-up">
                      CONNECTED IN DOCUMENT
                    </small>
                  </div>
                ))}
              </>
            )}
            {tab === "vlans" && (
              <>
                {selected.kind === "switch" ? (
                  <>
                    <label>
                      VLANs permitidas no trunk
                      <input
                        value={(selected.vlans || [1]).join(",")}
                        onChange={(e) =>
                          onUpdate(selected.id, {
                            vlans: e.target.value
                              .split(",")
                              .map((v) => Number(v.trim()))
                              .filter(
                                (v) =>
                                  Number.isInteger(v) && v >= 1 && v <= 4094,
                              ),
                          })
                        }
                      />
                    </label>
                    {(selected.vlans || [1]).map((v) => (
                      <div className="peer-row" key={v}>
                        <i className="peer-dot" />
                        <span>VLAN {v}</span>
                        <small>CONFIGURED</small>
                      </div>
                    ))}
                  </>
                ) : (
                  <label>
                    VLAN da interface
                    <input
                      type="number"
                      min="1"
                      max="4094"
                      value={selected.vlanId || 1}
                      onChange={(e) =>
                        onUpdate(selected.id, {
                          vlanId: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                )}
              </>
            )}
            {tab === "routing" && (
              <>
                {selected.kind === "router" ? (
                  <div className="interface-row">
                    <b>Interfaces do roteador</b>
                    <span>
                      {selected.routerInterfaces?.length || 1} configurada(s)
                    </span>
                    <small>CONFIGURATION</small>
                  </div>
                ) : (
                  <p className="inspector-hint">
                    Selecione um roteador para consultar suas interfaces. Rotas
                    efetivas dependem do motor.
                  </p>
                )}
              </>
            )}
            {tab === "logs" && (
              <>
                <div className="log-entry">
                  <i className={valid ? "log-ok" : "log-error"} />
                  <span>{message}</span>
                </div>
                <div className="log-entry">
                  <i className="log-info" />
                  <span>{notice}</span>
                </div>
                <p className="inspector-hint">
                  Eventos recentes do editor. Não representa captura de pacotes.
                </p>
              </>
            )}
            <button className="danger-button" onClick={onRemove}>
              Remover dispositivo
            </button>
          </div>
        </>
      )}
      <div className="engine-card">
        <div className="engine-card-head">
          <span className={valid ? "status-ok" : "status-error"}>
            ● ENGINE STATUS
          </span>
          <span>v0.1</span>
        </div>
        <p>{message}</p>
        <div className="engine-meter">
          <i style={{ width: valid ? "100%" : "38%" }} />
        </div>
      </div>
    </aside>
  );
}

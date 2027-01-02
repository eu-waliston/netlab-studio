import {
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  RouterCli,
  SwitchCli,
  type NetworkTopology,
} from "@trama/network-engine";
import type { StudioNode } from "./model";
interface Props {
  topology: NetworkTopology;
  nodes: StudioNode[];
  onUpdate: (id: string, patch: Partial<StudioNode>) => void;
}
interface Line {
  prompt: string;
  command: string;
  output: string;
}
export function TerminalPanel({ topology, nodes, onUpdate }: Props) {
  const devices = useMemo(
    () => nodes.map((n) => ({ id: n.id, name: n.name, kind: n.kind })),
    [nodes],
  );
  const [selectedId, setSelectedId] = useState(devices[0]?.id || "");
  const [command, setCommand] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  // Keep interpreters stable while the topology is rebuilt after node updates.
  // Rebind them to the latest core instances instead of resetting their CLI mode.
  const cliMapRef = useRef(new Map<string, SwitchCli | RouterCli>());
  const currentDevices = [
    ...topology.getSwitches().map((device) => ({ id: device.id, device, kind: "switch" as const })),
    ...topology.getRouters().map((device) => ({ id: device.id, device, kind: "router" as const })),
  ];
  const currentIds = new Set(currentDevices.map((item) => item.id));
  for (const id of cliMapRef.current.keys()) {
    if (!currentIds.has(id)) cliMapRef.current.delete(id);
  }
  for (const item of currentDevices) {
    const existing = cliMapRef.current.get(item.id);
    if (item.kind === "switch") {
      if (existing instanceof SwitchCli) existing.setDevice(item.device);
      else cliMapRef.current.set(item.id, new SwitchCli(item.device));
    } else {
      if (existing instanceof RouterCli) existing.setDevice(item.device);
      else cliMapRef.current.set(item.id, new RouterCli(item.device));
    }
  }
  const cliMap = cliMapRef.current;
  const active = cliMap.get(selectedId);
  const prompt = active ? active.execute("").prompt : "device>";
  const selectedDevice = devices.find((device) => device.id === selectedId);
  const isRouter = selectedDevice?.kind === "router";
  const suggestions = !active ? ["help"] : active.mode === "user" ? ["enable", "help", "?"] : active.mode === "privileged" ? (isRouter ? ["show ip interface brief", "show ip route", "show access-lists", "show ip nat translations", "show running-config", "configure terminal", "disable", "help"] : ["show vlan brief", "show interfaces status", "show mac address-table", "show running-config", "configure terminal", "disable", "help"]) : active.mode === "global-config" ? (isRouter ? ["interface GigabitEthernet0/0", "ip route", "ip access-list extended", "ip nat static", "end", "exit", "help"] : ["hostname SW-01", "vlan 10", "interface GigabitEthernet0/1", "end", "exit", "help"]) : active.mode === "interface-config" ? (isRouter ? ["ip address", "shutdown", "no shutdown", "ip nat inside", "ip nat outside", "exit", "end", "help"] : ["switchport mode access", "switchport access vlan 10", "switchport trunk allowed vlan 10,20", "shutdown", "no shutdown", "exit", "end", "help"]) : ["name USERS", "exit", "end", "help"];
  const matches = suggestions.filter((s) => s.toLowerCase().startsWith(command.toLowerCase()));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = command.trim();
    if (!value || !active) return;
    const result = active.execute(value);
    const router = topology.getRouters().find((d) => d.id === selectedId);
    const sw = topology.getSwitches().find((d) => d.id === selectedId);
    if (router) {
      const interfaces = router
        .getInterfaces()
        .map((i) => ({
          name: i.name,
          ip: i.ipAddress,
          subnetMask: i.subnetMask,
          ...(i.vlanId === undefined ? {} : { vlanId: i.vlanId }),
          status: i.status,
        }));
      onUpdate(selectedId, {
        routerInterfaces: interfaces,
        ip: interfaces[0]?.ip,
        subnetMask: interfaces[0]?.subnetMask,
      });
    } else if (sw) {
      const snapshot = sw.snapshot();
      onUpdate(selectedId, {
        name: snapshot.hostname,
        switchHostname: snapshot.hostname,
        switchVlans: snapshot.vlans.map((v) => ({ id: v.id, name: v.name })),
        vlans: snapshot.vlans.map((v) => v.id),
        switchPorts: snapshot.ports.map((p) => ({
          name: p.name,
          mode: p.mode,
          accessVlan: p.accessVlan,
          allowedVlans: [...p.allowedVlans],
          adminStatus: p.adminStatus,
        })),
      });
    }
    setLines((c) => [
      ...c.slice(-99),
      { prompt: result.prompt, command: value, output: result.output },
    ]);
    setCommand("");
    setHistoryIndex(-1);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const key = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const i = Math.max(0, lines.length - 1 - historyIndex);
      setHistoryIndex((v) => Math.min(v + 1, lines.length - 1));
      if (lines[i]) setCommand(lines[i].command);
    }
    if (event.key === "ArrowDown" && historyIndex >= 0) {
      event.preventDefault();
      const next = historyIndex - 1;
      setHistoryIndex(next);
      setCommand(next < 0 ? "" : lines[lines.length - 1 - next]?.command || "");
    }
    if (event.key === "Tab" && matches.length) {
      event.preventDefault();
      setCommand(matches[0]);
    }
  };
  return (
    <section className="terminal-panel" aria-label="Terminal de dispositivos">
      <header className="terminal-header">
        <div>
          <span className="terminal-indicator" /> TERMINAL{" "}
          <small>IOS-LIKE · ENGINE LINKED</small>
        </div>
        <label>
          DISPOSITIVO
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.kind.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setLines([])}>
          Limpar
        </button>
      </header>
      <div
        className="terminal-output"
        onClick={() => inputRef.current?.focus()}
      >
        {!lines.length && (
          <p className="terminal-welcome">
            NetLab Device Console · Digite <b>enable</b> para iniciar.
          </p>
        )}
        {lines.map((line, i) => (
          <div className="terminal-entry" key={i + "-" + line.command}>
            <div>
              <span>{line.prompt}</span>{" "}
              <b className="cli-command">{line.command}</b>
            </div>
            {line.output && <pre>{line.output}</pre>}
          </div>
        ))}
      </div>
      <div className="terminal-suggestions">
        {matches.slice(0, 4).map((s) => (
          <button key={s} type="button" onClick={() => setCommand(s)}>
            {s}
          </button>
        ))}
        <span>↑↓ histórico · TAB completar</span>
      </div>
      <form className="terminal-input-row" onSubmit={submit}>
        <span>{prompt}</span>
        <input
          ref={inputRef}
          value={command}
          onKeyDown={key}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="Digite um comando..."
          autoComplete="off"
          spellCheck={false}
          aria-label="Comando CLI"
        />
        <button type="submit" disabled={!active || !command.trim()}>
          Executar ↵
        </button>
      </form>
    </section>
  );
}

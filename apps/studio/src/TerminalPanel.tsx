import { useMemo, useRef, useState, type FormEvent } from "react";
import { RouterCli, SwitchCli, type NetworkTopology } from "@netlab/network-engine";
import type { StudioNode } from "./model";
interface Props { topology: NetworkTopology; nodes: StudioNode[]; }
interface Line { prompt: string; command: string; output: string; }
export function TerminalPanel({ topology, nodes }: Props) {
  const devices = useMemo(() => nodes.map((node) => ({ id: node.id, name: node.name, kind: node.kind })), [nodes]);
  const [selectedId, setSelectedId] = useState(devices[0]?.id ?? "");
  const [command, setCommand] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const cliMap = useMemo(() => {
    const map = new Map<string, SwitchCli | RouterCli>();
    topology.getSwitches().forEach((device) => map.set(device.id, new SwitchCli(device)));
    topology.getRouters().forEach((device) => map.set(device.id, new RouterCli(device)));
    return map;
  }, [topology]);
  const active = cliMap.get(selectedId);
  const prompt = active ? active.execute("").prompt : "device>";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = command.trim();
    if (!value || !active) return;
    const result = active.execute(value);
    setLines((current) => [...current.slice(-99), { prompt: result.prompt, command: value, output: result.output }]);
    setCommand("");
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  return <section className="terminal-panel" aria-label="Terminal de dispositivos">
    <header className="terminal-header">
      <div><span className="terminal-indicator"/> TERMINAL <small>IOS-LIKE · ENGINE LINKED</small></div>
      <label>DISPOSITIVO<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>{devices.map((device) => <option key={device.id} value={device.id}>{device.name} · {device.kind.toUpperCase()}</option>)}</select></label>
      <button type="button" onClick={() => setLines([])}>Limpar</button>
    </header>
    <div className="terminal-output" onClick={() => inputRef.current?.focus()}>
      {lines.length === 0 && <p className="terminal-welcome">NetLab Device Console · Digite <b>enable</b> para iniciar.</p>}
      {lines.map((line, index) => <div className="terminal-entry" key={`${index}-${line.command}`}><div><span>{line.prompt}</span> {line.command}</div>{line.output && <pre>{line.output}</pre>}</div>)}
    </div>
    <form className="terminal-input-row" onSubmit={submit}><span>{prompt}</span><input ref={inputRef} value={command} onChange={(event) => setCommand(event.target.value)} placeholder="Digite um comando..." autoComplete="off" spellCheck={false} aria-label="Comando CLI"/><button type="submit" disabled={!active || !command.trim()}>Executar ↵</button></form>
  </section>;
}
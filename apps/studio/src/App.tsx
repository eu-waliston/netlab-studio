import { useMemo, useRef, useState, type PointerEvent } from "react";
import { compileTopology, starterTopology, type DeviceKind, type StudioLink, type StudioNode, type TopologyDocument } from "./model";
import { Network3DView } from "./Network3DView";
import { TerminalPanel } from "./TerminalPanel";

const palette: Array<{ kind: DeviceKind; label: string; glyph: string }> = [
  { kind: "pc", label: "PC", glyph: "▣" },
  { kind: "server", label: "Servidor", glyph: "▤" },
  { kind: "switch", label: "Switch", glyph: "◈" },
  { kind: "router", label: "Roteador", glyph: "◎" }
];

export function App() {
  const [document, setDocument] = useState<TopologyDocument>(starterTopology);
  const [view, setView] = useState<"2d" | "3d">("2d");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>("sw-1");
  const [connectMode, setConnectMode] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [notice, setNotice] = useState("Topologia pronta para edição.");
  const [dragging, setDragging] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const selected = document.nodes.find((node) => node.id === selectedId) ?? null;
  const compiled = useMemo(() => {
    try { return { valid: true, message: "Topologia compatível com o motor de rede.", topology: compileTopology(document) }; }
    catch (error) { return { valid: false, message: error instanceof Error ? error.message : "Topologia inválida.", topology: null }; }
  }, [document]);

  const updateNode = (id: string, patch: Partial<StudioNode>) => setDocument((current) => ({
    ...current, nodes: current.nodes.map((node) => node.id === id ? { ...node, ...patch } : node)
  }));
  const addNode = (kind: DeviceKind) => {
    const count = document.nodes.filter((node) => node.kind === kind).length + 1;
    const id = `${kind}-${Date.now().toString(36)}`;
    const node: StudioNode = {
      id, kind, name: `${kind === "pc" ? "PC" : kind === "server" ? "SRV" : kind === "switch" ? "SW" : "R"}-${String(count).padStart(2, "0")}`,
      x: 180 + (document.nodes.length % 4) * 150, y: 120 + Math.floor(document.nodes.length / 4) * 120,
      ...(kind === "pc" || kind === "server" ? { ip: `192.168.10.${20 + document.nodes.length}` } : kind === "router" ? { ip: `10.0.${document.nodes.length}.1` } : {})
    };
    setDocument((current) => ({ ...current, nodes: [...current.nodes, node] }));
    setSelectedId(id);
    setNotice(`${node.name} adicionado ao workspace.`);
  };
  const chooseNode = (id: string) => {
    setSelectedId(id);
    if (!connectMode) return;
    if (!connectFrom) { setConnectFrom(id); setNotice("Agora selecione o segundo dispositivo."); return; }
    if (connectFrom === id) { setConnectFrom(null); return; }
    const duplicate = document.links.some((link) =>
      (link.source === connectFrom && link.target === id) || (link.source === id && link.target === connectFrom));
    if (duplicate) setNotice("Esses dispositivos já estão conectados.");
    else {
      const link: StudioLink = { id: `link-${Date.now().toString(36)}`, source: connectFrom, target: id };
      setDocument((current) => ({ ...current, links: [...current.links, link] }));
      setNotice("Conexão criada. A validação do motor foi atualizada.");
    }
    setConnectFrom(null);
    setConnectMode(false);
  };
  const removeSelected = () => {
    if (!selected) return;
    setDocument((current) => ({
      ...current,
      nodes: current.nodes.filter((node) => node.id !== selected.id),
      links: current.links.filter((link) => link.source !== selected.id && link.target !== selected.id)
    }));
    setSelectedId(null);
  };
  const exportProject = () => {
    const blob = new Blob([JSON.stringify(document, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url; anchor.download = "netlab-topology.json"; anchor.click();
    URL.revokeObjectURL(url);
  };
  const importProject = async (file?: File) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as TopologyDocument;
      if (parsed.version !== 1 || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.links)) throw new Error("Formato de projeto inválido");
      compileTopology(parsed);
      setDocument(parsed); setSelectedId(parsed.nodes[0]?.id ?? null); setNotice("Projeto importado e validado.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao importar projeto."); }
  };
  const pointerDown = (event: PointerEvent, node: StudioNode) => {
    if (connectMode) { chooseNode(node.id); return; }
    const board = event.currentTarget.closest(".board")?.getBoundingClientRect();
    if (!board) return;
    setSelectedId(node.id);
    setDragging({ id: node.id, dx: event.clientX - board.left - node.x, dy: event.clientY - board.top - node.y });
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };
  const pointerMove = (event: React.PointerEvent) => {
    if (!dragging) return;
    const board = event.currentTarget.getBoundingClientRect();
    updateNode(dragging.id, {
      x: Math.max(48, Math.min(board.width - 48, event.clientX - board.left - dragging.dx)),
      y: Math.max(48, Math.min(board.height - 48, event.clientY - board.top - dragging.dy))
    });
  };
  const pointerUp = () => setDragging(null);
  const moveNodeFrom3D = (id: string, x: number, y: number) => {
    updateNode(id, { x, y });
    const node = document.nodes.find((item) => item.id === id);
    if (node) setNotice(`${node.name} reposicionado no ambiente 3D e sincronizado com o workspace 2D.`);
  };

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark">N</div><div><strong>NETLAB <span>STUDIO</span></strong><small>VIRTUAL NETWORK LAB</small></div></div>
      <div className="project-name"><span className="live-dot" />{document.name}<small>• Alterações na sessão atual</small></div>
      <div className="top-actions">
        <button className="quiet-button" onClick={() => fileInput.current?.click()}>Importar</button>
        <input ref={fileInput} hidden type="file" accept="application/json" onChange={(event) => importProject(event.target.files?.[0])} />
        <button className="primary-button" onClick={exportProject}>Exportar projeto ↗</button>
      </div>
    </header>
    <div className="workspace">
      <aside className="tool-rail">
        <div className="rail-label">DISPOSITIVOS</div>
        {palette.map((item) => <button className="tool-button" key={item.kind} onClick={() => addNode(item.kind)} title={`Adicionar ${item.label}`}>
          <span>{item.glyph}</span><small>{item.label}</small>
        </button>)}
        <div className="rail-separator" />
        <button className={`tool-button ${connectMode ? "active" : ""}`} onClick={() => { setConnectMode((value) => !value); setConnectFrom(null); }} title="Criar conexão">
          <span>⌁</span><small>Conectar</small>
        </button>
        <div className="rail-spacer" />
        <div className="rail-foot">CCNA<br/>LAB</div>
      </aside>
      <section className="editor">
        <div className="editor-toolbar">
          <div className="breadcrumb"><span>WORKSPACE</span><b>/</b> TOPOLOGIA</div>
          <div className="view-switch">
            <button className={view === "2d" ? "selected" : ""} onClick={() => setView("2d")}>▦ 2D</button>
            <button className={view === "3d" ? "selected" : ""} onClick={() => setView("3d")}>◇ 3D</button>
          </div>
          <button className={`terminal-toggle ${terminalOpen ? "active" : ""}`} onClick={() => setTerminalOpen((open) => !open)}>⌘ CLI</button>
          <button className={`connect-toggle ${connectMode ? "armed" : ""}`} onClick={() => { setConnectMode((value) => !value); setConnectFrom(null); }}>{connectMode ? "ESC · Cancelar conexão" : "+ Criar link"}</button>
        </div>
        <div className={`canvas-wrap ${view === "3d" ? "canvas-3d" : ""}`}>
          <div className="canvas-hud"><span>{view === "3d" ? "SCENE · REAL-TIME 3D" : "GRID · 24 PX"}</span><span>{document.nodes.length} NÓS / {document.links.length} LINKS</span></div>
          {view === "3d" ? <Network3DView nodes={document.nodes} links={document.links} selectedId={selectedId} onSelect={chooseNode} onPositionChange={moveNodeFrom3D} /> : <div className="board" onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
            <svg className="connections" width="100%" height="100%">
              <defs><linearGradient id="link-gradient"><stop stopColor="#20d9d2"/><stop offset="1" stopColor="#687bff"/></linearGradient></defs>
              {document.links.map((link) => {
                const a = document.nodes.find((node) => node.id === link.source);
                const b = document.nodes.find((node) => node.id === link.target);
                if (!a || !b) return null;
                return <g key={link.id}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="link-shadow"/><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="link-line"/><circle cx={(a.x+b.x)/2} cy={(a.y+b.y)/2} r="3" className="link-pulse"/></g>;
              })}
            </svg>
            {document.nodes.map((node) => <button
              key={node.id}
              className={`device-node node-${node.kind} ${selectedId === node.id ? "chosen" : ""} ${connectFrom === node.id ? "connect-source" : ""}`}
              style={{ left: node.x, top: node.y }}
              onPointerDown={(event) => pointerDown(event, node)}
              
            >
              <span className="node-glyph">{palette.find((item) => item.kind === node.kind)?.glyph}</span>
              <span className="node-label">{node.name}</span>
              <span className="node-type">{node.kind.toUpperCase()}</span>
              {node.ip && <span className="node-ip">{node.ip}</span>}
              <i className="node-port port-left"/><i className="node-port port-right"/>
            </button>)}
            {document.nodes.length === 0 && <div className="empty-state">Adicione dispositivos para começar sua topologia.</div>}
          </div>}
        </div>
        {terminalOpen && compiled.valid && compiled.topology && <TerminalPanel topology={compiled.topology} nodes={document.nodes.filter((node) => node.kind === "switch" || node.kind === "router")} />}
        <footer className="statusbar"><span className={compiled.valid ? "status-ok" : "status-error"}>● {compiled.valid ? "ENGINE READY" : "ENGINE ERROR"}</span><span>{notice}</span><span>SNAP 24PX</span></footer>
      </section>
      <aside className="inspector">
        <div className="panel-heading"><div><small>PROPERTIES</small><h2>Inspetor</h2></div><span className="panel-dots">···</span></div>
        {selected ? <div className="inspector-content">
          <div className={`inspector-icon node-${selected.kind}`}>{palette.find((item) => item.kind === selected.kind)?.glyph}</div>
          <div className="selected-title"><strong>{selected.name}</strong><small>{selected.kind.toUpperCase()} · {selected.id}</small></div>
          <label>Nome do dispositivo<input value={selected.name} onChange={(event) => updateNode(selected.id, { name: event.target.value })}/></label>
          {selected.kind === "switch" && <label>VLANs permitidas no trunk<input value={(selected.vlans ?? [1]).join(",")} placeholder="1,10,20" onChange={(event) => updateNode(selected.id, { vlans: event.target.value.split(",").map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value >= 1 && value <= 4094) })}/></label>}
          {(selected.kind === "pc" || selected.kind === "server" || selected.kind === "router") && <>
            <label>Endereço IPv4<input value={selected.ip ?? ""} placeholder="192.168.10.10" onChange={(event) => updateNode(selected.id, { ip: event.target.value })}/></label>
            <label>Máscara de sub-rede<input value={selected.subnetMask ?? "255.255.255.0"} onChange={(event) => updateNode(selected.id, { subnetMask: event.target.value })}/></label>
            <label>VLAN da interface<input type="number" min="1" max="4094" value={selected.vlanId ?? 1} onChange={(event) => updateNode(selected.id, { vlanId: Number(event.target.value) })}/></label>
            {(selected.kind === "pc" || selected.kind === "server") && <>
              <label>Gateway padrão<input value={selected.defaultGateway ?? ""} placeholder="192.168.10.1" onChange={(event) => updateNode(selected.id, { defaultGateway: event.target.value })}/></label>
              <label>Servidor DNS<input value={selected.dnsServer ?? ""} placeholder="192.168.10.53" onChange={(event) => updateNode(selected.id, { dnsServer: event.target.value })}/></label>
            </>}
          </>}
          <div className="inspector-divider"/>
          <div className="property-row"><span>Conexões</span><strong>{document.links.filter((link) => link.source === selected.id || link.target === selected.id).length}</strong></div>
          <div className="property-row"><span>Estado visual</span><strong>Representação no canvas</strong></div>
          <button className="danger-button" onClick={removeSelected}>Remover dispositivo</button>
        </div> : <div className="inspector-empty"><span>⌖</span><p>Selecione um dispositivo no canvas para editar suas propriedades.</p></div>}
        <div className="engine-card"><div className="engine-card-head"><span className={compiled.valid ? "status-ok" : "status-error"}>● ENGINE STATUS</span><span>v0.1</span></div><p>{compiled.message}</p><div className="engine-meter"><i style={{ width: compiled.valid ? "100%" : "38%" }}/></div></div>
      </aside>
    </div>
  </main>;
}

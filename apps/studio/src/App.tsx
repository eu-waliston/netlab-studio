import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  compileTopology,
  starterTopology,
  type DeviceKind,
  type StudioLink,
  type StudioNode,
  type TopologyDocument,
} from "./model";
import { Network3DView } from "./Network3DView";
import { TerminalPanel } from "./TerminalPanel";
import { InspectorPanel } from "./InspectorPanel";
import { CommandPalette } from "./CommandPalette";
import { LandingScreen } from "./LandingScreen";
import { createIpv4Packet, type Ipv4TraceEvent } from "@trama/network-engine";

const palette: Array<{ kind: DeviceKind; label: string; glyph: string }> = [
  { kind: "pc", label: "PC", glyph: "▣" },
  { kind: "server", label: "Servidor", glyph: "▤" },
  { kind: "switch", label: "Switch", glyph: "◈" },
  { kind: "router", label: "Roteador", glyph: "◎" },
];
function StudioApp() {
  const [document, setDocument] = useState<TopologyDocument>(starterTopology);
  const [view, setView] = useState<"2d" | "3d">("2d");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>("sw-1");
  const [connectMode, setConnectMode] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [notice, setNotice] = useState("Topologia pronta para edição.");
  const [traceEvents, setTraceEvents] = useState<Ipv4TraceEvent[]>([]);
  const [packetDestination, setPacketDestination] = useState("");
  const [dragging, setDragging] = useState<{
    id: string;
    dx: number;
    dy: number;
  } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState<{
    x: number;
    y: number;
    originX: number;
    originY: number;
  } | null>(null);
  const spacePressed = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing =
        !!target &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
          target.isContentEditable);
      if (event.code === "Space" && !editing) {
        spacePressed.current = true;
        event.preventDefault();
      }
      if (editing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "o"
      ) {
        event.preventDefault();
        fileInput.current?.click();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "e"
      ) {
        event.preventDefault();
        exportProject();
      } else if (event.key === "Escape") {
        setConnectMode(false);
        setConnectFrom(null);
        setDragging(null);
        setPanning(null);
      } else if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedId
      ) {
        event.preventDefault();
        setDocument((c) => ({
          ...c,
          nodes: c.nodes.filter((n) => n.id !== selectedId),
          links: c.links.filter(
            (l) => l.source !== selectedId && l.target !== selectedId,
          ),
        }));
        setSelectedId(null);
      } else if (event.key === "0") {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    const up = () => {
      spacePressed.current = false;
    };
    window.addEventListener("keydown", handler);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("keyup", up);
    };
  }, [selectedId, document]);
  const selected = document.nodes.find((n) => n.id === selectedId) || null;
  const compiled = useMemo(() => {
    try {
      return {
        valid: true,
        message: "Topologia compatível com o motor de rede.",
        topology: compileTopology(document),
      };
    } catch (error) {
      return {
        valid: false,
        message: error instanceof Error ? error.message : "Topologia inválida.",
        topology: null,
      };
    }
  }, [document]);
  const updateNode = (id: string, patch: Partial<StudioNode>) =>
    setDocument((c) => ({
      ...c,
      nodes: c.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    }));
  const addNode = (kind: DeviceKind) => {
    const count = document.nodes.filter((n) => n.kind === kind).length + 1;
    const id = kind + "-" + Date.now().toString(36);
    const node: StudioNode = {
      id,
      kind,
      name:
        (kind === "pc"
          ? "PC"
          : kind === "server"
            ? "SRV"
            : kind === "switch"
              ? "SW"
              : "R") +
        "-" +
        String(count).padStart(2, "0"),
      x: 180 + (document.nodes.length % 4) * 150,
      y: 120 + Math.floor(document.nodes.length / 4) * 120,
      ...(kind === "pc" || kind === "server"
        ? { ip: "192.168.10." + (20 + document.nodes.length) }
        : kind === "router"
          ? { ip: "10.0." + document.nodes.length + ".1" }
          : {}),
    };
    setDocument((c) => ({ ...c, nodes: [...c.nodes, node] }));
    setSelectedId(id);
    setNotice(node.name + " adicionado ao workspace.");
  };
  const chooseNode = (id: string) => {
    setSelectedId(id);
    if (!connectMode) return;
    if (!connectFrom) {
      setConnectFrom(id);
      setNotice("Agora selecione o segundo dispositivo.");
      return;
    }
    if (connectFrom === id) {
      setConnectFrom(null);
      return;
    }
    const duplicate = document.links.some(
      (l) =>
        (l.source === connectFrom && l.target === id) ||
        (l.source === id && l.target === connectFrom),
    );
    if (duplicate) setNotice("Esses dispositivos já estão conectados.");
    else {
      const link: StudioLink = {
        id: "link-" + Date.now().toString(36),
        source: connectFrom,
        target: id,
      };
      setDocument((c) => ({ ...c, links: [...c.links, link] }));
      setNotice("Conexão criada. A validação do motor foi atualizada.");
    }
    setConnectFrom(null);
    setConnectMode(false);
  };
  const removeSelected = () => {
    if (!selected) return;
    setDocument((c) => ({
      ...c,
      nodes: c.nodes.filter((n) => n.id !== selected.id),
      links: c.links.filter(
        (l) => l.source !== selected.id && l.target !== selected.id,
      ),
    }));
    setSelectedId(null);
  };
  const exportProject = () => {
    try {
      compileTopology(document);
      const blob = new Blob([JSON.stringify(document, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = url;
      a.download = "trama-topology.json";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Topologia validada e exportada como trama-topology.json.");
    } catch (error) {
      setNotice(
        "Exportação cancelada: " +
          (error instanceof Error
            ? error.message
            : "a topologia contém configurações inválidas."),
      );
    }
  };
  const importProject = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024)
        throw new Error("O arquivo excede o limite de 5 MB.");
      if (!file.name.toLowerCase().endsWith(".json"))
        throw new Error("Selecione um arquivo .json exportado pelo TRAMA.");
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error(
          "O arquivo não contém JSON válido. Verifique se ele não foi editado ou truncado.",
        );
      }
      if (!parsed || typeof parsed !== "object")
        throw new Error("Estrutura inválida: esperado um objeto de topologia.");
      const candidate = parsed as TopologyDocument;
      if (candidate.version !== 1)
        throw new Error(
          "Versão não suportada. Esta versão do TRAMA importa documentos v1.",
        );
      if (!Array.isArray(candidate.nodes) || !Array.isArray(candidate.links))
        throw new Error("Estrutura incompleta: esperado nodes e links.");
      compileTopology(candidate);
      setDocument(candidate);
      setSelectedId(candidate.nodes[0]?.id || null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setNotice(
        `Topologia “${candidate.name}” importada: ${candidate.nodes.length} dispositivos e ${candidate.links.length} conexões.`,
      );
    } catch (error) {
      setNotice(
        "Importação cancelada: " +
          (error instanceof Error
            ? error.message
            : "não foi possível validar o arquivo."),
      );
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };
  const pointerDown = (event: PointerEvent, node: StudioNode) => {
    if (connectMode) {
      chooseNode(node.id);
      return;
    }
    const board = event.currentTarget
      .closest(".board")
      ?.getBoundingClientRect();
    if (!board) return;
    setSelectedId(node.id);
    setDragging({
      id: node.id,
      dx: (event.clientX - board.left) / zoom - node.x,
      dy: (event.clientY - board.top) / zoom - node.y,
    });
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };
  const pointerMove = (event: React.PointerEvent) => {
    if (panning) {
      setPan({
        x: panning.originX + event.clientX - panning.x,
        y: panning.originY + event.clientY - panning.y,
      });
      return;
    }
    if (!dragging) return;
    const board = event.currentTarget.getBoundingClientRect();
    updateNode(dragging.id, {
      x: Math.max(
        48,
        Math.min(
          board.width / zoom - 48,
          (event.clientX - board.left) / zoom - dragging.dx,
        ),
      ),
      y: Math.max(
        48,
        Math.min(
          board.height / zoom - 48,
          (event.clientY - board.top) / zoom - dragging.dy,
        ),
      ),
    });
  };
  const startPan = (event: React.PointerEvent) => {
    if (event.button === 1 || spacePressed.current) {
      event.preventDefault();
      setPanning({
        x: event.clientX,
        y: event.clientY,
        originX: pan.x,
        originY: pan.y,
      });
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
  };
  const zoomCanvas = (delta: number) =>
    setZoom((value) =>
      Math.max(0.4, Math.min(2.2, Number((value + delta).toFixed(2)))),
    );
  const moveNodeFrom3D = (id: string, x: number, y: number) => {
    updateNode(id, { x, y });
    const node = document.nodes.find((n) => n.id === id);
    if (node)
      setNotice(
        node.name +
          " reposicionado no ambiente 3D e sincronizado com o workspace 2D.",
      );
  };
  const sendIpv4Packet = () => {
    try {
      if (!compiled.topology)
        throw new Error("A topologia precisa estar válida.");
      const source = document.nodes.find(
        (n) => (n.kind === "pc" || n.kind === "server") && n.ip,
      );
      if (!source?.ip)
        throw new Error("Adicione um host com IPv4 configurado.");
      const destination = packetDestination.trim();
      if (!destination) throw new Error("Informe o IPv4 de destino.");
      const engineRouter =
        compiled.topology
          .getRouters()
          .find((r) =>
            r
              .getInterfaces()
              .some(
                (i) =>
                  i.status === "up" &&
                  i.ipAddress === (source.defaultGateway ?? "192.168.10.1"),
              ),
          ) ||
        compiled.topology
          .getRouters()
          .find((r) => r.getInterfaces().some((i) => i.status === "up"));
      if (!engineRouter)
        throw new Error("Adicione e conecte um roteador com interface ativa.");
      const iface =
        engineRouter
          .getInterfaces()
          .find(
            (i) =>
              i.status === "up" &&
              i.ipAddress === (source.defaultGateway ?? "192.168.10.1"),
          ) ?? engineRouter.getInterfaces().find((i) => i.status === "up");
      if (!iface) throw new Error("O roteador não possui interface ativa.");
      const events: Ipv4TraceEvent[] = [];
      const packet = createIpv4Packet({
        sourceIp: source.ip,
        destinationIp: destination,
        ttl: 64,
        identification: Math.floor(Math.random() * 65536),
        protocol: "icmp",
        payload: {
          type: "echo-request",
          identifier: 1,
          sequence: 1,
          data: "TRAMA IPv4 trace",
        },
      });
      const result = compiled.topology.forwardIpv4Packet(
        engineRouter.id,
        iface.name,
        packet,
        undefined,
        (event) => events.push(event),
      );
      setTraceEvents(events);
      setNotice(
        result.deliveredTo.length
          ? "IPv4 entregue: " + result.deliveredTo.join(", ")
          : "IPv4 não entregue: " + (result.forwarding.reason ?? "sem rota"),
      );
      setView("3d");
    } catch (error) {
      setTraceEvents([]);
      setNotice(
        "Falha no envio IPv4: " +
          (error instanceof Error ? error.message : "erro desconhecido."),
      );
    }
  };
  const actions = [
    {
      id: "view2d",
      label: "Abrir workspace 2D",
      detail: "Alternar para topologia plana",
      keywords: "canvas",
      run: () => setView("2d"),
    },
    {
      id: "view3d",
      label: "Abrir ambiente 3D",
      detail: "Visualizar laboratório físico",
      keywords: "scene",
      run: () => setView("3d"),
    },
    {
      id: "terminal",
      label: "Abrir terminal CLI",
      detail: "Console de switches e roteadores",
      keywords: "console terminal",
      run: () => setTerminalOpen(true),
    },
    {
      id: "connect",
      label: "Criar conexão",
      detail: "Selecionar dois dispositivos",
      keywords: "link cable",
      run: () => {
        setConnectMode(true);
        setConnectFrom(null);
      },
    },
    {
      id: "export",
      label: "Exportar topologia",
      detail: "Baixar arquivo JSON",
      keywords: "save download",
      run: exportProject,
    },
    {
      id: "import",
      label: "Importar topologia",
      detail: "Carregar arquivo JSON",
      keywords: "load upload",
      run: () => fileInput.current?.click(),
    },
    ...document.nodes.map((n) => ({
      id: "select-" + n.id,
      label: "Selecionar " + n.name,
      detail: n.kind.toUpperCase() + " · " + n.id,
      keywords: "device node",
      run: () => setSelectedId(n.id),
    })),
    ...palette.map((p) => ({
      id: "add-" + p.kind,
      label: "Adicionar " + p.label,
      detail: "Criar dispositivo no workspace",
      keywords: "new device",
      run: () => addNode(p.kind),
    })),
  ];
  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 48 48">
              <path
                d="M24 5 42 15v18L24 43 6 33V15L24 5Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
              />
              <path
                d="M14 17h20M24 17v18M14 17v14M34 17v14"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx="24" cy="17" r="3.5" fill="currentColor" />
              <circle cx="14" cy="31" r="3" fill="currentColor" />
              <circle cx="34" cy="31" r="3" fill="currentColor" />
            </svg>
          </div>
          <div>
            <strong>TRAMA</strong>
            <small>NETWORK ENGINEERING STUDIO</small>
          </div>
        </div>
        <div className="project-name">
          <span className="live-dot" />
          {document.name}
          <small>• Alterações na sessão atual</small>
        </div>
        <div className="top-actions">
          <button className="quiet-button" onClick={() => setPaletteOpen(true)}>
            ⌘K Comandos
          </button>
          <button
            className="quiet-button"
            onClick={() => fileInput.current?.click()}
          >
            Importar <kbd>Ctrl+O</kbd>
          </button>
          <input
            ref={fileInput}
            hidden
            type="file"
            accept="application/json"
            onChange={(e) => importProject(e.target.files?.[0])}
          />
          <button className="primary-button" onClick={exportProject}>
            Exportar projeto <kbd>Ctrl+E</kbd> ↗
          </button>
        </div>
      </header>
      <div className="workspace">
        <aside className="tool-rail">
          <div className="rail-label">DISPOSITIVOS</div>
          {palette.map((p) => (
            <button
              className="tool-button"
              key={p.kind}
              onClick={() => addNode(p.kind)}
              title={"Adicionar " + p.label}
            >
              <span>{p.glyph}</span>
              <small>{p.label}</small>
            </button>
          ))}
          <div className="rail-separator" />
          <button
            className={"tool-button " + (connectMode ? "active" : "")}
            onClick={() => {
              setConnectMode((v) => !v);
              setConnectFrom(null);
            }}
          >
            <span>⌁</span>
            <small>Conectar</small>
          </button>
          <div className="rail-spacer" />
          <div className="rail-foot">
            CCNA
            <br />
            LAB
          </div>
        </aside>
        <section className="editor">
          <div className="editor-toolbar">
            <div className="breadcrumb">
              <span>WORKSPACE</span>
              <b>/</b> TOPOLOGIA
            </div>
            <div className="view-switch">
              <button
                className={view === "2d" ? "selected" : ""}
                onClick={() => setView("2d")}
              >
                ▦ 2D
              </button>
              <button
                className={view === "3d" ? "selected" : ""}
                onClick={() => setView("3d")}
              >
                ◇ 3D
              </button>
            </div>
            <button
              className={"terminal-toggle " + (terminalOpen ? "active" : "")}
              onClick={() => setTerminalOpen((v) => !v)}
            >
              ⌘ CLI
            </button>
            <button
              className={"connect-toggle " + (connectMode ? "armed" : "")}
              onClick={() => {
                setConnectMode((v) => !v);
                setConnectFrom(null);
              }}
            >
              {connectMode ? "ESC · Cancelar conexão" : "+ Criar link"}
            </button>
          </div>
          <section className="command-center">
            <div className="command-center-title">
              <div>
                <small>NETWORK OPERATIONS</small>
                <b>Command Center</b>
              </div>
              <span
                className={
                  compiled.valid ? "cc-engine-ready" : "cc-engine-error"
                }
              >
                ● {compiled.valid ? "ENGINE READY" : "ENGINE ERROR"}
              </span>
            </div>
            <div className="cc-metrics">
              <div>
                <small>DISPOSITIVOS</small>
                <b>{document.nodes.length}</b>
                <span>
                  {
                    document.nodes.filter(
                      (n) => n.kind === "pc" || n.kind === "server",
                    ).length
                  }{" "}
                  endpoints
                </span>
              </div>
              <div>
                <small>SWITCHES</small>
                <b>
                  {document.nodes.filter((n) => n.kind === "switch").length}
                </b>
                <span>camada de acesso</span>
              </div>
              <div>
                <small>ROTEADORES</small>
                <b>
                  {document.nodes.filter((n) => n.kind === "router").length}
                </b>
                <span>camada de rede</span>
              </div>
              <div>
                <small>ENLACES</small>
                <b>{document.links.length}</b>
                <span>conexões no documento</span>
              </div>
            </div>
            <div className={"cc-validation " + (compiled.valid ? "" : "error")}>
              <i /> <span>{compiled.message}</span>
              <small>
                {compiled.valid ? "DOCUMENT VALIDATED" : "VALIDATION FAILED"}
              </small>
            </div>
          </section>
          <div className={"canvas-wrap " + (view === "3d" ? "canvas-3d" : "")}>
            <div className="canvas-hud">
              <span>
                {view === "3d" ? "SCENE · REAL-TIME 3D" : "GRID · 24 PX"}
              </span>
              <span>
                {document.nodes.length} NÓS / {document.links.length} LINKS
              </span>
            </div>
            {view === "3d" && (
              <div className="ipv4-trace-controls">
                <input
                  aria-label="IPv4 de destino"
                  value={packetDestination}
                  onChange={(e) => setPacketDestination(e.target.value)}
                  placeholder="IPv4 de destino (ex.: 192.168.20.10)"
                />
                <button onClick={sendIpv4Packet} disabled={!compiled.valid}>
                  Enviar IPv4 real
                </button>
                <span>
                  {traceEvents.length
                    ? traceEvents
                        .map((e) =>
                          e.type === "router-hop"
                            ? "Roteador " +
                              e.routerId +
                              " · " +
                              e.ingressInterface +
                              " → " +
                              (e.egressInterface ?? "descartado")
                            : e.type === "packet-delivered"
                              ? "Entregue em " + e.destinationDeviceId
                              : e.type === "packet-dropped"
                                ? "Descartado: " + e.reason
                                : e.type === "packet-start"
                                  ? "Origem " + e.sourceDeviceId
                                  : "",
                        )
                        .filter(Boolean)
                        .join("  /  ")
                    : "O percurso aparece após um envio real."}
                </span>
              </div>
            )}
            {view === "2d" && (
              <div className="canvas-controls" aria-label="Controles do canvas">
                <button
                  onClick={() => zoomCanvas(-0.1)}
                  title="Diminuir zoom"
                  aria-label="Diminuir zoom"
                >
                  −
                </button>
                <output>{Math.round(zoom * 100)}%</output>
                <button
                  onClick={() => zoomCanvas(0.1)}
                  title="Aumentar zoom"
                  aria-label="Aumentar zoom"
                >
                  +
                </button>
                <button
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  title="Centralizar canvas"
                  aria-label="Centralizar canvas"
                >
                  ⟲
                </button>
              </div>
            )}
            {view === "3d" ? (
              <Network3DView
                nodes={document.nodes}
                links={document.links}
                selectedId={selectedId}
                onSelect={chooseNode}
                onPositionChange={moveNodeFrom3D}
                traceEvents={traceEvents}
              />
            ) : (
              <div
                className={"board " + (panning ? "is-panning" : "")}
                style={{
                  transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})`,
                }}
                onWheel={(e) => {
                  e.preventDefault();
                  zoomCanvas(e.deltaY > 0 ? -0.08 : 0.08);
                }}
                onPointerDown={startPan}
                onPointerMove={pointerMove}
                onPointerUp={() => {
                  setDragging(null);
                  setPanning(null);
                }}
                onPointerCancel={() => {
                  setDragging(null);
                  setPanning(null);
                }}
              >
                <svg className="connections" width="100%" height="100%">
                  <defs>
                    <linearGradient id="link-gradient">
                      <stop stopColor="#20d9d2" />
                      <stop offset="1" stopColor="#687bff" />
                    </linearGradient>
                  </defs>
                  {document.links.map((l) => {
                    const a = document.nodes.find((n) => n.id === l.source);
                    const b = document.nodes.find((n) => n.id === l.target);
                    if (!a || !b) return null;
                    return (
                      <g key={l.id}>
                        <line
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          className="link-shadow"
                        />
                        <line
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          className={
                            "link-line " +
                            (compiled.valid ? "link-valid" : "link-invalid")
                          }
                        />
                        <circle
                          cx={(a.x + b.x) / 2}
                          cy={(a.y + b.y) / 2}
                          r="3"
                          className="link-pulse"
                        />
                      </g>
                    );
                  })}
                </svg>
                {document.nodes.map((n) => (
                  <button
                    key={n.id}
                    className={
                      "device-node node-" +
                      n.kind +
                      " " +
                      (selectedId === n.id ? "chosen" : "") +
                      " " +
                      (connectFrom === n.id ? "connect-source" : "") +
                      (document.links.some(
                        (l) => l.source === n.id || l.target === n.id,
                      )
                        ? " has-links"
                        : " isolated")
                    }
                    style={{ left: n.x, top: n.y }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      pointerDown(e, n);
                    }}
                  >
                    <span className="node-glyph">
                      {palette.find((p) => p.kind === n.kind)?.glyph}
                    </span>
                    <span className="node-label">{n.name}</span>
                    <span className="node-type">{n.kind.toUpperCase()}</span>
                    {n.ip && <span className="node-ip">{n.ip}</span>}
                    <i className="node-port port-left" />
                    <i className="node-port port-right" />
                  </button>
                ))}
                {!document.nodes.length && (
                  <div className="empty-state">
                    Adicione dispositivos para começar sua topologia.
                  </div>
                )}
              </div>
            )}
          </div>
          {terminalOpen && compiled.valid && compiled.topology && (
            <TerminalPanel
              topology={compiled.topology}
              nodes={document.nodes.filter(
                (n) => n.kind === "switch" || n.kind === "router",
              )}
              onUpdate={updateNode}
            />
          )}
          <footer className="statusbar">
            <span className={compiled.valid ? "status-ok" : "status-error"}>
              ● {compiled.valid ? "ENGINE READY" : "ENGINE ERROR"}
            </span>
            <span>{notice}</span>
            <span>
              ZOOM {Math.round(zoom * 100)}% · ESPAÇO+ARRASTAR PARA MOVER · 0
              RESET
            </span>
          </footer>
        </section>
        <InspectorPanel
          selected={selected}
          nodes={document.nodes}
          links={document.links}
          valid={compiled.valid}
          message={compiled.message}
          notice={notice}
          onUpdate={updateNode}
          onRemove={removeSelected}
        />
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        actions={actions}
      />
    </main>
  );
}

export function App() {
  const [route, setRoute] = useState(() =>
    window.location.pathname === "/studio" ? "studio" : "home",
  );
  useEffect(() => {
    const onPopState = () =>
      setRoute(window.location.pathname === "/studio" ? "studio" : "home");
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  const enterStudio = () => {
    if (window.location.pathname !== "/studio")
      window.history.pushState({}, "", "/studio");
    setRoute("studio");
  };
  return route === "studio" ? (
    <StudioApp />
  ) : (
    <LandingScreen onEnter={enterStudio} />
  );
}

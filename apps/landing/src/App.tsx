const repository = "https://github.com/eu-waliston/netlab-studio";

const capabilities = [
  {
    number: "01",
    title: "Topologias visuais",
    description: "Monte laboratórios com PCs, servidores, switches e roteadores. Arraste dispositivos, crie links e valide a estrutura.",
    tag: "EDITOR 2D · MVP",
    icon: "⌘"
  },
  {
    number: "02",
    title: "Comportamento de rede",
    description: "Um motor determinístico conecta os conceitos à execução: switching, VLANs, IPv4, roteamento, ACLs e NAT.",
    tag: "NETWORK ENGINE",
    icon: "⌁"
  },
  {
    number: "03",
    title: "Aprendizado reproduzível",
    description: "Experimente cenários controlados, inspecione resultados e evolua a partir de comportamentos que podem ser testados.",
    tag: "DETERMINISTIC CORE",
    icon: "◎"
  }
];

const layers = [
  { name: "STUDIO", detail: "Editor visual e workspace", tone: "cyan" },
  { name: "TOPOLOGY", detail: "Dispositivos, portas e links", tone: "blue" },
  { name: "NETWORK ENGINE", detail: "Protocolos e encaminhamento", tone: "violet" }
];

function NetworkPreview() {
  return <div className="preview-shell" aria-label="Prévia ilustrativa de uma topologia de rede">
    <div className="preview-top"><span><i /> LAB / TOPOLOGY_01</span><span>SIMULATION VIEW <b>● READY</b></span></div>
    <div className="preview-grid">
      <svg className="preview-lines" viewBox="0 0 620 330" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="wire" x1="0" x2="1"><stop stopColor="#21d7cc"/><stop offset="1" stopColor="#7386ff"/></linearGradient></defs>
        <path d="M105 160 L280 160 L505 78 M280 160 L505 245" />
        <path className="wire-muted" d="M280 160 L280 48" />
        <circle cx="280" cy="160" r="4"/><circle cx="390" cy="119" r="3"/><circle cx="390" cy="202" r="3"/>
      </svg>
      <div className="preview-device pc-device"><span className="device-icon">▣</span><strong>PC-01</strong><small>192.168.10.10</small><em>HOST</em></div>
      <div className="preview-device switch-device"><span className="device-icon">◈</span><strong>SW-01</strong><small>VLAN 10 · VLAN 20</small><em>SWITCH</em></div>
      <div className="preview-device server-device"><span className="device-icon">▤</span><strong>SRV-01</strong><small>192.168.10.20</small><em>SERVER</em></div>
      <div className="preview-device router-device"><span className="device-icon">◎</span><strong>R-01</strong><small>10.0.0.1</small><em>ROUTER</em></div>
      <div className="packet-label">ETHERNET · IPv4</div>
    </div>
    <div className="preview-bottom"><span>4 NODES</span><span>3 LINKS</span><span>ENGINE VALIDATION <b>PASS</b></span></div>
  </div>;
}

export function App() {
  return <main>
    <nav className="nav container">
      <a className="brand" href="#top" aria-label="NetLab Studio início"><span className="brand-symbol">N<span>.</span></span><span>NETLAB <b>STUDIO</b><small>NETWORK LEARNING ENVIRONMENT</small></span></a>
      <div className="nav-links"><a href="#plataforma">Plataforma</a><a href="#engine">Network engine</a><a href="#roadmap">Roadmap</a></div>
      <a className="nav-cta" href={repository} target="_blank" rel="noreferrer">Ver no GitHub <span>↗</span></a>
    </nav>

    <section className="hero container" id="top">
      <div className="hero-copy">
        <div className="eyebrow"><span className="pulse" /> LABORATÓRIO VIRTUAL DE REDES <span className="eyebrow-line" /></div>
        <h1>Redes não se decoram.<br/><span>Se constroem.</span></h1>
        <p className="hero-description">Um ambiente interativo para desenhar topologias, explorar protocolos e compreender o que acontece por trás de cada pacote.</p>
        <div className="hero-actions"><a className="button-primary" href="#plataforma">Explore a plataforma <span>↓</span></a><a className="button-secondary" href={repository} target="_blank" rel="noreferrer">Acessar repositório <span>↗</span></a></div>
        <div className="hero-meta"><span><i className="meta-dot" /> OPEN SOURCE DEVELOPMENT</span><span>BUILT FOR CURIOSITY</span></div>
      </div>
      <div className="hero-visual"><div className="visual-glow" /><div className="visual-kicker">LIVE WORKSPACE <span>PREVIEW_001</span></div><NetworkPreview /><div className="visual-caption"><span>FIG. 01</span> Uma rede começa com uma conexão.</div></div>
      <div className="hero-index">01 <span>/ 04</span></div>
    </section>

    <section className="ticker" aria-label="Tecnologias e conceitos"><div className="ticker-track"><span>ETHERNET</span><i>✳</i><span>VLAN</span><i>✳</i><span>IPv4</span><i>✳</i><span>ROUTING</span><i>✳</i><span>ACL</span><i>✳</i><span>NAT / PAT</span><i>✳</i><span>TCP / UDP</span><i>✳</i><span>ETHERNET</span><i>✳</i><span>VLAN</span><i>✳</i><span>IPv4</span><i>✳</i><span>ROUTING</span></div></section>

    <section className="section container" id="plataforma">
      <div className="section-heading"><div><div className="eyebrow">01 — A PLATAFORMA</div><h2>Do diagrama ao<br/><span>comportamento real.</span></h2></div><p>O NetLab Studio aproxima a representação visual da rede de um motor que modela seu funcionamento. Menos caixas estáticas. Mais entendimento.</p></div>
      <div className="capability-grid">{capabilities.map((item) => <article className="capability-card" key={item.number}><div className="card-top"><span>{item.number}</span><span className="capability-icon">{item.icon}</span></div><h3>{item.title}</h3><p>{item.description}</p><div className="card-tag">{item.tag}</div></article>)}</div>
    </section>

    <section className="engine-section" id="engine"><div className="container engine-layout">
      <div className="engine-copy"><div className="eyebrow">02 — ARQUITETURA</div><h2>Uma interface.<br/><span>Um motor de verdade.</span></h2><p>O editor visual compila a topologia para o mesmo modelo utilizado pelo network-engine. Assim, a representação não é apenas ilustrativa: ela é validada pelo domínio de rede.</p><a className="text-link" href={repository + "/tree/main/packages/network-engine"} target="_blank" rel="noreferrer">Explorar o network-engine <span>↗</span></a></div>
      <div className="architecture-card">{layers.map((layer, index) => <div className="architecture-row" key={layer.name}><div className={"layer-icon " + layer.tone}>{index === 0 ? "▦" : index === 1 ? "⌘" : "⌁"}</div><div><strong>{layer.name}</strong><small>{layer.detail}</small></div><span className="layer-index">0{index + 1}</span></div>)}<div className="architecture-foot"><span>SHARED DOMAIN MODEL</span><span className="architecture-status"><i /> CONNECTED</span></div></div>
    </div></section>

    <section className="section container roadmap-section" id="roadmap"><div className="section-heading"><div><div className="eyebrow">03 — EVOLUÇÃO CONTÍNUA</div><h2>Construído em camadas.<br/><span>Sem atalhos mágicos.</span></h2></div><p>O projeto evolui por etapas verificáveis. O que está implementado é separado do que ainda está no horizonte.</p></div>
      <div className="roadmap-grid"><article className="roadmap-card implemented"><div className="roadmap-state"><i /> IMPLEMENTADO</div><h3>Fundamentos de rede</h3><ul><li>Ethernet switching, VLANs e STP simplificado</li><li>IPv4, ARP, DHCP básico e ICMP ping</li><li>Roteamento estático, ACL, NAT e PAT</li><li>TCP/UDP, checksums e fragmentação IPv4</li><li>Editor 2D de topologia com importação/exportação JSON</li></ul></article><article className="roadmap-card planned"><div className="roadmap-state"><i /> NO ROADMAP</div><h3>Próximas fronteiras</h3><ul><li>Serviços DNS, HTTP e DHCP integrados</li><li>RIPv2, OSPF, RSTP e IPv6</li><li>CLI de dispositivos e inspeção de pacotes</li><li>Workspace 3D sincronizado com a simulação</li><li>Labs guiados, progresso e persistência</li></ul></article></div>
      <p className="roadmap-note">Escopo técnico baseado no roadmap do repositório. STP e workspace 3D possuem limitações documentadas; não representam implementações completas de padrões ou renderização 3D real.</p>
    </section>

    <section className="closing container"><div className="closing-orbit">N<span>.</span></div><div><div className="eyebrow">04 — EXPLORE O PROJETO</div><h2>Entenda a rede.<br/><span>Pacote por pacote.</span></h2><p>O laboratório está em desenvolvimento ativo. Acompanhe o código, os testes e as próximas entregas.</p><a className="button-primary" href={repository} target="_blank" rel="noreferrer">Acompanhar no GitHub <span>↗</span></a></div><div className="closing-coordinate">LAT 00°00'00"<br/>NET 192.168.0.0/24</div></section>

    <footer className="footer container"><a className="footer-brand" href="#top">NETLAB <b>STUDIO</b></a><span>UM PROJETO OPEN SOURCE EM CONSTRUÇÃO.</span><a href={repository} target="_blank" rel="noreferrer">GITHUB ↗</a><span>© 2027 NETLAB STUDIO</span></footer>
  </main>;
}
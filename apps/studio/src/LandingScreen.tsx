import './LandingScreen.css';

type LandingScreenProps = {
  onEnter: () => void;
};

const nodes = [
  { x: 12, y: 27, delay: '0s', size: 'node-small' },
  { x: 25, y: 15, delay: '.35s', size: 'node-medium' },
  { x: 39, y: 35, delay: '.7s', size: 'node-small' },
  { x: 54, y: 18, delay: '.2s', size: 'node-large' },
  { x: 68, y: 39, delay: '.9s', size: 'node-medium' },
  { x: 84, y: 20, delay: '.45s', size: 'node-small' },
  { x: 91, y: 53, delay: '1.1s', size: 'node-medium' },
  { x: 73, y: 72, delay: '.6s', size: 'node-small' },
  { x: 48, y: 79, delay: '1.25s', size: 'node-medium' },
  { x: 27, y: 66, delay: '.8s', size: 'node-large' },
  { x: 8, y: 77, delay: '1.4s', size: 'node-small' },
];

export function LandingScreen({ onEnter }: LandingScreenProps) {
  return (
    <main className="trama-landing">
      <div className="landing-grid" aria-hidden="true" />
      <div className="landing-glow landing-glow-a" aria-hidden="true" />
      <div className="landing-glow landing-glow-b" aria-hidden="true" />

      <header className="landing-nav">
        <a className="landing-brand" href="/" aria-label="TRAMA, página inicial">
          <span className="landing-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 48 48" fill="none">
              <path d="M24 4.8 42 15v18L24 43.2 6 33V15L24 4.8Z" stroke="currentColor" strokeWidth="2" />
              <path d="M14 17h20M24 17v18M14 17v14M34 17v14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              <circle cx="24" cy="17" r="3.2" fill="currentColor" />
              <circle cx="14" cy="31" r="2.8" fill="currentColor" />
              <circle cx="34" cy="31" r="2.8" fill="currentColor" />
            </svg>
          </span>
          <span className="landing-brand-word">TRAMA</span>
        </a>
        <div className="landing-nav-status"><span /> AMBIENTE DE SIMULAÇÃO</div>
      </header>

      <section className="landing-hero">
        <div className="landing-network-art" aria-hidden="true">
          <svg className="landing-network-lines" viewBox="0 0 1000 520" preserveAspectRatio="none">
            <defs>
              <linearGradient id="trama-line-gradient" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#55f2e5" stopOpacity=".02" />
                <stop offset=".5" stopColor="#55f2e5" stopOpacity=".5" />
                <stop offset="1" stopColor="#8b7cff" stopOpacity=".08" />
              </linearGradient>
            </defs>
            <g stroke="url(#trama-line-gradient)" strokeWidth="1.25" fill="none">
              <path d="M70 145 250 78 390 180 545 95 710 205 875 105 940 275" />
              <path d="M70 145 80 400 270 340 390 180 480 410 710 205 740 390 940 275" />
              <path d="M250 78 270 340 480 410 545 95 740 390 875 105" />
              <path d="M80 400 250 78 545 95 940 275" />
              <path d="M270 340 390 180 710 205 875 105" />
            </g>
          </svg>
          {nodes.map((node, index) => (
            <span
              key={index}
              className={`landing-network-node ${node.size}`}
              style={{ left: `${node.x}%`, top: `${node.y}%`, animationDelay: node.delay }}
            />
          ))}
          <div className="landing-network-scan" />
        </div>

        <div className="landing-eyebrow"><span /> NETWORK ENGINEERING STUDIO</div>
        <h1 className="landing-wordmark">TRAMA</h1>
        <div className="landing-rule"><span /></div>
        <p className="landing-subtitle">NETWORK SIMULATION STUDIO</p>
        <p className="landing-description">
          Projete redes. Conecte ideias.<br className="landing-desktop-break" />
          Veja a infraestrutura ganhar vida.
        </p>
        <button className="landing-enter" onClick={onEnter}>
          <span>ENTRAR NO STUDIO</span>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4.5 12h14m-6-6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <p className="landing-hint">SEU LABORATÓRIO DE REDES COMEÇA AQUI</p>
      </section>

      <footer className="landing-footer">
        <span>TRAMA <i>·</i> NETWORK ENGINE</span>
        <div className="landing-capabilities">
          <span>TOPOLOGY DESIGN</span><i />
          <span>DEVICE CONFIGURATION</span><i />
          <span>NETWORK SIMULATION</span>
        </div>
        <span className="landing-version">BETA · 0.1</span>
      </footer>
    </main>
  );
}

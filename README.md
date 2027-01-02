# TRAMA

**Construa. Conecte. Experimente.**

TRAMA é um laboratório interativo de engenharia de redes, criado no Brasil para projetar topologias, explorar protocolos e compreender o funcionamento das redes de computadores.

**Um laboratório virtual para construir topologias, explorar protocolos e entender redes de computadores na prática.**

TRAMA é um projeto educacional em desenvolvimento que combina um editor visual de topologias com um motor de rede determinístico escrito em TypeScript. A proposta é aproximar o que aparece no diagrama do comportamento que acontece dentro da rede: dispositivos, enlaces, quadros, pacotes e encaminhamento.

> **Status:** versão educacional 0.1 com escopo principal entregue. O motor cobre switching, VLAN, IPv4, roteamento, ACL, NAT/PAT, transporte determinístico e serviços DNS/HTTP/DHCP simplificados. Os limites e recursos adiados estão documentados em [ROADMAP.md](./ROADMAP.md).

## Visão geral

- **Editor visual:** adicione PCs, servidores, switches e roteadores; mova dispositivos, crie links, edite propriedades e valide a topologia.
- **Importação e exportação:** salve e carregue projetos de topologia em JSON.
- **Motor determinístico:** modele o comportamento da rede com resultados reproduzíveis e testes automatizados.
- **Arquitetura compartilhada:** o Studio compila o documento visual para o modelo \`NetworkTopology\` usado pelo \`network-engine\`.

## Funcionalidades implementadas

O escopo abaixo reflete o código e o roadmap atual do repositório. Implementações simplificadas não são apresentadas como conformidade integral com padrões.

### Switching e camada 2

- Aprendizagem de endereços MAC, encaminhamento e flooding Ethernet.
- VLANs, portas access/trunk e topologias com múltiplos switches.
- STP simplificado e determinístico, sem alegar implementação completa de IEEE 802.1D/RSTP.
- Serialização Ethernet II, 802.1Q e ARP Ethernet/IPv4.

### IPv4 e roteamento

- Endereçamento IPv4, subnetting, ARP e ping ICMP.
- DHCP básico.
- Interfaces de roteador, rotas conectadas e estáticas, longest-prefix match e encaminhamento por múltiplos roteadores.
- ACL IPv4 por interface e direção.
- NAT estático e PAT para TCP/UDP e ICMP Echo.
- TTL, erros ICMP de encaminhamento, checksums e validação de pacotes.
- Fragmentação e remontagem IPv4, MTU por interface e tratamento do bit DF.

### Transporte e topologia

- Modelos estruturados de IPv4, TCP e UDP.
- Transporte TCP/UDP determinístico integrado ao encaminhamento IPv4/Ethernet da topologia.
- Serialização e parsing de pacotes para os limites de comunicação entre hosts, switches e roteadores.
- Testes de regressão para os fluxos implementados, incluindo NAT/PAT e erros ICMP com citação do pacote original.

### Studio

- Editor 2D com drag-and-drop de dispositivos e criação de links.
- Inspetor de propriedades.
- Validação da topologia pelo motor de rede.
- Importação e exportação de arquivos JSON.

## Arquitetura

O repositório é um monorepo \`pnpm\` orquestrado pelo Turborepo:

\`\`\`text
trama/
├── apps/
│   ├── landing/             # Landing page do projeto
│   └── studio/              # Editor visual de topologias
├── packages/
│   └── network-engine/      # Motor determinístico de rede
├── .github/workflows/       # CI
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
└── ROADMAP.md
\`\`\`

### Fluxo entre Studio e engine

\`\`\`mermaid
flowchart LR
    A[Editor visual] --> B[TopologyDocument]
    B --> C[compileTopology]
    C --> D[NetworkTopology]
    D --> E[SwitchCore]
    D --> F[RouterCore]
    D --> G[VirtualPc]
    E --> H[Encaminhamento e protocolos]
    F --> H
    G --> H
\`\`\`

- \`apps/studio\`: interface React para edição e validação de topologias.
- \`packages/network-engine\`: domínio de rede e mecanismos de switching, roteamento, transporte e serialização.
- \`apps/landing\`: página pública de apresentação do projeto.

## Stack

| Camada | Tecnologias |
| --- | --- |
| Linguagem | TypeScript |
| Interface | React 19 |
| Build da aplicação | Vite 6 |
| Monorepo | pnpm workspaces + Turborepo |
| Testes | Vitest |
| Tipagem | TypeScript |
| Automação | GitHub Actions |

## Começando

### Requisitos

- Node.js 22
- pnpm 10.6.5

Ative a versão de pnpm usada pelo projeto:

\`\`\`bash
corepack enable
corepack prepare pnpm@10.6.5 --activate
\`\`\`

### Instalação

Clone o repositório e instale as dependências:

\`\`\`bash
git clone https://github.com/eu-waliston/netlab-studio.git
cd netlab-studio
pnpm install
\`\`\`

### Executar o Studio

\`\`\`bash
pnpm --filter @netlab/studio dev
\`\`\`

O Vite exibirá o endereço local no terminal.

### Executar a landing page

\`\`\`bash
pnpm --filter @netlab/landing dev
\`\`\`

### Testar e validar

Na raiz do monorepo:

\`\`\`bash
pnpm test
pnpm typecheck
pnpm build
\`\`\`

Também é possível executar os testes apenas do motor:

\`\`\`bash
pnpm --filter @netlab/network-engine test
\`\`\`

## Estado e evolução

A versão educacional 0.1 entrega o editor visual 2D e o motor determinístico com os principais fluxos de switching, IPv4, roteamento, NAT/PAT e serviços básicos. O projeto não pretende simular integralmente equipamentos comerciais nem todos os RFCs.

Consulte [ROADMAP.md](./ROADMAP.md) para o inventário do que está entregue, limitações técnicas e ideias explicitamente adiadas. A evolução passa a priorizar correções, estabilidade e melhorias concretas de usabilidade, sem ampliar o escopo por padrão.

## Princípios do projeto

1. **Determinismo:** o mesmo cenário deve produzir resultados reproduzíveis.
2. **Integração real:** funcionalidades precisam participar do fluxo da topologia quando aplicável, não existir apenas como classes isoladas ou mocks.
3. **Testabilidade:** comportamento novo deve vir acompanhado de testes automatizados.
4. **Precisão técnica:** simplificações e limites devem ser documentados, sem alegar compatibilidade que não foi demonstrada.
5. **Evolução incremental:** cada etapa deve preservar a estabilidade das funcionalidades já implementadas.

## Contribuindo

Sugestões, correções e contribuições são bem-vindas. Para mudanças maiores, abra uma issue descrevendo o cenário, o comportamento esperado e a forma de validação. Pull requests devem incluir testes para os comportamentos adicionados ou alterados.

## Licença

Ainda não há uma licença open source definida neste repositório. Até que uma licença seja adicionada, não presuma permissão para redistribuir ou reutilizar o código.

---

Desenvolvido por [Waliston Euripedes](https://github.com/eu-waliston).

### Visualização 3D

O Studio inclui um ambiente 3D interativo com Three.js, racks, equipamentos, cabos espaciais e seleção sincronizada com o Inspector. Consulte [`docs/3d-environment.md`](docs/3d-environment.md) para os controles e limites desta visualização.

# NetLab Studio — estado do projeto

O NetLab Studio é um laboratório educacional de redes com editor visual 2D e motor determinístico em TypeScript. Este documento registra o escopo entregue na versão atual e separa explicitamente os recursos experimentais e as ideias futuras. O objetivo é evitar que o projeto permaneça indefinidamente em expansão.

## Escopo entregue

### Motor de rede

- [x] Switching Ethernet com aprendizagem MAC, encaminhamento e flooding.
- [x] VLANs, portas access/trunk e topologias com múltiplos switches.
- [x] STP simplificado e determinístico.
- [x] IPv4, subnetting, ARP e ICMP Echo.
- [x] Roteadores com interfaces, rotas conectadas e estáticas, longest-prefix match e encaminhamento multi-roteador.
- [x] ACL IPv4 inbound/outbound.
- [x] NAT estático e PAT para TCP/UDP e ICMP Echo no encaminhamento da topologia.
- [x] TTL, ICMP destination-unreachable/time-exceeded e citação mínima do pacote original.
- [x] Checksums IPv4/TCP/UDP/ICMP, validação de pacotes, fragmentação e remontagem IPv4, MTU e DF.
- [x] Serialização Ethernet II, 802.1Q, ARP e IPv4.
- [x] Transporte TCP/UDP determinístico, serviços DNS/HTTP integrados à topologia e resposta automática.
- [x] DHCP com servidor e atribuição de leases integrada aos hosts por operação da topologia.
- [x] Relógio lógico para expiração de estado NAT e buffers de remontagem.

### Studio

- [x] Editor visual 2D para PCs, servidores, switches e roteadores.
- [x] Criação e remoção de dispositivos e links, movimentação no canvas e seleção.
- [x] Inspetor de propriedades com IPv4, máscara, gateway, DNS e configuração VLAN básica.
- [x] Configuração de múltiplas interfaces de roteador e seleção de interface em links.
- [x] Validação do documento pelo motor de rede.
- [x] Importação e exportação de topologias JSON v1.
- [x] Prévia em perspectiva CSS (2.5D), sem renderer 3D real.

### Engenharia e qualidade

- [x] Monorepo pnpm/Turborepo.
- [x] Testes automatizados com Vitest.
- [x] CI GitHub Actions para testes, typecheck e build.
- [x] Documentação das integrações e limitações conhecidas.

## Limites conhecidos da versão

Os itens abaixo não devem ser interpretados como implementações completas de protocolos ou recursos de equipamentos reais:

- TCP é um modelo determinístico de conexões e entrega de aplicação. Não implementa uma pilha TCP byte-accurate com retransmissão, congestionamento, temporizadores e controle completo de janela.
- DHCP usa alocação determinística integrada à topologia. O fluxo DORA não é transmitido como broadcast DHCP serializado em Ethernet e não há DHCP relay completo.
- DNS e HTTP são serviços educacionais simplificados, com payloads estruturados. Não são servidores de produção nem implementações completas dos RFCs.
- A CLI disponível é focada no roteador e não cobre todos os modos e comandos de switches/hosts.
- O editor não oferece múltiplas interfaces configuráveis em hosts, estado operacional real de cada porta nem renderer 3D.
- O projeto não oferece persistência remota, contas, sincronização, catálogo guiado de labs ou dashboard de aprendizagem.

## Fora do escopo desta entrega

Os itens a seguir ficam explicitamente adiados. Não são bloqueadores para considerar concluída a versão educacional atual:

- RIPv2, OSPF e redistribuição/seleção avançada de rotas dinâmicas.
- RSTP completo, Port Security, EtherChannel, CDP/LLDP e QoS.
- IPv6, Neighbor Discovery, ICMPv6 e SLAAC.
- HTTPS/TLS educacional, NTP, SSH/Telnet e FTP.
- CLI universal para todos os dispositivos.
- Workspace 3D real, inspetor de pacotes, timeline e simulação orientada a eventos.
- Catálogo CCNA, avaliação automática, persistência em nuvem, autenticação e backend.
- Telemetria, analytics e serviços pagos.

## Critério de manutenção

Uma mudança só deve entrar no escopo entregue quando:
1. resolver um comportamento observável;
2. tiver teste automatizado adequado;
3. estiver conectada ao fluxo da topologia quando aplicável;
4. documentar simplificações e limitações;
5. preservar compatibilidade com documentos de projeto existentes.

## Validação local

Na raiz do repositório:

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

Para validar somente o motor:

```bash
pnpm --filter @netlab/network-engine test
pnpm --filter @netlab/network-engine typecheck
```

## Estado

**Versão educacional 0.1: escopo funcional principal entregue.** O trabalho futuro deve ser orientado por bugs, experiência de uso e necessidades concretas, não pela obrigação de implementar indefinidamente todos os protocolos existentes.

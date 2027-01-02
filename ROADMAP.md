# NetLab Studio — Roadmap de implementação

Este documento separa o que já existe do que ainda precisa ser construído. O projeto é um simulador educacional determinístico; não deve alegar equivalência completa com equipamentos Cisco ou implementação integral de padrões sem testes de conformidade.

## Estado atual confirmado no repositório

- [x] Switching Ethernet: aprendizagem MAC, encaminhamento, flooding e filtros de VLAN.
- [x] VLAN, portas access/trunk e múltiplos switches.
- [x] STP simplificado e determinístico (não é uma implementação IEEE 802.1D/RSTP completa).
- [x] Modelo de dispositivos, links e topologia.
- [x] IPv4, subnetting, DHCP básico, ARP e ping ICMP.
- [x] Router core com interfaces, rotas conectadas/estáticas e longest-prefix match.
- [x] ACL IPv4 por interface e direção.
- [x] NAT estático e PAT para TCP/UDP e ICMP Echo, integrados ao encaminhamento estruturado; ICMP errors citados permanecem fora do escopo atual.
- [x] Modelos estruturados IPv4, TCP e UDP.
- [x] Transporte TCP/UDP determinístico e encaminhamento IPv4 estruturado (limites documentados em TRANSPORT-INTEGRATION.md).

## Pendências priorizadas

### P0 — Correção e integração do motor
- [ ] Executar testes, typecheck e build em CI; adicionar workflow GitHub Actions e cobertura mínima.
- [x] Serializar Ethernet II/802.1Q e ARP Ethernet/IPv4 e validar round-trip.
- [x] Encapsular e decapsular IPv4 serializado em Ethernet nos limites host/roteador, com ARP binário para resolução do gateway e do host diretamente conectado.
- [x] Encaminhar datagramas IPv4 automaticamente por múltiplos roteadores, resolvendo o next-hop recursivo e criando um novo frame Ethernet em cada salto L3.
- [x] Resolver next-hops estáticos recursivos no RouterCore até uma interface diretamente conectada e integrar a resolução ao encaminhamento multi-roteador.
- [x] Integrar NAT/PAT TCP/UDP, ACLs inbound/outbound e entrega de transporte ao caminho real de encaminhamento Ethernet da topologia; o helper `forwardNatPacket` permanece apenas para compatibilidade e inspeção de tradução.
- [x] Implementar ICMP destination-unreachable e time-exceeded gerados pelo encaminhamento.
- [x] Decrementar TTL em cada salto L3 e interromper loops de roteamento; produzir falhas para rotas ausentes e interfaces down.
- [x] Adicionar checksums IPv4/TCP/UDP/ICMP e validação de pacotes.
- [x] Adicionar fragmentação IPv4 em wire bytes por MTU, reassembly fora de ordem, rejeição de sobreposição, limites de memória/datagramas e expiração por relógio lógico.
- [x] Aplicar MTU configurável por interface de roteador no encaminhamento multi-roteador, fragmentar a saída Ethernet e remontar automaticamente em roteadores intermediários e hosts de destino.
- [x] Preservar o bit IPv4 DF na serialização; descartar datagramas DF maiores que o MTU de saída e gerar ICMP Destination Unreachable (code 4) com o next-hop MTU.
- [x] Expor avanço explícito do relógio lógico e inspeção dos buffers de remontagem IPv4 nos roteadores e hosts.
- [x] Implementar NAT estático e PAT bidirecional para TCP/UDP no encaminhamento real da topologia, com ACLs avaliadas nos limites de entrada e saída.
- [x] Implementar NAT estático para ICMP Echo e PAT para echo-request/echo-reply, incluindo tradução do identificador ICMP no encaminhamento Ethernet real.
- [x] Adicionar expiração determinística de traduções PAT TCP/UDP e ICMP por relógio lógico da simulação; o timeout padrão é 300 ticks e pode ser avançado explicitamente pelo laboratório.
- [x] Incluir os 28 bytes mínimos do pacote IPv4 original em ICMP destination-unreachable/time-exceeded e traduzir os campos citados no retorno por NAT estático, PAT TCP/UDP e PAT ICMP Echo; o checksum TCP completo não pode ser ajustado a partir da citação mínima.

### P1 — Serviços de rede
- [ ] DNS autoritativo/cache, tipos A/AAAA/CNAME e resolução via topologia.
- [ ] HTTP simulado com roteamento por método/caminho, status, headers e corpo.
- [ ] HTTPS/TLS educacional: handshake conceitual, certificados fictícios e limites claramente descritos (não criptografia de produção).
- [ ] DHCP integrado ao broadcast/relay e aos hosts.
- [ ] NTP, SSH/Telnet e FTP simulados.
- [ ] Serviços executáveis em hosts/servidores, com portas/listeners e tráfego passando pelo motor L3/L4.

### P2 — Roteamento e switching avançados
- [ ] RIPv2: anúncios, métricas, split horizon, poison reverse e convergência determinística.
- [ ] OSPF: áreas, Router ID, adjacências, LSDB, LSA, SPF, custos e convergência.
- [ ] Rotas dinâmicas integradas à tabela do RouterCore, distância administrativa e redistribuição controlada.
- [ ] RSTP com papéis/estados, BPDUs e temporização simulada.
- [ ] Port Security, EtherChannel, CDP/LLDP e QoS.
- [ ] IPv6: endereçamento, Neighbor Discovery, ICMPv6, SLAAC e roteamento.

### P3 — CLI e experiência do laboratório
- [ ] Parser CLI com modos user/privileged/config/interface e histórico.
- [ ] Comandos show, configure, interface, VLAN, trunk, routing, ACL, NAT, DHCP e troubleshooting.
- [ ] CLI deve alterar o mesmo estado usado pela topologia visual e pelo motor.
- [x] Editor 2D MVP de topologia com drag-and-drop, criação de links, inspetor, importação/exportação JSON e validação pelo network-engine. Configuração visual avançada de portas/VLANs permanece pendente.
- [ ] Workspace 3D real sincronizado com o mesmo estado da simulação (o editor atual oferece apenas uma prévia 2.5D em perspectiva CSS; renderer 3D ainda pendente).
- [ ] Inspetor de pacotes, timeline, logs, tabela MAC, ARP, rotas, ACL, NAT e serviços.
- [ ] Simulação passo a passo, pausa, avanço de eventos e reset.

### P4 — Plataforma de aprendizagem e produto
- [ ] Catálogo de labs alinhados aos objetivos CCNA, com níveis e pré-requisitos.
- [ ] Instruções, objetivos verificáveis, dicas graduais e avaliação automática.
- [ ] Persistência de projetos, autosave, versionamento e importação/exportação.
- [ ] Dashboard de progresso, pontuação, tentativas e histórico.
- [ ] Backend/API, autenticação, armazenamento e sincronização.
- [ ] Acessibilidade, responsividade, onboarding e documentação de uso.
- [ ] CI/CD, releases, telemetria opt-in, segurança e política de privacidade.

## Sequência recomendada

1. P0: integração real de pacotes e validação automatizada.
2. P1: serviços DNS/HTTP/DHCP conectados ao transporte e à topologia.
3. P2: RIPv2 e depois OSPF; avançar para RSTP/IPv6.
4. P3: CLI e interface visual sobre uma API de estado única.
5. P4: labs CCNA, persistência e produto.

## Critério de conclusão

Uma funcionalidade só deve ser marcada como concluída quando possuir testes automatizados, estar integrada ao fluxo real da topologia quando aplicável, ter limites documentados e demonstrar comportamento reproduzível. Uma classe isolada ou um mock não equivale a um recurso funcional de ponta a ponta.

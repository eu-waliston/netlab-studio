# Ambiente 3D do NetLab Studio

O workspace 3D usa Three.js e representa a mesma `TopologyDocument` do editor 2D. Ele não cria uma topologia paralela nem altera o motor de rede.

## Elementos visuais

- Equipamentos com chassis, painel frontal e indicadores de portas.
- Racks físicos estilizados para dar escala e contexto ao laboratório.
- Cabos tridimensionais curvos entre os dispositivos conectados.
- Plintos, iluminação, sombras, grade e identificação dos dispositivos.
- Destaque luminoso para o equipamento selecionado.

## Controles

- Arrastar um equipamento: reposicioná-lo sobre o piso do laboratório; ao soltar, as coordenadas são gravadas no documento compartilhado e atualizadas no editor 2D.\n- Arrastar uma área vazia: orbitar a câmera.
- Scroll: aproximar ou afastar.
- Clicar em um equipamento: selecioná-lo e abrir suas propriedades no Inspector.
- Alterações feitas no editor 2D ou no Inspector são refletidas na cena 3D porque ambas consomem o mesmo estado.

## Limites desta versão

A cena é uma visualização 3D interativa para fins educacionais. Os chassis, racks e cabos são representações visuais, não modelos de fabricantes nem simulações físicas de portas, conectores ou cabeamento. O tráfego e o estado operacional continuam sendo responsabilidade do network-engine; a cena não afirma que um cabo está transmitindo apenas por estar desenhado.

## Implementação

- Three.js com WebGLRenderer.
- Câmera PerspectiveCamera com órbita e zoom controlados por ponteiro.\n- Raycasting e plano horizontal para arrastar equipamentos, com captura de ponteiro e distinção entre movimento de dispositivo e órbita.\n- Mapeamento reversível entre coordenadas do canvas 2D e posições no piso 3D.
- Raycaster para selecionar dispositivos.
- Geometria procedural para racks, chassis, indicadores e cabos.
- Recursos WebGL e texturas liberados no cleanup do componente.

## Organização espacial

- As posições iniciais seguem as coordenadas do editor 2D para manter a leitura familiar da topologia.
- Uma etapa de espaçamento distribui dispositivos muito próximos, reduzindo sobreposição de chassis e etiquetas.
- Os equipamentos permanecem na área central do laboratório, com os racks nas laterais para dar contexto sem bloquear a topologia.
- Os cabos recebem pequenas variações de altura e de percurso lateral para reduzir sobreposição visual em conexões próximas.
- As etiquetas flutuantes recebem mais espaço vertical e alternância sutil de posição.

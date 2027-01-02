import { NetworkTopology, RouterCore, SwitchCore, VirtualPc } from "@netlab/network-engine";

export type DeviceKind = "pc" | "server" | "switch" | "router";
export interface StudioNode {
  id: string;
  kind: DeviceKind;
  name: string;
  x: number;
  y: number;
  ip?: string;
  subnetMask?: string;
  defaultGateway?: string;
  dnsServer?: string;
  vlanId?: number;
  vlans?: number[];
  switchHostname?: string;
  switchVlans?: Array<{ id: number; name: string }>;
  switchPorts?: Array<{
    name: string;
    mode: "access" | "trunk";
    accessVlan: number;
    allowedVlans: number[];
    adminStatus: "up" | "down";
  }>;
  routerInterfaces?: Array<{ name: string; ip: string; subnetMask: string; vlanId?: number; status?: 'up' | 'down' }>;
}
export interface StudioLink {
  id: string;
  source: string;
  target: string;
  interfaceName?: string;
}
export interface TopologyDocument {
  version: 1;
  name: string;
  nodes: StudioNode[];
  links: StudioLink[];
}
export const starterTopology: TopologyDocument = {
  version: 1,
  name: "Meu primeiro laboratório",
  nodes: [
    { id: "pc-1", kind: "pc", name: "PC-01", x: 120, y: 180, ip: "192.168.10.10" },
    { id: "sw-1", kind: "switch", name: "SW-01", x: 390, y: 180 },
    { id: "server-1", kind: "server", name: "SRV-01", x: 670, y: 180, ip: "192.168.10.20" },
    { id: "r-1", kind: "router", name: "R-01", x: 390, y: 390, ip: "192.168.10.1" }
  ],
  links: [
    { id: "link-1", source: "pc-1", target: "sw-1" },
    { id: "link-2", source: "sw-1", target: "server-1" },
    { id: "link-3", source: "sw-1", target: "r-1" }
  ]
};

export function compileTopology(document: TopologyDocument): NetworkTopology {
  validateTopologyDocument(document);
  const topology = new NetworkTopology();
  const switches = new Map<string, SwitchCore>();
  const routers = new Map<string, RouterCore>();
  const hosts = new Map<string, VirtualPc>();

  document.nodes.forEach((node, index) => {
    if (node.kind === "switch") {
      const device = new SwitchCore(node.id, 24, node.switchHostname ?? node.name);
      for (const vlanId of node.vlans ?? []) if (vlanId !== 1) { const vlan = node.switchVlans?.find((item) => item.id === vlanId); device.createVlan(vlanId, vlan?.name ?? `VLAN-${vlanId}`); }
      for (const port of node.switchPorts ?? []) {
        if (port.mode === "access") device.configureAccessPort(port.name, port.accessVlan);
        else device.configureTrunkPort(port.name, port.allowedVlans);
        device.setPortAdminStatus(port.name, port.adminStatus);
      }
      topology.addSwitch(device);
      switches.set(node.id, device);
    } else if (node.kind === "router") {
      const device = new RouterCore(node.id, node.name);
      const interfaces = node.routerInterfaces?.length
        ? node.routerInterfaces
        : [{
            name: "GigabitEthernet0/0",
            ip: node.ip ?? `10.0.${index}.1`,
            subnetMask: node.subnetMask ?? "255.255.255.0",
            ...(node.vlanId === undefined ? {} : { vlanId: node.vlanId }),
          }];
      interfaces.forEach((iface, interfaceIndex) => device.addInterface({
        name: iface.name,
        ipAddress: iface.ip,
        subnetMask: iface.subnetMask,
        macAddress: macFor(index, interfaceIndex + 1),
        ...(iface.vlanId === undefined ? {} : { vlanId: iface.vlanId }),
        ...(iface.status === undefined ? {} : { status: iface.status }),
      }));
      topology.addRouter(device);
      routers.set(node.id, device);
    } else {
      const device = new VirtualPc(node.id, macFor(index, 2), node.ip ?? `192.168.10.${index + 10}`);
      device.configureIpv4({
        ipAddress: node.ip ?? `192.168.10.${index + 10}`,
        subnetMask: node.subnetMask ?? "255.255.255.0",
        defaultGateway: node.defaultGateway ?? "192.168.10.1",
        ...(node.dnsServer ? { dnsServer: node.dnsServer } : {})
      });
      topology.addDevice(device);
      hosts.set(node.id, device);
    }
  });

  const usedPorts = new Map<string, number>();
  const nextPort = (switchId: string) => {
    const current = usedPorts.get(switchId) ?? 0;
    usedPorts.set(switchId, current + 1);
    if (current >= 24) throw new Error(`O switch ${switchId} excedeu o limite de 24 portas. Remova conexões ou distribua os enlaces entre switches.`);
    return `GigabitEthernet0/${current + 1}`;
  };

  document.links.forEach((link) => {
    const sourceSwitch = switches.get(link.source);
    const targetSwitch = switches.get(link.target);

    if (sourceSwitch && targetSwitch) {
      const firstPort = nextPort(link.source);
      const secondPort = nextPort(link.target);
      const firstVlans = document.nodes.find((node) => node.id === link.source)?.vlans ?? [1];
      const secondVlans = document.nodes.find((node) => node.id === link.target)?.vlans ?? [1];
      const sharedVlans = firstVlans.filter((vlanId) => secondVlans.includes(vlanId));
      if (sharedVlans.length === 0) throw new Error("Não é possível conectar estes switches: os trunks precisam compartilhar ao menos uma VLAN configurada.");
      sourceSwitch.configureTrunkPort(firstPort, sharedVlans);
      targetSwitch.configureTrunkPort(secondPort, sharedVlans);
      topology.connectSwitches(link.source, firstPort, link.target, secondPort, link.id);
      return;
    }
    const switchId = sourceSwitch ? link.source : targetSwitch ? link.target : undefined;
    const switchDevice = switchId ? switches.get(switchId) : undefined;
    const endpointId = sourceSwitch ? link.target : link.source;
    const endpointRouter = routers.get(endpointId);
    const endpointHost = hosts.get(endpointId);
    if (!switchDevice || (!endpointRouter && !endpointHost)) {
      throw new Error("Conexão incompatível: ligue um switch a um PC, servidor ou roteador, ou conecte dois switches.");
    }
    const port = nextPort(switchId!);
    if (endpointRouter) {
      const routerNode = document.nodes.find((node) => node.id === endpointId);
      const ifaceName = link.interfaceName ?? routerNode?.routerInterfaces?.[0]?.name ?? "GigabitEthernet0/0";
      const iface = endpointRouter.getInterfaces().find((item) => item.name === ifaceName);
      if (!iface) throw new Error(`A interface ${ifaceName} não está configurada no roteador ${endpointId}. Selecione uma interface existente no Inspector ou na CLI.`);
      if (iface.vlanId === undefined) switchDevice.configureTrunkPort(port, [1, ...(document.nodes.find((node) => node.id === switchId)?.vlans ?? [])]);
      else switchDevice.configureAccessPort(port, iface.vlanId);
      topology.connectRouter(endpointId, switchId!, port, ifaceName);
    } else if (endpointHost) {
      switchDevice.configureAccessPort(port, document.nodes.find((node) => node.id === endpointId)?.vlanId ?? 1);
      topology.connect(endpointId, switchId!, port, link.id);
    }
  });
  return topology;
}

function macFor(index: number, suffix: number): string {
  return `02:4e:4c:00:${index.toString(16).padStart(2, "0")}:${suffix.toString(16).padStart(2, "0")}`;
}


/** Rejects malformed editor documents before mutating the network-engine model. */
function validateTopologyDocument(document: TopologyDocument): void {
  if (!document || document.version !== 1 || typeof document.name !== "string" ||
      !Array.isArray(document.nodes) || !Array.isArray(document.links)) {
    throw new Error("Documento inválido: esperado version 1, name, nodes e links.");
  }

  const nodeIds = new Set<string>();
  for (const node of document.nodes) {
    if (!node || typeof node.id !== "string" || !node.id.trim() ||
        typeof node.name !== "string" || !node.name.trim() ||
        !["pc", "server", "switch", "router"].includes(node.kind) ||
        !Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      throw new Error("Dispositivo inválido: confira id, nome, tipo e posição X/Y.");
    }
    if (nodeIds.has(node.id)) throw new Error(`Duplicate device id: ${node.id}`);
    nodeIds.add(node.id);

    const vlanIds = [
      ...(node.vlanId === undefined ? [] : [node.vlanId]),
      ...(node.vlans ?? []),
      ...(node.routerInterfaces ?? []).flatMap((iface) => iface.vlanId === undefined ? [] : [iface.vlanId]),
    ];
    if (vlanIds.some((id) => !Number.isInteger(id) || id < 1 || id > 4094)) {
      throw new Error(`Device ${node.id} contains an invalid VLAN id`);
    }
    if (node.vlans && new Set(node.vlans).size !== node.vlans.length) {
      throw new Error(`Device ${node.id} contains duplicate VLAN ids`);
    }
    if (node.routerInterfaces) {
      const names = node.routerInterfaces.map((iface) => iface.name);
      if (names.some((name) => typeof name !== "string" || !name.trim()) || new Set(names).size !== names.length) {
        throw new Error(`Router ${node.id} contains invalid or duplicate interface names`);
      }
    }
  }

  const linkIds = new Set<string>();
  for (const link of document.links) {
    if (!link || typeof link.id !== "string" || !link.id.trim() ||
        !nodeIds.has(link.source) || !nodeIds.has(link.target) || link.source === link.target) {
      throw new Error("Conexão inválida: ela precisa ter um ID único e ligar dois dispositivos existentes e diferentes.");
    }
    if (linkIds.has(link.id)) throw new Error(`Duplicate link id: ${link.id}`);
    linkIds.add(link.id);
  }
}

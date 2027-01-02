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
  routerInterfaces?: Array<{ name: string; ip: string; subnetMask: string; vlanId?: number }>;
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
  const topology = new NetworkTopology();
  const switches = new Map<string, SwitchCore>();
  const routers = new Map<string, RouterCore>();
  const hosts = new Map<string, VirtualPc>();

  document.nodes.forEach((node, index) => {
    if (node.kind === "switch") {
      const device = new SwitchCore(node.id, 24, node.name);
      for (const vlanId of node.vlans ?? []) if (vlanId !== 1) device.createVlan(vlanId, `VLAN-${vlanId}`);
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
    if (current >= 24) throw new Error(`Switch ${switchId} exceeded its 24-port capacity`);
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
      if (sharedVlans.length === 0) throw new Error("Switch trunks must share at least one configured VLAN");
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
      throw new Error("Links must connect a switch to a host/router or connect two switches");
    }
    const port = nextPort(switchId!);
    if (endpointRouter) {
      const routerNode = document.nodes.find((node) => node.id === endpointId);
      const ifaceName = link.interfaceName ?? routerNode?.routerInterfaces?.[0]?.name ?? "GigabitEthernet0/0";
      const iface = endpointRouter.getInterfaces().find((item) => item.name === ifaceName);
      if (!iface) throw new Error(`Router interface ${ifaceName} is not configured on ${endpointId}`);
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

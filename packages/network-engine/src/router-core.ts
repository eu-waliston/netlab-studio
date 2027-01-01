import { getIpv4Network, ipv4ToNumber, isInSameSubnet } from "./ipv4.js";
import type { PortStatus } from "./types.js";
import { AccessControlList, type AclDecision, type AclDirection, type AclPacket } from "./acl.js";

export interface RouterInterfaceConfig {
  name: string;
  ipAddress: string;
  subnetMask: string;
  vlanId?: number;
  macAddress: string;
  status?: PortStatus;
}

export interface RouterInterface extends RouterInterfaceConfig {
  status: PortStatus;
  networkAddress: string;
  prefixLength: number;
}

export interface StaticRouteConfig {
  networkAddress: string;
  subnetMask: string;
  nextHop: string;
  interfaceName: string;
  administrativeDistance?: number;
}

export interface RouteEntry {
  networkAddress: string;
  subnetMask: string;
  prefixLength: number;
  nextHop?: string;
  interfaceName: string;
  source: "connected" | "static";
  administrativeDistance: number;
}

export interface RouteDecision {
  reachable: boolean;
  destinationIp: string;
  egressInterface?: string;
  vlanId?: number;
  nextHopIp?: string;
  routeSource?: "connected" | "static";
  reason: "connected" | "static-route" | "no-route" | "interface-down";
}

export class RouterCore {
  private readonly interfaces = new Map<string, RouterInterface>();
  private readonly staticRoutes: RouteEntry[] = [];
  private readonly interfaceAcls = new Map<string, { inbound?: AccessControlList; outbound?: AccessControlList }>();

  constructor(readonly id = "router-1", readonly hostname = "Router") {
    if (!id.trim()) throw new Error("Router ID cannot be empty");
  }

  attachAccessList(interfaceName: string, direction: AclDirection, acl: AccessControlList): void {
    this.requireInterface(interfaceName);
    const current = this.interfaceAcls.get(interfaceName) ?? {};
    if (current[direction]) throw new Error(`An ${direction} ACL is already attached to interface ${interfaceName}`);
    this.interfaceAcls.set(interfaceName, { ...current, [direction]: acl });
  }
  detachAccessList(interfaceName: string, direction: AclDirection): boolean {
    this.requireInterface(interfaceName);
    const current = this.interfaceAcls.get(interfaceName);
    if (!current?.[direction]) return false;
    const next = { ...current }; delete next[direction];
    if (!next.inbound && !next.outbound) this.interfaceAcls.delete(interfaceName); else this.interfaceAcls.set(interfaceName, next);
    return true;
  }
  evaluateAccess(interfaceName: string, direction: AclDirection, packet: AclPacket): AclDecision {
    this.requireInterface(interfaceName);
    const acl = this.interfaceAcls.get(interfaceName)?.[direction];
    return acl ? acl.evaluate(packet) : { permitted: true, reason: "no-acl" };
  }
  addInterface(config: RouterInterfaceConfig): RouterInterface {
    if (!config.name.trim()) throw new Error("Router interface name cannot be empty");
    if (this.interfaces.has(config.name)) throw new Error(`Interface ${config.name} already exists`);
    const network = getIpv4Network(config.ipAddress, config.subnetMask);
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(config.macAddress)) throw new Error("Invalid router interface MAC address");
    if ((parseInt(config.macAddress.slice(0, 2), 16) & 1) !== 0) throw new Error("Router interface MAC must be unicast");
    if (config.vlanId !== undefined && (!Number.isInteger(config.vlanId) || config.vlanId < 1 || config.vlanId > 4094)) {
      throw new Error("Router interface VLAN ID must be between 1 and 4094");
    }
    const iface: RouterInterface = {
      ...config,
      macAddress: config.macAddress.toLowerCase(),
      status: config.status ?? "up",
      networkAddress: network.networkAddress,
      prefixLength: network.prefixLength,
    };
    this.interfaces.set(iface.name, iface);
    return { ...iface };
  }

  setInterfaceStatus(name: string, status: PortStatus): RouterInterface {
    const iface = this.requireInterface(name);
    iface.status = status;
    return { ...iface };
  }

  addStaticRoute(config: StaticRouteConfig): RouteEntry {
    const network = getIpv4Network(config.networkAddress, config.subnetMask);
    const iface = this.requireInterface(config.interfaceName);
    ipv4ToNumber(config.nextHop);
    if (!isInSameSubnet(config.nextHop, iface.ipAddress, iface.subnetMask)) {
      throw new Error("Static route next hop must be reachable through the selected interface");
    }
    const existing = this.staticRoutes.find((route) =>
      route.networkAddress === network.networkAddress && route.prefixLength === network.prefixLength,
    );
    if (existing) throw new Error("A route for this network and prefix already exists");
    const administrativeDistance = config.administrativeDistance ?? 1;
    if (!Number.isInteger(administrativeDistance) || administrativeDistance < 1 || administrativeDistance > 255) {
      throw new Error("Administrative distance must be an integer between 1 and 255");
    }
    const route: RouteEntry = {
      networkAddress: network.networkAddress,
      subnetMask: config.subnetMask,
      prefixLength: network.prefixLength,
      nextHop: config.nextHop,
      interfaceName: config.interfaceName,
      source: "static",
      administrativeDistance,
    };
    this.staticRoutes.push(route);
    return { ...route };
  }

  removeStaticRoute(networkAddress: string, subnetMask: string): boolean {
    const network = getIpv4Network(networkAddress, subnetMask);
    const index = this.staticRoutes.findIndex((route) =>
      route.networkAddress === network.networkAddress && route.prefixLength === network.prefixLength,
    );
    if (index < 0) return false;
    this.staticRoutes.splice(index, 1);
    return true;
  }

  route(destinationIp: string): RouteDecision {
    ipv4ToNumber(destinationIp);
    const candidates: RouteEntry[] = [];
    for (const iface of this.interfaces.values()) {
      if (isInSameSubnet(destinationIp, iface.ipAddress, iface.subnetMask)) {
        candidates.push({
          networkAddress: iface.networkAddress,
          subnetMask: iface.subnetMask,
          prefixLength: iface.prefixLength,
          interfaceName: iface.name,
          source: "connected",
          administrativeDistance: 0,
        });
      }
    }
    for (const route of this.staticRoutes) {
      if (isInSameSubnet(destinationIp, route.networkAddress, route.subnetMask)) candidates.push(route);
    }
    candidates.sort((a, b) => b.prefixLength - a.prefixLength || a.administrativeDistance - b.administrativeDistance);
    const selected = candidates[0];
    if (!selected) return { reachable: false, destinationIp, reason: "no-route" };
    const iface = this.requireInterface(selected.interfaceName);
    if (iface.status !== "up") {
      return { reachable: false, destinationIp, egressInterface: iface.name, reason: "interface-down" };
    }
    return {
      reachable: true,
      destinationIp,
      egressInterface: iface.name,
      ...(iface.vlanId === undefined ? {} : { vlanId: iface.vlanId }),
      nextHopIp: selected.source === "connected" ? destinationIp : selected.nextHop,
      routeSource: selected.source,
      reason: selected.source === "connected" ? "connected" : "static-route",
    };
  }

  getInterfaces(): RouterInterface[] { return [...this.interfaces.values()].map((iface) => ({ ...iface })); }

  getRoutingTable(): RouteEntry[] {
    const connected = [...this.interfaces.values()].map((iface): RouteEntry => ({
      networkAddress: iface.networkAddress,
      subnetMask: iface.subnetMask,
      prefixLength: iface.prefixLength,
      interfaceName: iface.name,
      source: "connected",
      administrativeDistance: 0,
    }));
    return [...connected, ...this.staticRoutes].map((route) => ({ ...route }))
      .sort((a, b) => b.prefixLength - a.prefixLength);
  }

  private requireInterface(name: string): RouterInterface {
    const iface = this.interfaces.get(name);
    if (!iface) throw new Error(`Router interface ${name} does not exist`);
    return iface;
  }
}

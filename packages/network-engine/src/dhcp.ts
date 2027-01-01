import type { VirtualPc } from "./device-link.js";
import { getIpv4Network, getPrefixLength, ipv4ToNumber, numberToIpv4, isInSameSubnet } from "./ipv4.js";

export interface DhcpLease {
  deviceId: string;
  ipAddress: string;
  subnetMask: string;
  defaultGateway?: string;
  dnsServer?: string;
  leaseTimeSeconds: number;
}

export interface DhcpServerOptions {
  networkAddress: string;
  subnetMask: string;
  poolStart: string;
  poolEnd: string;
  defaultGateway?: string;
  dnsServer?: string;
  leaseTimeSeconds?: number;
}

export class DhcpServer {
  private readonly leases = new Map<string, DhcpLease>();
  private readonly reserved = new Set<string>();
  private readonly networkAddress: string;
  private readonly broadcastAddress: string;
  private readonly poolStart: number;
  private readonly poolEnd: number;
  readonly subnetMask: string;

  constructor(readonly id: string, private readonly options: DhcpServerOptions) {
    if (!id.trim()) throw new Error("DHCP server ID cannot be empty");
    const network = getIpv4Network(options.networkAddress, options.subnetMask);
    this.networkAddress = network.networkAddress;
    this.broadcastAddress = network.broadcastAddress;
    this.subnetMask = options.subnetMask;
    this.poolStart = ipv4ToNumber(options.poolStart);
    this.poolEnd = ipv4ToNumber(options.poolEnd);
    if (this.poolStart > this.poolEnd) throw new Error("DHCP pool start must not exceed pool end");
    for (const ip of [options.poolStart, options.poolEnd]) {
      if (!isInSameSubnet(ip, options.networkAddress, options.subnetMask)) throw new Error("DHCP pool must belong to the configured subnet");
    }
    if (this.poolStart <= ipv4ToNumber(this.networkAddress) || this.poolEnd >= ipv4ToNumber(this.broadcastAddress)) {
      throw new Error("DHCP pool cannot include network or broadcast addresses");
    }
    if (options.defaultGateway && !isInSameSubnet(options.defaultGateway, options.networkAddress, options.subnetMask)) {
      throw new Error("Default gateway must belong to the configured subnet");
    }
    if (options.defaultGateway) this.reserved.add(options.defaultGateway);
    this.reserved.add(this.networkAddress);
    this.reserved.add(this.broadcastAddress);
  }

  discover(device: VirtualPc): DhcpLease {
    if (device.networkInterface.status !== "up") throw new Error("DHCP client must be connected to the network");
    const existing = this.leases.get(device.id);
    if (existing) return { ...existing };
    let selected: string | undefined;
    for (let candidate = this.poolStart; candidate <= this.poolEnd; candidate += 1) {
      const address = numberToIpv4(candidate);
      if (this.reserved.has(address) || [...this.leases.values()].some((lease) => lease.ipAddress === address)) continue;
      selected = address;
      break;
    }
    if (!selected) throw new Error("DHCP address pool exhausted");
    const lease: DhcpLease = {
      deviceId: device.id,
      ipAddress: selected,
      subnetMask: this.subnetMask,
      ...(this.options.defaultGateway ? { defaultGateway: this.options.defaultGateway } : {}),
      ...(this.options.dnsServer ? { dnsServer: this.options.dnsServer } : {}),
      leaseTimeSeconds: this.options.leaseTimeSeconds ?? 86400,
    };
    device.configureIpv4(lease);
    this.leases.set(device.id, lease);
    return { ...lease };
  }

  release(device: VirtualPc): boolean {
    const removed = this.leases.delete(device.id);
    if (removed) device.clearIpv4Configuration();
    return removed;
  }

  getLeases(): DhcpLease[] { return [...this.leases.values()].map((lease) => ({ ...lease })); }
}

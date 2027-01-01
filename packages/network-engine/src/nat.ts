import { ipv4ToNumber } from "./ipv4.js";

export type NatProtocol = "tcp" | "udp";

export interface NatPacket {
  protocol: NatProtocol;
  sourceIp: string;
  sourcePort: number;
  destinationIp: string;
  destinationPort: number;
}

export interface NatTranslation {
  protocol: NatProtocol;
  sourceIp: string;
  sourcePort: number;
  destinationIp: string;
  destinationPort: number;
  type: "static" | "pat";
}

export interface PatEntry {
  protocol: NatProtocol;
  insideIp: string;
  insidePort: number;
  publicIp: string;
  publicPort: number;
  remoteIp: string;
  remotePort: number;
}

/** Deterministic stateful NAT/PAT table. It models translation, not packet forwarding. */
export class NatCore {
  private readonly staticMappings = new Map<string, string>();
  private readonly patEntries: PatEntry[] = [];
  private nextPort = 10000;

  addStaticMapping(insideLocalIp: string, insideGlobalIp: string): void {
    ipv4ToNumber(insideLocalIp);
    ipv4ToNumber(insideGlobalIp);
    if (insideLocalIp === insideGlobalIp) throw new Error("Static NAT addresses must be different");
    if (this.staticMappings.has(insideLocalIp)) throw new Error(`Static NAT mapping for ${insideLocalIp} already exists`);
    if ([...this.staticMappings.values()].includes(insideGlobalIp)) throw new Error(`Public IP ${insideGlobalIp} is already mapped`);
    this.staticMappings.set(insideLocalIp, insideGlobalIp);
  }

  removeStaticMapping(insideLocalIp: string): boolean {
    ipv4ToNumber(insideLocalIp);
    return this.staticMappings.delete(insideLocalIp);
  }

  translateOutbound(packet: NatPacket, publicIp: string): NatTranslation {
    this.validatePacket(packet);
    ipv4ToNumber(publicIp);
    const staticIp = this.staticMappings.get(packet.sourceIp);
    if (staticIp) {
      return { ...packet, sourceIp: staticIp, type: "static" };
    }

    const existing = this.patEntries.find((entry) =>
      entry.protocol === packet.protocol && entry.insideIp === packet.sourceIp
      && entry.insidePort === packet.sourcePort && entry.remoteIp === packet.destinationIp
      && entry.remotePort === packet.destinationPort && entry.publicIp === publicIp,
    );
    if (existing) return { ...packet, sourceIp: existing.publicIp, sourcePort: existing.publicPort, type: "pat" };

    const publicPort = this.allocatePort(packet.protocol, publicIp);
    this.patEntries.push({
      protocol: packet.protocol, insideIp: packet.sourceIp, insidePort: packet.sourcePort,
      publicIp, publicPort, remoteIp: packet.destinationIp, remotePort: packet.destinationPort,
    });
    return { ...packet, sourceIp: publicIp, sourcePort: publicPort, type: "pat" };
  }

  translateInbound(packet: NatPacket): NatTranslation | undefined {
    this.validatePacket(packet);
    const staticEntry = [...this.staticMappings.entries()].find(([, globalIp]) => globalIp === packet.destinationIp);
    if (staticEntry) return { ...packet, destinationIp: staticEntry[0], type: "static" };

    const entry = this.patEntries.find((candidate) =>
      candidate.protocol === packet.protocol && candidate.publicIp === packet.destinationIp
      && candidate.publicPort === packet.destinationPort && candidate.remoteIp === packet.sourceIp
      && candidate.remotePort === packet.sourcePort,
    );
    if (!entry) return undefined;
    return { ...packet, destinationIp: entry.insideIp, destinationPort: entry.insidePort, type: "pat" };
  }

  clearPatTranslations(): void { this.patEntries.length = 0; }
  getPatTranslations(): ReadonlyArray<Readonly<PatEntry>> { return this.patEntries.map((entry) => ({ ...entry })); }
  getStaticMappings(): Array<{ insideLocalIp: string; insideGlobalIp: string }> {
    return [...this.staticMappings].map(([insideLocalIp, insideGlobalIp]) => ({ insideLocalIp, insideGlobalIp }));
  }

  private allocatePort(protocol: NatProtocol, publicIp: string): number {
    for (let attempts = 0; attempts <= 55535; attempts++) {
      const candidate = this.nextPort;
      this.nextPort = this.nextPort >= 65535 ? 10000 : this.nextPort + 1;
      if (!this.patEntries.some((entry) => entry.protocol === protocol && entry.publicIp === publicIp && entry.publicPort === candidate)) return candidate;
    }
    throw new Error("PAT public port pool is exhausted");
  }

  private validatePacket(packet: NatPacket): void {
    ipv4ToNumber(packet.sourceIp);
    ipv4ToNumber(packet.destinationIp);
    for (const port of [packet.sourcePort, packet.destinationPort]) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError("NAT ports must be integers between 1 and 65535");
    }
    if (packet.protocol !== "tcp" && packet.protocol !== "udp") throw new Error("NAT supports TCP and UDP in this model");
  }
}

import { ipv4ToNumber } from "./ipv4.js";

export type NatProtocol = "tcp" | "udp";
export type NatIcmpType = "echo-request" | "echo-reply";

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

export interface NatIcmpPacket {
  protocol: "icmp";
  icmpType: NatIcmpType;
  sourceIp: string;
  destinationIp: string;
  identifier: number;
}

export interface NatIcmpTranslation extends NatIcmpPacket {
  type: "static" | "pat";
}

export interface NatQuotedPacket {
  protocol: NatProtocol | "icmp";
  sourceIp: string;
  destinationIp: string;
  sourcePort?: number;
  destinationPort?: number;
  icmpType?: NatIcmpType;
  icmpIdentifier?: number;
}

export interface NatIcmpErrorTranslation {
  destinationIp: string;
  quotedSourceIp: string;
  quotedSourcePort?: number;
  quotedIcmpIdentifier?: number;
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
  createdAt: number;
  lastUsedAt: number;
}

export interface IcmpPatEntry {
  protocol: "icmp";
  insideIp: string;
  insideIdentifier: number;
  publicIp: string;
  publicIdentifier: number;
  remoteIp: string;
  createdAt: number;
  lastUsedAt: number;
}

export interface NatExpirationResult {
  tcpUdp: number;
  icmp: number;
  total: number;
}

/**
 * Deterministic stateful NAT/PAT table. Time advances only when the simulation
 * explicitly calls advanceTime(); no wall-clock timers or background cleanup
 * are used, so labs remain reproducible.
 */
export class NatCore {
  private readonly staticMappings = new Map<string, string>();
  private readonly patEntries: PatEntry[] = [];
  private readonly icmpPatEntries: IcmpPatEntry[] = [];
  private nextPort = 10000;
  private nextIcmpIdentifier = 1;
  private logicalTime = 0;

  constructor(private readonly patTimeoutTicks = 300) {
    if (!Number.isInteger(patTimeoutTicks) || patTimeoutTicks < 1) {
      throw new RangeError("PAT timeout must be a positive integer number of ticks");
    }
  }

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
    this.expirePatTranslations();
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
    if (existing) {
      existing.lastUsedAt = this.logicalTime;
      return { ...packet, sourceIp: existing.publicIp, sourcePort: existing.publicPort, type: "pat" };
    }

    const publicPort = this.allocatePort(packet.protocol, publicIp);
    this.patEntries.push({
      protocol: packet.protocol, insideIp: packet.sourceIp, insidePort: packet.sourcePort,
      publicIp, publicPort, remoteIp: packet.destinationIp, remotePort: packet.destinationPort,
      createdAt: this.logicalTime, lastUsedAt: this.logicalTime,
    });
    return { ...packet, sourceIp: publicIp, sourcePort: publicPort, type: "pat" };
  }

  translateInbound(packet: NatPacket): NatTranslation | undefined {
    this.expirePatTranslations();
    this.validatePacket(packet);
    const staticEntry = [...this.staticMappings.entries()].find(([, globalIp]) => globalIp === packet.destinationIp);
    if (staticEntry) return { ...packet, destinationIp: staticEntry[0], type: "static" };

    const entry = this.patEntries.find((candidate) =>
      candidate.protocol === packet.protocol && candidate.publicIp === packet.destinationIp
      && candidate.publicPort === packet.destinationPort && candidate.remoteIp === packet.sourceIp
      && candidate.remotePort === packet.sourcePort,
    );
    if (!entry) return undefined;
    entry.lastUsedAt = this.logicalTime;
    return { ...packet, destinationIp: entry.insideIp, destinationPort: entry.insidePort, type: "pat" };
  }

  translateIcmpOutbound(packet: NatIcmpPacket, publicIp: string): NatIcmpTranslation | undefined {
    this.expirePatTranslations();
    this.validateIcmpPacket(packet);
    ipv4ToNumber(publicIp);

    const staticIp = this.staticMappings.get(packet.sourceIp);
    if (staticIp) return { ...packet, sourceIp: staticIp, type: "static" };

    if (packet.icmpType !== "echo-request") return undefined;

    const existing = this.icmpPatEntries.find((entry) =>
      entry.insideIp === packet.sourceIp
      && entry.insideIdentifier === packet.identifier
      && entry.remoteIp === packet.destinationIp
      && entry.publicIp === publicIp,
    );
    if (existing) {
      existing.lastUsedAt = this.logicalTime;
      return { ...packet, sourceIp: existing.publicIp, identifier: existing.publicIdentifier, type: "pat" };
    }

    const publicIdentifier = this.allocateIcmpIdentifier(publicIp);
    this.icmpPatEntries.push({
      protocol: "icmp",
      insideIp: packet.sourceIp,
      insideIdentifier: packet.identifier,
      publicIp,
      publicIdentifier,
      remoteIp: packet.destinationIp,
      createdAt: this.logicalTime,
      lastUsedAt: this.logicalTime,
    });
    return { ...packet, sourceIp: publicIp, identifier: publicIdentifier, type: "pat" };
  }

  translateIcmpInbound(packet: NatIcmpPacket): NatIcmpTranslation | undefined {
    this.expirePatTranslations();
    this.validateIcmpPacket(packet);

    const staticEntry = [...this.staticMappings.entries()].find(([, globalIp]) => globalIp === packet.destinationIp);
    if (staticEntry) return { ...packet, destinationIp: staticEntry[0], type: "static" };

    if (packet.icmpType !== "echo-reply") return undefined;
    const entry = this.icmpPatEntries.find((candidate) =>
      candidate.publicIp === packet.destinationIp
      && candidate.publicIdentifier === packet.identifier
      && candidate.remoteIp === packet.sourceIp,
    );
    if (!entry) return undefined;
    entry.lastUsedAt = this.logicalTime;
    return {
      ...packet,
      destinationIp: entry.insideIp,
      identifier: entry.insideIdentifier,
      type: "pat",
    };
  }

  /**
   * Resolves an inbound ICMP error against the translated packet quoted inside
   * it. The result restores the original inside destination and quoted source
   * tuple for static NAT, TCP/UDP PAT, or ICMP Echo PAT.
   */
  translateIcmpErrorInbound(
    quoted: NatQuotedPacket,
    outerDestinationIp: string,
  ): NatIcmpErrorTranslation | undefined {
    this.expirePatTranslations();
    ipv4ToNumber(outerDestinationIp);
    ipv4ToNumber(quoted.sourceIp);
    ipv4ToNumber(quoted.destinationIp);
    if (quoted.sourceIp !== outerDestinationIp) return undefined;

    const staticEntry = [...this.staticMappings.entries()]
      .find(([, globalIp]) => globalIp === quoted.sourceIp);
    if (staticEntry) {
      return {
        destinationIp: staticEntry[0],
        quotedSourceIp: staticEntry[0],
        type: "static",
      };
    }

    if (quoted.protocol === "tcp" || quoted.protocol === "udp") {
      if (!Number.isInteger(quoted.sourcePort) || !Number.isInteger(quoted.destinationPort)) return undefined;
      const entry = this.patEntries.find((candidate) =>
        candidate.protocol === quoted.protocol
        && candidate.publicIp === quoted.sourceIp
        && candidate.publicIp === outerDestinationIp
        && candidate.publicPort === quoted.sourcePort
        && candidate.remoteIp === quoted.destinationIp
        && candidate.remotePort === quoted.destinationPort,
      );
      if (!entry) return undefined;
      entry.lastUsedAt = this.logicalTime;
      return {
        destinationIp: entry.insideIp,
        quotedSourceIp: entry.insideIp,
        quotedSourcePort: entry.insidePort,
        type: "pat",
      };
    }

    if (quoted.icmpType !== "echo-request"
      || !Number.isInteger(quoted.icmpIdentifier)
      || quoted.icmpIdentifier! < 0
      || quoted.icmpIdentifier! > 65535) return undefined;
    const entry = this.icmpPatEntries.find((candidate) =>
      candidate.publicIp === quoted.sourceIp
      && candidate.publicIp === outerDestinationIp
      && candidate.publicIdentifier === quoted.icmpIdentifier
      && candidate.remoteIp === quoted.destinationIp,
    );
    if (!entry) return undefined;
    entry.lastUsedAt = this.logicalTime;
    return {
      destinationIp: entry.insideIp,
      quotedSourceIp: entry.insideIp,
      quotedIcmpIdentifier: entry.insideIdentifier,
      type: "pat",
    };
  }

  /** Advance simulated time and expire idle PAT mappings deterministically. */
  advanceTime(ticks = 1): NatExpirationResult {
    if (!Number.isInteger(ticks) || ticks < 1) {
      throw new RangeError("Time advance must be a positive integer number of ticks");
    }
    this.logicalTime += ticks;
    return this.expirePatTranslationsDetailed();
  }

  /** Expire idle TCP/UDP and ICMP PAT entries without advancing simulated time. */
  expirePatTranslations(): number {
    return this.expirePatTranslationsDetailed().total;
  }

  getLogicalTime(): number { return this.logicalTime; }
  getPatTimeoutTicks(): number { return this.patTimeoutTicks; }

  clearPatTranslations(): void {
    this.patEntries.length = 0;
    this.icmpPatEntries.length = 0;
  }

  getPatTranslations(): ReadonlyArray<Readonly<PatEntry>> {
    return this.patEntries.map((entry) => ({ ...entry }));
  }

  getIcmpPatTranslations(): ReadonlyArray<Readonly<IcmpPatEntry>> {
    return this.icmpPatEntries.map((entry) => ({ ...entry }));
  }

  getStaticMappings(): Array<{ insideLocalIp: string; insideGlobalIp: string }> {
    return [...this.staticMappings].map(([insideLocalIp, insideGlobalIp]) => ({ insideLocalIp, insideGlobalIp }));
  }

  private expirePatTranslationsDetailed(): NatExpirationResult {
    const tcpUdpBefore = this.patEntries.length;
    const icmpBefore = this.icmpPatEntries.length;
    for (let index = this.patEntries.length - 1; index >= 0; index -= 1) {
      if (this.logicalTime - this.patEntries[index]!.lastUsedAt >= this.patTimeoutTicks) {
        this.patEntries.splice(index, 1);
      }
    }
    for (let index = this.icmpPatEntries.length - 1; index >= 0; index -= 1) {
      if (this.logicalTime - this.icmpPatEntries[index]!.lastUsedAt >= this.patTimeoutTicks) {
        this.icmpPatEntries.splice(index, 1);
      }
    }
    const tcpUdp = tcpUdpBefore - this.patEntries.length;
    const icmp = icmpBefore - this.icmpPatEntries.length;
    return { tcpUdp, icmp, total: tcpUdp + icmp };
  }

  private allocatePort(protocol: NatProtocol, publicIp: string): number {
    for (let attempts = 0; attempts <= 55535; attempts++) {
      const candidate = this.nextPort;
      this.nextPort = this.nextPort >= 65535 ? 10000 : this.nextPort + 1;
      if (!this.patEntries.some((entry) =>
        entry.protocol === protocol && entry.publicIp === publicIp && entry.publicPort === candidate,
      )) return candidate;
    }
    throw new Error("PAT public port pool is exhausted");
  }

  private allocateIcmpIdentifier(publicIp: string): number {
    for (let attempts = 0; attempts < 65535; attempts += 1) {
      const candidate = this.nextIcmpIdentifier;
      this.nextIcmpIdentifier = this.nextIcmpIdentifier >= 65535 ? 1 : this.nextIcmpIdentifier + 1;
      if (!this.icmpPatEntries.some((entry) =>
        entry.publicIp === publicIp && entry.publicIdentifier === candidate,
      )) return candidate;
    }
    throw new Error("ICMP PAT identifier pool is exhausted");
  }

  private validatePacket(packet: NatPacket): void {
    ipv4ToNumber(packet.sourceIp);
    ipv4ToNumber(packet.destinationIp);
    for (const port of [packet.sourcePort, packet.destinationPort]) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new RangeError("NAT ports must be integers between 1 and 65535");
      }
    }
    if (packet.protocol !== "tcp" && packet.protocol !== "udp") {
      throw new Error("NAT supports TCP and UDP in this model");
    }
  }

  private validateIcmpPacket(packet: NatIcmpPacket): void {
    ipv4ToNumber(packet.sourceIp);
    ipv4ToNumber(packet.destinationIp);
    if (packet.protocol !== "icmp") throw new Error("Invalid ICMP NAT protocol");
    if (packet.icmpType !== "echo-request" && packet.icmpType !== "echo-reply") {
      throw new Error("ICMP NAT supports echo-request and echo-reply messages only");
    }
    if (!Number.isInteger(packet.identifier) || packet.identifier < 0 || packet.identifier > 65535) {
      throw new RangeError("ICMP identifier must be an integer between 0 and 65535");
    }
  }
}

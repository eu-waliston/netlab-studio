import { ipv4ToNumber } from "./ipv4.js";

export type IpProtocol = "icmp" | "tcp" | "udp";
export type TcpFlag = "syn" | "ack" | "fin" | "rst" | "psh" | "urg";

export interface IcmpMessage {
  type: "echo-request" | "echo-reply" | "destination-unreachable" | "time-exceeded";
  identifier?: number;
  sequence?: number;
  code?: number;
  /** Next-hop MTU carried by ICMP Destination Unreachable, code 4. */
  nextHopMtu?: number;
  /** First 28 bytes (IPv4 header plus the first 8 transport bytes) of the packet that caused this error. */
  quotedPacket?: Uint8Array;
  data?: string;
}

export interface TcpSegment {
  sourcePort: number;
  destinationPort: number;
  sequenceNumber: number;
  acknowledgementNumber: number;
  flags: TcpFlag[];
  windowSize: number;
  payload: string;
}

export interface UdpDatagram {
  sourcePort: number;
  destinationPort: number;
  payload: string;
}

export interface Ipv4Packet {
  version: 4;
  sourceIp: string;
  destinationIp: string;
  ttl: number;
  identification: number;
  /** IPv4 Don't Fragment flag. Omitted/false allows router fragmentation. */
  dontFragment?: boolean;
  protocol: IpProtocol;
  payload: IcmpMessage | TcpSegment | UdpDatagram;
}

export type Ipv4PacketConfig = Omit<Ipv4Packet, "version">;

export function createIpv4Packet(config: Ipv4PacketConfig): Ipv4Packet {
  ipv4ToNumber(config.sourceIp);
  ipv4ToNumber(config.destinationIp);
  assertIntegerRange(config.ttl, 1, 255, "IPv4 TTL");
  assertIntegerRange(config.identification, 0, 65535, "IPv4 identification");
  if (config.dontFragment !== undefined && typeof config.dontFragment !== "boolean") {
    throw new TypeError("IPv4 Don't Fragment flag must be a boolean");
  }

  if (config.protocol === "tcp") validateTcpSegment(config.payload as TcpSegment);
  else if (config.protocol === "udp") validateUdpDatagram(config.payload as UdpDatagram);
  else validateIcmpMessage(config.payload as IcmpMessage);

  return {
    version: 4,
    sourceIp: config.sourceIp,
    destinationIp: config.destinationIp,
    ttl: config.ttl,
    identification: config.identification,
    ...(config.dontFragment ? { dontFragment: true } : {}),
    protocol: config.protocol,
    payload: clonePayload(config.payload),
  };
}

/** Returns a new packet as a router would after decrementing TTL. */
export function decrementIpv4Ttl(packet: Ipv4Packet): Ipv4Packet {
  if (packet.ttl <= 1) throw new Error("IPv4 TTL expired");
  return { ...packet, ttl: packet.ttl - 1, payload: clonePayload(packet.payload) };
}

export function rewriteIpv4Packet(
  packet: Ipv4Packet,
  addresses: { sourceIp?: string; destinationIp?: string },
  fields?: { sourcePort?: number; destinationPort?: number; icmpIdentifier?: number },
): Ipv4Packet {
  const sourceIp = addresses.sourceIp ?? packet.sourceIp;
  const destinationIp = addresses.destinationIp ?? packet.destinationIp;
  ipv4ToNumber(sourceIp);
  ipv4ToNumber(destinationIp);

  let payload = clonePayload(packet.payload);
  if (packet.protocol === "tcp" || packet.protocol === "udp") {
    if (fields?.icmpIdentifier !== undefined) {
      throw new Error("ICMP identifiers can only be rewritten on ICMP packets");
    }
    const transport = payload as TcpSegment | UdpDatagram;
    if (fields?.sourcePort !== undefined) assertIntegerRange(fields.sourcePort, 1, 65535, "Source port");
    if (fields?.destinationPort !== undefined) assertIntegerRange(fields.destinationPort, 1, 65535, "Destination port");
    payload = {
      ...transport,
      ...(fields?.sourcePort === undefined ? {} : { sourcePort: fields.sourcePort }),
      ...(fields?.destinationPort === undefined ? {} : { destinationPort: fields.destinationPort }),
    };
  } else {
    if (fields?.sourcePort !== undefined || fields?.destinationPort !== undefined) {
      throw new Error("Transport ports can only be rewritten on TCP or UDP packets");
    }
    if (fields?.icmpIdentifier !== undefined) {
      assertIntegerRange(fields.icmpIdentifier, 0, 65535, "ICMP identifier");
      const icmp = payload as IcmpMessage;
      if (icmp.type !== "echo-request" && icmp.type !== "echo-reply") {
        throw new Error("Only ICMP echo identifiers can be rewritten");
      }
      payload = { ...icmp, identifier: fields.icmpIdentifier };
    }
  }

  return { ...packet, sourceIp, destinationIp, payload };
}

function validateTcpSegment(segment: TcpSegment): void {
  validatePorts(segment.sourcePort, segment.destinationPort);
  assertIntegerRange(segment.sequenceNumber, 0, 0xffffffff, "TCP sequence number");
  assertIntegerRange(segment.acknowledgementNumber, 0, 0xffffffff, "TCP acknowledgement number");
  assertIntegerRange(segment.windowSize, 0, 65535, "TCP window size");
  if (!Array.isArray(segment.flags) || segment.flags.some((flag) => !["syn", "ack", "fin", "rst", "psh", "urg"].includes(flag))) {
    throw new Error("Invalid TCP flags");
  }
  if (typeof segment.payload !== "string") throw new Error("TCP payload must be a string");
}

function validateUdpDatagram(datagram: UdpDatagram): void {
  validatePorts(datagram.sourcePort, datagram.destinationPort);
  if (typeof datagram.payload !== "string") throw new Error("UDP payload must be a string");
}

function validateIcmpMessage(message: IcmpMessage): void {
  if (!["echo-request", "echo-reply", "destination-unreachable", "time-exceeded"].includes(message.type)) {
    throw new Error("Invalid ICMP message type");
  }
  for (const value of [message.identifier, message.sequence, message.code]) {
    if (value !== undefined) assertIntegerRange(value, 0, 65535, "ICMP field");
  }
  if (message.nextHopMtu !== undefined) {
    assertIntegerRange(message.nextHopMtu, 0, 65535, "ICMP next-hop MTU");
    if (message.type !== "destination-unreachable" || message.code !== 4) {
      throw new Error("Next-hop MTU is only valid for ICMP destination-unreachable code 4");
    }
  }
  if (message.quotedPacket !== undefined) {
    if (message.type !== "destination-unreachable" && message.type !== "time-exceeded") {
      throw new Error("Only ICMP errors can contain a quoted IPv4 packet");
    }
    if (!isValidIcmpQuotedPacket(message.quotedPacket)) {
      throw new Error("ICMP quoted packet must contain a valid IPv4 header and 8 transport bytes");
    }
  }
  if (message.data !== undefined && typeof message.data !== "string") throw new Error("ICMP data must be a string");
}

function validatePorts(sourcePort: number, destinationPort: number): void {
  assertIntegerRange(sourcePort, 1, 65535, "Source port");
  assertIntegerRange(destinationPort, 1, 65535, "Destination port");
}

function assertIntegerRange(value: number, min: number, max: number, label: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} must be an integer between ${min} and ${max}`);
  }
}

/** Checks the fixed-size quote used by the simulator: a 20-byte IPv4 header and 8 transport bytes. */
export function isValidIcmpQuotedPacket(bytes: Uint8Array): boolean {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 28) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint8(0) !== 0x45 || view.getUint16(2, false) < 28) return false;
  return [1, 6, 17].includes(view.getUint8(9));
}

function clonePayload<T extends IcmpMessage | TcpSegment | UdpDatagram>(payload: T): T {
  return {
    ...payload,
    ...("flags" in payload ? { flags: [...payload.flags] } : {}),
    ...("quotedPacket" in payload && payload.quotedPacket ? { quotedPacket: payload.quotedPacket.slice() } : {}),
  } as T;
}

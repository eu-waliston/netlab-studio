import type { IcmpMessage, IpProtocol, Ipv4Packet, TcpSegment, UdpDatagram } from "./packet.js";

export interface PacketChecksums {
  ipv4Header: number;
  transport: number;
}

const protocolNumbers: Record<IpProtocol, number> = { icmp: 1, tcp: 6, udp: 17 };
const encoder = new TextEncoder();

/** Calculates the RFC 791 checksum for a 20-byte IPv4 header (no options). */
export function calculateIpv4HeaderChecksum(packet: Ipv4Packet): number {
  const header = new Uint8Array(20);
  const view = new DataView(header.buffer);
  view.setUint8(0, 0x45);
  view.setUint8(1, 0);
  view.setUint16(2, 20 + transportLength(packet), false);
  view.setUint16(4, packet.identification, false);
  view.setUint16(6, packet.dontFragment ? 0x4000 : 0, false);
  view.setUint8(8, packet.ttl);
  view.setUint8(9, protocolNumbers[packet.protocol]);
  view.setUint16(10, 0, false);
  writeIpv4(view, 12, packet.sourceIp);
  writeIpv4(view, 16, packet.destinationIp);
  return internetChecksum(header);
}

/** Calculates the TCP/UDP pseudo-header checksum or the ICMP message checksum. */
export function calculateTransportChecksum(packet: Ipv4Packet): number {
  const segment = serializeTransport(packet);
  if (packet.protocol === "icmp") return internetChecksum(segment);

  const pseudoHeader = new Uint8Array(12);
  const view = new DataView(pseudoHeader.buffer);
  writeIpv4(view, 0, packet.sourceIp);
  writeIpv4(view, 4, packet.destinationIp);
  view.setUint8(8, 0);
  view.setUint8(9, protocolNumbers[packet.protocol]);
  view.setUint16(10, segment.length, false);
  const checksum = internetChecksum(concat(pseudoHeader, segment));
  // RFC 768 transmits an all-zero UDP checksum as all ones.
  return packet.protocol === "udp" && checksum === 0 ? 0xffff : checksum;
}

export function calculatePacketChecksums(packet: Ipv4Packet): PacketChecksums {
  return {
    ipv4Header: calculateIpv4HeaderChecksum(packet),
    transport: calculateTransportChecksum(packet),
  };
}

/** Compares a packet with the checksum values captured when it was created/sent. */
export function validatePacketChecksums(packet: Ipv4Packet, expected: PacketChecksums): boolean {
  const actual = calculatePacketChecksums(packet);
  return actual.ipv4Header === expected.ipv4Header && actual.transport === expected.transport;
}

export function assertValidPacketChecksums(packet: Ipv4Packet, expected: PacketChecksums): void {
  if (!validatePacketChecksums(packet, expected)) {
    throw new Error("Packet checksum validation failed");
  }
}

function serializeTransport(packet: Ipv4Packet): Uint8Array {
  if (packet.protocol === "tcp") {
    const tcp = packet.payload as TcpSegment;
    const data = encoder.encode(tcp.payload);
    const bytes = new Uint8Array(20 + data.length);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, tcp.sourcePort, false);
    view.setUint16(2, tcp.destinationPort, false);
    view.setUint32(4, tcp.sequenceNumber, false);
    view.setUint32(8, tcp.acknowledgementNumber, false);
    view.setUint8(12, 0x50);
    view.setUint8(13, tcp.flags.reduce((bits, flag) => bits | ({
      fin: 0x01, syn: 0x02, rst: 0x04, psh: 0x08, ack: 0x10, urg: 0x20,
    })[flag], 0));
    view.setUint16(14, tcp.windowSize, false);
    view.setUint16(16, 0, false);
    view.setUint16(18, 0, false);
    bytes.set(data, 20);
    return bytes;
  }

  if (packet.protocol === "udp") {
    const udp = packet.payload as UdpDatagram;
    const data = encoder.encode(udp.payload);
    const bytes = new Uint8Array(8 + data.length);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, udp.sourcePort, false);
    view.setUint16(2, udp.destinationPort, false);
    view.setUint16(4, bytes.length, false);
    view.setUint16(6, 0, false);
    bytes.set(data, 8);
    return bytes;
  }

  const icmp = packet.payload as IcmpMessage;
  const data = encoder.encode(icmp.data ?? "");
  const quote = icmp.quotedPacket ?? new Uint8Array();
  const bytes = new Uint8Array(8 + quote.length + data.length);
  const view = new DataView(bytes.buffer);
  const types: Record<IcmpMessage["type"], number> = {
    "echo-reply": 0, "destination-unreachable": 3, "echo-request": 8, "time-exceeded": 11,
  };
  view.setUint8(0, types[icmp.type]);
  view.setUint8(1, icmp.code ?? 0);
  view.setUint16(2, 0, false);
  if (icmp.type === "destination-unreachable" && icmp.code === 4) {
    view.setUint16(4, 0, false);
    view.setUint16(6, icmp.nextHopMtu ?? 0, false);
  } else {
    view.setUint16(4, icmp.identifier ?? 0, false);
    view.setUint16(6, icmp.sequence ?? 0, false);
  }
  bytes.set(quote, 8);
  bytes.set(data, 8 + quote.length);
  return bytes;
}

function transportLength(packet: Ipv4Packet): number {
  return serializeTransport(packet).length;
}

function internetChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let offset = 0; offset < bytes.length; offset += 2) {
    const word = (bytes[offset] << 8) | (bytes[offset + 1] ?? 0);
    sum += word;
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum) & 0xffff;
}

function writeIpv4(view: DataView, offset: number, address: string): void {
  const octets = address.split(".").map(Number);
  for (let index = 0; index < 4; index += 1) view.setUint8(offset + index, octets[index]);
}

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
  const result = new Uint8Array(first.length + second.length);
  result.set(first);
  result.set(second, first.length);
  return result;
}

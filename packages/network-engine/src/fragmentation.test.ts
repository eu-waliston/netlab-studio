import { describe, expect, it } from "vitest";
import { createIpv4Packet } from "./packet.js";
import {
  Ipv4ReassemblyBuffer,
  fragmentIpv4Packet,
} from "./fragmentation.js";
import { readSerializedIpv4Packet, serializeIpv4Packet } from "./wire.js";

function packetWithPayload(payloadLength = 180) {
  return createIpv4Packet({
    sourceIp: "192.0.2.10",
    destinationIp: "198.51.100.20",
    ttl: 64,
    identification: 0x1234,
    protocol: "udp",
    payload: {
      sourcePort: 53000,
      destinationPort: 53,
      payload: "x".repeat(payloadLength),
    },
  });
}

function refreshHeaderChecksum(bytes: Uint8Array): void {
  const header = bytes.subarray(0, 20);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  view.setUint16(10, 0, false);
  let sum = 0;
  for (let offset = 0; offset < 20; offset += 2) {
    sum += (header[offset]! << 8) | header[offset + 1]!;
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  view.setUint16(10, (~sum) & 0xffff, false);
}

describe("IPv4 fragmentation and bounded reassembly", () => {
  it("fragments a datagram to the MTU and reassembles out of order", () => {
    const packet = packetWithPayload();
    const original = serializeIpv4Packet(packet);
    const fragments = fragmentIpv4Packet(packet, 68);

    expect(fragments.length).toBeGreaterThan(2);
    expect(fragments.every((fragment) => fragment.length <= 68)).toBe(true);
    expect(fragments.slice(0, -1).every((fragment) => (
      fragment.length > 20 && (fragment.length - 20) % 8 === 0
    ))).toBe(true);

    const buffer = new Ipv4ReassemblyBuffer();
    let completed: Uint8Array | undefined;
    for (const fragment of [...fragments].reverse()) completed = buffer.push(fragment) ?? completed;

    expect(completed).toEqual(original);
    expect(readSerializedIpv4Packet(completed!)).toEqual(packet);
    expect(buffer.getStats()).toMatchObject({ pendingDatagrams: 0, bufferedBytes: 0 });
  });

  it("keeps packets below the MTU intact", () => {
    const packet = packetWithPayload(8);
    const fragments = fragmentIpv4Packet(packet, 1500);
    expect(fragments).toHaveLength(1);
    expect(fragments[0]).toEqual(serializeIpv4Packet(packet));
  });

  it("ignores exact duplicates and rejects overlapping fragments", () => {
    const fragments = fragmentIpv4Packet(packetWithPayload(), 68);
    const buffer = new Ipv4ReassemblyBuffer();
    expect(buffer.push(fragments[0]!)).toBeUndefined();
    expect(buffer.push(fragments[0]!)).toBeUndefined();

    const overlapping = fragments[0]!.slice();
    const view = new DataView(overlapping.buffer);
    view.setUint16(6, 1, false); // Offset 8 bytes into the already buffered range.
    refreshHeaderChecksum(overlapping);
    expect(() => buffer.push(overlapping)).toThrow("Overlapping IPv4 fragments");
    expect(buffer.getStats()).toMatchObject({ pendingDatagrams: 0, bufferedBytes: 0 });
  });

  it("expires incomplete datagrams using explicit simulation ticks", () => {
    const fragments = fragmentIpv4Packet(packetWithPayload(), 68);
    const buffer = new Ipv4ReassemblyBuffer({ timeoutTicks: 5 });
    buffer.push(fragments[0]!);
    expect(buffer.getStats()).toMatchObject({ logicalTime: 0, pendingDatagrams: 1 });
    expect(buffer.advanceTime(4)).toBe(0);
    expect(buffer.advanceTime(1)).toBe(1);
    expect(buffer.getStats()).toMatchObject({ logicalTime: 5, pendingDatagrams: 0, bufferedBytes: 0 });
  });

  it("enforces per-buffer datagram and byte limits", () => {
    const fragments = fragmentIpv4Packet(packetWithPayload(), 68);
    const oneDatagram = new Ipv4ReassemblyBuffer({ maxDatagrams: 1 });
    oneDatagram.push(fragments[0]!);
    const differentDatagram = fragments[0]!.slice();
    const view = new DataView(differentDatagram.buffer);
    view.setUint16(4, 0x4321, false);
    refreshHeaderChecksum(differentDatagram);
    expect(() => oneDatagram.push(differentDatagram)).toThrow("datagram limit");

    const tooSmall = new Ipv4ReassemblyBuffer({ maxBufferedBytes: 8 });
    expect(() => tooSmall.push(fragments[0]!)).toThrow("memory limit");
    expect(tooSmall.getStats()).toMatchObject({ pendingDatagrams: 0, bufferedBytes: 0 });
  });

  it("rejects corrupt fragment headers and malformed non-final payload sizes", () => {
    const fragments = fragmentIpv4Packet(packetWithPayload(), 68);
    const corrupt = fragments[0]!.slice();
    corrupt[8] = corrupt[8]! - 1;
    const buffer = new Ipv4ReassemblyBuffer();
    expect(() => buffer.push(corrupt)).toThrow("checksum");

    const malformed = fragments[0]!.slice(0, fragments[0]!.length - 1);
    const view = new DataView(malformed.buffer);
    view.setUint16(2, malformed.length, false);
    refreshHeaderChecksum(malformed);
    expect(() => buffer.push(malformed)).toThrow("multiples of eight");
  });
});

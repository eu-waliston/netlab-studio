import { readSerializedIpv4Packet, serializeIpv4Packet } from "./wire.js";
import type { Ipv4Packet } from "./packet.js";

const IPV4_HEADER_LENGTH = 20;
const IPV4_MINIMUM_MTU = 68;
const MAX_IPV4_DATAGRAM_LENGTH = 65_535;
const FRAGMENT_OFFSET_MASK = 0x1fff;
const MORE_FRAGMENTS_FLAG = 0x2000;
const RESERVED_AND_DONT_FRAGMENT_FLAGS = 0xc000;
const protocolNumbers = new Map([[1, "icmp"], [6, "tcp"], [17, "udp"]]);

export interface Ipv4ReassemblyOptions {
  /** Maximum number of incomplete datagrams held at once. Defaults to 64. */
  maxDatagrams?: number;
  /** Maximum aggregate fragment-payload memory. Defaults to 1 MiB. */
  maxBufferedBytes?: number;
  /** Maximum reconstructed IPv4 datagram size, including its header. */
  maxDatagramBytes?: number;
  /** Incomplete-datagram lifetime measured in explicit simulation ticks. */
  timeoutTicks?: number;
}

interface ParsedFragment {
  key: string;
  header: Uint8Array;
  sourceIp: string;
  destinationIp: string;
  protocolNumber: number;
  identification: number;
  offset: number;
  end: number;
  moreFragments: boolean;
  payload: Uint8Array;
}

interface StoredFragment {
  offset: number;
  end: number;
  moreFragments: boolean;
  payload: Uint8Array;
}

interface ReassemblyEntry {
  createdAt: number;
  commonHeader: Uint8Array;
  firstHeader?: Uint8Array;
  fragments: StoredFragment[];
  finalPayloadLength?: number;
  bufferedBytes: number;
}

export interface Ipv4ReassemblyStats {
  logicalTime: number;
  pendingDatagrams: number;
  bufferedBytes: number;
  maxDatagrams: number;
  maxBufferedBytes: number;
  timeoutTicks: number;
}

/**
 * Splits a supported IPv4 datagram into wire-format fragments that fit an
 * interface MTU. Every non-final fragment carries a payload whose length is
 * divisible by eight, as required by the IPv4 fragment-offset field.
 *
 * The current packet codec intentionally supports 20-byte IPv4 headers only.
 */
export function fragmentIpv4Packet(packet: Ipv4Packet, mtu: number): Uint8Array[] {
  return fragmentSerializedIpv4Datagram(serializeIpv4Packet(packet), mtu);
}

/** Fragment an already serialized, complete IPv4 datagram. */
export function fragmentSerializedIpv4Datagram(datagram: Uint8Array, mtu: number): Uint8Array[] {
  validateMtu(mtu);
  const packet = readSerializedIpv4Packet(datagram);

  if (datagram.length <= mtu) return [datagram.slice()];
  if (packet.dontFragment) {
    throw new Error("IPv4 packet has the Don't Fragment flag set");
  }

  const maximumFragmentPayload = Math.floor((mtu - IPV4_HEADER_LENGTH) / 8) * 8;
  if (maximumFragmentPayload < 8) {
    throw new RangeError("MTU does not leave room for an IPv4 fragment payload");
  }

  const originalHeader = datagram.slice(0, IPV4_HEADER_LENGTH);
  const originalPayload = datagram.slice(IPV4_HEADER_LENGTH);
  const fragments: Uint8Array[] = [];

  for (let offset = 0; offset < originalPayload.length; offset += maximumFragmentPayload) {
    const end = Math.min(offset + maximumFragmentPayload, originalPayload.length);
    const payload = originalPayload.subarray(offset, end);
    const moreFragments = end < originalPayload.length;
    const fragment = new Uint8Array(IPV4_HEADER_LENGTH + payload.length);
    fragment.set(originalHeader);
    fragment.set(payload, IPV4_HEADER_LENGTH);

    const view = new DataView(fragment.buffer);
    view.setUint16(2, fragment.length, false);
    view.setUint16(
      6,
      (moreFragments ? MORE_FRAGMENTS_FLAG : 0) | (offset / 8),
      false,
    );
    writeHeaderChecksum(fragment.subarray(0, IPV4_HEADER_LENGTH));
    fragments.push(fragment);
  }

  return fragments;
}

/**
 * Bounded IPv4 reassembly with overlap rejection and a deterministic logical
 * clock. No wall-clock timers or background cleanup are used.
 *
 * push() returns a complete, validated IPv4 datagram when all fragments arrive.
 * Incomplete fragments and exact duplicates return undefined.
 */
export class Ipv4ReassemblyBuffer {
  private readonly entries = new Map<string, ReassemblyEntry>();
  private bufferedBytes = 0;
  private logicalTime = 0;
  private readonly maxDatagrams: number;
  private readonly maxBufferedBytes: number;
  private readonly maxDatagramBytes: number;
  private readonly timeoutTicks: number;

  constructor(options: Ipv4ReassemblyOptions = {}) {
    this.maxDatagrams = options.maxDatagrams ?? 64;
    this.maxBufferedBytes = options.maxBufferedBytes ?? 1_048_576;
    this.maxDatagramBytes = options.maxDatagramBytes ?? MAX_IPV4_DATAGRAM_LENGTH;
    this.timeoutTicks = options.timeoutTicks ?? 30;

    assertPositiveInteger(this.maxDatagrams, "maxDatagrams");
    assertPositiveInteger(this.maxBufferedBytes, "maxBufferedBytes");
    assertPositiveInteger(this.timeoutTicks, "timeoutTicks");
    if (!Number.isInteger(this.maxDatagramBytes)
      || this.maxDatagramBytes < IPV4_HEADER_LENGTH + 8
      || this.maxDatagramBytes > MAX_IPV4_DATAGRAM_LENGTH) {
      throw new RangeError("maxDatagramBytes must be between 28 and 65535");
    }
  }

  push(fragmentBytes: Uint8Array): Uint8Array | undefined {
    this.expireDueEntries();
    const fragment = parseFragment(fragmentBytes, this.maxDatagramBytes);

    // A packet with neither MF nor offset is already a complete datagram.
    if (!fragment.moreFragments && fragment.offset === 0) {
      readSerializedIpv4Packet(fragmentBytes);
      return fragmentBytes.slice();
    }

    let entry = this.entries.get(fragment.key);
    if (!entry) {
      if (this.entries.size >= this.maxDatagrams) {
        throw new RangeError("IPv4 reassembly datagram limit exceeded");
      }
      entry = {
        createdAt: this.logicalTime,
        commonHeader: fragment.header.slice(),
        fragments: [],
        bufferedBytes: 0,
      };
      this.entries.set(fragment.key, entry);
    } else if (!headersMatch(entry.commonHeader, fragment.header)) {
      this.removeEntry(fragment.key);
      throw new Error("IPv4 fragments have inconsistent header fields");
    }

    if (entry.finalPayloadLength !== undefined && fragment.end > entry.finalPayloadLength) {
      this.removeEntry(fragment.key);
      throw new Error("IPv4 fragment extends beyond the final fragment");
    }
    if (fragment.moreFragments && entry.finalPayloadLength !== undefined
      && fragment.end >= entry.finalPayloadLength) {
      this.removeEntry(fragment.key);
      throw new Error("IPv4 fragment flags conflict with the final fragment");
    }
    if (!fragment.moreFragments) {
      if (entry.finalPayloadLength !== undefined && entry.finalPayloadLength !== fragment.end) {
        this.removeEntry(fragment.key);
        throw new Error("IPv4 datagram contains conflicting final-fragment lengths");
      }
      if (entry.fragments.some((item) => item.end > fragment.end
        || (item.moreFragments && item.end >= fragment.end))) {
        this.removeEntry(fragment.key);
        throw new Error("IPv4 final fragment conflicts with buffered fragments");
      }
    }

    const duplicate = entry.fragments.find((item) => item.offset === fragment.offset
      && item.end === fragment.end
      && item.moreFragments === fragment.moreFragments);
    if (duplicate) {
      if (bytesEqual(duplicate.payload, fragment.payload)) return undefined;
      this.removeEntry(fragment.key);
      throw new Error("Conflicting duplicate IPv4 fragment");
    }

    const overlaps = entry.fragments.some((item) => (
      fragment.offset < item.end && fragment.end > item.offset
    ));
    if (overlaps) {
      this.removeEntry(fragment.key);
      throw new Error("Overlapping IPv4 fragments are rejected");
    }

    if (this.bufferedBytes + fragment.payload.length > this.maxBufferedBytes) {
      if (entry.fragments.length === 0) this.removeEntry(fragment.key);
      throw new RangeError("IPv4 reassembly memory limit exceeded");
    }

    if (fragment.offset === 0) entry.firstHeader = fragment.header.slice();
    if (!fragment.moreFragments) entry.finalPayloadLength = fragment.end;

    entry.fragments.push({
      offset: fragment.offset,
      end: fragment.end,
      moreFragments: fragment.moreFragments,
      payload: fragment.payload.slice(),
    });
    entry.bufferedBytes += fragment.payload.length;
    this.bufferedBytes += fragment.payload.length;

    const complete = this.tryReassemble(entry);
    if (!complete) return undefined;

    this.removeEntry(fragment.key);
    readSerializedIpv4Packet(complete);
    return complete;
  }

  /** Advance logical simulation time and remove incomplete datagrams past expiry. */
  advanceTime(ticks = 1): number {
    assertPositiveInteger(ticks, "ticks");
    this.logicalTime += ticks;
    return this.expireDueEntries();
  }

  clear(): void {
    this.entries.clear();
    this.bufferedBytes = 0;
  }

  getStats(): Ipv4ReassemblyStats {
    return {
      logicalTime: this.logicalTime,
      pendingDatagrams: this.entries.size,
      bufferedBytes: this.bufferedBytes,
      maxDatagrams: this.maxDatagrams,
      maxBufferedBytes: this.maxBufferedBytes,
      timeoutTicks: this.timeoutTicks,
    };
  }

  private tryReassemble(entry: ReassemblyEntry): Uint8Array | undefined {
    if (!entry.firstHeader || entry.finalPayloadLength === undefined) return undefined;

    const fragments = [...entry.fragments].sort((a, b) => a.offset - b.offset);
    let expectedOffset = 0;
    for (const fragment of fragments) {
      if (fragment.offset !== expectedOffset) return undefined;
      expectedOffset = fragment.end;
    }
    if (expectedOffset !== entry.finalPayloadLength) return undefined;

    const datagram = new Uint8Array(IPV4_HEADER_LENGTH + entry.finalPayloadLength);
    datagram.set(entry.firstHeader);
    const view = new DataView(datagram.buffer);
    view.setUint16(2, datagram.length, false);
    view.setUint16(6, 0, false);
    let cursor = IPV4_HEADER_LENGTH;
    for (const fragment of fragments) {
      datagram.set(fragment.payload, cursor);
      cursor += fragment.payload.length;
    }
    writeHeaderChecksum(datagram.subarray(0, IPV4_HEADER_LENGTH));
    return datagram;
  }

  private expireDueEntries(): number {
    let expired = 0;
    for (const [key, entry] of this.entries) {
      if (this.logicalTime - entry.createdAt >= this.timeoutTicks) {
        this.removeEntry(key);
        expired += 1;
      }
    }
    return expired;
  }

  private removeEntry(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.bufferedBytes -= entry.bufferedBytes;
    this.entries.delete(key);
  }
}

function parseFragment(bytes: Uint8Array, maxDatagramBytes: number): ParsedFragment {
  if (bytes.length < IPV4_HEADER_LENGTH + 8 || bytes.length > maxDatagramBytes) {
    throw new RangeError("Invalid IPv4 fragment length");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const versionAndIhl = view.getUint8(0);
  if ((versionAndIhl >>> 4) !== 4 || (versionAndIhl & 0x0f) !== 5) {
    throw new Error("IPv4 fragmentation supports 20-byte headers without options");
  }
  if (view.getUint16(2, false) !== bytes.length) throw new Error("IPv4 total length does not match fragment size");
  if (internetChecksum(bytes.subarray(0, IPV4_HEADER_LENGTH)) !== 0) {
    throw new Error("IPv4 fragment header checksum is invalid");
  }

  const protocolNumber = view.getUint8(9);
  if (!protocolNumbers.has(protocolNumber)) throw new Error("Unsupported IPv4 fragment protocol");
  const flagsAndOffset = view.getUint16(6, false);
  if ((flagsAndOffset & RESERVED_AND_DONT_FRAGMENT_FLAGS) !== 0) {
    throw new Error("IPv4 fragment has reserved or DF flags set");
  }

  const offset = (flagsAndOffset & FRAGMENT_OFFSET_MASK) * 8;
  const moreFragments = (flagsAndOffset & MORE_FRAGMENTS_FLAG) !== 0;
  const payload = bytes.slice(IPV4_HEADER_LENGTH);
  const end = offset + payload.length;
  if (payload.length === 0 || (moreFragments && payload.length % 8 !== 0)) {
    throw new Error("IPv4 non-final fragment payloads must be non-empty multiples of eight bytes");
  }
  if (end > maxDatagramBytes - IPV4_HEADER_LENGTH || end > 65_515) {
    throw new RangeError("IPv4 fragment exceeds the maximum datagram payload");
  }

  const sourceIp = readIpv4(view, 12);
  const destinationIp = readIpv4(view, 16);
  const identification = view.getUint16(4, false);
  return {
    key: [sourceIp, destinationIp, protocolNumber, identification].join("|"),
    header: bytes.slice(0, IPV4_HEADER_LENGTH),
    sourceIp,
    destinationIp,
    protocolNumber,
    identification,
    offset,
    end,
    moreFragments,
    payload,
  };
}

function headersMatch(first: Uint8Array, next: Uint8Array): boolean {
  const stableOffsets = [0, 1, 4, 5, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19];
  return stableOffsets.every((offset) => first[offset] === next[offset]);
}

function writeHeaderChecksum(header: Uint8Array): void {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  view.setUint16(10, 0, false);
  view.setUint16(10, internetChecksum(header), false);
}

function internetChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let offset = 0; offset < bytes.length; offset += 2) {
    sum += (bytes[offset]! << 8) | (bytes[offset + 1] ?? 0);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum) & 0xffff;
}

function readIpv4(view: DataView, offset: number): string {
  return [0, 1, 2, 3].map((index) => view.getUint8(offset + index)).join(".");
}

function bytesEqual(first: Uint8Array, second: Uint8Array): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

function validateMtu(mtu: number): void {
  if (!Number.isInteger(mtu) || mtu < IPV4_MINIMUM_MTU || mtu > MAX_IPV4_DATAGRAM_LENGTH) {
    throw new RangeError("IPv4 MTU must be an integer between 68 and 65535 bytes");
  }
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${label} must be a positive integer`);
}


/** Quickly identifies an IPv4 datagram carrying MF or a non-zero fragment offset. */
export function isIpv4Fragment(bytes: Uint8Array): boolean {
  if (bytes.length < IPV4_HEADER_LENGTH) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if ((view.getUint8(0) >>> 4) !== 4 || (view.getUint8(0) & 0x0f) !== 5) return false;
  return (view.getUint16(6, false) & (MORE_FRAGMENTS_FLAG | FRAGMENT_OFFSET_MASK)) !== 0;
}

export interface Ipv4Network {
  address: string;
  subnetMask: string;
  prefixLength: number;
  networkAddress: string;
  broadcastAddress: string;
}

export function ipv4ToNumber(address: string): number {
  const parts = address.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\\d{1,3}$/.test(part) || Number(part) > 255)) {
    throw new Error(`Invalid IPv4 address: ${address}`);
  }
  return parts.reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
}

export function numberToIpv4(value: number): string {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new Error("Invalid IPv4 number");
  return [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

export function getPrefixLength(subnetMask: string): number {
  const mask = ipv4ToNumber(subnetMask);
  const binary = mask.toString(2).padStart(32, "0");
  if (!/^1*0*$/.test(binary)) throw new Error("Subnet mask must be contiguous");
  return binary.indexOf("0") === -1 ? 32 : binary.indexOf("0");
}

export function getIpv4Network(address: string, subnetMask: string): Ipv4Network {
  const ip = ipv4ToNumber(address);
  const mask = ipv4ToNumber(subnetMask);
  const prefixLength = getPrefixLength(subnetMask);
  const network = (ip & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return {
    address,
    subnetMask,
    prefixLength,
    networkAddress: numberToIpv4(network),
    broadcastAddress: numberToIpv4(broadcast),
  };
}

export function isInSameSubnet(first: string, second: string, subnetMask: string): boolean {
  const mask = ipv4ToNumber(subnetMask);
  return ((ipv4ToNumber(first) & mask) >>> 0) === ((ipv4ToNumber(second) & mask) >>> 0);
}

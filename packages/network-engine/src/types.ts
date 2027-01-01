export type VlanStatus = "active" | "suspended";
export type PortMode = "access" | "trunk";
export type PortStatus = "up" | "down";
export type SpanningTreePortState = "forwarding" | "blocking" | "disabled";

export interface Vlan {
  id: number;
  name: string;
  status: VlanStatus;
}

export interface NetworkPort {
  id: string;
  name: string;
  mode: PortMode;
  accessVlan: number;
  allowedVlans: number[];
  adminStatus: PortStatus;
  operationalStatus: PortStatus;
  spanningTreeState: SpanningTreePortState;
}

export interface MacAddressEntry {
  macAddress: string;
  vlanId: number;
  portId: string;
  learnedAt: number;
}

export interface VirtualSwitchSnapshot {
  id: string;
  hostname: string;
  vlans: Vlan[];
  ports: NetworkPort[];
  macAddressTable: MacAddressEntry[];
}

export interface EthernetFrame {
  sourceMac: string;
  destinationMac: string;
  /** Required on trunk ingress; optional on access ingress. */
  vlanId?: number;
  /** Payload is opaque to the switching layer and may be a protocol packet or application data. */
  payload?: unknown;
}

export type FrameForwardingReason =
  | "known-unicast"
  | "unknown-unicast"
  | "broadcast"
  | "multicast"
  | "same-port"
  | "no-eligible-egress";

export interface FrameEgress {
  portId: string;
  vlanId: number;
  tagged: boolean;
}

export interface FrameForwardingResult {
  switchId: string;
  ingressPortId: string;
  vlanId: number;
  sourceMac: string;
  destinationMac: string;
  reason: FrameForwardingReason;
  learned: boolean;
  egress: FrameEgress[];
}

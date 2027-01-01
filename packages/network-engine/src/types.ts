export type VlanStatus = "active" | "suspended";
export type PortMode = "access" | "trunk";
export type PortStatus = "up" | "down";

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

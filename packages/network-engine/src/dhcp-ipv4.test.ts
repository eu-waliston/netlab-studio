import { describe, expect, it } from "vitest";
import { DhcpServer, getIpv4Network, getPrefixLength, isInSameSubnet, NetworkTopology, SwitchCore, VirtualPc } from "./index.js";

describe("IPv4 subnetting", () => {
  it("calculates network and broadcast addresses", () => {
    expect(getIpv4Network("192.168.10.25", "255.255.255.0")).toMatchObject({
      prefixLength: 24, networkAddress: "192.168.10.0", broadcastAddress: "192.168.10.255",
    });
    expect(getPrefixLength("255.255.255.192")).toBe(26);
    expect(isInSameSubnet("10.0.0.1", "10.0.0.62", "255.255.255.192")).toBe(true);
    expect(isInSameSubnet("10.0.0.1", "10.0.0.65", "255.255.255.192")).toBe(false);
  });

  it("rejects non-contiguous subnet masks", () => {
    expect(() => getPrefixLength("255.0.255.0")).toThrow("contiguous");
  });
});

describe("DHCP server", () => {
  function createClient(id: string, mac: string) {
    const topology = new NetworkTopology();
    topology.addSwitch(new SwitchCore("sw-1", 2));
    const pc = new VirtualPc(id, mac);
    topology.addDevice(pc);
    topology.connect(id, "sw-1", id === "pc-1" ? "GigabitEthernet0/1" : "GigabitEthernet0/2");
    return pc;
  }

  it("assigns sequential leases with mask, gateway and DNS", () => {
    const server = new DhcpServer("dhcp-1", {
      networkAddress: "192.168.20.0", subnetMask: "255.255.255.0",
      poolStart: "192.168.20.100", poolEnd: "192.168.20.110",
      defaultGateway: "192.168.20.1", dnsServer: "1.1.1.1",
    });
    const pc = createClient("pc-1", "02:00:00:00:00:01");
    const lease = server.discover(pc);
    expect(lease.ipAddress).toBe("192.168.20.100");
    expect(pc.networkInterface).toMatchObject({
      ipAddress: "192.168.20.100", subnetMask: "255.255.255.0",
      defaultGateway: "192.168.20.1", dnsServer: "1.1.1.1",
    });
    expect(server.discover(pc)).toEqual(lease);
  });

  it("allocates a lease through the attached network topology", () => {
    const topology = new NetworkTopology();
    topology.addSwitch(new SwitchCore("dhcp-sw", 1));
    const pc = new VirtualPc("dhcp-client", "02:00:00:00:00:31");
    topology.addDevice(pc);
    topology.connect(pc.id, "dhcp-sw", "GigabitEthernet0/1");
    const server = new DhcpServer("dhcp-topology", {
      networkAddress: "192.168.50.0",
      subnetMask: "255.255.255.0",
      poolStart: "192.168.50.100",
      poolEnd: "192.168.50.110",
      defaultGateway: "192.168.50.1",
      dnsServer: "192.168.50.53",
    });
    topology.attachDhcpServer(server);
    const lease = topology.requestDhcpLease(pc.id, server.id);
    expect(lease.ipAddress).toBe("192.168.50.100");
    expect(pc.networkInterface).toMatchObject({
      ipAddress: lease.ipAddress,
      subnetMask: "255.255.255.0",
      defaultGateway: "192.168.50.1",
      dnsServer: "192.168.50.53",
    });
    expect(topology.detachDhcpServer(server.id)).toBe(true);
    expect(() => topology.requestDhcpLease(pc.id, server.id)).toThrow(/does not exist/i);
  });

  it("allocates unique addresses and releases leases", () => {
    const server = new DhcpServer("dhcp-1", {
      networkAddress: "192.168.30.0", subnetMask: "255.255.255.0",
      poolStart: "192.168.30.10", poolEnd: "192.168.30.11",
    });
    const first = createClient("pc-1", "02:00:00:00:00:01");
    const second = createClient("pc-2", "02:00:00:00:00:02");
    expect(server.discover(first).ipAddress).toBe("192.168.30.10");
    expect(server.discover(second).ipAddress).toBe("192.168.30.11");
    expect(server.release(first)).toBe(true);
    expect(server.discover(second).ipAddress).toBe("192.168.30.11");
    expect(first.networkInterface.ipAddress).toBeUndefined();
  });

  it("rejects exhausted pools and invalid pool configuration", () => {
    const server = new DhcpServer("dhcp-1", {
      networkAddress: "192.168.40.0", subnetMask: "255.255.255.0",
      poolStart: "192.168.40.10", poolEnd: "192.168.40.10",
    });
    server.discover(createClient("pc-1", "02:00:00:00:00:01"));
    expect(() => server.discover(createClient("pc-2", "02:00:00:00:00:02"))).toThrow("exhausted");
    expect(() => new DhcpServer("bad", {
      networkAddress: "192.168.40.0", subnetMask: "255.0.255.0",
      poolStart: "192.168.40.10", poolEnd: "192.168.40.20",
    })).toThrow("contiguous");
  });
});

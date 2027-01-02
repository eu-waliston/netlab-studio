import { describe, expect, it } from "vitest";
import { compileTopology, starterTopology, type TopologyDocument } from "./model";

describe("topology editor engine bridge", () => {
  it("compiles the starter graph into the network engine", () => {
    expect(() => compileTopology(starterTopology)).not.toThrow();
  });

  it("rejects links that do not represent supported physical connections", () => {
    const invalid: TopologyDocument = {
      version: 1,
      name: "Invalid",
      nodes: [
        { id: "pc-a", kind: "pc", name: "PC-A", x: 0, y: 0, ip: "192.168.1.10" },
        { id: "pc-b", kind: "pc", name: "PC-B", x: 100, y: 0, ip: "192.168.1.11" }
      ],
      links: [{ id: "link-1", source: "pc-a", target: "pc-b" }]
    };
    expect(() => compileTopology(invalid)).toThrow("Conexão incompatível");
  });

  it("compiles persisted IPv4 and VLAN configuration", () => {
    const configured: TopologyDocument = {
      version: 1,
      name: "Configured VLAN",
      nodes: [
        { id: "pc", kind: "pc", name: "PC", x: 0, y: 0, ip: "192.168.10.10", subnetMask: "255.255.255.0", defaultGateway: "192.168.10.1", dnsServer: "192.168.10.53", vlanId: 10 },
        { id: "sw", kind: "switch", name: "SW", x: 100, y: 0, vlans: [10] },
        { id: "r", kind: "router", name: "R", x: 200, y: 0, ip: "192.168.10.1", vlanId: 10 }
      ],
      links: [
        { id: "pc-sw", source: "pc", target: "sw" },
        { id: "sw-r", source: "sw", target: "r" }
      ]
    };
    expect(() => compileTopology(configured)).not.toThrow();
  });

  it("compiles multiple explicitly linked router interfaces", () => {
    const configured: TopologyDocument = {
      version: 1,
      name: "Multi-interface router",
      nodes: [
        { id: "sw", kind: "switch", name: "SW", x: 0, y: 0, vlans: [10, 20] },
        {
          id: "r", kind: "router", name: "R", x: 100, y: 0,
          routerInterfaces: [
            { name: "G0/0.10", ip: "192.168.10.1", subnetMask: "255.255.255.0", vlanId: 10 },
            { name: "G0/0.20", ip: "192.168.20.1", subnetMask: "255.255.255.0", vlanId: 20 }
          ]
        }
      ],
      links: [
        { id: "r10", source: "sw", target: "r", interfaceName: "G0/0.10" },
        { id: "r20", source: "sw", target: "r", interfaceName: "G0/0.20" }
      ]
    };
    expect(() => compileTopology(configured)).not.toThrow();
  });

  it("rejects duplicate device ids and invalid VLAN ids", () => {
    const duplicate: TopologyDocument = {
      version: 1, name: "Duplicate devices",
      nodes: [
        { id: "sw", kind: "switch", name: "SW-A", x: 0, y: 0 },
        { id: "sw", kind: "switch", name: "SW-B", x: 100, y: 0 }
      ],
      links: []
    };
    expect(() => compileTopology(duplicate)).toThrow("Duplicate device id: sw");

    const invalidVlan: TopologyDocument = {
      version: 1, name: "Invalid VLAN",
      nodes: [{ id: "sw", kind: "switch", name: "SW", x: 0, y: 0, vlans: [10, 4095] }],
      links: []
    };
    expect(() => compileTopology(invalidVlan)).toThrow("invalid VLAN id");
  });

  it("rejects duplicate link ids, missing endpoints and self-links", () => {
    const invalid: TopologyDocument = {
      version: 1, name: "Invalid links",
      nodes: [{ id: "sw", kind: "switch", name: "SW", x: 0, y: 0 }],
      links: [
        { id: "same", source: "sw", target: "sw" },
        { id: "same", source: "sw", target: "missing" }
      ]
    };
    expect(() => compileTopology(invalid)).toThrow("Conexão inválida");
  });

  it("accepts an empty canvas before devices are added", () => {
    const empty: TopologyDocument = {
      version: 1, name: "Duplicate",
      nodes: [{ id: "sw", kind: "switch", name: "SW", x: 0, y: 0 }],
      links: []
    };
    expect(() => compileTopology(empty)).not.toThrow();
  });
});

  it("restores switch port mode, VLAN membership, administrative state and hostname", () => {
    const configured: TopologyDocument = {
      version: 1,
      name: "Persisted switch CLI",
      nodes: [
        {
          id: "sw",
          kind: "switch",
          name: "CORE-SW",
          x: 0,
          y: 0,
          switchHostname: "CORE-SW",
          switchVlans: [{ id: 10, name: "USERS" }, { id: 20, name: "SERVERS" }],
          vlans: [10, 20],
          switchPorts: [
            { name: "GigabitEthernet0/1", mode: "access", accessVlan: 10, allowedVlans: [10], adminStatus: "down" },
            { name: "GigabitEthernet0/2", mode: "trunk", accessVlan: 1, allowedVlans: [10, 20], adminStatus: "up" }
          ]
        }
      ],
      links: []
    };
    const topology = compileTopology(configured);
    const snapshot = topology.getSwitches()[0]!.snapshot();
    expect(snapshot.hostname).toBe("CORE-SW");
    expect(snapshot.vlans.find((vlan) => vlan.id === 10)?.name).toBe("USERS");
    expect(snapshot.ports.find((port) => port.name === "GigabitEthernet0/1")).toMatchObject({
      mode: "access", accessVlan: 10, adminStatus: "down"
    });
    expect(snapshot.ports.find((port) => port.name === "GigabitEthernet0/2")).toMatchObject({
      mode: "trunk", allowedVlans: [10, 20], adminStatus: "up"
    });
  });


describe("topology validation feedback", () => {
  it("explains the required topology document structure", () => {
    expect(() => compileTopology({ version: 2 } as unknown as TopologyDocument))
      .toThrow("Documento inválido: esperado version 1, name, nodes e links.");
  });

  it("explains when a device is missing required identity or coordinates", () => {
    const invalid = {
      version: 1,
      name: "Broken device",
      nodes: [{ id: "", kind: "switch", name: "SW", x: 0, y: 0 }],
      links: []
    } as unknown as TopologyDocument;
    expect(() => compileTopology(invalid))
      .toThrow("Dispositivo inválido: confira id, nome, tipo e posição X/Y.");
  });
});

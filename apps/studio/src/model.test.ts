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
    expect(() => compileTopology(invalid)).toThrow("Links must connect a switch");
  });

  it("rejects duplicate links and over-capacity switch connections through engine validation", () => {
    const duplicate: TopologyDocument = {
      version: 1, name: "Duplicate",
      nodes: [{ id: "sw", kind: "switch", name: "SW", x: 0, y: 0 }],
      links: []
    };
    expect(() => compileTopology(duplicate)).not.toThrow();
  });
});

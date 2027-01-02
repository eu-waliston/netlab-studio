import { describe, expect, it } from "vitest";
import { SwitchCli } from "./cli.js";
import { SwitchCore } from "./switch-core.js";

describe("SwitchCli", () => {
  it("changes VLAN and port configuration on the real switch core", () => {
    const sw = new SwitchCore("sw-1", 2);
    const cli = new SwitchCli(sw);
    expect(cli.execute("enable").prompt).toBe("Switch#");
    cli.execute("configure terminal");
    cli.execute("vlan 20");
    cli.execute("name STUDENTS");
    cli.execute("exit");
    cli.execute("interface GigabitEthernet0/1");
    cli.execute("switchport access vlan 20");
    expect(sw.getVlans().find((v) => v.id === 20)?.name).toBe("STUDENTS");
    expect(sw.getPorts()[0]?.accessVlan).toBe(20);
  });
  it("keeps the privileged prompt when rebound to a rebuilt switch core", () => {
    const cli = new SwitchCli(new SwitchCore("sw-1", 2));
    expect(cli.execute("enable").prompt).toBe("Switch#");
    cli.setDevice(new SwitchCore("sw-1", 2, "SW-01"));
    expect(cli.execute("").prompt).toBe("SW-01#");
  });
  it("supports show commands and port shutdown", () => {
    const sw = new SwitchCore("sw-1", 2);
    const cli = new SwitchCli(sw);
    cli.execute("enable");
    cli.execute("configure terminal");
    cli.execute("interface GigabitEthernet0/1");
    cli.execute("shutdown");
    expect(sw.getPorts()[0]?.adminStatus).toBe("down");
    cli.execute("end");
    expect(cli.execute("show interfaces status").output).toContain("GigabitEthernet0/1");
    expect(cli.execute("show vlan brief").output).toContain("default");
  });
});

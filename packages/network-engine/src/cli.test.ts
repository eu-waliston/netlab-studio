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
  it("provides contextual help in user and privileged modes", () => {
    const cli = new SwitchCli(new SwitchCore("sw-help", 2));
    expect(cli.execute("help").output).toContain("enable");
    expect(cli.execute("enable").prompt).toBe("Switch#");
    expect(cli.execute("?").output).toContain("show vlan brief");
    expect(cli.execute("help").output).toContain("configure terminal");
  });
  it("shows a mode-aware error after entering privileged mode", () => {
    const cli = new SwitchCli(new SwitchCore("sw-error", 2));
    cli.execute("enable");
    expect(cli.execute("not-a-command").output).toContain("Type help or ?");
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

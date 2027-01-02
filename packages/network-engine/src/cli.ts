import { SwitchCore } from "./switch-core.js";

export type CliMode = "user" | "privileged" | "global-config" | "vlan-config" | "interface-config";
export interface CliResult { prompt: string; output: string; mode: CliMode; }

/**
 * A deliberately small IOS-like command interpreter. It operates directly on
 * SwitchCore; it is not affiliated with or a full implementation of Cisco IOS.
 */
export class SwitchCli {
  private mode: CliMode = "user";
  private selectedVlan?: number;
  private selectedInterface?: string;

  constructor(private device: SwitchCore) {}

  /** Rebinds the interpreter without resetting its CLI mode. */
  setDevice(device: SwitchCore): void { this.device = device; }

  execute(input: string): CliResult {
    const command = input.trim();
    if (!command) return this.result("");
    const lower = command.toLowerCase();
    if (lower === "help" || lower === "?") return this.result(this.help());
    if (lower === "enable" && this.mode === "user") { this.mode = "privileged"; return this.result(""); }
    if (lower === "disable" && this.mode === "privileged") { this.mode = "user"; return this.result(""); }
    if (lower === "configure terminal" && this.mode === "privileged") { this.mode = "global-config"; return this.result("Enter configuration commands, one per line. End with CNTL/Z."); }
    if (lower === "end") { this.mode = "privileged"; this.selectedVlan = undefined; this.selectedInterface = undefined; return this.result(""); }
    if (lower === "exit") {
      if (this.mode === "interface-config" || this.mode === "vlan-config") this.mode = "global-config";
      else if (this.mode === "global-config") this.mode = "privileged";
      else if (this.mode === "privileged") this.mode = "user";
      this.selectedVlan = undefined; this.selectedInterface = undefined;
      return this.result("");
    }
    if (lower.startsWith("show ")) return this.show(lower);
    if (this.mode === "global-config") return this.configure(command);
    if (this.mode === "vlan-config") return this.configureVlan(command);
    if (this.mode === "interface-config") return this.configureInterface(command);
    return this.result(this.mode === "user" ? "% Invalid input. Enter enable to access privileged EXEC mode." : "% Invalid input. Type help or ? to see commands available in this mode.");
  }

  private help(): string {
    const commands: Record<CliMode, string[]> = {
      user: ["enable        Enter privileged EXEC mode", "help / ?      Show available commands"],
      privileged: ["disable", "configure terminal", "show vlan brief", "show interfaces status", "show mac address-table", "show running-config", "help / ?"],
      "global-config": ["hostname <name>", "vlan <id>", "interface <name>", "end", "exit", "help / ?"],
      "vlan-config": ["name <name>", "exit", "end", "help / ?"],
      "interface-config": ["switchport mode access", "switchport access vlan <id>", "switchport trunk allowed vlan <ids>", "shutdown / no shutdown", "exit / end", "help / ?"],
    };
    return ["Available commands:", ...commands[this.mode].map((item) => "  " + item)].join("\n");
  }

  private configure(command: string): CliResult {
    const vlan = /^vlan\s+(\d+)$/i.exec(command);
    if (vlan) {
      const id = Number(vlan[1]);
      if (!this.device.getVlans().some((item) => item.id === id)) this.device.createVlan(id);
      this.selectedVlan = id; this.mode = "vlan-config"; return this.result("");
    }
    const iface = /^interface\s+(.+)$/i.exec(command);
    if (iface) {
      const name = iface[1]!.trim();
      if (!this.device.getPorts().some((port) => port.id === name)) return this.result("% Invalid interface");
      this.selectedInterface = name; this.mode = "interface-config"; return this.result("");
    }
    const hostname = /^hostname\s+(\S+)$/i.exec(command);
    if (hostname) { this.device.setHostname(hostname[1]!); return this.result(""); }
    return this.result("% Invalid configuration command");
  }
  private configureVlan(command: string): CliResult {
    const name = /^name\s+(.+)$/i.exec(command);
    if (name && this.selectedVlan !== undefined) { this.device.renameVlan(this.selectedVlan, name[1]!.trim()); return this.result(""); }
    return this.result("% Invalid VLAN configuration command");
  }
  private configureInterface(command: string): CliResult {
    const name = this.selectedInterface;
    if (!name) return this.result("% No interface selected");
    if (/^switchport\s+mode\s+access$/i.test(command)) {
      const port = this.device.getPorts().find((item) => item.id === name)!;
      this.device.configureAccessPort(name, port.accessVlan); return this.result("");
    }
    const access = /^switchport\s+access\s+vlan\s+(\d+)$/i.exec(command);
    if (access) { this.device.configureAccessPort(name, Number(access[1])); return this.result(""); }
    const trunk = /^switchport\s+trunk\s+allowed\s+vlan\s+([\d,]+)$/i.exec(command);
    if (trunk) { this.device.configureTrunkPort(name, trunk[1]!.split(",").map(Number)); return this.result(""); }
    if (/^shutdown$/i.test(command)) { this.device.setPortAdminStatus(name, "down"); return this.result(""); }
    if (/^no\s+shutdown$/i.test(command)) { this.device.setPortAdminStatus(name, "up"); return this.result(""); }
    return this.result("% Invalid interface configuration command");
  }
  private show(command: string): CliResult {
    if (this.mode === "user") return this.result("% Privileged EXEC mode required");
    if (command === "show vlan brief") {
      const rows = this.device.getVlans().map((v) => `${v.id.toString().padEnd(8)} ${v.name.padEnd(20)} ${v.status}`);
      return this.result(["VLAN     Name                 Status", ...rows].join("\n"));
    }
    if (command === "show mac address-table") {
      const rows = this.device.getMacAddressTable().map((e) => `${e.vlanId.toString().padEnd(8)} ${e.macAddress.padEnd(20)} DYNAMIC  ${e.portId}`);
      return this.result(["Vlan     Mac Address          Type     Ports", ...rows].join("\n"));
    }
    if (command === "show interfaces status") {
      const rows = this.device.getPorts().map((p) => `${p.name.padEnd(24)} ${p.operationalStatus.padEnd(8)} ${p.mode.padEnd(8)} ${p.mode === "access" ? p.accessVlan : p.allowedVlans.join(",")}`);
      return this.result(["Port                     Status   Mode     VLAN", ...rows].join("\n"));
    }
    if (command === "show running-config") {
      const s = this.device.snapshot();
      return this.result([`hostname ${s.hostname}`, ...s.vlans.filter((v) => v.id !== 1).map((v) => `vlan ${v.id}\n name ${v.name}`),
        ...s.ports.map((p) => `interface ${p.name}\n switchport mode ${p.mode}\n ${p.mode === "access" ? `switchport access vlan ${p.accessVlan}` : `switchport trunk allowed vlan ${p.allowedVlans.join(",")}`}\n ${p.adminStatus === "down" ? "shutdown" : "no shutdown"}`)].join("\n"));
    }
    return this.result("% Invalid show command");
  }
  private result(output: string): CliResult {
    const hostname = this.device.getHostname();
    const suffix = this.mode === "user" ? ">" : this.mode === "privileged" ? "#" : this.mode === "global-config" ? "(config)#" : this.mode === "vlan-config" ? `(config-vlan-${this.selectedVlan})#` : `(config-if)#`;
    return { prompt: `${hostname}${suffix}`, output, mode: this.mode };
  }
}

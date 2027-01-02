import { AccessControlList, type AclAction, type AclProtocol } from "./acl.js";
import { RouterCore } from "./router-core.js";

export type RouterCliMode = "user" | "privileged" | "global-config" | "interface-config" | "acl-config";
export interface RouterCliResult { prompt: string; output: string; mode: RouterCliMode; }

/** IOS-like router terminal backed directly by RouterCore. Not a Cisco IOS implementation. */
export class RouterCli {
  private mode: RouterCliMode = "user";
  private selectedInterface?: string;
  private selectedAcl?: AccessControlList;
  private readonly acls = new Map<string, AccessControlList>();

  constructor(private device: RouterCore) {}

  /** Rebinds the interpreter without resetting its CLI mode. */
  setDevice(device: RouterCore): void { this.device = device; }

  execute(input: string): RouterCliResult {
    const command = input.trim();
    if (!command) return this.result("");
    const lower = command.toLowerCase();
    if (lower === "help" || lower === "?") return this.result(this.help());
    if (lower === "enable" && this.mode === "user") { this.mode = "privileged"; return this.result(""); }
    if (lower === "disable" && this.mode === "privileged") { this.mode = "user"; return this.result(""); }
    if (/^(configure terminal|conf t)$/i.test(command) && this.mode === "privileged") {
      this.mode = "global-config"; return this.result("Enter configuration commands, one per line. End with CNTL/Z.");
    }
    if (lower === "end") { this.mode = "privileged"; this.selectedInterface = undefined; this.selectedAcl = undefined; return this.result(""); }
    if (lower === "exit") {
      if (this.mode === "interface-config" || this.mode === "acl-config") this.mode = "global-config";
      else if (this.mode === "global-config") this.mode = "privileged";
      else if (this.mode === "privileged") this.mode = "user";
      this.selectedInterface = undefined; this.selectedAcl = undefined; return this.result("");
    }
    if (lower.startsWith("show ") || lower.startsWith("sh ")) return this.show(lower.replace(/^sh\s/, "show "));
    if (this.mode === "global-config") return this.configure(command);
    if (this.mode === "interface-config") return this.configureInterface(command);
    if (this.mode === "acl-config") return this.configureAcl(command);
    return this.result(this.mode === "user" ? "% Invalid input. Enter enable to access privileged EXEC mode." : "% Invalid input. Type help or ? to see commands available in this mode.");
  }

  private help(): string {
    const commands: Record<RouterCliMode, string[]> = {
      user: ["enable", "help / ?"],
      privileged: ["disable", "configure terminal", "show ip interface brief", "show ip route", "show access-lists", "show ip nat translations", "show running-config", "help / ?"],
      "global-config": ["interface <name>", "ip route <network> <mask> <next-hop> <interface>", "ip access-list extended <name>", "ip nat static <inside> <global>", "end / exit", "help / ?"],
      "interface-config": ["ip address <ip> <mask>", "shutdown / no shutdown", "ip nat inside|outside", "ip access-group <name> in|out", "exit / end", "help / ?"],
      "acl-config": ["permit|deny ip|icmp|tcp|udp [source mask]", "exit / end", "help / ?"],
    };
    return ["Available commands:", ...commands[this.mode].map((item) => "  " + item)].join("\n");
  }

  private configure(command: string): RouterCliResult {
    const iface = /^interface\s+(.+)$/i.exec(command);
    if (iface) {
      const name = iface[1]!.trim();
      if (!this.device.getInterfaces().some((item) => item.name.toLowerCase() === name.toLowerCase())) return this.result("% Invalid interface");
      this.selectedInterface = this.device.getInterfaces().find((item) => item.name.toLowerCase() === name.toLowerCase())!.name;
      this.mode = "interface-config"; return this.result("");
    }
    const route = /^ip\s+route\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)$/i.exec(command);
    if (route) {
      try {
        this.device.addStaticRoute({ networkAddress: route[1]!, subnetMask: route[2]!, nextHop: route[3]!, interfaceName: route[4]! });
        return this.result("");
      } catch (error) { return this.result(`% ${error instanceof Error ? error.message : "Invalid static route"}`); }
    }
    const acl = /^ip\s+access-list\s+(?:extended\s+)?(\S+)$/i.exec(command);
    if (acl) {
      const name = acl[1]!;
      let selected = this.acls.get(name);
      if (!selected) { selected = new AccessControlList(name); this.acls.set(name, selected); }
      this.selectedAcl = selected; this.mode = "acl-config"; return this.result("");
    }
    const nat = /^ip\s+nat\s+static\s+(\S+)\s+(\S+)$/i.exec(command);
    if (nat) {
      try { this.device.addStaticNatMapping(nat[1]!, nat[2]!); return this.result(""); }
      catch (error) { return this.result(`% ${error instanceof Error ? error.message : "Invalid NAT mapping"}`); }
    }
    return this.result("% Invalid configuration command");
  }

  private configureInterface(command: string): RouterCliResult {
    const name = this.selectedInterface;
    if (!name) return this.result("% No interface selected");
    const address = /^ip\s+address\s+(\S+)\s+(\S+)$/i.exec(command);
    if (address) {
      try { this.device.configureInterfaceAddress(name, address[1]!, address[2]!); return this.result(""); }
      catch (error) { return this.result(`% ${error instanceof Error ? error.message : "Invalid IPv4 address"}`); }
    }
    if (/^shutdown$/i.test(command)) { this.device.setInterfaceStatus(name, "down"); return this.result(""); }
    if (/^no\s+shutdown$/i.test(command)) { this.device.setInterfaceStatus(name, "up"); return this.result(""); }
    if (/^ip\s+nat\s+(inside|outside)$/i.test(command)) {
      const role = /^ip\s+nat\s+(inside|outside)$/i.exec(command)![1]!.toLowerCase() as "inside" | "outside";
      try { this.device.configureNatInterface(name, role); return this.result(""); }
      catch (error) { return this.result(`% ${error instanceof Error ? error.message : "Invalid NAT role"}`); }
    }
    const access = /^ip\s+access-group\s+(\S+)\s+(in|out)$/i.exec(command);
    if (access) {
      const acl = this.acls.get(access[1]!);
      if (!acl) return this.result("% Access-list not found");
      try { this.device.attachAccessList(name, access[2]!.toLowerCase() === "in" ? "inbound" : "outbound", acl); return this.result(""); }
      catch (error) { return this.result(`% ${error instanceof Error ? error.message : "Unable to attach ACL"}`); }
    }
    return this.result("% Invalid interface configuration command");
  }

  private configureAcl(command: string): RouterCliResult {
    if (!this.selectedAcl) return this.result("% No access-list selected");
    const rule = /^(permit|deny)\s+(ip|icmp|tcp|udp)(?:\s+(\S+))?(?:\s+(\S+))?$/i.exec(command);
    if (!rule) return this.result("% Use: permit|deny ip|icmp|tcp|udp [source-network source-mask]");
    const action = rule[1]!.toLowerCase() as AclAction;
    const protocol = rule[2]!.toLowerCase() as AclProtocol;
    const sourceNetwork = rule[3] && rule[3].toLowerCase() !== "any" ? rule[3] : undefined;
    const sourceMask = sourceNetwork ? (rule[4] ?? "255.255.255.255") : undefined;
    try {
      this.selectedAcl.addRule({
        id: `${this.selectedAcl.name}-${this.selectedAcl.getRules().length + 1}`,
        action, protocol, ...(sourceNetwork ? { sourceNetwork, sourceMask } : {}),
      });
      return this.result("");
    } catch (error) { return this.result(`% ${error instanceof Error ? error.message : "Invalid ACL rule"}`); }
  }

  private show(command: string): RouterCliResult {
    if (this.mode === "user") return this.result("% Privileged EXEC mode required");
    if (command === "show ip interface brief") {
      const rows = this.device.getInterfaces().map((item) =>
        `${item.name.padEnd(26)} ${item.ipAddress.padEnd(16)} ${item.status}`);
      return this.result(["Interface                  IP-Address       Status", ...rows].join("\n"));
    }
    if (command === "show ip route") {
      const rows = this.device.getRoutingTable().map((route) =>
        `${route.source === "connected" ? "C" : "S"} ${route.networkAddress}/${route.prefixLength} via ${route.nextHop ?? "direct"} ${route.interfaceName}`);
      return this.result(["Codes: C - connected, S - static", ...rows].join("\n"));
    }
    if (command === "show access-lists") {
      const rows = [...this.acls.values()].flatMap((acl) => [
        `Access-list ${acl.name}`,
        ...acl.getRules().map((rule) => ` ${rule.id} ${rule.action} ${rule.protocol} ${rule.sourceNetwork ?? "any"}`),
      ]);
      return this.result(rows.join("\n") || "No access-lists configured");
    }
    if (command === "show ip nat translations") {
      const rows = this.device.getNatTranslations().map((entry) =>
        `${entry.protocol} ${entry.insideIp}:${entry.insidePort} -> ${entry.publicIp}:${entry.publicPort}`);
      const statics = this.device.getStaticNatMappings().map((entry) => `static ${entry.insideLocalIp} -> ${entry.insideGlobalIp}`);
      return this.result([...statics, ...rows].join("\n") || "No NAT translations");
    }
    if (command === "show running-config") {
      const lines = [`hostname ${this.device.hostname}`];
      for (const item of this.device.getInterfaces()) lines.push(
        `interface ${item.name}`, ` ip address ${item.ipAddress} ${item.subnetMask}`,
        item.status === "down" ? " shutdown" : " no shutdown",
        ...(this.device.getNatInterfaceRoles().filter((role) => role.interfaceName === item.name).map((role) => ` ip nat ${role.role}`)),
      );
      for (const route of this.device.getRoutingTable().filter((item) => item.source === "static")) {
        lines.push(`ip route ${route.networkAddress} ${route.subnetMask} ${route.nextHop} ${route.interfaceName}`);
      }
      for (const acl of this.acls.values()) {
        lines.push(`ip access-list extended ${acl.name}`);
        for (const rule of acl.getRules()) lines.push(` ${rule.action} ${rule.protocol} ${rule.sourceNetwork ?? "any"}${rule.sourceMask ? ` ${rule.sourceMask}` : ""}`);
      }
      return this.result(lines.join("\n"));
    }
    return this.result("% Invalid show command");
  }

  private result(output: string): RouterCliResult {
    const suffix = this.mode === "user" ? ">" : this.mode === "privileged" ? "#" :
      this.mode === "global-config" ? "(config)#" : this.mode === "interface-config" ? "(config-if)#" : "(config-ext-nacl)#";
    return { prompt: `${this.device.hostname}${suffix}`, output, mode: this.mode };
  }
}

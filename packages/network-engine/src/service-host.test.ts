import { describe, expect, it } from "vitest";
import { DnsServer, HttpService } from "./services.js";
import { NetworkServiceHost } from "./service-host.js";

describe("NetworkServiceHost", () => {
  it("serves DNS lookups over UDP port 53", () => {
    const dns = new DnsServer();
    dns.addRecord({ name: "lab.example.test", type: "A", value: "192.0.2.20", ttl: 120 });
    const host = new NetworkServiceHost("192.0.2.53", dns, new HttpService());
    expect(host.queryDns("192.0.2.10", "LAB.EXAMPLE.TEST")).toEqual({
      status: "resolved",
      records: [{ name: "lab.example.test", type: "A", value: "192.0.2.20", ttl: 120 }],
    });
    expect(host.queryDns("192.0.2.10", "missing.example.test")).toEqual({ status: "nxdomain", records: [] });
  });

  it("serves HTTP requests over TCP port 80", () => {
    const http = new HttpService();
    http.register("GET", "/health", { statusCode: 200, headers: { "content-type": "text/plain" }, body: "ok" });
    const host = new NetworkServiceHost("192.0.2.80", new DnsServer(), http);
    expect(host.requestHttp("192.0.2.10", { method: "GET", path: "/health" })).toEqual({
      statusCode: 200, headers: { "content-type": "text/plain" }, body: "ok",
    });
    expect(host.requestHttp("192.0.2.10", { method: "GET", path: "/missing" }).statusCode).toBe(404);
  });

  it("fails clearly when the client uses an invalid endpoint", () => {
    const host = new NetworkServiceHost("192.0.2.53", new DnsServer(), new HttpService());
    expect(() => host.queryDns("invalid", "lab.example.test")).toThrow(/invalid transport ipv4/i);
  });
});

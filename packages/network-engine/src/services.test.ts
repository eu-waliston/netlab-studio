import { describe, expect, it } from "vitest";
import { DnsServer, HttpService } from "./services.js";

describe("DnsServer", () => {
  it("resolves records case-insensitively and follows a CNAME", () => {
    const dns = new DnsServer();
    dns.addRecord({ name: "web.example.test", type: "CNAME", value: "origin.example.test", ttl: 60 });
    dns.addRecord({ name: "origin.example.test", type: "A", value: "192.0.2.10", ttl: 120 });

    expect(dns.resolve("WEB.EXAMPLE.TEST.", "A")).toEqual({
      status: "resolved",
      records: [
        { name: "web.example.test", type: "CNAME", value: "origin.example.test", ttl: 60 },
        { name: "origin.example.test", type: "A", value: "192.0.2.10", ttl: 120 },
      ],
    });
  });

  it("returns NXDOMAIN and rejects duplicate or invalid records", () => {
    const dns = new DnsServer();
    expect(dns.resolve("missing.example.test", "A")).toEqual({ status: "nxdomain", records: [] });
    const record = { name: "host.example.test", type: "A" as const, value: "192.0.2.1", ttl: 30 };
    dns.addRecord(record);
    expect(() => dns.addRecord(record)).toThrow("already exists");
    expect(() => dns.addRecord({ ...record, name: "bad.example.test", value: "999.1.1.1" })).toThrow("Invalid IPv4");
  });
});

describe("HttpService", () => {
  it("returns registered responses without leaking mutable headers", () => {
    const http = new HttpService();
    http.register("GET", "/health", {
      statusCode: 200,
      headers: { "content-type": "text/plain" },
      body: "ok",
    });

    const first = http.handle({ method: "GET", path: "/health" });
    first.headers["content-type"] = "changed";
    expect(http.handle({ method: "GET", path: "/health" })).toEqual({
      statusCode: 200,
      headers: { "content-type": "text/plain" },
      body: "ok",
    });
  });

  it("returns 404 for unknown routes and validates status codes", () => {
    const http = new HttpService();
    expect(http.handle({ method: "GET", path: "/missing" }).statusCode).toBe(404);
    expect(() => http.register("GET", "/bad", { statusCode: 700, headers: {}, body: "" })).toThrow();
  });
});

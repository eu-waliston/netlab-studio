# Structured transport and Layer 3 forwarding

This change adds a deterministic transport/service layer and a structured IPv4 router-forwarding operation.

## TCP and UDP services

- Register TCP and UDP listeners by IPv4 address and port.
- Reject duplicate listeners for the same protocol/address/port tuple.
- Deliver UDP datagrams to registered services and report an unavailable destination port.
- Open deterministic TCP connection records, deliver application payloads on established connections, and close connection records.
- Allocate ephemeral client ports from a deterministic range.

## Structured IPv4 forwarding

`forwardStructuredIpv4Packet` applies inbound ACL evaluation, optional NAT/PAT translation, route lookup, outbound ACL evaluation, and TTL decrement to an immutable structured IPv4 packet. It returns the selected egress interface and a reason when forwarding is denied.

## Scope and simulator fidelity

This is an educational deterministic model, not a byte-accurate TCP/IP stack. TCP handshake and teardown are modeled as deterministic state transitions; retransmission, congestion control, timers, sequence-window validation, packet loss, and real socket semantics are not implemented. UDP delivery is synchronous and in-memory. Structured router forwarding returns a packet/egress decision; it does not yet serialize Ethernet frames or enqueue the packet into the physical switch-link traversal. NAT/PAT is applied to structured TCP/UDP packets at the router forwarding boundary; ICMP NAT is not supported.

Run:

```bash
pnpm --filter @netlab/network-engine test
pnpm --filter @netlab/network-engine typecheck
```
## DNS and HTTP application bindings

`NetworkServiceHost` binds `DnsServer` to UDP/53 and `HttpService` to TCP/80 through `TransportCore`. DNS queries and HTTP requests use structured JSON application payloads, and the host returns the existing service result types. This is an in-memory transport integration slice: it does not yet inject application packets into `NetworkTopology` or traverse Ethernet switches and routers. That topology-to-host transport bridge remains a separate integration step.
## UDP delivery through NetworkTopology

`NetworkTopology.attachTransportHost(deviceId, transport)` associates a connected virtual host with its `TransportCore`. After a structured UDP packet has passed router forwarding, ARP resolution, and Ethernet switching and is delivered to that destination host, the topology dispatches it to the attached transport service. The forwarding result includes the transport delivery status when a host transport is attached. This enables DNS/UDP requests to reach a `NetworkServiceHost` through the simulated routed topology.

TCP application dispatch and reverse-path response delivery are not included in this slice. The model still uses structured in-memory packets rather than serialized wire bytes.
## DNS UDP response path

`NetworkServiceHost.takeDnsResponsePacket(sourceIp, sourcePort, identification)` converts a queued DNS lookup result into a structured UDP/IPv4 response packet (server port 53 to the client's original source port). The caller can pass that packet back through `NetworkTopology.forwardIpv4Packet` using the server-side router ingress interface. The response then traverses the routed Ethernet topology and is delivered to the original client host. This models the request and response paths explicitly; DNS response generation is not yet automatic.


## Application response routing

NetworkServiceHost now enqueues IPv4 response packets when DNS/UDP and HTTP/TCP listeners process a request. TransportCore.drainOutgoingPackets() exposes those packets to the topology runtime. After a successful service delivery, NetworkTopology.forwardIpv4Packet() drains the service host's response queue and forwards each response back through the connected router interface and Ethernet switching path.

This removes the previous requirement to call takeDnsResponsePacket() or takeHttpResponsePacket() and manually invoke forwardIpv4Packet() for the normal topology-driven request/response flow. The packet-taking helpers remain available for compatibility and focused tests.

Direct in-memory calls through NetworkServiceHost.queryDns() and requestHttp() clear their generated packet queue after dispatch so those convenience APIs do not leave stale replies for a later topology operation.

## DHCP topology attachment

NetworkTopology.attachDhcpServer() registers a DHCP server, and requestDhcpLease(deviceId, serverId) runs the existing deterministic lease allocation for a connected host. The existing DhcpServer implementation applies the lease configuration to the host. This is a topology-level DORA convenience integration, not a serialized DHCP broadcast exchange across Ethernet frames.

## Studio configuration persistence

Studio topology documents retain optional IPv4 mask, gateway, DNS, access VLAN and switch trunk VLAN configuration. Router nodes may also persist a routerInterfaces array; links can select a specific router interface with interfaceName. Existing v1 documents remain readable because these fields are optional.

## Remaining transport limitations

TCP application delivery still uses the deterministic TransportCore connection/listener abstraction. A full serialized TCP state machine with SYN/SYN-ACK/ACK, sequence validation, retransmission, FIN handling and bidirectional segment forwarding remains future work. Host-side multiple interfaces and complete visual synchronization of operational interface/port state are also not yet implemented.

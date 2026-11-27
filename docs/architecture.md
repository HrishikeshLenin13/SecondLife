# Architecture and scope

## Product principles

- The host always decides which capability to share and when to stop.
- Work on the owner's devices, local-first; no mandatory account or remote relay.
- No unattended remote administration, shell execution or filesystem access.
- Be explicit about operating-system limitations. Screen viewing is not a native extended desktop.
- Each hardware capability will be an opt-in adapter with documented permissions, supported platforms and a test suite.

## First milestone: screen viewing

A Node.js host serves a host control page on loopback, plus a receiver page reachable on the local network when explicitly enabled. An ephemeral, unguessable invitation pairs a single receiver after host approval. The browser's screen picker determines the actual source. A WebRTC connection transports media directly between the devices; the host only brokers signaling.

The initial transport is intentionally small and auditable. The prototype has no external dependencies and does not rely on public STUN/TURN or a hosted backend. Local-network restrictions, browser support and OS permissions can affect connectivity.

## Roadmap (not yet implemented)

1. Real-device compatibility matrix and latency measurements.
2. Native host integration for a genuine additional virtual monitor.
3. Platform-specific virtual camera and audio adapters.
4. A versioned capability API and conformance tests.
5. Plugin SDK for creative control surfaces and sensors.

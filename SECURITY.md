# Security

- No secrets are in this repository (ADR-0093). The router origin token, the
  Cloudflare tunnel token, the SSH key and `known_hosts` stay on dan-lan and are
  read by path only. The Orca gateway reads the origin token over ssh into
  process RAM; it never writes it to disk.
- LAN addresses are not in git. The tunnel table's shape is in
  `deploy/dan-lan/tunnels-dan-lan.example.json` (documentation addresses).
- The router and the gateway listen on loopback only. Port 8788 is never used.
- Tests check committed files for secret patterns and LAN addresses.

Report issues privately to the maintainers of network-awai.

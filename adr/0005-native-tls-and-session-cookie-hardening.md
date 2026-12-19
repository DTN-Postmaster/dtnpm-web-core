# ADR 0005: Optional Native TLS Termination and Bounded Rate-Limited Auth Cookies

- **Status**: Accepted (Amended for profile-aware fail-closed auth defaults and non-loopback guard)
- **Scope**: `dtnpm-web-core` (`src/server.rs`, `src/auth.rs`, `src/routes/auth.rs`)

## Context
Local authentication protects management endpoints when exposed on LAN or reverse-proxied WAN links, while single-operator `desktop` stations bound exclusively to loopback (`127.0.0.1:8088` / `[::1]:8088`) benefit from zero-friction local access and development/offline deployments may still explicitly configure `[auth].mode = "none"`. Unbounded failed-login tracking maps risk memory exhaustion from distributed password spraying (`WEB-04`).

## Decision
Support `[tls].enabled = true` via `tokio-rustls` (`ring`), emit `HttpOnly; SameSite=Lax` cookies (upgrading to `Secure` under TLS or trusted TLS proxies), and cap `LoginRateLimiter` at 4,096 tracked client keys with expired/oldest-entry eviction.

Enforce profile-aware fail-closed authentication defaults and non-loopback binding guards:
- **`desktop` profile on loopback (`127.0.0.1` / `[::1]`)**: may keep `[auth].mode = "none"` by default for local single-operator station access.
- **`webui-remote` profile (`--remote-bpa` or remote WebUI builds)**: defaults to `[auth].mode = "local"` whenever `[auth].mode` is not explicitly configured.
- **Non-loopback guard in `start_web_server`**: refuses to start when `[auth].mode = "none"` and `!listen_addr.ip().is_loopback()` unless the operator explicitly sets `[auth].allow-unauthenticated-non-loopback = true` (which logs a startup warning).

## Consequences
- Predictable memory ceiling under brute-force traffic without breaking standalone local `desktop` or test/development workflows.
- Prevents accidental unauthenticated LAN/WAN exposure of the WebUI and REST management API while keeping explicit opt-in escape hatches auditable.

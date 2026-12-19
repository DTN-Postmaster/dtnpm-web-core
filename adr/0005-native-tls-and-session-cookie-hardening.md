# ADR 0005: Optional Native TLS Termination and Bounded Rate-Limited Auth Cookies

- **Status**: Accepted (Amended for profile-aware fail-closed auth defaults, non-loopback guard, and `aws-lc-rs` PQ TLS crypto provider)
- **Scope**: `dtnpm-web-core` (`Cargo.toml`, `src/server.rs`, `src/auth.rs`, `src/routes/auth.rs`)

## Context
Local authentication protects management endpoints when exposed on LAN or reverse-proxied WAN links, while single-operator `desktop` stations bound exclusively to loopback (`127.0.0.1:8088` / `[::1]:8088`) benefit from zero-friction local access and development/offline deployments may still explicitly configure `[auth].mode = "none"`. Unbounded failed-login tracking maps risk memory exhaustion from distributed password spraying (`WEB-04`). For deployments enabling native HTTPS termination (`[tls].enabled = true`), selecting the `rustls` cryptographic provider determines TLS 1.3 key exchange capabilities (including post-quantum readiness) as well as cross-compilation build requirements.

## Decision
Support `[tls].enabled = true` via `tokio-rustls` (`aws-lc-rs`), emit `HttpOnly; SameSite=Lax` cookies (upgrading to `Secure` under TLS or trusted TLS proxies), and cap `LoginRateLimiter` at 4,096 tracked client keys with expired/oldest-entry eviction.

Use `aws-lc-rs` as the `rustls 0.23` cryptographic provider (amending the original `ring` choice):
- **Provider configuration**: Enable `rustls` `0.23` with `features = ["aws-lc-rs", "std", "tls12"]` in `Cargo.toml` and construct the server TLS configuration with `rustls::crypto::aws_lc_rs::default_provider()` in `load_tls_acceptor` (`src/server.rs`), matching `rustls 0.23`'s default crypto provider.
- **Rationale**: Enables hybrid post-quantum TLS 1.3 key exchange (`X25519MLKEM768`) by default, alongside active upstream maintenance and FIPS-capable cryptographic primitives.

Enforce profile-aware fail-closed authentication defaults and non-loopback binding guards:
- **`desktop` profile on loopback (`127.0.0.1` / `[::1]`)**: may keep `[auth].mode = "none"` by default for local single-operator station access.
- **`webui-remote` profile (`--remote-bpa` or remote WebUI builds)**: defaults to `[auth].mode = "local"` whenever `[auth].mode` is not explicitly configured.
- **Non-loopback guard in `start_web_server`**: refuses to start when `[auth].mode = "none"` and `!listen_addr.ip().is_loopback()` unless the operator explicitly sets `[auth].allow-unauthenticated-non-loopback = true` (which logs a startup warning).

## Consequences
- Native HTTPS termination negotiates hybrid post-quantum TLS 1.3 (`X25519MLKEM768`) automatically with supporting clients while retaining safe TLS 1.2/1.3 defaults and ALPN (`h2`, `http/1.1`).
- **Build trade-off**: `aws-lc-sys` requires a C/CMake toolchain (and target-appropriate cross-compiler) when cross-compiling static or embedded targets (e.g., `aarch64-unknown-linux-musl`).
- Predictable memory ceiling under brute-force traffic without breaking standalone local `desktop` or test/development workflows.
- Prevents accidental unauthenticated LAN/WAN exposure of the WebUI and REST management API while keeping explicit opt-in escape hatches auditable.

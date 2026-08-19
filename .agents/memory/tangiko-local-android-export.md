---
name: TangIKO local Android export
description: Durable safety and reproducibility rules for Tang Ikô local source handoffs.
---

Local mobile handoffs must remain reproducible from the repository's package
manager metadata rather than relying on installed dependencies or generated
native output.

**Why:** Generated caches can hide missing source dependencies and make an
archive work only on the machine that created it.

**How to apply:** Exclude dependencies, caches, build output, generated native
directories, signing material, and nested archives. Verify installation and
typechecking from a fresh extraction.

Never distribute ignored local environment files.

**Why:** Even when current values appear public, ignored `.env` files are local
state and can later gain credentials without changing archive logic.

**How to apply:** Ship a tracked `.env.example` containing only mobile-safe
public configuration, and instruct local developers to copy it to `.env.local`
after extraction.

Keep server-provided connection endpoints authoritative when they accompany
short-lived credentials.

**Why:** A hardcoded or bundled endpoint can drift from the service that issued
the credential.

**How to apply:** Use public mobile configuration as a validated fallback, not
as an unconditional replacement for a backend response.
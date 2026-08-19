---
name: TangIKO diagnostic evidence
description: Evidence rules for persistent call diagnostics and claims about native crash or video stability.
---

Required START checkpoints must persist successfully before their associated native operation begins. If durable diagnostic storage fails, the native operation and VideoView mount stay gated rather than creating an untraceable evidence gap.

**Why:** The diagnostic build exists to identify the last durable boundary before Android process death or native media failure. Best-effort START writes can falsely imply that an operation was traceable when it was not.

**How to apply:** Keep ordinary background/inactive transitions within the same unfinished process session. Detect interruption only when a later process initialization finds that unfinished session. Never claim Android crash or video stabilization from web tests, simulators, or static review; require a physical-device diagnostic report or device logs.
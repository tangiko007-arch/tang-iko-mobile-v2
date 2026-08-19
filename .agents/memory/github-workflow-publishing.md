---
name: GitHub workflow publishing
description: Permission constraint when committing GitHub Actions workflow files from this workspace.
---

GitHub rejects a Git push that creates or changes `.github/workflows/*` unless the authentication token includes GitHub's separate `workflow` scope in addition to repository access.

**Why:** The standard attached GitHub OAuth connection grants repository access but not workflow-write permission; GitHub's connector write paths also could not create the workflow from this workspace.

**How to apply:** Use the existing secure `GITHUB_PUSH_TOKEN` only when it is a valid classic PAT with both `repo` and `workflow` scopes. Never paste or log the token.
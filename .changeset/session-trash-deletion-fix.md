---
"omp-vscode": patch
---

Fix session deletion failing with "The session could not be moved to Trash and was kept." on Windows: hand off the just-stopped client's writer reservation for Trash and permanent deletion, and treat a root process exit with closed stdio pipes as verified cleanup instead of reporting an unverified-cleanup warning banner on every normal stop.

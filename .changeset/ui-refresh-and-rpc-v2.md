---
"omp-vscode": patch
---

Switch to the official OMP icon, add a fixed top-right copy button to Markdown code blocks, localize the Session Actions Quick Pick, model sub-pickers and Conversation details dialog into Chinese (keeping proper nouns), and add a context usage ring between the model button and Send with an instant hover bubble such as `187k/1M（18.70%）`. Fold matching-title `continuationOf` continuation copies into one recent-session row without deleting files, clean up session artifacts directories and `.bak` leftovers after session deletion, and negotiate OMP RPC protocol v2 with automatic v1 fallback and `rpc_chunk` reassembly so multi-megabyte session histories load instead of failing with frame-limit errors.

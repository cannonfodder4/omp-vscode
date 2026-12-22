# Supplemental license notices

The extension does not bundle a model-agent runtime.
OMP runs from the executable configured by `omp.executablePath` and is distributed separately.
The VSIX includes third-party licenses for the bundled rich-content renderer in `out/rich-content/THIRD-PARTY-LICENSES.txt`.

## Supplemental texts

1. `marked-18.0.11-MIT.txt` and `highlight.js-11.9.0-BSD-3-Clause.txt` are retained supplemental notices for embedded Markdown parser and highlighter vendor versions.
   - The installed vendor headers identify marked 18.0.11 and highlight.js 11.9.0; these versions differ from dependencies used by the VS Code renderer.
   - Verified marked source: <https://github.com/markedjs/marked/blob/53cb13f13fc13d433269248c5caa255ffa1361ee/LICENSE>.
   - The unchanged highlight.js text was sourced from the exact `highlight.js@11.9.0` npm tarball: <https://registry.npmjs.org/highlight.js/-/highlight.js-11.9.0.tgz>.
   - This inventory covers only these embedded vendor versions; recheck notices when either version changes.
2. `proxy-agent-negotiate-1.1.0-MIT.txt` supplies the upstream author's MIT text for `proxy-agent-negotiate@1.1.0`, which declares MIT but omits a license file.
   - Source: <https://github.com/TooTallNate/proxy-agents/blob/b7e5f7ccce1a3ac5b339cc4c587974e8989cbc16/packages/agent-base/LICENSE>.
   - The `proxy-agent-negotiate@1.1.0` tag resolves to this commit.
   - The negotiate package has no separate license file in that commit; this text is the same author's MIT notice in the same repository.
3. `marked-cjk-friendly-0.1.2-MIT.txt` covers the additional embedded vendor script identified by its header as marked-cjk-friendly 0.1.2.
   - Source: `package/LICENSE` in <https://registry.npmjs.org/marked-cjk-friendly/-/marked-cjk-friendly-0.1.2.tgz>.
4. `aws-sdk-Apache-2.0.txt` supplies the full Apache-2.0 text for `@aws-sdk/credential-provider-http@3.973.2`, `@aws-sdk/credential-provider-login@3.973.2`, and `@aws-sdk/nested-clients@3.998.10`, whose npm packages omit it.
   - Source: <https://github.com/aws/aws-sdk-js-v3/blob/b5db347ecd8ee77b023b18e2878ae4d7f1ca986c/LICENSE>.
   - The supplemental text matches the linked upstream license byte-for-byte; this verification does not cover later package versions.
   - No runtime-package NOTICE was found in that upstream tree; its only NOTICE is under `codegen/`, which is not distributed here.
5. `data-uri-to-buffer@4.0.1` already includes the complete MIT text and Nathan Rajlich copyright in its packaged `README.md`.
   - No duplicate supplement is needed.

## Validation limits

`standardwebhooks@1.4.2` ships its own `LICENSE` and no longer needs a supplement.
Dependency notices and the other supplemental texts are preserved.
Verification used the published npm metadata and read-only source references; no runtime or live provider was started.

This inventory is technical distribution evidence, not a legal approval or a vulnerability audit.

# DMA front-e2e on the private test APIs

In **Actions → front-e2e → Run workflow**, keep the workflow definition on the default branch and enter the full `source_sha` of the DMA revision to test. The requested SHA may come from any branch of this repository; old revisions without `build:functional` are reported as not runnable, not as passing. Do not select a fork or a PR-only object. For example, `7971f7d74c72df7a0fb79d0dfe8a8a93d7076578` is a validated functional-entry candidate.

- Default run: Playwright opens the UI and reads an exact BCC via the actual `dtf-test` API.
- Optional **write_smoke**: the trusted job allocates one fresh test Draft, the UI saves it exactly once, and Playwright verifies exact API reread and reload. For a new attempt use a **new workflow run**, not a rerun of an existing write run. The lease expires; it cannot change another document or run Publish/Delete. A failed post with unknown outcome must be inspected by exact GET rather than retried.
- The tested source builds on a hosted runner with no SSH credentials. A separate hosted job reads static build output, uses the Playwright suite on the trusted workflow ref, and reaches only the isolated test relay through pinned SSH. No `pull_request_target`, Pages deploy, or standard OIDC/JWT test is involved.

Automation can use GitHub `POST /repos/Ekstrem/DMA/dispatches` with `event_type: dma-front-e2e` and `client_payload` containing the full `source_sha` and optional boolean `write_smoke`. The event uses the default branch's workflow definition without changing any source branch. The job summary and public Actions run link record the tested commit.

## Live Pages CD

Choose `publish_pages` in this same workflow, or use the `dma-live-release` repository event with the same `source_sha`. A successful browser run calls the Pages workflow; it checks out and builds the **same SHA** with ordinary `npm run build`. No `dist-functional` artifact, snapshot fallback or automatic publication on a plain push is used. There is no separate manual sign-off or extra functional scenario between front-e2e and CD.

Pages reads the public ExInfra `/dma.json` at deploy time. Set the public repository variable `DMA_PAGES_DISCOVERY_URL` if the platform moves the document; otherwise the workflow uses the production URL from the ExInfra cutover. The API address is read from `apiOrigin` in that document, not set as a separate Pages setting. Only public configuration goes into the site build.

The current live client has a browser login adapter; the address alone is not an access profile. When the deployed ExInfra document describes a compatible login, the workflow checks its public metadata before publishing. If only `apiOrigin` is present, the job reports that the origin was found but browser access is not available for this build; the previous Pages site is left intact. This is not a D9 requirement or a request for a new identity provider. Do not send a shared key to Pages or require a new mechanism in the services. Production verification is read-only through the authorized edge.

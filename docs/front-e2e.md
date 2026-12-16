# DMA front-e2e on the private test APIs

In **Actions → front-e2e → Run workflow**, keep the workflow definition on the default branch and enter the full `source_sha` of the DMA revision to test. The requested SHA may come from any branch of this repository; old revisions without `build:functional` are reported as not runnable, not as passing. Do not select a fork or a PR-only object. For example, `7971f7d74c72df7a0fb79d0dfe8a8a93d7076578` is a validated functional-entry candidate.

- Default run: Playwright opens the UI and reads an exact BCC via the actual `dtf-test` API.
- Optional **write_smoke**: the trusted job allocates one fresh test Draft, the UI saves it exactly once, and Playwright verifies exact API reread and reload. For a new attempt use a **new workflow run**, not a rerun of an existing write run. The lease expires; it cannot change another document or run Publish/Delete. A failed post with unknown outcome must be inspected by exact GET rather than retried.
- The tested source builds on a hosted runner with no SSH credentials. A separate hosted job reads static build output, uses the Playwright suite on the trusted workflow ref, and reaches only the isolated test relay through pinned SSH. No `pull_request_target`, Pages deploy, or standard OIDC/JWT test is involved.

Automation can use GitHub `POST /repos/Ekstrem/DMA/dispatches` with `event_type: dma-front-e2e` and `client_payload` containing the full `source_sha` and optional boolean `write_smoke`. The event uses the default branch's workflow definition without changing any source branch. The job summary and public Actions run link record the tested commit.

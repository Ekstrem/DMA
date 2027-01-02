#!/usr/bin/env bash
# This runner is taken from the trusted workflow checkout, never the source SHA being tested.
set -euo pipefail
stop() { echo "::error title=front-e2e::$1" >&2; exit 1; }
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || stop 'GitHub-hosted Actions required'
[ "${GITHUB_WORKFLOW_REF:-}" = "${GITHUB_REPOSITORY:?}/.github/workflows/front-e2e.yml@${GITHUB_REF:?}" ] || stop 'wrong workflow definition'
[[ "${SOURCE_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || stop 'exact source SHA required'
[ -S "${DTF_SSH_STATE:?missing SSH preflight}/control" ] || stop 'missing authenticated test API link'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
export CI=true E2E_FUNCTIONAL=1 E2E_FUNCTIONAL_HTTP_LOOPBACK=1 E2E_FUNCTIONAL_COMPLETE=0
export DMA_FUNCTIONAL_ORIGIN=http://127.0.0.1:4173
export E2E_FUNCTIONAL_URL="$DMA_FUNCTIONAL_ORIGIN/DMA/" E2E_FUNCTIONAL_APPROVED_URL="$DMA_FUNCTIONAL_ORIGIN/DMA/"
export E2E_FUNCTIONAL_BUILD_SHA="$SOURCE_SHA" VITE_BUILD_SHA="$SOURCE_SHA"
export E2E_FUNCTIONAL_BCC_ID=a14b7dca-ac23-551c-8287-bb43ca71ef28
unset DMA_FUNCTIONAL_DRAFTS E2E_FUNCTIONAL_REFS_FILE E2E_FUNCTIONAL_CHROMIUM_PATH
export E2E_FUNCTIONAL_BCC_NAME
E2E_FUNCTIONAL_BCC_NAME=$(python3 -B - <<'PY'
import http.client,json,os
from pathlib import Path
root=Path(os.environ['RUNNER_TEMP']).resolve()/'dist-functional'
if root.resolve()!=root or not root.is_dir(): raise SystemExit('Expected test artifact at a real isolated path')
files=list(root.rglob('*'))
for p in files:
    rel=p.relative_to(root)
    if p.is_symlink() or not (rel==Path('index.html') and p.is_file() or rel==Path('assets') and p.is_dir() or
       len(rel.parts)==2 and rel.parts[0]=='assets' and p.is_file() and p.stat().st_size<=16*1024*1024):
        raise SystemExit('Out-of-scope static artifact entry')
if len(files)>512 or not (root/'index.html').is_file(): raise SystemExit('Unexpected static artifact extent')
if sum(p.stat().st_size for p in files if p.is_file())>64*1024*1024: raise SystemExit('Oversized static artifact')
ref=os.environ['E2E_FUNCTIONAL_BCC_ID']; c=http.client.HTTPConnection('127.0.0.1',43080,timeout=8)
try:
    c.request('GET','/api/v1/bounded-contexts/'+ref); r=c.getresponse(); d=json.loads(r.read(1048576)); n=d.get('name')
    if r.status!=200 or d.get('id')!=ref or d.get('designId')!=ref or d.get('status')!='Published' or not isinstance(n,str) or not n.isprintable() or not 1<=len(n)<=140:
        raise SystemExit('Exact Published fixture could not be verified')
    print(n)
finally: c.close()
PY
)
proxy_args=()
export E2E_FUNCTIONAL_WRITE=0
if [ "${WRITE_SMOKE:-false}" = true ]; then
  [[ "${FIXTURE_ID:-}" =~ ^[0-9a-f-]{36}$ && "${FIXTURE_REVISION:-}" = 1 && "${FIXTURE_HASH:-}" =~ ^[a-f0-9]{64}$ && "${FIXTURE_NAME:-}" = 'TE-012 '* ]] || stop 'missing exact fixture lease for requested Save'
  export E2E_FUNCTIONAL_WRITE=1 E2E_FUNCTIONAL_DRAFT_ID="$FIXTURE_ID" E2E_FUNCTIONAL_DRAFT_NAME="$FIXTURE_NAME" E2E_FUNCTIONAL_RUN_ID="$GITHUB_RUN_ID"
  export DMA_FUNCTIONAL_DRAFTS="{\"bcc\":\"$FIXTURE_ID\"}"
  export DMA_PROXY_BCC_DRAFT_ID="$FIXTURE_ID" DMA_PROXY_BCC_EXPECTED_REVISION="$FIXTURE_REVISION" DMA_PROXY_BCC_EXPECTED_SOURCE_FIELDS_HASH="$FIXTURE_HASH"
  proxy_args+=(--allow-bcc-save)
fi
python3 -B e2e/ci/186-dma-functional-proxy.py --dist-dir "${RUNNER_TEMP:?}/dist-functional" "${proxy_args[@]}" &
proxy=$!
trap 'kill "$proxy" 2>/dev/null || true; wait "$proxy" 2>/dev/null || true' EXIT
ready=0
for _ in {1..20}; do
  kill -0 "$proxy" || stop 'loopback proxy did not start'
  if curl --silent --fail --max-time 1 --noproxy '*' http://127.0.0.1:4173/DMA/ >/dev/null; then ready=1; break; fi
  sleep 0.25
done
[ "$ready" = 1 ] && kill -0 "$proxy" || stop 'fresh loopback proxy did not serve the built artifact'
case "$E2E_FUNCTIONAL_WRITE" in
1)
  (cd e2e && npm exec --offline -- playwright test --config fe029-functional.config.mjs --grep 'test-only entry reads exact BCC|one authorized disposable BCC Save')
  printf 'PASS: hosted browser BCC read and one Draft Save → exact GET → reload (source `%s`).\n' "$SOURCE_SHA" >> "$GITHUB_STEP_SUMMARY" ;;
0)
  (cd e2e && npm exec --offline -- playwright test --config fe029-functional.config.mjs --grep 'test-only entry reads exact BCC')
  printf 'PASS: hosted browser BCC read (source `%s`). Save not selected.\n' "$SOURCE_SHA" >> "$GITHUB_STEP_SUMMARY" ;;
esac

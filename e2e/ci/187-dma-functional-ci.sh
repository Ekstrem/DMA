#!/usr/bin/env bash
# Functional test on the dedicated GitHub Actions lab runner. No Pages access.
set -euo pipefail

stop() { printf 'NOT_TESTED: %s\n' "$1" >&2; exit 1; }
[ "${GITHUB_ACTIONS:-}" = true ] && [ -n "${GITHUB_RUN_ID:-}" ] || stop 'GitHub Actions job required'
[ "${RUNNER_ENVIRONMENT:-}" = self-hosted ] && [ "${RUNNER_OS:-}" = Linux ] || stop 'isolated Linux runner required'
[ "${GITHUB_REF:-}" = refs/heads/ci/fe029-functional ] || stop 'unexpected delivery branch'
[ "$#" = 0 ] || stop 'no runner arguments expected'
[ "${GITHUB_REPOSITORY,,}" = ekstrem/dma ] || stop 'expected the DMA repository'
cd -- "${GITHUB_WORKSPACE:?}"
root=$(pwd -P)
export VITE_BUILD_SHA=${GITHUB_SHA:?}
[ "$(git rev-parse HEAD)" = "$VITE_BUILD_SHA" ] || stop 'checkout differs from the CI commit'
[ -z "$(git status --porcelain --untracked-files=normal)" ] || stop 'dirty source checkout'
[ -n "${DTF_FUNCTIONAL_API_IP:-}" ] || stop 'lab API address not provisioned on the dedicated environment'
fe_sha=1d263d8b2756b7ae66b984e3528eaee9f5f69d91
te_sha=509d486f977f1a8a24c378024f52e56aa3dee4c6

# This job cannot change from read-only or gain a login credential by inherited settings.
unset DMA_FUNCTIONAL_DRAFTS E2E_FUNCTIONAL_DRAFT_ID E2E_FUNCTIONAL_DRAFT_NAME E2E_FUNCTIONAL_REFS_FILE
unset E2E_FUNCTIONAL_RUN_ID E2E_DEV_IDP_USER E2E_DEV_IDP_PASSWORD
unset VITE_DMA_LIVE_API_ORIGIN VITE_OIDC_ISSUER VITE_OIDC_CLIENT_ID VITE_OIDC_SCOPE VITE_OIDC_WRITE_SCOPE
unset VITE_DMA_ENVIRONMENT VITE_DMA_TEST_PORTAL_ORIGIN
export E2E_FUNCTIONAL_WRITE=0 E2E_FUNCTIONAL_COMPLETE=0
export DMA_FUNCTIONAL_ORIGIN=http://127.0.0.1:4173
export CI=true E2E_FUNCTIONAL=1 E2E_FUNCTIONAL_HTTP_LOOPBACK=1
export E2E_FUNCTIONAL_URL="$DMA_FUNCTIONAL_ORIGIN/DMA/" E2E_FUNCTIONAL_APPROVED_URL="$DMA_FUNCTIONAL_ORIGIN/DMA/"
export E2E_FUNCTIONAL_BUILD_SHA="$VITE_BUILD_SHA"
export E2E_FUNCTIONAL_BCC_ID=a14b7dca-ac23-551c-8287-bb43ca71ef28

command -v python3 >/dev/null && command -v node >/dev/null && command -v npm >/dev/null || stop 'runner needs Python and Node/npm'
CHROME=${E2E_FUNCTIONAL_CHROMIUM_PATH:-/usr/bin/chromium}
case "$CHROME" in /*) ;; *) stop 'Chromium executable path must be absolute' ;; esac
[ -x "$CHROME" ] || stop 'runner Chromium executable missing'
export E2E_FUNCTIONAL_CHROMIUM_PATH="$CHROME"
python3 -B e2e/ci/186-test-dma-functional-proxy.py
npm ci --include=dev --ignore-scripts --no-audit --no-fund
npm run build:functional
(cd e2e && npm ci --include=dev --ignore-scripts --no-audit --no-fund)
[ -f dist-functional/index.html ] && [ ! -L dist-functional ] || stop 'test-only entry missing'

python3 -B e2e/ci/186-dma-functional-proxy.py --dist-dir "$root/dist-functional" &
proxy=$!
trap 'kill "$proxy" 2>/dev/null || true; wait "$proxy" 2>/dev/null || true' EXIT
export E2E_FUNCTIONAL_BCC_NAME
E2E_FUNCTIONAL_BCC_NAME=$(python3 -B - <<'PY'
import http.client,json,os,time
host='127.0.0.1'; port=4173; ref=os.environ['E2E_FUNCTIONAL_BCC_ID']
for _ in range(30):
    c=http.client.HTTPConnection(host,port,timeout=2)
    try:
        c.request('GET','/DMA/')
        res=c.getresponse(); res.read(65536)
        if res.status==200: break
    except OSError:
        time.sleep(0.25)
    finally: c.close()
else: raise SystemExit('NOT_TESTED: clean local proxy did not serve /DMA/')
c=http.client.HTTPConnection(host,port,timeout=8)
try:
    c.request('GET','/api/v1/bounded-contexts/'+ref)
    res=c.getresponse()
    if res.status!=200: raise SystemExit('NOT_TESTED: exact test BCC GET HTTP '+str(res.status))
    d=json.loads(res.read(1048576))
    n=d.get('name')
    if d.get('id')!=ref or d.get('designId')!=ref or d.get('status')!='Published' or d.get('sourceFields',{}).get('project')!='DTF' or not isinstance(n,str) or not n.strip() or len(n)>140 or not n.isprintable():
        raise SystemExit('NOT_TESTED: exact published DTF BCC identity not confirmed')
    print(n)
finally: c.close()
PY
)
kill -0 "$proxy" || stop 'local proxy is not the job process'
printf 'CI run %s, build %s, FE input %s, TE input %s; GET-only real test API, OIDC/TLS not tested\n' "$GITHUB_RUN_ID" "$VITE_BUILD_SHA" "$fe_sha" "$te_sha"
# Select the mandatory read smoke; missing five-ref/Save evidence stays explicitly NOT_TESTED.
(cd e2e && npm exec --offline -- playwright test --config fe029-functional.config.mjs --grep 'test-only entry reads exact BCC from REAL dev API')
printf 'Functional BCC GET smoke passed; 5-ref browser matrix, Save, and OIDC/TLS NOT_TESTED.\n'

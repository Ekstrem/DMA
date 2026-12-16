#!/usr/bin/env bash
# Hosted Actions browser; only the SSH preflight can connect to the test network.
set -euo pipefail

stop() { printf 'NOT_TESTED: %s\n' "$1" >&2; exit 1; }
[ "${GITHUB_ACTIONS:-}" = true ] && [ -n "${GITHUB_RUN_ID:-}" ] || stop 'GitHub Actions job required'
[ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] && [ "${RUNNER_OS:-}" = Linux ] || stop 'GitHub-hosted Linux runner required'
[ "${GITHUB_REF:-}" = refs/heads/ci/fe029-functional ] || stop 'unexpected delivery branch'
[ "$#" = 0 ] || stop 'no runner arguments expected'
[ "${GITHUB_REPOSITORY,,}" = ekstrem/dma ] || stop 'expected the DMA repository'
cd -- "${GITHUB_WORKSPACE:?}"
root=$(pwd -P)
export VITE_BUILD_SHA=${GITHUB_SHA:?}
[ "$(git rev-parse HEAD)" = "$VITE_BUILD_SHA" ] || stop 'checkout differs from the CI commit'
[ -z "$(git status --porcelain --untracked-files=normal)" ] || stop 'dirty source checkout'
[ -S "${DTF_SSH_STATE:?missing SSH preflight}/control" ] || stop 'missing established test SSH forward'
fe_sha=1d263d8b2756b7ae66b984e3528eaee9f5f69d91
te_sha=509d486f977f1a8a24c378024f52e56aa3dee4c6

# Never inherit write or login credentials. Save is opt-in by exact disposable fixture.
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
proxy_args=()
if [ -n "${DTF_FUNCTIONAL_DRAFT_ID:-}" ]; then
  export E2E_FUNCTIONAL_DRAFT_ID="$DTF_FUNCTIONAL_DRAFT_ID"
  export E2E_FUNCTIONAL_DRAFT_NAME E2E_FUNCTIONAL_RUN_ID="$GITHUB_RUN_ID"
  E2E_FUNCTIONAL_DRAFT_NAME=$(python3 -B - <<'PY'
import http.client,json,os,re
ref=os.environ['E2E_FUNCTIONAL_DRAFT_ID']; rev=os.environ.get('DTF_FUNCTIONAL_DRAFT_REVISION',''); digest=os.environ.get('DTF_FUNCTIONAL_DRAFT_HASH','')
if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',ref) or not re.fullmatch(r'0|[1-9][0-9]{0,9}',rev) or not re.fullmatch(r'[0-9a-f]{64}',digest):
    raise SystemExit('NOT_TESTED: Save requires an exact disposable UUID, initial revision and source hash')
c=http.client.HTTPConnection('127.0.0.1',43080,timeout=8)
try:
    c.request('GET','/api/v1/bounded-contexts/'+ref)
    r=c.getresponse(); d=json.loads(r.read(1048576))
    name=d.get('name')
    if r.status!=200 or d.get('id')!=ref or d.get('designId')!=ref or d.get('status')!='Draft' or d.get('revision')!=int(rev) or d.get('sourceFieldsHash')!=digest or not isinstance(name,str) or not name.startswith('TE-012 ') or not name.isprintable() or len(name)>140:
        raise SystemExit('NOT_TESTED: disposable TE-012 Draft is missing, changed, or already used; no Save sent')
    print(name)
finally: c.close()
PY
  )
  export DMA_FUNCTIONAL_DRAFTS="{\"bcc\":\"$E2E_FUNCTIONAL_DRAFT_ID\"}"
  export DMA_PROXY_BCC_DRAFT_ID="$E2E_FUNCTIONAL_DRAFT_ID" DMA_PROXY_BCC_EXPECTED_REVISION="$DTF_FUNCTIONAL_DRAFT_REVISION" DMA_PROXY_BCC_EXPECTED_SOURCE_FIELDS_HASH="$DTF_FUNCTIONAL_DRAFT_HASH"
  export E2E_FUNCTIONAL_WRITE=1
  proxy_args+=(--allow-bcc-save)
fi

command -v python3 >/dev/null && command -v node >/dev/null && command -v npm >/dev/null || stop 'runner needs Python and Node/npm'
unset E2E_FUNCTIONAL_CHROMIUM_PATH
npm ci --include=dev --ignore-scripts --no-audit --no-fund
npm run build:functional
(cd e2e && npm ci --include=dev --ignore-scripts --no-audit --no-fund && npm exec --offline -- playwright install --with-deps chromium)
[ -f dist-functional/index.html ] && [ ! -L dist-functional ] || stop 'test-only entry missing'

python3 -B e2e/ci/186-dma-functional-proxy.py --dist-dir "$root/dist-functional" "${proxy_args[@]}" &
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
printf 'CI run %s, build %s, FE input %s, TE input %s; real dtf-test API, штатный OIDC/TLS not tested\n' "$GITHUB_RUN_ID" "$VITE_BUILD_SHA" "$fe_sha" "$te_sha"
if [ "$E2E_FUNCTIONAL_WRITE" = 1 ]; then
  (cd e2e && npm exec --offline -- playwright test --config fe029-functional.config.mjs --grep 'test-only entry reads exact BCC|one authorized disposable BCC Save')
  echo 'Browser BCC GET, one Save, exact reread and reload PASS.' >> "${GITHUB_STEP_SUMMARY:?}"
else
  (cd e2e && npm exec --offline -- playwright test --config fe029-functional.config.mjs --grep 'test-only entry reads exact BCC')
  echo 'Browser BCC GET PASS. Save NOT TESTED: no exact disposable BCC fixture configured.' >> "${GITHUB_STEP_SUMMARY:?}"
fi

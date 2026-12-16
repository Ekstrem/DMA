#!/usr/bin/env bash
# Open only the selected dev API forward. No shell, host-key learning, or agent forwarding.
set -euo pipefail
fail() { echo "::error title=dtf-test SSH preflight::$1" >&2; exit 1; }
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || fail 'GitHub-hosted Actions required'
for setting in DTF_TEST_SSH_HOST DTF_TEST_SSH_USER DTF_TEST_SSH_KEY DTF_TEST_SSH_KNOWN_HOSTS DTF_TEST_SSH_API_IP; do
  [ -n "${!setting:-}" ] || fail "Missing dtf-test-ci setting: $setting"
done
port=${DTF_TEST_SSH_PORT:-22}
[[ "$DTF_TEST_SSH_HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$ && "$DTF_TEST_SSH_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || fail 'Invalid SSH host or user'
[[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )) || fail 'Invalid SSH port'
python3 -B - <<'PY' || fail 'Forward target must be an IPv4 address on the private test network'
import ipaddress,os
ip=ipaddress.IPv4Address(os.environ['DTF_TEST_SSH_API_IP'])
if not any(ip in ipaddress.IPv4Network(c) for c in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16')):
    raise SystemExit(1)
PY
umask 077
state=$(mktemp -d "${RUNNER_TEMP:?}/dtf-test-ssh.XXXXXX")
printf 'DTF_SSH_STATE=%s\n' "$state" >> "${GITHUB_ENV:?}"
printf '%s\n' "$DTF_TEST_SSH_KEY" | tr -d '\r' > "$state/key"
printf '%s\n' "$DTF_TEST_SSH_KNOWN_HOSTS" | tr -d '\r' > "$state/known_hosts"
if ! ssh -F /dev/null -Nf -M -S "$state/control" -l "$DTF_TEST_SSH_USER" -p "$port" \
    -i "$state/key" -o IdentitiesOnly=yes -o IdentityAgent=none -o ForwardAgent=no \
    -o BatchMode=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$state/known_hosts" \
    -o GlobalKnownHostsFile=/dev/null -o ExitOnForwardFailure=yes -o ConnectTimeout=8 \
    -o ServerAliveInterval=10 -o ServerAliveCountMax=2 \
    -L "127.0.0.1:43080:${DTF_TEST_SSH_API_IP}:30080" -- "$DTF_TEST_SSH_HOST" \
    >"$state/ssh.log" 2>&1; then
  if grep -Fq 'Host key verification failed' "$state/ssh.log"; then fail 'Pinned SSH host key verification failed'; fi
  if grep -Fq 'Permission denied' "$state/ssh.log"; then fail 'SSH test identity not accepted'; fi
  fail 'SSH link not established from GitHub Actions (route, port or host configuration)'
fi
rm -- "$state/key"
python3 -B - <<'PY' || fail 'SSH link opened, but exact Published BCC GET through the forward failed'
import http.client,json
ref='a14b7dca-ac23-551c-8287-bb43ca71ef28'
c=http.client.HTTPConnection('127.0.0.1',43080,timeout=8)
try:
    c.request('GET','/api/v1/bounded-contexts/'+ref,headers={'Accept':'application/json'})
    r=c.getresponse()
    if r.status!=200: raise SystemExit(1)
    d=json.loads(r.read(1048576))
    if d.get('id')!=ref or d.get('designId')!=ref or d.get('status')!='Published' or d.get('sourceFields',{}).get('project')!='DTF': raise SystemExit(1)
finally: c.close()
PY
echo 'dtf-test SSH preflight: exact Published BCC GET 200'

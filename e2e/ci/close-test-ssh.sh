#!/usr/bin/env bash
set -euo pipefail
if [[ -n "${DTF_SSH_STATE:-}" && "$DTF_SSH_STATE" == "${RUNNER_TEMP:?}"/dtf-test-ssh.* && -d "$DTF_SSH_STATE" && ! -L "$DTF_SSH_STATE" ]]; then
  ssh -F /dev/null -S "$DTF_SSH_STATE/control" -O exit -- dtf-test >/dev/null 2>&1 || true
  rm -f -- "$DTF_SSH_STATE/key" "$DTF_SSH_STATE/known_hosts" "$DTF_SSH_STATE/ssh.log"
  rmdir -- "$DTF_SSH_STATE" || true
fi

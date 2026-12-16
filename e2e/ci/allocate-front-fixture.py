#!/usr/bin/env python3
"""Allocate one disposable BCC through the pinned lab relay; secrets never enter the frontend."""

import http.client
import json
import os
import re
import uuid


def need(ok, message):
    if not ok:
        raise SystemExit(message)


def main():
    need(os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted',
         'GitHub-hosted Actions required')
    run = os.environ.get('GITHUB_RUN_ID', '')
    token = os.environ.get('DTF_CI_FIXTURE_TOKEN', '')
    need(re.fullmatch(r'[1-9][0-9]{0,19}', run) and re.fullmatch(r'[a-f0-9]{64}', token),
         'Missing fixture authority or GitHub run ID')
    c = http.client.HTTPConnection('127.0.0.1', 43080, timeout=16)
    try:
        c.request('POST', '/__dtf_ci/fixture', body=json.dumps({'runId': run}), headers={
            'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token,
        })
        r = c.getresponse()
        need(r.status == 201, f'Fixture service HTTP {r.status} for run {run}; not retried')
        raw = r.read(4097)
        need(len(raw) <= 4096, 'Oversized fixture response; not retried')
        d = json.loads(raw)
    except (OSError, http.client.HTTPException, ValueError):
        raise SystemExit(f'Fixture outcome uncertain for run {run}; no automatic retry') from None
    finally:
        c.close()
    need(isinstance(d, dict) and set(d) == {'id', 'name', 'revision', 'sourceFieldsHash'}, 'Unexpected fixture DTO')
    ref, name, revision, digest = (d[k] for k in ('id', 'name', 'revision', 'sourceFieldsHash'))
    need(isinstance(ref, str) and str(uuid.UUID(ref)) == ref and isinstance(name, str) and
         len(name) <= 140 and name.startswith('TE-012 ') and name.isprintable() and
         type(revision) is int and revision == 1 and isinstance(digest, str) and re.fullmatch(r'[a-f0-9]{64}', digest),
         'Invalid disposable Draft metadata; no Save allowed')
    with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as out:
        out.write(f'fixture_id={ref}\nfixture_name={name}\nfixture_revision={revision}\nfixture_hash={digest}\n')
    print('Disposable BCC Draft allocated at revision 1 for this GitHub run')


if __name__ == '__main__':
    main()

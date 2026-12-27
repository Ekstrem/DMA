#!/usr/bin/env python3
"""Resolve public live DMA configuration from trusted Pages service discovery only."""

import ipaddress
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request


PUBLIC_FIELDS = {'apiOrigin', 'issuer', 'clientId', 'scope', 'writeScope'}
LIMIT = 64 * 1024


class DiscoveryError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def require(value, message):
    if not value:
        raise DiscoveryError(message)


def https_url(value, *, origin=False, allow_query=False):
    require(isinstance(value, str) and 1 <= len(value) <= 512 and
            not any(ch.isspace() or ord(ch) < 32 for ch in value), 'Expected a well-formed public HTTPS URL')
    try:
        url = urllib.parse.urlsplit(value)
        port = url.port
    except ValueError:
        raise DiscoveryError('Malformed HTTPS URL') from None
    host = url.hostname or ''
    require(url.scheme == 'https' and url.username is None and url.password is None and not url.fragment
            and (allow_query or not url.query) and bool(host) and host != 'localhost'
            and not host.endswith(('.local', '.internal', '.lan', '.test', '.invalid'))
            and (not origin or not url.path) and port != 0,
            'Expected a public HTTPS deployment route, not a local address or credentials')
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        require(bool(re.fullmatch(r'[a-z0-9][a-z0-9.-]*\.[a-z0-9]{2,63}', host)), 'Expected a public DNS name')
    else:
        require(address.is_global, 'Discovery cannot use a private IP')
    require(urllib.parse.unquote(url.path).find('\\') < 0 and
            all(part not in ('.', '..') for part in urllib.parse.unquote(url.path).split('/')),
            'Unexpected path in discovery URL')
    return value


def fetch_json(url, purpose):
    opener = urllib.request.build_opener(NoRedirect())
    request = urllib.request.Request(url, headers={'Accept': 'application/json'})
    try:
        with opener.open(request, timeout=8) as response:
            raw = response.read(LIMIT + 1)
    except urllib.error.HTTPError as error:
        raise DiscoveryError(f'{purpose} HTTP {error.code} (not redirected)') from None
    except (OSError, ValueError):
        raise DiscoveryError(f'{purpose} could not be reached over HTTPS') from None
    require(len(raw) <= LIMIT, f'{purpose} response exceeds size limit')
    try:
        result = json.loads(raw)
    except (ValueError, RecursionError):
        raise DiscoveryError(f'{purpose} is not valid JSON') from None
    require(isinstance(result, dict), f'{purpose} must return a JSON object')
    return result


def discover(environ, reader=fetch_json):
    descriptor = environ.get('DMA_PAGES_DISCOVERY_URL', '')
    require(descriptor, 'Set DMA_PAGES_DISCOVERY_URL to the public ExInfra discovery document')
    profile = reader(https_url(descriptor), 'ExInfra DMA service discovery')
    require(not set(profile) - PUBLIC_FIELDS, 'Unexpected fields in public discovery profile')
    require(profile.get('apiOrigin'), 'ExInfra discovery did not declare apiOrigin')
    endpoint = https_url(profile['apiOrigin'], origin=True)
    require(endpoint != 'https://ekstrem.github.io', 'Use the actual live API origin, not Pages itself')
    # The current DMA source implements this browser transport. The address alone
    # does not authorize requests; do not make a registry key a client setting.
    missing = [key for key in ('issuer', 'clientId') if not profile.get(key)]
    require(not missing, 'ExInfra discovery resolved apiOrigin; no browser access profile for this DMA build (missing '
            + ', '.join(missing) + '). No Pages publication.')
    issuer = https_url(profile['issuer'])
    client = profile['clientId']
    require(isinstance(client, str) and bool(re.fullmatch(r'[A-Za-z0-9._:/-]{1,256}', client)), 'Expected a public SPA client ID')
    result = {'api_origin': endpoint, 'issuer': issuer, 'client_id': client}
    for key, name in (('scope', 'scope'), ('writeScope', 'write_scope')):
        scope = profile.get(key, '')
        require(isinstance(scope, str) and bool(re.fullmatch(r'[ A-Za-z0-9_.:/-]{0,512}', scope)), 'Unexpected scope syntax')
        result[name] = scope
    metadata = reader(issuer.rstrip('/') + '/.well-known/openid-configuration', 'OIDC route discovery')
    expected = urllib.parse.urlsplit(issuer)
    observed = urllib.parse.urlsplit(https_url(metadata.get('issuer')))
    def issuer_identity(url):
        return url.hostname, url.port or 443, url.path or '/'
    require(issuer_identity(observed) == issuer_identity(expected), 'Discovered OIDC issuer does not match the live DMA profile')
    for name in ('authorization_endpoint', 'token_endpoint', 'jwks_uri'):
        https_url(metadata.get(name), allow_query=True)
    if 'code_challenge_methods_supported' in metadata:
        methods = metadata['code_challenge_methods_supported']
        require(isinstance(methods, list) and 'S256' in methods, 'Discovered OIDC route does not support S256')
    return result


def main():
    try:
        settings = discover(os.environ)
    except DiscoveryError as error:
        print(f'::error title=DMA Pages service discovery::{error}', file=sys.stderr)
        return 1
    with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as out:
        for name, value in settings.items():
            out.write(f'{name}={value}\n')
    print('Public live API/SPA profile and OIDC discovery resolved; no business requests made')
    return 0


if __name__ == '__main__':
    sys.exit(main())

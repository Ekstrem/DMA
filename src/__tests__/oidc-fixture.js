// Test IdP for node/Vitest and intercepted browser routes. No network or saved keys.
import { Buffer } from "node:buffer";
import { generateKeyPairSync, sign } from "node:crypto";

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function createTestIdp({ issuer = "https://idp.test", clientId = "dma" } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = "test-rsa";
  const discovery = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
    id_token_signing_alg_values_supported: ["RS256"],
    subject_types_supported: ["public"],
    token_endpoint_auth_methods_supported: ["none"],
  };
  const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" }] };

  function tokens({ nonce, scope, claims, ...fields }) {
    const now = Math.floor(Date.now() / 1000);
    const header = encode({ alg: "RS256", kid });
    const payload = encode({
      iss: issuer, aud: clientId, sub: "user-1", name: "Test User", nonce,
      iat: now, exp: now + 600, ...claims,
    });
    const content = `${header}.${payload}`;
    const signature = sign("sha256", Buffer.from(content), privateKey).toString("base64url");
    return {
      id_token: `${content}.${signature}`,
      access_token: "test-access-token", token_type: "Bearer", expires_in: 600, scope,
      ...fields,
    };
  }
  return { discovery, jwks, tokens };
}

// A passkey in software, for tests only: what a phone does, without the phone.
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (b) => createHash('sha256').update(b).digest();

export function softPasskey({ rpId = 'localhost', origin = `https://${rpId}` } = {}) {
  const keys = new Map();
  const touches = [];
  return {
    touches,
    async startRegistration({ optionsJSON: o }) {
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const id = b64(randomBytes(32));
      keys.set(id, privateKey);
      touches.push('create');
      const clientDataJSON = b64(JSON.stringify({ type: 'webauthn.create', challenge: o.challenge, origin, crossOrigin: false }));
      return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON, attestationObject: '', transports: ['internal'], publicKey: b64(publicKey.export({ type: 'spki', format: 'der' })), publicKeyAlgorithm: -7 } };
    },
    async startAuthentication({ optionsJSON: o }) {
      const id = o.allowCredentials[0].id;
      // rpId hash, then flags (present + verified), then a counter.
      const auth = Buffer.concat([sha(rpId), Buffer.from([0x05]), Buffer.alloc(4)]);
      const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: o.challenge, origin, crossOrigin: false }));
      const signature = createSign('sha256').update(Buffer.concat([auth, sha(client)])).sign(keys.get(id));
      touches.push('sign');
      return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response: { authenticatorData: b64(auth), clientDataJSON: b64(client), signature: b64(signature) } };
    },
  };
}

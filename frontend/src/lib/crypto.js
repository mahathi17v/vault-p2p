// One ECDH keypair is generated per PEER CONNECTION (not once globally),
// so a compromise of one receiver's session key never exposes any other
// receiver's data. This mirrors how the sender treats every receiver as
// an independent, mutually-untrusted party in the broadcast.

export async function generateKeyPair() {
  return crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey"]
  );
}

export async function exportPublicKey(keyPair) {
  const raw = await crypto.subtle.exportKey("raw", keyPair.publicKey);
  return bufToBase64(raw);
}

export async function importPeerPublicKey(base64Key) {
  const raw = base64ToBuf(base64Key);
  return crypto.subtle.importKey(
    "raw",
    raw,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    []
  );
}

export async function deriveSessionKey(privateKey, peerPublicKey) {
  return crypto.subtle.deriveKey(
    { name: "ECDH", public: peerPublicKey },
    privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptChunk(sessionKey, chunkBuf) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    sessionKey,
    chunkBuf
  );
  // prepend the 12-byte IV so the receiver can decrypt without a
  // separate side-channel message per chunk
  const out = new Uint8Array(iv.byteLength + cipherBuf.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipherBuf), iv.byteLength);
  return out.buffer;
}

export async function decryptChunk(sessionKey, payloadBuf) {
  const bytes = new Uint8Array(payloadBuf);
  const iv = bytes.slice(0, 12);
  const cipher = bytes.slice(12);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv }, sessionKey, cipher);
}

function bufToBase64(buf) {
  let binary = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBuf(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

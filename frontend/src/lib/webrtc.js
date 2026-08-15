import { encryptChunk, decryptChunk } from "./crypto";

export const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

const CHUNK_SIZE = 16 * 1024; // 16KB - safe under typical SCTP message limits
const BUFFERED_AMOUNT_LOW_THRESHOLD = 1 * 1024 * 1024; // 1MB

// iceCandidatePoolSize tells the browser to start gathering ICE
// candidates as soon as the RTCPeerConnection is constructed, instead
// of waiting for setLocalDescription(offer). The sender creates one
// RTCPeerConnection per receiver and does a key exchange round trip
// before sending the offer - pre-gathering overlaps candidate
// collection with that round trip so candidates are often already
// available by the time the offer goes out, shortening the handshake.
const ICE_CANDIDATE_POOL_SIZE = 4;

export function createPeerConnection() {
  return new RTCPeerConnection({
    iceServers: ICE_SERVERS,
    iceCandidatePoolSize: ICE_CANDIDATE_POOL_SIZE,
  });
}

/**
 * Streams a File over an already-open, encrypted RTCDataChannel to a
 * SINGLE receiver. Because the sender does this once per receiver in
 * the broadcast, each transfer runs independently: a slow or dropped
 * receiver never blocks or slows down the others.
 *
 * Flow control: we don't blast every chunk synchronously. We watch
 * `channel.bufferedAmount` and pause once it crosses a threshold,
 * resuming on the 'bufferedamountlow' event, so a slow receiver's
 * local buffer doesn't grow unbounded.
 */
export async function sendFileOverChannel({ file, channel, sessionKey, onProgress }) {
  channel.bufferedAmountLowThreshold = BUFFERED_AMOUNT_LOW_THRESHOLD;

  const total = file.size;
  let offset = 0;

  channel.send(JSON.stringify({ type: "meta", name: file.name, size: total, mime: file.type }));

  async function pump() {
    while (offset < total) {
      if (channel.bufferedAmount > BUFFERED_AMOUNT_LOW_THRESHOLD) {
        await new Promise((resolve) => {
          channel.onbufferedamountlow = () => resolve();
        });
      }
      const slice = file.slice(offset, offset + CHUNK_SIZE);
      const buf = await slice.arrayBuffer();
      const encrypted = await encryptChunk(sessionKey, buf);
      channel.send(encrypted);
      offset += buf.byteLength;
      onProgress?.(offset, total);
    }
    channel.send(JSON.stringify({ type: "done" }));
  }

  await pump();
}

/**
 * Receives an encrypted chunk stream on a data channel, decrypts each
 * chunk, and assembles a Blob. Calls onProgress(bytesReceived, total)
 * and onComplete(blob, meta) when the sender signals completion.
 */
export function createChunkReceiver({ channel, sessionKey, onProgress, onComplete }) {
  let meta = null;
  let received = 0;
  const parts = [];

  channel.onmessage = async (event) => {
    if (typeof event.data === "string") {
      const msg = JSON.parse(event.data);
      if (msg.type === "meta") {
        meta = msg;
      } else if (msg.type === "done") {
        const blob = new Blob(parts, { type: meta?.mime || "application/octet-stream" });
        onComplete?.(blob, meta);
      }
      return;
    }
    const plainBuf = await decryptChunk(sessionKey, event.data);
    parts.push(plainBuf);
    received += plainBuf.byteLength;
    onProgress?.(received, meta?.size ?? received);
  };
}

export function triggerBrowserDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "download";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

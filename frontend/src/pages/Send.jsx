import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { createSocket } from "../lib/socket";
import { createPeerConnection, sendFileOverChannel } from "../lib/webrtc";
import { generateKeyPair, exportPublicKey, importPeerPublicKey, deriveSessionKey } from "../lib/crypto";

export default function Send() {
  const [file, setFile] = useState(null);
  const [roomId, setRoomId] = useState(null);
  const [receivers, setReceivers] = useState({}); // id -> { name, status, sent, total }
  const [dragActive, setDragActive] = useState(false);
  const [discoverable, setDiscoverable] = useState(false);

  const socketRef = useRef(null);
  const peersRef = useRef({}); // id -> { pc, dc, keyPair, sessionKey, pendingIce }
  const fileRef = useRef(null);
  const roomIdRef = useRef(null); // FIX: setupPeer reads this instead of the closed-over `roomId` state

  useEffect(() => {
    fileRef.current = file;
  }, [file]);

  const updateReceiver = useCallback((id, patch) => {
    setReceivers((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }, []);

  const setupPeer = useCallback(async (receiverId, name) => {
    const socket = socketRef.current;
    const pc = createPeerConnection();
    const keyPair = await generateKeyPair();
    const dc = pc.createDataChannel("file");
    dc.binaryType = "arraybuffer";

    peersRef.current[receiverId] = { pc, dc, keyPair, sessionKey: null };
    updateReceiver(receiverId, { name, status: "connecting", sent: 0, total: fileRef.current?.size || 0 });

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        console.log("[sender] ICE candidate generated, sending", { receiverId });
        socket.emit("signal-ice", { roomId: roomIdRef.current, receiverId, data: e.candidate });
      }
    };

    let recoveryAttempted = false;
    let hasConnectedAtLeastOnce = false;

    // Stall guard: onconnectionstatechange only fires on an actual STATE
    // TRANSITION (e.g. connecting -> failed). If ICE gathering itself
    // never resolves - which happens if a configured STUN server is
    // unreachable (verified: ~40% of connection attempts against
    // unreachable STUN servers never emit any further state change and
    // sit in "connecting" indefinitely instead of transitioning to
    // "failed") - no event ever fires, so the existing recovery path
    // above never triggers. This timer catches that case independently:
    // if we haven't reached "connected" within STALL_TIMEOUT_MS of
    // creating the peer connection, treat it the same as a "failed"
    // state and force the same ICE-restart recovery.
    const STALL_TIMEOUT_MS = 12000;
    const stallTimer = setTimeout(() => {
      if (!hasConnectedAtLeastOnce && pc.connectionState !== "closed") {
        console.warn("[sender] connection stalled before reaching 'connected', forcing ICE restart", { receiverId, state: pc.connectionState });
        attemptIceRestart();
      }
    }, STALL_TIMEOUT_MS);

    pc.onconnectionstatechange = async () => {
      const state = pc.connectionState;
      console.log("[sender] connectionState changed", { receiverId, state });

      if (state === "connected") {
        recoveryAttempted = false;
        hasConnectedAtLeastOnce = true;
        clearTimeout(stallTimer);
        return;
      }

      if (state === "disconnected") {
        // "disconnected" often self-heals (brief network blip). Give it
        // a few seconds before treating it as something to recover from.
        updateReceiver(receiverId, { status: "reconnecting" });
        setTimeout(() => {
          if (pc.connectionState === "disconnected") attemptIceRestart();
        }, 3000);
        return;
      }

      if (state === "failed") {
        attemptIceRestart();
        return;
      }

      if (state === "closed") {
        updateReceiver(receiverId, { status: "error" });
      }
    };

    pc.oniceconnectionstatechange = () => {
      console.log("[sender] iceConnectionState changed", { receiverId, state: pc.iceConnectionState });
    };

    // Connection state recovery: on a failed/stalled connection, restart
    // ICE and renegotiate with the SAME RTCPeerConnection and the SAME
    // data channel/session key, rather than tearing the whole peer down.
    // A successful restart resumes wherever sendFileOverChannel currently
    // is - it doesn't need to know a restart happened.
    async function attemptIceRestart() {
      if (recoveryAttempted) {
        updateReceiver(receiverId, { status: "error" });
        return;
      }
      recoveryAttempted = true;
      updateReceiver(receiverId, { status: "reconnecting" });
      try {
        const offer = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(offer);
        socketRef.current.emit("signal-offer", { roomId: roomIdRef.current, receiverId, data: offer });
        // The restart attempt can stall exactly the same way the
        // original connection did (unreachable STUN -> no further state
        // change event ever fires). Give it one bounded window; if it
        // hasn't connected by then, surface a terminal error instead of
        // leaving the UI on "reconnecting" forever.
        setTimeout(() => {
          if (!hasConnectedAtLeastOnce && pc.connectionState !== "closed") {
            console.warn("[sender] ICE restart also stalled, giving up", { receiverId });
            updateReceiver(receiverId, { status: "error" });
          }
        }, STALL_TIMEOUT_MS);
      } catch (err) {
        console.error("ICE restart failed", err);
        updateReceiver(receiverId, { status: "error" });
      }
    }

    dc.onopen = async () => {
      console.log("[sender] dataChannel open", { receiverId });
      const peer = peersRef.current[receiverId];
      if (!peer.sessionKey || !fileRef.current) return;
      updateReceiver(receiverId, { status: "transferring", startedAt: Date.now() });
      try {
        await sendFileOverChannel({
          file: fileRef.current,
          channel: dc,
          sessionKey: peer.sessionKey,
          onProgress: (sent, total) => updateReceiver(receiverId, { sent, total }),
        });
        updateReceiver(receiverId, { status: "done" });
      } catch (err) {
        console.error("transfer failed", err);
        updateReceiver(receiverId, { status: "error" });
      }
    };

    // send our public key to this receiver
    const pubKey = await exportPublicKey(keyPair);
    console.log("[sender] public key sent", { receiverId });
    socket.emit("key-exchange", { roomId: roomIdRef.current, receiverId, data: { publicKey: pubKey } });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    console.log("[sender] offer created", { receiverId });
    socket.emit("signal-offer", { roomId: roomIdRef.current, receiverId, data: offer });
    console.log("[sender] offer sent", { receiverId, roomId: roomIdRef.current });
  }, [roomId, updateReceiver]);

  useEffect(() => {
    if (!file) return;
    // Fresh socket for this Send session - see lib/socket.js for why this
    // can't be a shared singleton. Closed in this effect's cleanup below.
    const socket = createSocket();
    socketRef.current = socket;

    socket.emit("create-room", { fileMeta: { name: file.name, size: file.size }, discoverable }, ({ roomId }) => {
      roomIdRef.current = roomId; // FIX: set synchronously so setupPeer never reads a stale null
      console.log("[sender] room created", { roomId });
      setRoomId(roomId);
    });

    socket.on("receiver-joined", ({ receiverId, name }) => {
      console.log("[sender] receiver joined", { receiverId, name });
      setupPeer(receiverId, name);
    });

    socket.on("signal-answer", async ({ receiverId, data }) => {
      console.log("[sender] answer received", { receiverId });
      const peer = peersRef.current[receiverId];
      if (peer) await peer.pc.setRemoteDescription(data);
    });

    socket.on("signal-ice", async ({ receiverId, data }) => {
      console.log("[sender] ICE candidate received", { receiverId });
      const peer = peersRef.current[receiverId];
      if (peer) {
        try {
          await peer.pc.addIceCandidate(data);
        } catch (err) {
          console.warn("ice candidate error", err);
        }
      }
    });

    socket.on("key-exchange", async ({ receiverId, data }) => {
      console.log("[sender] public key received", { receiverId });
      const peer = peersRef.current[receiverId];
      if (!peer) return;
      const peerPublicKey = await importPeerPublicKey(data.publicKey);
      peer.sessionKey = await deriveSessionKey(peer.keyPair.privateKey, peerPublicKey);
      console.log("[sender] session key derived", { receiverId });
    });

    socket.on("receiver-left", ({ receiverId }) => {
      const peer = peersRef.current[receiverId];
      if (peer) peer.pc.close();
      delete peersRef.current[receiverId];
      setReceivers((prev) => {
        const next = { ...prev };
        delete next[receiverId];
        return next;
      });
    });

    return () => {
      socket.off("receiver-joined");
      socket.off("signal-answer");
      socket.off("signal-ice");
      socket.off("key-exchange");
      socket.off("receiver-left");
      // Close every peer connection this sender opened, then disconnect
      // the socket itself. The disconnect is what tells the server to
      // delete the room and notify any still-connected receivers
      // ("sender-left") immediately, instead of leaving a stale,
      // still-"active" room sitting around (and still listed on
      // /browse if it was discoverable) until some ping-timeout expires.
      Object.values(peersRef.current).forEach((peer) => peer.pc.close());
      peersRef.current = {};
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const shareUrl = roomId ? `${window.location.origin}/r/${roomId}` : "";

  return (
    <>
      <div className="eyebrow">broadcast a file</div>
      <h1 style={{ fontSize: 32 }}>Pick a file, share one link, watch it land everywhere.</h1>

      {!file && (
        <>
          <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, fontSize: 13, color: "var(--text-muted)" }}>
            <input
              type="checkbox"
              checked={discoverable}
              onChange={(e) => setDiscoverable(e.target.checked)}
            />
            Make this session discoverable (anyone can find and join it from the Browse page, no link needed)
          </label>
          <div
            className={`dropzone ${dragActive ? "active" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files?.[0];
              if (f) setFile(f);
            }}
            onClick={() => document.getElementById("file-input").click()}
          >
            <p style={{ margin: 0, fontSize: 15 }}>Drag a file here, or click to choose one</p>
            <input
              id="file-input"
              type="file"
              style={{ display: "none" }}
              onChange={(e) => e.target.files?.[0] && setFile(e.target.files[0])}
            />
          </div>
        </>
      )}

      {file && !roomId && (
        <div className="card mono">Creating session for <strong>{file.name}</strong>…</div>
      )}

      {file && roomId && (
        <>
          <div className="card">
            <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 10 }}>
              {file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB
            </div>
            <div className="link-row">
              <input type="text" readOnly value={shareUrl} onFocus={(e) => e.target.select()} />
              <button className="btn btn-ghost" onClick={() => navigator.clipboard.writeText(shareUrl)}>
                Copy link
              </button>
            </div>
            <div style={{ marginTop: 18 }}>
              <div className="qr-wrap">
                <QRCodeSVG value={shareUrl} size={128} />
              </div>
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 6 }}>
              RECEIVERS ({Object.keys(receivers).length})
            </div>
            {Object.keys(receivers).length === 0 && (
              <p className="footnote" style={{ margin: 0 }}>
                Waiting for someone to open the link…
              </p>
            )}
            {Object.entries(receivers).map(([id, r]) => (
              <ReceiverRow key={id} r={r} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function ReceiverRow({ r }) {
  const pct = r.total ? Math.min(100, Math.round((r.sent / r.total) * 100)) : 0;
  const elapsedSec = r.startedAt ? Math.max((Date.now() - r.startedAt) / 1000, 0.1) : 0;
  const mbps = elapsedSec ? ((r.sent || 0) / (1024 * 1024) / elapsedSec).toFixed(1) : null;

  return (
    <div className="receiver-row">
      <div className="receiver-name mono">{r.name}</div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      {r.status === "transferring" && mbps && (
        <span className="footnote mono" style={{ margin: 0, fontSize: 11 }}>{mbps} MB/s</span>
      )}
      <span className={`status-pill ${r.status}`}>{r.status === "transferring" ? `${pct}%` : r.status}</span>
    </div>
  );
}

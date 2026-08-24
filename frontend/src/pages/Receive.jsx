import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { createSocket } from "../lib/socket";
import { createPeerConnection, createChunkReceiver, triggerBrowserDownload } from "../lib/webrtc";
import { generateKeyPair, exportPublicKey, importPeerPublicKey, deriveSessionKey } from "../lib/crypto";

export default function Receive() {
  const { roomId } = useParams();
  const [status, setStatus] = useState("joining"); // joining | waiting | connecting | transferring | done | error
  const [progress, setProgress] = useState({ received: 0, total: 0 });
  const [fileMeta, setFileMeta] = useState(null);

  const pcRef = useRef(null);
  const dcRef = useRef(null);
  const keyPairRef = useRef(null);
  const sessionKeyRef = useRef(null);
  const receiverIdRef = useRef(null);

  useEffect(() => {
    // Fresh socket for this Receive session - see lib/socket.js for why
    // this can't be a shared singleton. Closed in this effect's cleanup.
    const socket = createSocket();

    function tryWireReceiver() {
      if (!dcRef.current || !sessionKeyRef.current) return;
      setStatus("connecting");
      createChunkReceiver({
        channel: dcRef.current,
        sessionKey: sessionKeyRef.current,
        onProgress: (received, total) => {
          setStatus("transferring");
          setProgress({ received, total });
        },
        onComplete: (blob, meta) => {
          triggerBrowserDownload(blob, meta?.name);
          setStatus("done");
        },
      });
    }

    (async () => {
      keyPairRef.current = await generateKeyPair();

      // Each mount now owns its own fresh socket (see lib/socket.js), so
      // there's no risk of double-joining on one connection - React
      // StrictMode's dev-only mount->cleanup->remount just disconnects
      // the first socket (server cleans that receiver up immediately)
      // and the second, surviving socket joins normally. No extra guard
      // needed here.
      socket.emit("join-room", { roomId }, (res) => {
        if (res?.error) {
          setStatus("error");
          return;
        }
        console.log("[receiver] joined room", { receiverId: res.receiverId, roomId });
        receiverIdRef.current = res.receiverId;
        setFileMeta(res.fileMeta);
        setStatus("waiting");
      });

      socket.on("key-exchange", async ({ data }) => {
        console.log("[receiver] public key received");
        const senderPubKey = await importPeerPublicKey(data.publicKey);
        sessionKeyRef.current = await deriveSessionKey(keyPairRef.current.privateKey, senderPubKey);
        console.log("[receiver] session key derived");

        // reply with our own public key so the sender can derive the
        // SAME shared secret independently (standard ECDH)
        const ourPubKey = await exportPublicKey(keyPairRef.current);
        socket.emit("key-exchange", {
          roomId,
          receiverId: receiverIdRef.current,
          data: { publicKey: ourPubKey },
        });
        console.log("[receiver] public key sent");

        tryWireReceiver();
      });

      socket.on("signal-offer", async ({ data }) => {
        console.log("[receiver] offer received");
        // A second offer for an already-established connection is a
        // renegotiation (ICE restart from the sender recovering a
        // dropped connection) - reuse the SAME RTCPeerConnection and
        // data channel rather than tearing everything down and losing
        // the in-progress session key / transfer state.
        let pc = pcRef.current;
        const isRenegotiation = !!pc;

        if (!pc) {
          pc = createPeerConnection();
          pcRef.current = pc;

          pc.ondatachannel = (event) => {
            console.log("[receiver] dataChannel open (received from sender)");
            dcRef.current = event.channel;
            dcRef.current.binaryType = "arraybuffer";
            tryWireReceiver();
          };

          pc.onicecandidate = (e) => {
            if (e.candidate) {
              console.log("[receiver] ICE candidate sent");
              socket.emit("signal-ice", { roomId, receiverId: receiverIdRef.current, data: e.candidate });
            }
          };

          pc.onconnectionstatechange = () => {
            console.log("[receiver] connectionState changed", { state: pc.connectionState });
            if (pc.connectionState === "disconnected") setStatus("reconnecting");
          };

          // Same stall guard as the sender: onconnectionstatechange only
          // fires on an actual state transition. If ICE gathering itself
          // never resolves (unreachable STUN - measured to happen on a
          // real chunk of connection attempts), no event fires and the
          // receiver would otherwise sit on "connecting" forever with no
          // feedback. The sender independently forces its own ICE
          // restart on the same stall condition and will push a fresh
          // offer here if it recovers - this timer's job is purely to
          // tell the person waiting that something is actually wrong,
          // instead of leaving them staring at a silent spinner.
          setTimeout(() => {
            if (pc.connectionState !== "connected" && pc.connectionState !== "closed") {
              console.warn("[receiver] connection stalled before reaching 'connected'");
              setStatus("reconnecting");
            }
          }, 12000);

          pc.oniceconnectionstatechange = () => {
            console.log("[receiver] iceConnectionState changed", { state: pc.iceConnectionState });
          };
        }

        if (isRenegotiation) setStatus("reconnecting");

        await pc.setRemoteDescription(data);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        console.log("[receiver] answer created");
        socket.emit("signal-answer", { roomId, receiverId: receiverIdRef.current, data: answer });
        console.log("[receiver] answer sent");
      });

      socket.on("signal-ice", async ({ data }) => {
        console.log("[receiver] ICE candidate received");
        if (pcRef.current) {
          try {
            await pcRef.current.addIceCandidate(data);
          } catch (err) {
            console.warn("ice candidate error", err);
          }
        }
      });

      socket.on("sender-left", () => setStatus("error"));
    })();

    return () => {
      socket.off("key-exchange");
      socket.off("signal-offer");
      socket.off("signal-ice");
      socket.off("sender-left");
      pcRef.current?.close();
      // Disconnecting here (rather than just closing the peer connection)
      // is what tells the server to remove this receiver from the room
      // and notify the sender ("receiver-left") the moment you navigate
      // away - not just when the tab eventually closes.
      socket.disconnect();
    };
  }, [roomId]);

  const pct = progress.total ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;

  return (
    <>
      <div className="eyebrow">receiving</div>
      <h1 style={{ fontSize: 32 }}>
        {fileMeta ? fileMeta.name : "Joining session…"}
      </h1>
      <p className="lead">
        This connection is yours alone — encrypted directly between you and the
        sender. Other receivers in this broadcast don't affect your transfer.
      </p>

      <div className="card">
        <div style={{ marginBottom: 12 }}>
          <span className={`status-pill ${status}`}>{statusLabel(status)}</span>
        </div>
        {(status === "transferring" || status === "connecting") && (
          <div className="progress-track" style={{ height: 10 }}>
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
        )}
        {status === "transferring" && (
          <p className="footnote mono" style={{ marginBottom: 0 }}>{pct}%</p>
        )}
        {status === "done" && (
          <p className="footnote" style={{ marginBottom: 0 }}>
            Download complete and saved by your browser.
          </p>
        )}
        {status === "error" && (
          <p className="footnote" style={{ marginBottom: 0, color: "var(--danger)" }}>
            The sender disconnected, or this session ID is invalid.
          </p>
        )}
      </div>
    </>
  );
}

function statusLabel(status) {
  return {
    joining: "joining session",
    waiting: "waiting for sender",
    connecting: "connecting",
    transferring: "receiving",
    reconnecting: "reconnecting…",
    done: "done",
    error: "error",
  }[status] || status;
}

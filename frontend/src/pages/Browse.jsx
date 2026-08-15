import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { SIGNALING_URL } from "../lib/socket";

const POLL_MS = 4000;

export default function Browse() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const res = await fetch(`${SIGNALING_URL}/api/sessions`);
        const data = await res.json();
        if (!cancelled) {
          setSessions(data.sessions || []);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) setLoading(false);
      }
    }

    poll();
    const interval = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return (
    <>
      <div className="eyebrow">browse sessions</div>
      <h1 style={{ fontSize: 32 }}>Active broadcasts you can join right now</h1>
      <p className="lead">
        Only sessions the sender explicitly marked "discoverable" show up
        here. Anything else still needs the direct link or QR code.
      </p>

      <div className="card">
        {loading && <p className="footnote" style={{ margin: 0 }}>Looking for active sessions…</p>}
        {!loading && sessions.length === 0 && (
          <p className="footnote" style={{ margin: 0 }}>
            No discoverable sessions right now. Start one from the send page and check "make discoverable".
          </p>
        )}
        {sessions.map((s) => (
          <div key={s.roomId} className="receiver-row">
            <div className="receiver-name mono" style={{ flex: 1 }}>
              {s.fileMeta?.name || "untitled file"}
              <div className="footnote" style={{ margin: 0 }}>
                {s.fileMeta?.size ? `${(s.fileMeta.size / (1024 * 1024)).toFixed(2)} MB` : ""}
                {" · "}{s.receiverCount} connected
              </div>
            </div>
            <button className="btn btn-primary" onClick={() => navigate(`/r/${s.roomId}`)}>
              Join
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

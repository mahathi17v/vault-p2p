import { useNavigate } from "react-router-dom";

export default function Home() {
  const navigate = useNavigate();

  return (
    <>
      <div className="eyebrow">peer-to-peer · end-to-end encrypted · one-to-many</div>
      <h1>Send one file.<br />Every peer gets their own encrypted line.</h1>
      <p className="lead">
        VaultP2P opens a direct, encrypted WebRTC connection to every device that
        joins your session — not just one. Watch each transfer land in
        real time, and a slow or dropped receiver never touches the others.
      </p>

      <BroadcastHero />

      <div style={{ display: "flex", gap: 12 }}>
        <button className="btn btn-primary" onClick={() => navigate("/send")}>
          Start a broadcast
        </button>
      </div>

      <p className="footnote">
        Files never touch a server. The signaling server only relays connection
        setup — each receiver gets its own ECDH key exchange and AES-256-GCM session.
      </p>
    </>
  );
}

function BroadcastHero() {
  const receivers = [
    { x: 460, y: 60 },
    { x: 500, y: 150 },
    { x: 440, y: 240 },
  ];
  return (
    <svg className="hero-broadcast" viewBox="0 0 560 300" width="100%" height="220" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <style>{`
          .ring { fill: none; stroke: var(--signal); stroke-width: 1.5; opacity: 0; transform-origin: 90px 150px; animation: pulse 2.8s ease-out infinite; }
          .ring2 { animation-delay: 0.9s; }
          .ring3 { animation-delay: 1.8s; }
          @keyframes pulse {
            0% { r: 14; opacity: 0.55; }
            100% { r: 130; opacity: 0; }
          }
          .beam { stroke: var(--signal-dim); stroke-width: 1.5; stroke-dasharray: 4 5; opacity: 0.7; }
          .node-recv { fill: var(--surface-raised); stroke: var(--border); stroke-width: 1.5; }
          .node-send { fill: var(--signal); }
        `}</style>
      </defs>

      {receivers.map((r, i) => (
        <line key={i} x1="90" y1="150" x2={r.x} y2={r.y} className="beam" />
      ))}

      <circle className="ring ring1" cx="90" cy="150" r="14" />
      <circle className="ring ring2" cx="90" cy="150" r="14" />
      <circle className="ring ring3" cx="90" cy="150" r="14" />

      <circle cx="90" cy="150" r="14" className="node-send" />
      {receivers.map((r, i) => (
        <circle key={i} cx={r.x} cy={r.y} r="11" className="node-recv" />
      ))}
    </svg>
  );
}

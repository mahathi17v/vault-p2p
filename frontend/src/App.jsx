import { Routes, Route, Link } from "react-router-dom";
import Home from "./pages/Home.jsx";
import Send from "./pages/Send.jsx";
import Receive from "./pages/Receive.jsx";
import Browse from "./pages/Browse.jsx";

export default function App() {
  return (
    <div className="min-h-full flex flex-col">
      <header className="flex items-center justify-between px-8 py-5 border-b border-border">
        <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-wide text-ink no-underline">
          <span className="w-2.5 h-2.5 rounded-full bg-signal shadow-[0_0_12px_#4fe3a1]" />
          VAULTP2P
        </Link>
        <Link to="/browse" className="font-mono text-xs text-ink-muted no-underline hover:text-signal">
          browse sessions
        </Link>
      </header>
      <main className="max-w-[880px] mx-auto w-full px-6 pt-12 pb-20">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/send" element={<Send />} />
          <Route path="/r/:roomId" element={<Receive />} />
          <Route path="/browse" element={<Browse />} />
        </Routes>
      </main>
    </div>
  );
}

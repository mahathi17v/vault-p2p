import { io } from "socket.io-client";

export const SIGNALING_URL = import.meta.env.VITE_SIGNALING_URL || "http://localhost:8080";

let socket = null;

export function getSocket() {
  if (!socket) {
    socket = io(SIGNALING_URL, { transports: ["websocket"] });
  }
  return socket;
}

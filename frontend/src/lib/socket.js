import { io } from "socket.io-client";

export const SIGNALING_URL = import.meta.env.VITE_SIGNALING_URL || "http://localhost:8080";

/**
 * Deliberately NOT a singleton.
 *
 * Send.jsx and Receive.jsx each need their own socket, created fresh per
 * page-visit and closed on unmount:
 *
 * - The server tracks exactly one role ("sender" | "receiver") per socket
 *   (socket.data.role). If Send and Receive shared one socket, visiting
 *   Send (role: sender) and later joining a room from Receive (role:
 *   receiver) on the SAME connection would silently overwrite that role -
 *   the server would then misroute every subsequent signaling message
 *   from that socket, breaking the room for every other receiver in it.
 * - The server only cleans up a room / removes a receiver on socket
 *   'disconnect'. A shared, app-lifetime socket never disconnects when
 *   you merely navigate away in the SPA, so a room you left would stay
 *   "active" (and visible on /browse) until you closed the tab.
 *
 * A fresh socket per page-visit, closed via socket.disconnect() in that
 * page's effect cleanup, fixes both: navigating away triggers a real
 * disconnect (immediate server-side cleanup + notifies the room), and a
 * sender-socket can never be reused as a receiver-socket.
 */
export function createSocket() {
  return io(SIGNALING_URL, { transports: ["websocket"] });
}

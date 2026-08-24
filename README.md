# VaultP2P

### Encrypted One-to-Many Peer-to-Peer File Sharing

VaultP2P is a browser-based **peer-to-peer file transfer platform** that allows one sender to distribute a file directly to multiple receivers using **WebRTC DataChannels**.

Instead of uploading a file to a central server and having receivers download it from there, VaultP2P establishes an independent WebRTC connection between the sender and each receiver.

The signaling server coordinates the connection — **the actual file bytes never pass through the server.**

> **One sender. Multiple peers. Direct encrypted transfers.**

---

## ✨ Features

### 🔐 End-to-End Encrypted Transfers

Every receiver gets an independent cryptographic session.

* ECDH P-256 key exchange
* AES-256-GCM encryption
* Unique ECDH key pair per peer connection
* Random 96-bit IV generated for every encrypted chunk
* Private keys remain inside the participating browsers
* The signaling server receives public keys and WebRTC signaling data, not file contents

Receivers do not share a single encryption key.

---

### ⚡ Direct WebRTC File Transfer

Files are transferred directly between browsers using:

* `RTCPeerConnection`
* `RTCDataChannel`
* WebRTC ICE negotiation
* Browser-native Web Crypto APIs

The Node.js backend acts as a **signaling server**, not a file relay.

```text
                 Signaling only
              SDP / ICE / Public Keys
                       │
                       ▼
              ┌─────────────────┐
              │  Node.js Server │
              │    Socket.IO    │
              └────────┬────────┘
                       │
             ┌─────────┴─────────┐
             │                   │
          Signaling           Signaling
             │                   │
             ▼                   ▼
        ┌─────────┐        ┌──────────┐
        │ Sender  │◄══════►│ Receiver │
        │ Browser │ WebRTC │ Browser  │
        └─────────┘        └──────────┘
             ╲
              ╲══════════════► Receiver 2
               ╲              Browser
                ╲
                 ╲══════════► Receiver N
                                Browser
```

The actual file bytes travel over the WebRTC DataChannel.

---

## 👥 One-to-Many Broadcasting

VaultP2P is designed around a **broadcast room** rather than a traditional one-to-one transfer.

A single sender can create a session and allow multiple receivers to join.

Each receiver gets:

* Its own `RTCPeerConnection`
* Its own `RTCDataChannel`
* Its own ECDH key exchange
* Its own AES-256-GCM session key
* Its own transfer state
* Its own progress indicator

Conceptually:

```text
                       Sender
                         │
          ┌──────────────┼──────────────┐
          │              │              │
          ▼              ▼              ▼
      Receiver A     Receiver B     Receiver C
      Connection 1   Connection 2   Connection 3
      Key A          Key B          Key C
```

A slow receiver is isolated from the other peer connections.

---

## 📡 Signaling Architecture

The backend uses **Node.js + Express + Socket.IO** to coordinate WebRTC setup.

The signaling server handles:

* Room creation
* Receiver registration
* SDP offer/answer exchange
* ICE candidate exchange
* ECDH public-key exchange
* Receiver join/leave events
* Session discovery
* Rate limiting

The server does **not** receive the actual file data.

### Data handled by the signaling server

```text
✓ SDP offers
✓ SDP answers
✓ ICE candidates
✓ ECDH public keys
✓ Room/session metadata
✓ Receiver connection state
```

### Data NOT handled by the signaling server

```text
✗ File bytes
✗ Plaintext file contents
✗ Private ECDH keys
✗ Decrypted chunks
```

---

## 🔑 Cryptographic Design

VaultP2P uses the browser's **Web Crypto API**.

### Key Exchange

Each peer generates an ephemeral P-256 ECDH key pair.

```text
Sender Private Key ───────┐
                          │
                          ├── ECDH ──► Shared AES-256 Key
                          │
Receiver Public Key ──────┘
```

The receiver performs the same derivation using its private key and the sender's public key.

Both sides independently derive the same AES-256 session key without transmitting that secret through the server.

### Chunk Encryption

Files are divided into 16 KB chunks.

Each chunk is encrypted independently:

```text
File
 │
 ├── Chunk 1 ──► AES-256-GCM + random IV ──► Ciphertext
 ├── Chunk 2 ──► AES-256-GCM + random IV ──► Ciphertext
 ├── Chunk 3 ──► AES-256-GCM + random IV ──► Ciphertext
 └── ...
```

A random 12-byte IV is generated for each encrypted chunk.

AES-GCM provides authenticated encryption, meaning modified ciphertext should fail authentication rather than silently decrypt to corrupted plaintext.

---

## 🌐 WebRTC Connection Management

Each receiver gets an independent WebRTC connection.

VaultP2P uses Google's public STUN infrastructure:

```text
stun:stun.l.google.com:19302
stun:stun1.l.google.com:19302
```

The application also uses ICE candidate pre-gathering.

```text
iceCandidatePoolSize: 4
```

This allows ICE candidate gathering to begin when the peer connection is created.

### Connection Recovery

The application monitors WebRTC connection states including:

* `connected`
* `disconnected`
* `failed`
* `closed`

Temporary connection failures can trigger an ICE restart using:

```js
createOffer({ iceRestart: true })
```

A connection-stall timeout also prevents the interface from remaining indefinitely in a connecting state when ICE negotiation does not progress.

---

## 🚦 DataChannel Flow Control

Large files should not be pushed into a WebRTC DataChannel without considering browser buffering.

VaultP2P uses `RTCDataChannel.bufferedAmount` to implement backpressure.

The sender pauses when the buffered amount becomes too large and resumes when the buffer drains.

```text
Read chunk
    │
    ▼
 Encrypt
    │
    ▼
Check bufferedAmount
    │
    ├── Buffer high ──► Wait
    │
    └── Buffer available
             │
             ▼
        Send chunk
             │
             ▼
        Next chunk
```

This prevents uncontrolled buffering when a receiver has a slower connection.

---

## 🔎 Discoverable Sessions

VaultP2P supports optional session discovery.

When creating a session, the sender can choose to make it **discoverable**.

Discoverable sessions appear on:

```text
/browse
```

The frontend retrieves active discoverable broadcasts through:

```text
GET /api/sessions
```

This is **server-assisted session discovery**, not decentralized peer discovery.

A sender that does not enable discovery can still share the session using its generated link or QR code.

---

## 🛡️ Session Security and Abuse Protection

Session identifiers are generated using cryptographically secure random data.

The backend uses cryptographic randomness when creating room/session identifiers.

The application also uses rate limiting for:

### Connection Flooding

Protects the signaling server against excessive connection attempts while allowing legitimate broadcast rooms to support multiple receivers.

### Session Enumeration

Invalid session lookups are rate limited separately.

This makes automated guessing of active session identifiers more difficult.

---

## 🧹 Connection Cleanup

The signaling server maintains an in-memory room registry.

When a receiver disconnects:

```text
Receiver disconnects
       │
       ▼
Receiver removed from room
       │
       ▼
Sender dashboard updated
```

When the sender disconnects:

```text
Sender disconnects
       │
       ▼
Room removed
       │
       ▼
Receivers notified
```

The frontend also cleans up its Socket.IO and WebRTC connections when leaving a session.

---

## 📊 Sender Dashboard

The sender receives independent status information for each connected receiver.

A receiver can move through states such as:

```text
connecting
    ↓
transferring
    ↓
done
```

or:

```text
connecting
    ↓
reconnecting
    ↓
done / error
```

The sender can monitor per-receiver transfer progress and approximate transfer throughput.

---

# 🧰 Tech Stack

## Frontend

* React 18
* Vite
* React Router
* Tailwind CSS
* Socket.IO Client
* WebRTC
* Web Crypto API
* QRCode React

## Backend

* Node.js
* Express
* Socket.IO
* CORS
* Nanoid
* Node.js Crypto API

## Protocols & APIs

* WebRTC
* RTCDataChannel
* ICE
* STUN
* ECDH P-256
* AES-256-GCM
* SHA-256
* Web Crypto API

---

# 📁 Project Structure

```text
vault-p2p/
│
├── backend/
│   ├── package.json
│   ├── package-lock.json
│   └── server.js
│
├── frontend/
│   ├── src/
│   │   ├── lib/
│   │   │   ├── crypto.js
│   │   │   ├── socket.js
│   │   │   └── webrtc.js
│   │   │
│   │   ├── pages/
│   │   │   ├── Browse.jsx
│   │   │   ├── Home.jsx
│   │   │   ├── Receive.jsx
│   │   │   └── Send.jsx
│   │   │
│   │   ├── App.jsx
│   │   ├── main.jsx
│   │   └── styles.css
│   │
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── postcss.config.js
│   ├── tailwind.config.js
│   └── vite.config.js
│
├── .gitignore
└── README.md
```

---

# 🚀 Getting Started

## Prerequisites

Install:

* Node.js 18+
* npm
* A modern browser with WebRTC and Web Crypto support

Chrome, Edge, and Firefox are recommended.

---

## 1. Clone the Repository

```bash
git clone https://github.com/mahathi17v/vault-p2p.git
cd vault-p2p
```

---

## 2. Start the Signaling Server

Open a terminal:

```bash
cd backend
npm install
npm start
```

The signaling server runs on:

```text
http://localhost:8080
```

Health check:

```text
http://localhost:8080/health
```

---

## 3. Configure the Frontend

Open another terminal:

```bash
cd frontend
npm install
```

Create a `.env` file from `.env.example`.

### Windows PowerShell

```powershell
Copy-Item .env.example .env
```

The default configuration is:

```env
VITE_SIGNALING_URL=http://localhost:8080
```

---

## 4. Start the Frontend

```bash
npm run dev
```

Vite will provide a local development URL, normally:

```text
http://localhost:5173
```

Open it in your browser.

---

# 📤 Sending a File

1. Open the application.
2. Select **Start a broadcast**.
3. Select a file.
4. Create a session.
5. Share the generated link or QR code.
6. Optionally enable session discovery.
7. Wait for receivers to join.
8. Monitor receiver progress from the sender dashboard.

---

# 📥 Receiving a File

A receiver can join using:

### Direct Link / QR Code

Open the sender's generated session URL.

### Discoverable Session

Open:

```text
/browse
```

and select an active broadcast.

Once the WebRTC connection is established, the encrypted file transfer begins directly between the browsers.

---

# 🧪 Testing

The application has been tested against several important behaviors, including:

* WebRTC peer connection establishment
* RTCDataChannel transfer
* Encrypted chunk transfer
* AES-GCM encryption/decryption
* ECDH shared-key derivation
* DataChannel backpressure
* Multiple simultaneous receivers
* Signaling and room management
* Session enumeration rate limiting
* Connection-stall handling
* ICE restart/recovery
* Production frontend builds

Real browser-based WebRTC testing has also been used to validate multi-megabyte transfers and byte-for-byte reconstruction.

### Testing Limitations

No test suite can cover every browser, NAT configuration, network topology, file size, and failure mode.

Known areas requiring additional real-world testing include:

* Restrictive or symmetric NAT environments
* Multi-gigabyte transfers
* Cross-device transfers
* Cross-network transfers
* Browser refresh during an active transfer
* Very slow network conditions
* TURN fallback scenarios

---

# ⚠️ Current Limitations

### STUN-Only Connectivity

VaultP2P currently uses STUN but does not configure a TURN relay.

Some restrictive networks may therefore prevent peers from establishing a direct connection.

For production-grade connectivity, a TURN service should be added as a fallback.

---

### In-Memory Signaling State

Rooms and rate-limiter state are stored in process memory.

Therefore:

* Restarting the server removes active sessions.
* Multiple backend instances cannot automatically share room state.
* Horizontal scaling requires shared state.

A production deployment could use Redis and a distributed Socket.IO architecture.

---

### Transfer Resume

Refreshing or closing a browser during a transfer does not currently resume from the previous byte offset.

A resumable protocol would require chunk indexes, acknowledgements, persisted receiver state, and restart-safe session negotiation.

---

### Receiver-Side Memory

The receiver currently assembles decrypted chunks into a `Blob` before triggering the browser download.

For extremely large files, streaming directly to disk would provide better memory efficiency.

---

# 🔒 Security Considerations

VaultP2P is designed so that the signaling server does not handle the actual file contents.

However, this project should not be considered a formally audited or production-hardened security product.

Security depends on:

* Browser Web Crypto implementation
* WebRTC security guarantees
* HTTPS in deployment
* Secure signaling configuration
* Correct session handling
* Endpoint security

For production deployment, additionally consider:

* HTTPS everywhere
* Strict CORS configuration
* Authentication/authorization where required
* TURN infrastructure
* Distributed rate limiting
* Dependency auditing
* Content Security Policy
* Security headers
* Monitoring and logging
* Formal security review

---

# 🧠 Engineering Highlights

### Real-Time Networking

Implementation of WebRTC peer negotiation, ICE candidates, STUN, DataChannels, and connection-state recovery.

### Distributed State

Independent state management for multiple simultaneously connected receivers.

### Cryptography

ECDH key agreement and AES-256-GCM authenticated encryption using browser-native cryptographic primitives.

### Flow Control

DataChannel `bufferedAmount` monitoring and backpressure handling to prevent uncontrolled buffering.

### Fault Tolerance

Connection-state monitoring, bounded recovery attempts, ICE restarts, timeout handling, and peer cleanup.

### Abuse Prevention

Rate limiting for connection flooding and session-ID enumeration.

### Frontend Architecture

React-based separation of UI, signaling, cryptographic operations, and WebRTC transport logic.

---

# 📌 Why VaultP2P?

Traditional file-sharing architectures commonly look like:

```text
Sender
  │
  ▼
Server
  │
  ├────► Receiver A
  ├────► Receiver B
  └────► Receiver C
```

The server receives and distributes the file.

VaultP2P instead uses:

```text
                 Sender
                /  |  \
               /   |   \
              ▼    ▼    ▼
          Receiver A  Receiver B  Receiver C
```

The server coordinates the WebRTC connection, while the actual file transfer occurs directly between peers.

This reduces server-side file handling and makes the architecture suitable for temporary direct file transfers.

---

# 🗺️ Future Improvements

* [ ] TURN relay fallback
* [ ] Resumable transfers
* [ ] Streaming downloads directly to disk
* [ ] Persistent/distributed room state
* [ ] Redis-backed Socket.IO scaling
* [ ] Stronger production CORS configuration
* [ ] Automated end-to-end browser tests
* [ ] Cross-network integration tests
* [ ] Large-file stress testing
* [ ] Transfer cancellation
* [ ] File integrity verification
* [ ] Transfer history
* [ ] Optional authentication
* [ ] Production observability and metrics

---

# 📄 License

This project is currently intended as a learning and engineering project demonstrating secure browser-based peer-to-peer communication.

Add an explicit open-source license if you intend to distribute the project under a specific license.

---

## Built with WebRTC, Web Crypto, React, Node.js, and Socket.IO.

**VaultP2P — Direct transfer. Independent peers. Encrypted sessions.**

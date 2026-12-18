import { CONFIG } from './config.js';

export class NetworkManager {
  constructor() {
    this.mode = 'solo'; // 'solo' | 'host' | 'client'
    this.roomCode = '';
    this.peer = null;
    this.hostConn = null;
    this.clients = new Map(); // peerId -> DataConnection
    this.callbacks = {};
  }

  on(event, fn) {
    this.callbacks[event] = fn;
  }

  close() {
    for (const conn of this.clients.values()) { try { conn.close(); } catch {} }
    this.clients.clear();
    if (this.hostConn) { try { this.hostConn.close(); } catch {} this.hostConn = null; }
    if (this.peer) { try { this.peer.destroy(); } catch {} this.peer = null; }
    this.mode = 'solo';
    this.roomCode = '';
  }

  _requirePeer() {
    if (!window.Peer) throw new Error('PeerJS library failed to load (offline or blocked). Try Solo mode.');
  }

  async host(roomCode) {
    this._requirePeer();
    this.close();
    this.mode = 'host';
    this.roomCode = roomCode;
    return new Promise((resolve, reject) => {
      const peer = new window.Peer(CONFIG.ROOM_PREFIX + roomCode, {
        config: { iceServers: CONFIG.ICE_SERVERS },
      });
      this.peer = peer;
      const timeout = setTimeout(() => reject(new Error('Signaling server timed out.')), 10000);

      peer.on('open', () => {
        clearTimeout(timeout);
        resolve(roomCode);
      });
      peer.on('error', (err) => {
        clearTimeout(timeout);
        reject(new Error(err?.message || `Peer error: ${err?.type || 'unknown'}`));
      });
      peer.on('connection', (conn) => {
        conn.on('open', () => {
          this.clients.set(conn.peer, conn);
        });
        conn.on('data', (msg) => this.callbacks.hostMessage?.(conn.peer, msg));
        conn.on('close', () => {
          this.clients.delete(conn.peer);
          this.callbacks.peerLeft?.(conn.peer);
        });
        conn.on('error', () => {
          this.clients.delete(conn.peer);
          this.callbacks.peerLeft?.(conn.peer);
        });
      });
    });
  }

  async join(roomCode, joinInfo) {
    this._requirePeer();
    this.close();
    this.mode = 'client';
    this.roomCode = roomCode;
    return new Promise((resolve, reject) => {
      const peer = new window.Peer(undefined, {
        config: { iceServers: CONFIG.ICE_SERVERS },
      });
      this.peer = peer;
      const timeout = setTimeout(() => reject(new Error('Could not connect to room host.')), 11000);

      peer.on('open', (myId) => {
        const conn = peer.connect(CONFIG.ROOM_PREFIX + roomCode, { reliable: false });
        this.hostConn = conn;
        conn.on('open', () => {
          clearTimeout(timeout);
          conn.send({ t: 'join', ...joinInfo });
          resolve(myId);
        });
        conn.on('data', (msg) => this.callbacks.clientMessage?.(msg));
        conn.on('close', () => this.callbacks.hostDisconnected?.());
        conn.on('error', (err) => {
          clearTimeout(timeout);
          reject(new Error(err?.message || 'Connection failed'));
        });
      });

      peer.on('error', (err) => {
        clearTimeout(timeout);
        reject(new Error(err?.message || `Room ${roomCode} unavailable.`));
      });
    });
  }

  broadcast(data) {
    for (const conn of this.clients.values()) {
      if (conn.open) conn.send(data);
    }
  }

  sendToHost(data) {
    if (this.hostConn && this.hostConn.open) this.hostConn.send(data);
  }
}

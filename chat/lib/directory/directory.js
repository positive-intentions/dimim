BP.module("chat/lib/directory", ["chat/lib/messages", "chat/lib/pairing"], function (
  messagesLib,
  pairing,
) {
  var normalizeMessages = messagesLib.normalizeMessages;
  var normalizeMessage = messagesLib.normalizeMessage;
  var PHASES = pairing.PHASES;

  function newId(prefix) {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return (prefix || "id") + "-" + crypto.randomUUID();
    }
    return (
      (prefix || "id") +
      "-" +
      Date.now() +
      "-" +
      Math.random().toString(36).slice(2, 8)
    );
  }

  function emptyDirectory() {
    return {
      peers: [],
      threads: {},
      sessions: {},
      outbox: {},
      calls: [],
      unread: {},
    };
  }

  function normalizePeer(raw) {
    if (!raw || typeof raw !== "object") return null;
    var handle = String(raw.handle || "")
      .trim()
      .replace(/^@/, "")
      .toLowerCase();
    var id = String(raw.id || handle || newId("peer"));
    return {
      id: id,
      displayName: String(raw.displayName || "Peer"),
      handle: handle,
    };
  }

  function normalizeSession(raw) {
    var base = {
      phase: PHASES.profile,
      transport: "webrtc",
      role: null,
      localCode: "",
      statusBanner: "",
      slotId: null,
    };
    if (!raw || typeof raw !== "object") return base;
    var phases = [
      PHASES.profile,
      PHASES.shareInvite,
      PHASES.shareReply,
      PHASES.connecting,
      PHASES.connected,
    ];
    var phase = phases.indexOf(raw.phase) >= 0 ? raw.phase : base.phase;
    return {
      phase: phase,
      transport: "webrtc",
      role:
        raw.role === "answerer"
          ? "answerer"
          : raw.role === "offerer"
            ? "offerer"
            : null,
      localCode: String(raw.localCode || ""),
      statusBanner: String(raw.statusBanner || ""),
      slotId: raw.slotId != null ? String(raw.slotId) : null,
    };
  }

  function normalizeCall(raw) {
    if (!raw || typeof raw !== "object") return null;
    return {
      id: String(raw.id || newId("call")),
      peerId: String(raw.peerId || ""),
      name: String(raw.name || "Call"),
      kind: raw.kind === "video" ? "video" : "voice",
      direction:
        raw.direction === "incoming" || raw.direction === "missed"
          ? raw.direction
          : "outgoing",
      time: String(raw.time || raw.createdAt || new Date().toISOString()),
      duration: String(raw.duration || ""),
      createdAt: String(raw.createdAt || new Date().toISOString()),
    };
  }

  function normalizeDirectory(raw) {
    var dir = emptyDirectory();
    if (!raw || typeof raw !== "object") return dir;

    var peers = Array.isArray(raw.peers) ? raw.peers : [];
    dir.peers = peers.map(normalizePeer).filter(Boolean);

    var threads = raw.threads && typeof raw.threads === "object" ? raw.threads : {};
    Object.keys(threads).forEach(function (peerId) {
      dir.threads[peerId] = normalizeMessages(threads[peerId]);
    });

    var sessions =
      raw.sessions && typeof raw.sessions === "object" ? raw.sessions : {};
    Object.keys(sessions).forEach(function (peerId) {
      dir.sessions[peerId] = normalizeSession(sessions[peerId]);
    });

    var outbox = raw.outbox && typeof raw.outbox === "object" ? raw.outbox : {};
    Object.keys(outbox).forEach(function (peerId) {
      var rows = Array.isArray(outbox[peerId]) ? outbox[peerId] : [];
      dir.outbox[peerId] = rows
        .map(function (row) {
          if (!row || typeof row !== "object") return null;
          return {
            messageId: String(row.messageId || ""),
            frame: String(row.frame || ""),
          };
        })
        .filter(Boolean);
    });

    var calls = Array.isArray(raw.calls) ? raw.calls : [];
    dir.calls = calls.map(normalizeCall).filter(Boolean);

    var unread = raw.unread && typeof raw.unread === "object" ? raw.unread : {};
    Object.keys(unread).forEach(function (peerId) {
      dir.unread[peerId] = Math.max(0, Number(unread[peerId]) || 0);
    });

    return dir;
  }

  /**
   * Migrate legacy single-connection vault shape into a directory.
   * @param {{ connection?: object, messages?: array }} legacy
   */
  function migrateLegacy(legacy) {
    var dir = emptyDirectory();
    legacy = legacy || {};
    var connection = legacy.connection;
    var messages = normalizeMessages(legacy.messages || []);
    if (!connection || typeof connection !== "object") return dir;

    var peer = null;
    if (connection.peer && typeof connection.peer === "object") {
      peer = normalizePeer(connection.peer);
    }
    if (!peer && connection.phase === PHASES.connected) {
      peer = normalizePeer({ id: "peer", displayName: "Peer", handle: "peer" });
    }
    if (!peer) {
      // Keep a non-connected invite session under a pairing slot only.
      if (
        connection.phase &&
        connection.phase !== PHASES.profile &&
        connection.localCode
      ) {
        dir.sessions["pairing"] = normalizeSession({
          phase: connection.phase,
          role: connection.role,
          localCode: connection.localCode,
          statusBanner: connection.statusBanner,
          slotId: "pairing",
        });
      }
      return dir;
    }

    dir.peers = [peer];
    dir.threads[peer.id] = messages;
    dir.sessions[peer.id] = normalizeSession({
      phase: connection.phase,
      role: connection.role,
      localCode: connection.localCode,
      statusBanner: connection.statusBanner,
    });
    dir.unread[peer.id] = 0;
    return dir;
  }

  function findPeer(dir, peerId) {
    dir = normalizeDirectory(dir);
    return (
      dir.peers.find(function (p) {
        return p.id === peerId;
      }) || null
    );
  }

  function findPeerByHandle(dir, handle) {
    dir = normalizeDirectory(dir);
    var h = String(handle || "")
      .trim()
      .replace(/^@/, "")
      .toLowerCase();
    if (!h) return null;
    return (
      dir.peers.find(function (p) {
        return p.handle === h;
      }) || null
    );
  }

  function upsertPeer(dir, peer) {
    dir = normalizeDirectory(dir);
    var next = normalizePeer(peer);
    if (!next) return dir;
    var idx = dir.peers.findIndex(function (p) {
      return p.id === next.id || (next.handle && p.handle === next.handle);
    });
    if (idx >= 0) {
      var prev = dir.peers[idx];
      next = {
        id: prev.id,
        displayName: next.displayName || prev.displayName,
        handle: next.handle || prev.handle,
      };
      dir.peers = dir.peers.slice();
      dir.peers[idx] = next;
    } else {
      dir.peers = dir.peers.concat([next]);
    }
    if (!dir.threads[next.id]) dir.threads[next.id] = [];
    if (!dir.sessions[next.id]) dir.sessions[next.id] = normalizeSession({});
    if (dir.unread[next.id] == null) dir.unread[next.id] = 0;
    return dir;
  }

  function setSession(dir, peerId, session) {
    dir = normalizeDirectory(dir);
    dir.sessions = Object.assign({}, dir.sessions);
    dir.sessions[String(peerId)] = normalizeSession(session);
    return dir;
  }

  function getSession(dir, peerId) {
    dir = normalizeDirectory(dir);
    return normalizeSession(dir.sessions[String(peerId)]);
  }

  function setThread(dir, peerId, messages) {
    dir = normalizeDirectory(dir);
    dir.threads = Object.assign({}, dir.threads);
    dir.threads[String(peerId)] = normalizeMessages(messages);
    return dir;
  }

  function appendMessage(dir, peerId, message) {
    dir = normalizeDirectory(dir);
    var msg = normalizeMessage(message);
    if (!msg) return dir;
    var id = String(peerId);
    var list = normalizeMessages(dir.threads[id] || []);
    dir.threads = Object.assign({}, dir.threads);
    dir.threads[id] = list.concat([msg]);
    return dir;
  }

  function patchThread(dir, peerId, updater) {
    dir = normalizeDirectory(dir);
    var id = String(peerId);
    var list = normalizeMessages(dir.threads[id] || []);
    var next = typeof updater === "function" ? updater(list) : updater;
    return setThread(dir, id, next);
  }

  function enqueueOutbox(dir, peerId, entry) {
    dir = normalizeDirectory(dir);
    var id = String(peerId);
    var row = {
      messageId: String((entry && entry.messageId) || ""),
      frame: String((entry && entry.frame) || ""),
    };
    dir.outbox = Object.assign({}, dir.outbox);
    dir.outbox[id] = (dir.outbox[id] || []).concat([row]);
    return dir;
  }

  function peekOutbox(dir, peerId) {
    dir = normalizeDirectory(dir);
    return (dir.outbox[String(peerId)] || []).slice();
  }

  function shiftOutbox(dir, peerId) {
    dir = normalizeDirectory(dir);
    var id = String(peerId);
    var rows = (dir.outbox[id] || []).slice();
    if (!rows.length) return { dir: dir, entry: null };
    var entry = rows.shift();
    dir.outbox = Object.assign({}, dir.outbox);
    dir.outbox[id] = rows;
    return { dir: dir, entry: entry };
  }

  function clearOutbox(dir, peerId) {
    dir = normalizeDirectory(dir);
    dir.outbox = Object.assign({}, dir.outbox);
    dir.outbox[String(peerId)] = [];
    return dir;
  }

  function bumpUnread(dir, peerId) {
    dir = normalizeDirectory(dir);
    var id = String(peerId);
    dir.unread = Object.assign({}, dir.unread);
    dir.unread[id] = (Number(dir.unread[id]) || 0) + 1;
    return dir;
  }

  function clearUnread(dir, peerId) {
    dir = normalizeDirectory(dir);
    dir.unread = Object.assign({}, dir.unread);
    dir.unread[String(peerId)] = 0;
    return dir;
  }

  function appendCall(dir, call) {
    dir = normalizeDirectory(dir);
    var row = normalizeCall(call);
    if (!row) return dir;
    dir.calls = [row].concat(dir.calls);
    return dir;
  }

  function chatListItems(dir) {
    dir = normalizeDirectory(dir);
    return dir.peers
      .map(function (peer) {
        var msgs = normalizeMessages(dir.threads[peer.id] || []);
        var last = msgs.length ? msgs[msgs.length - 1] : null;
        var session = getSession(dir, peer.id);
        return {
          id: peer.id,
          name: peer.displayName,
          preview: last
            ? last.kind === "file"
              ? last.attachment && last.attachment.name
                ? last.attachment.name
                : "File"
              : last.body
            : "No messages yet",
          time: last ? last.createdAt : "",
          unread: Number(dir.unread[peer.id]) || 0,
          online: session.phase === PHASES.connected,
        };
      })
      .sort(function (a, b) {
        return String(b.time).localeCompare(String(a.time));
      });
  }

  function contactListItems(dir) {
    dir = normalizeDirectory(dir);
    return dir.peers.map(function (peer) {
      var session = getSession(dir, peer.id);
      return {
        id: peer.id,
        name: peer.displayName,
        handle: peer.handle,
        online: session.phase === PHASES.connected,
      };
    });
  }

  function callListItems(dir) {
    dir = normalizeDirectory(dir);
    return dir.calls.map(function (c) {
      return {
        id: c.id,
        peerId: c.peerId,
        name: c.name,
        kind: c.kind,
        direction: c.direction,
        time: c.time,
        duration: c.duration,
      };
    });
  }

  function isConnected(dir, peerId) {
    return getSession(dir, peerId).phase === PHASES.connected;
  }

  function moveSession(dir, fromId, toId) {
    dir = normalizeDirectory(dir);
    fromId = String(fromId);
    toId = String(toId);
    if (fromId === toId) return dir;
    var session = dir.sessions[fromId];
    dir.sessions = Object.assign({}, dir.sessions);
    if (session) {
      dir.sessions[toId] = normalizeSession(session);
      delete dir.sessions[fromId];
    }
    return dir;
  }

  return {
    newId: newId,
    emptyDirectory: emptyDirectory,
    normalizeDirectory: normalizeDirectory,
    normalizePeer: normalizePeer,
    normalizeSession: normalizeSession,
    normalizeCall: normalizeCall,
    migrateLegacy: migrateLegacy,
    findPeer: findPeer,
    findPeerByHandle: findPeerByHandle,
    upsertPeer: upsertPeer,
    setSession: setSession,
    getSession: getSession,
    setThread: setThread,
    appendMessage: appendMessage,
    patchThread: patchThread,
    enqueueOutbox: enqueueOutbox,
    peekOutbox: peekOutbox,
    shiftOutbox: shiftOutbox,
    clearOutbox: clearOutbox,
    bumpUnread: bumpUnread,
    clearUnread: clearUnread,
    appendCall: appendCall,
    chatListItems: chatListItems,
    contactListItems: contactListItems,
    callListItems: callListItems,
    isConnected: isConnected,
    moveSession: moveSession,
    PHASES: PHASES,
  };
});

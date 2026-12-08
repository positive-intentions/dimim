/**
 * Bundled offer/answer WebRTC helper (no trickle ICE).
 * Shape matches webrtc Meet: invite → reply, data channel + in-band media renegotiation.
 */
BP.module("chat/lib/peer", [], function () {
  var ICE_WAIT_STUN_MS = 2500;
  var ICE_WAIT_MULTI_STUN_MS = 4000;
  var ICE_WAIT_TURN_MS = 8000;

  var GOOGLE_STUN = [
    "stun:stun.l.google.com:19302",
    "stun:stun1.l.google.com:19302",
    "stun:stun2.l.google.com:19302",
  ];

  var PUBLIC_STUN = GOOGLE_STUN.concat([
    "stun:stun.cloudflare.com:3478",
    "stun:stun.stunprotocol.org:3478",
  ]);

  var OPENRELAY_TURN = {
    username: "openrelayproject",
    credential: "openrelayproject",
  };

  function stunServers(urls) {
    return urls.map(function (url) {
      return { urls: url };
    });
  }

  var ICE_PRESETS = {
    public: {
      id: "public",
      label: "Public STUN (redundant)",
      iceWaitMs: ICE_WAIT_MULTI_STUN_MS,
      iceServers: stunServers(PUBLIC_STUN),
    },
    google: {
      id: "google",
      label: "Google STUN",
      iceWaitMs: ICE_WAIT_MULTI_STUN_MS,
      iceServers: stunServers(GOOGLE_STUN),
    },
    cloudflare: {
      id: "cloudflare",
      label: "Cloudflare STUN",
      iceWaitMs: ICE_WAIT_STUN_MS,
      iceServers: stunServers(["stun:stun.cloudflare.com:3478"]),
    },
    openrelay: {
      id: "openrelay",
      label: "OpenRelay STUN+TURN",
      iceWaitMs: ICE_WAIT_TURN_MS,
      iceServers: stunServers(PUBLIC_STUN).concat([
        { urls: "stun:stun.relay.metered.ca:80" },
        { urls: "turn:standard.relay.metered.ca:80", username: OPENRELAY_TURN.username, credential: OPENRELAY_TURN.credential },
        {
          urls: "turns:standard.relay.metered.ca:443?transport=tcp",
          username: OPENRELAY_TURN.username,
          credential: OPENRELAY_TURN.credential,
        },
      ]),
    },
  };

  var icePresetId = "public";
  var iceConfig = { iceServers: ICE_PRESETS.public.iceServers.slice() };
  var iceWaitMs = ICE_PRESETS.public.iceWaitMs;

  var DEFAULT_PEER = "default";
  var sessions = {};
  var mediaPeerId = DEFAULT_PEER;
  var CHANNEL_CHAT = "chat";
  var CHANNEL_FILE = "file";
  var CHANNEL_PROGRESS = "file-progress";
  var FILE_BUFFERED_DEFAULT = 256 * 1024;
  var FILE_PACKET_MAX = 256 * 1024;
  var FILE_PACKET_FALLBACK = 64 * 1024;

  var handlers = {
    onMessage: null,
    onOpen: null,
    onClose: null,
    onTrack: null,
    onFile: null,
    onProgress: null,
  };

  function resolvePeerId(peerId) {
    if (peerId == null || peerId === "") return DEFAULT_PEER;
    return String(peerId);
  }

  function cloneServers(servers) {
    return (servers || []).map(function (s) {
      return {
        urls: Array.isArray(s.urls) ? s.urls.slice() : s.urls,
        username: s.username,
        credential: s.credential,
      };
    });
  }

  function requireRtc() {
    if (typeof globalThis.RTCPeerConnection !== "function") {
      throw new Error("RTCPeerConnection is not available in this browser");
    }
  }

  function makeSession() {
    return {
      pc: null,
      dc: null,
      fileDc: null,
      progressDc: null,
      ice: [],
      pending: [],
      localStream: null,
      shareStream: null,
      remoteStream: null,
      makingOffer: false,
      ignoreOffer: false,
      polite: false,
      openNotified: false,
    };
  }

  function channelOpen(ch) {
    return !!(ch && ch.readyState === "open");
  }

  function allChannelsOpen(s) {
    return (
      channelOpen(s.dc) && channelOpen(s.fileDc) && channelOpen(s.progressDc)
    );
  }

  function maybeNotifyOpen(s, peerId) {
    var id = resolvePeerId(peerId);
    if (!allChannelsOpen(s) || s.openNotified) return;
    s.openNotified = true;
    if (handlers.onOpen) handlers.onOpen(id);
  }

  function maybeNotifyClose(s, peerId) {
    var id = resolvePeerId(peerId);
    if (!s.openNotified) return;
    if (allChannelsOpen(s)) return;
    s.openNotified = false;
    if (handlers.onClose) handlers.onClose(id);
  }

  function maxFilePacketSize(peerId) {
    var s = getSession(peerId);
    var max = FILE_PACKET_FALLBACK;
    try {
      if (s.pc && s.pc.sctp && s.pc.sctp.maxMessageSize) {
        max = Number(s.pc.sctp.maxMessageSize) || FILE_PACKET_FALLBACK;
      }
    } catch (e) {}
    return Math.min(FILE_PACKET_MAX, Math.max(1024, max));
  }

  function getSession(peerId) {
    var id = resolvePeerId(peerId);
    if (!sessions[id]) sessions[id] = makeSession();
    return sessions[id];
  }

  function mediaSession(peerId) {
    return getSession(peerId != null ? peerId : mediaPeerId);
  }

  function stopStream(stream) {
    if (!stream) return;
    var tracks = stream.getTracks ? stream.getTracks() : [];
    for (var i = 0; i < tracks.length; i++) {
      try {
        tracks[i].stop();
      } catch (e) {}
    }
  }

  function ensureRemoteStream(s) {
    if (!s.remoteStream) {
      if (typeof MediaStream === "function") {
        try {
          s.remoteStream = new MediaStream();
        } catch (e) {
          s.remoteStream = null;
        }
      }
      if (!s.remoteStream) {
        s.remoteStream = {
          _tracks: [],
          getTracks: function () {
            return this._tracks;
          },
          addTrack: function (t) {
            this._tracks.push(t);
          },
        };
      }
    }
    return s.remoteStream;
  }

  function setIcePreset(id) {
    var preset = ICE_PRESETS[id] || ICE_PRESETS.public;
    icePresetId = preset.id;
    iceConfig = { iceServers: cloneServers(preset.iceServers) };
    iceWaitMs = preset.iceWaitMs;
    return icePresetId;
  }

  function setIceWaitMs(ms) {
    iceWaitMs = Math.max(0, Number(ms) || 0);
  }

  function listIcePresets() {
    return Object.keys(ICE_PRESETS).map(function (id) {
      return { id: ICE_PRESETS[id].id, label: ICE_PRESETS[id].label };
    });
  }

  function encodeBundle(obj) {
    var json = typeof obj === "string" ? obj : JSON.stringify(obj);
    try {
      return (
        "wu1:" +
        btoa(unescape(encodeURIComponent(json)))
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(new RegExp("=+$"), "")
      );
    } catch (e) {
      return json;
    }
  }

  function decodePayload(raw) {
    var text = String(raw || "").trim();
    if (!text) throw new Error("empty signaling paste");
    if (text.indexOf("wu1:") === 0) {
      var b64 = text.slice(4).replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      text = decodeURIComponent(escape(atob(b64)));
    }
    var bundle;
    try {
      bundle = JSON.parse(text);
    } catch (e) {
      throw new Error("invalid signaling JSON");
    }
    if (!bundle || typeof bundle !== "object" || !bundle.sdp) {
      throw new Error("signaling bundle missing sdp");
    }
    return bundle;
  }

  function parseBundle(raw) {
    return decodePayload(raw);
  }

  function attachIceListener(s, connection) {
    s.ice = [];
    connection.onicecandidate = function (ev) {
      if (ev.candidate) {
        s.ice.push({
          candidate: ev.candidate.candidate,
          sdpMid: ev.candidate.sdpMid,
          sdpMLineIndex: ev.candidate.sdpMLineIndex,
        });
      }
    };
  }

  function waitIceComplete(s) {
    if (!s.pc) return Promise.reject(new Error("no local session"));
    if (s.pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise(function (resolve) {
      var t = setTimeout(resolve, iceWaitMs);
      var check = function () {
        if (s.pc && s.pc.iceGatheringState === "complete") {
          clearTimeout(t);
          s.pc.onicegatheringstatechange = null;
          resolve();
        }
      };
      s.pc.onicegatheringstatechange = check;
      check();
    });
  }

  function localBundle(s, type) {
    return {
      type: type,
      sdp: s.pc.localDescription.sdp,
      ice: s.ice.slice(),
    };
  }

  function applyRemote(s, bundleJson) {
    var bundle =
      typeof bundleJson === "string" ? parseBundle(bundleJson) : bundleJson;
    return s.pc
      .setRemoteDescription({ type: bundle.type, sdp: bundle.sdp })
      .then(function () {
        var chain = Promise.resolve();
        (bundle.ice || []).forEach(function (c) {
          chain = chain.then(function () {
            return s.pc.addIceCandidate({
              candidate: c.candidate,
              sdpMid: c.sdpMid != null ? c.sdpMid : null,
              sdpMLineIndex: c.sdpMLineIndex != null ? c.sdpMLineIndex : null,
            });
          });
        });
        return chain;
      });
  }

  function wireChatChannel(s, channel, peerId) {
    var id = resolvePeerId(peerId);
    s.dc = channel;
    s.dc.binaryType = "arraybuffer";
    s.dc.onopen = function () {
      maybeNotifyOpen(s, id);
    };
    s.dc.onclose = function () {
      maybeNotifyClose(s, id);
    };
    s.dc.onmessage = function (ev) {
      var text = typeof ev.data === "string" ? ev.data : "";
      s.pending.push(text);
      if (handlers.onMessage) handlers.onMessage(text, id);
    };
    if (channelOpen(s.dc)) maybeNotifyOpen(s, id);
  }

  function wireFileChannel(s, channel, peerId) {
    var id = resolvePeerId(peerId);
    s.fileDc = channel;
    s.fileDc.binaryType = "arraybuffer";
    s.fileMsgChain = Promise.resolve();
    s.fileDc.onopen = function () {
      maybeNotifyOpen(s, id);
    };
    s.fileDc.onclose = function () {
      maybeNotifyClose(s, id);
    };
    s.fileDc.onmessage = function (ev) {
      var data = ev.data;
      if (data == null) return;
      if (typeof Blob !== "undefined" && data instanceof Blob) {
        // Serialize Blob→ArrayBuffer so message order is preserved.
        s.fileMsgChain = s.fileMsgChain
          .then(function () {
            return data.arrayBuffer();
          })
          .then(function (buf) {
            if (handlers.onFile) handlers.onFile(buf, id);
          })
          .catch(function () {});
        return;
      }
      if (handlers.onFile) handlers.onFile(data, id);
    };
    if (channelOpen(s.fileDc)) maybeNotifyOpen(s, id);
  }

  function wireProgressChannel(s, channel, peerId) {
    var id = resolvePeerId(peerId);
    s.progressDc = channel;
    s.progressDc.binaryType = "arraybuffer";
    s.progressDc.onopen = function () {
      maybeNotifyOpen(s, id);
    };
    s.progressDc.onclose = function () {
      maybeNotifyClose(s, id);
    };
    s.progressDc.onmessage = function (ev) {
      var data = ev.data;
      var text = "";
      if (typeof data === "string") {
        text = data;
      } else if (data && typeof ArrayBuffer !== "undefined" && data instanceof ArrayBuffer) {
        try {
          text = new TextDecoder("utf-8").decode(data);
        } catch (e) {
          text = "";
        }
      } else if (
        data &&
        typeof Uint8Array !== "undefined" &&
        ArrayBuffer.isView &&
        ArrayBuffer.isView(data)
      ) {
        try {
          text = new TextDecoder("utf-8").decode(data);
        } catch (e) {
          text = "";
        }
      } else if (
        typeof Blob !== "undefined" &&
        data instanceof Blob
      ) {
        data.text().then(function (s) {
          if (s && handlers.onProgress) handlers.onProgress(s, id);
        }).catch(function () {});
        return;
      }
      if (!text) return;
      if (handlers.onProgress) handlers.onProgress(text, id);
    };
    if (channelOpen(s.progressDc)) maybeNotifyOpen(s, id);
  }

  function wireChannelByLabel(s, channel, peerId) {
    var label = channel && channel.label ? String(channel.label) : CHANNEL_CHAT;
    if (label === CHANNEL_FILE) {
      wireFileChannel(s, channel, peerId);
      return;
    }
    if (label === CHANNEL_PROGRESS) {
      wireProgressChannel(s, channel, peerId);
      return;
    }
    wireChatChannel(s, channel, peerId);
  }

  /** @deprecated use wireChannelByLabel */
  function wireChannel(s, channel, peerId) {
    wireChannelByLabel(s, channel, peerId);
  }

  function createAppChannels(s, peerId) {
    var id = resolvePeerId(peerId);
    wireChatChannel(s, s.pc.createDataChannel(CHANNEL_CHAT), id);
    wireFileChannel(s, s.pc.createDataChannel(CHANNEL_FILE), id);
    wireProgressChannel(s, s.pc.createDataChannel(CHANNEL_PROGRESS), id);
  }

  function wirePcMedia(s, connection, peerId) {
    var id = resolvePeerId(peerId);
    connection.ontrack = function (ev) {
      var remote = ensureRemoteStream(s);
      var track = ev.track;
      if (track && remote.addTrack) {
        try {
          remote.addTrack(track);
        } catch (e) {}
      }
      if (handlers.onTrack) handlers.onTrack(remote, id);
    };
  }

  function closeChannel(ch) {
    if (!ch) return;
    try {
      ch.close();
    } catch (e) {}
  }

  function resetSession(s) {
    stopStream(s.localStream);
    stopStream(s.shareStream);
    s.localStream = null;
    s.shareStream = null;
    s.remoteStream = null;
    s.makingOffer = false;
    s.ignoreOffer = false;
    s.polite = false;
    s.openNotified = false;
    closeChannel(s.dc);
    closeChannel(s.fileDc);
    closeChannel(s.progressDc);
    if (s.pc) {
      try {
        s.pc.close();
      } catch (e) {}
    }
    s.pc = null;
    s.dc = null;
    s.fileDc = null;
    s.progressDc = null;
    s.ice = [];
    s.pending.length = 0;
  }

  function resetPeer(peerId) {
    var id = resolvePeerId(peerId);
    if (sessions[id]) {
      resetSession(sessions[id]);
      delete sessions[id];
    }
    if (mediaPeerId === id) mediaPeerId = DEFAULT_PEER;
  }

  function reset(peerId) {
    if (arguments.length > 0 && peerId != null) {
      resetPeer(peerId);
      return;
    }
    Object.keys(sessions).forEach(function (id) {
      resetSession(sessions[id]);
    });
    sessions = {};
    mediaPeerId = DEFAULT_PEER;
  }

  function renameSession(fromId, toId) {
    fromId = resolvePeerId(fromId);
    toId = resolvePeerId(toId);
    if (fromId === toId) return toId;
    if (!sessions[fromId]) return toId;
    if (sessions[toId]) resetPeer(toId);
    sessions[toId] = sessions[fromId];
    delete sessions[fromId];
    if (mediaPeerId === fromId) mediaPeerId = toId;
    var s = sessions[toId];
    if (s && s.dc) wireChatChannel(s, s.dc, toId);
    if (s && s.fileDc) wireFileChannel(s, s.fileDc, toId);
    if (s && s.progressDc) wireProgressChannel(s, s.progressDc, toId);
    if (s && s.pc) wirePcMedia(s, s.pc, toId);
    return toId;
  }

  function setMediaPeer(peerId) {
    mediaPeerId = resolvePeerId(peerId);
    return mediaPeerId;
  }

  function setHandlers(next) {
    next = next || {};
    if (next.onMessage) handlers.onMessage = next.onMessage;
    if (next.onOpen) handlers.onOpen = next.onOpen;
    if (next.onClose) handlers.onClose = next.onClose;
    if (next.onTrack) handlers.onTrack = next.onTrack;
    if (next.onFile) handlers.onFile = next.onFile;
    if (next.onProgress) handlers.onProgress = next.onProgress;
    Object.keys(sessions).forEach(function (id) {
      var s = sessions[id];
      if (s) {
        s.openNotified = false;
        maybeNotifyOpen(s, id);
      }
    });
  }

  function createInvite(peerId) {
    requireRtc();
    var id = resolvePeerId(peerId);
    resetPeer(id);
    var s = getSession(id);
    mediaPeerId = id;
    s.polite = false;
    s.pc = new RTCPeerConnection(iceConfig);
    attachIceListener(s, s.pc);
    wirePcMedia(s, s.pc, id);
    createAppChannels(s, id);
    return s.pc
      .createOffer()
      .then(function (offer) {
        return s.pc.setLocalDescription(offer);
      })
      .then(function () {
        return waitIceComplete(s);
      })
      .then(function () {
        return encodeBundle(localBundle(s, "offer"));
      });
  }

  function acceptInvite(raw, peerId) {
    requireRtc();
    var bundle = parseBundle(raw);
    if (bundle.type !== "offer") {
      throw new Error("expected an offer invite");
    }
    var id = resolvePeerId(peerId);
    resetPeer(id);
    var s = getSession(id);
    mediaPeerId = id;
    s.polite = true;
    s.pc = new RTCPeerConnection(iceConfig);
    attachIceListener(s, s.pc);
    wirePcMedia(s, s.pc, id);
    s.pc.ondatachannel = function (ev) {
      wireChannelByLabel(s, ev.channel, id);
    };
    return applyRemote(s, bundle)
      .then(function () {
        return s.pc.createAnswer();
      })
      .then(function (answer) {
        return s.pc.setLocalDescription(answer);
      })
      .then(function () {
        return waitIceComplete(s);
      })
      .then(function () {
        return encodeBundle(localBundle(s, "answer"));
      });
  }

  function acceptReply(raw, peerId) {
    requireRtc();
    var s = getSession(peerId);
    if (!s.pc) throw new Error("no local session — create an invite first");
    var bundle = parseBundle(raw);
    if (bundle.type !== "answer") {
      throw new Error("expected an answer reply");
    }
    return applyRemote(s, bundle);
  }

  function send(text, peerId) {
    var s = getSession(peerId);
    if (!channelOpen(s.dc)) {
      throw new Error("data channel is not open");
    }
    s.dc.send(String(text));
  }

  function sendFile(buffer, peerId) {
    var s = getSession(peerId);
    if (!channelOpen(s.fileDc)) {
      throw new Error("file data channel is not open");
    }
    s.fileDc.send(buffer);
  }

  function sendProgress(text, peerId) {
    var s = getSession(peerId);
    if (!channelOpen(s.progressDc)) {
      throw new Error("file-progress data channel is not open");
    }
    s.progressDc.send(String(text));
  }

  function fileBufferedAmount(peerId) {
    var s = getSession(peerId);
    return s.fileDc ? Number(s.fileDc.bufferedAmount) || 0 : 0;
  }

  function waitFileBufferedAmountLow(peerId, threshold, timeoutMs) {
    var s = getSession(peerId);
    if (!s.fileDc) {
      return Promise.reject(new Error("no file data channel"));
    }
    var limit = Math.max(0, Number(threshold) || FILE_BUFFERED_DEFAULT);
    if (s.fileDc.bufferedAmount <= limit) {
      return Promise.resolve(s.fileDc.bufferedAmount);
    }
    return new Promise(function (resolve) {
      var wait = Math.max(0, Number(timeoutMs) || 8000);
      var t = setTimeout(function () {
        s.fileDc.removeEventListener("bufferedamountlow", onLow);
        resolve(s.fileDc.bufferedAmount);
      }, wait);
      var onLow = function () {
        if (s.fileDc.bufferedAmount <= limit) {
          clearTimeout(t);
          s.fileDc.removeEventListener("bufferedamountlow", onLow);
          resolve(s.fileDc.bufferedAmount);
        }
      };
      s.fileDc.bufferedAmountLowThreshold = limit;
      s.fileDc.addEventListener("bufferedamountlow", onLow);
    });
  }

  function isOpen(peerId) {
    var s = sessions[resolvePeerId(peerId)];
    return !!(s && allChannelsOpen(s));
  }

  function status(peerId) {
    if (peerId == null || peerId === "") {
      var ids = Object.keys(sessions);
      for (var i = 0; i < ids.length; i++) {
        if (sessions[ids[i]] && sessions[ids[i]].pc) {
          return status(ids[i]);
        }
      }
      return {
        hasSession: false,
        open: false,
        dataChannel: "none",
        fileChannel: "none",
        progressChannel: "none",
        iceGathering: "none",
      };
    }
    var s = sessions[resolvePeerId(peerId)];
    if (!s || !s.pc) {
      return {
        hasSession: false,
        open: false,
        dataChannel: "none",
        fileChannel: "none",
        progressChannel: "none",
        iceGathering: "none",
      };
    }
    return {
      hasSession: true,
      open: allChannelsOpen(s),
      dataChannel: s.dc ? s.dc.readyState : "none",
      fileChannel: s.fileDc ? s.fileDc.readyState : "none",
      progressChannel: s.progressDc ? s.progressDc.readyState : "none",
      iceGathering: s.pc.iceGatheringState,
      polite: s.polite,
    };
  }

  function getLocalStream(peerId) {
    var s = mediaSession(peerId);
    return s && s.localStream;
  }

  function getRemoteStream(peerId) {
    var s = mediaSession(peerId);
    return s ? ensureRemoteStream(s) : null;
  }

  function getShareStream(peerId) {
    var s = mediaSession(peerId);
    return s && s.shareStream;
  }

  function addOrReplaceKind(s, stream, kind) {
    var track = stream.getTracks().find(function (t) {
      return t.kind === kind;
    });
    if (!track) return Promise.resolve();
    var senders = s.pc.getSenders ? s.pc.getSenders() : [];
    var existing = senders.find(function (sender) {
      return sender.track && sender.track.kind === kind;
    });
    if (existing && existing.replaceTrack) {
      return existing.replaceTrack(track);
    }
    if (s.pc.addTrack) s.pc.addTrack(track, stream);
    return Promise.resolve();
  }

  function startMicCam(opts, peerId) {
    var id = resolvePeerId(peerId != null ? peerId : mediaPeerId);
    mediaPeerId = id;
    var s = getSession(id);
    if (!s.pc) return Promise.reject(new Error("no local session"));
    var audio = !opts || opts.audio !== false;
    var video = !!(opts && opts.video);
    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      return Promise.reject(new Error("getUserMedia is not available"));
    }
    return navigator.mediaDevices
      .getUserMedia({ audio: audio, video: video })
      .then(function (stream) {
        if (s.localStream) stopStream(s.localStream);
        s.localStream = stream;
        var chain = Promise.resolve();
        if (audio) {
          chain = chain.then(function () {
            return addOrReplaceKind(s, stream, "audio");
          });
        }
        if (video) {
          chain = chain.then(function () {
            return addOrReplaceKind(s, stream, "video");
          });
        }
        return chain;
      });
  }

  function startShare(peerId) {
    var s = mediaSession(peerId);
    if (!s.pc) return Promise.reject(new Error("no local session"));
    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== "function"
    ) {
      return Promise.reject(new Error("getDisplayMedia is not available"));
    }
    return navigator.mediaDevices
      .getDisplayMedia({ video: true, audio: false })
      .then(function (stream) {
        stopStream(s.shareStream);
        s.shareStream = stream;
        var track = stream.getVideoTracks()[0];
        if (track && s.pc.addTrack) s.pc.addTrack(track, stream);
      });
  }

  function stopShare(peerId) {
    var s = mediaSession(peerId);
    stopStream(s.shareStream);
    s.shareStream = null;
    return Promise.resolve();
  }

  function stopMedia(peerId) {
    var s = mediaSession(peerId);
    if (s.pc && s.pc.getSenders) {
      s.pc.getSenders().forEach(function (sender) {
        if (sender.track) {
          try {
            sender.track.stop();
          } catch (e) {}
          if (sender.replaceTrack) {
            try {
              sender.replaceTrack(null);
            } catch (e2) {}
          }
        }
      });
    }
    stopStream(s.localStream);
    stopStream(s.shareStream);
    s.localStream = null;
    s.shareStream = null;
    s.remoteStream = null;
    return Promise.resolve();
  }

  function setMicEnabled(enabled, peerId) {
    var s = mediaSession(peerId);
    if (s.localStream) {
      s.localStream.getAudioTracks().forEach(function (t) {
        t.enabled = !!enabled;
      });
    }
  }

  function setCamEnabled(enabled, peerId) {
    var s = mediaSession(peerId);
    if (s.localStream) {
      s.localStream.getVideoTracks().forEach(function (t) {
        t.enabled = !!enabled;
      });
    }
  }

  function renegotiateOffer(peerId) {
    var s = mediaSession(peerId);
    if (!s.pc) return Promise.reject(new Error("no local session"));
    s.makingOffer = true;
    attachIceListener(s, s.pc);
    return s.pc
      .createOffer()
      .then(function (offer) {
        return s.pc.setLocalDescription(offer);
      })
      .then(function () {
        return waitIceComplete(s);
      })
      .then(function () {
        return encodeBundle(localBundle(s, "offer"));
      })
      .finally(function () {
        s.makingOffer = false;
      });
  }

  function acceptRemoteSdp(raw, peerId) {
    var s = mediaSession(peerId);
    if (!s.pc) return Promise.reject(new Error("no local session"));
    var bundle = parseBundle(raw);
    var offerCollision =
      bundle.type === "offer" &&
      (s.makingOffer || (s.pc.signalingState && s.pc.signalingState !== "stable"));
    s.ignoreOffer = !s.polite && offerCollision;
    if (s.ignoreOffer) {
      return Promise.resolve({ ignored: true });
    }
    var chain = Promise.resolve();
    if (offerCollision && s.polite && s.pc.setLocalDescription) {
      chain = chain.then(function () {
        return s.pc.setLocalDescription({ type: "rollback" });
      });
    }
    return chain
      .then(function () {
        return applyRemote(s, bundle);
      })
      .then(function () {
        if (bundle.type !== "offer") return { ok: true };
        attachIceListener(s, s.pc);
        return s.pc
          .createAnswer()
          .then(function (answer) {
            return s.pc.setLocalDescription(answer);
          })
          .then(function () {
            return waitIceComplete(s);
          })
          .then(function () {
            return encodeBundle(localBundle(s, "answer"));
          });
      });
  }

  return {
    DEFAULT_PEER: DEFAULT_PEER,
    CHANNEL_CHAT: CHANNEL_CHAT,
    CHANNEL_FILE: CHANNEL_FILE,
    CHANNEL_PROGRESS: CHANNEL_PROGRESS,
    ICE_PRESETS: ICE_PRESETS,
    setIcePreset: setIcePreset,
    setIceWaitMs: setIceWaitMs,
    listIcePresets: listIcePresets,
    encodeBundle: encodeBundle,
    parseBundle: parseBundle,
    createInvite: createInvite,
    acceptInvite: acceptInvite,
    acceptReply: acceptReply,
    send: send,
    sendFile: sendFile,
    sendProgress: sendProgress,
    fileBufferedAmount: fileBufferedAmount,
    waitFileBufferedAmountLow: waitFileBufferedAmountLow,
    maxFilePacketSize: maxFilePacketSize,
    isOpen: isOpen,
    status: status,
    setHandlers: setHandlers,
    reset: reset,
    resetPeer: resetPeer,
    renameSession: renameSession,
    setMediaPeer: setMediaPeer,
    startMicCam: startMicCam,
    startShare: startShare,
    stopShare: stopShare,
    stopMedia: stopMedia,
    setMicEnabled: setMicEnabled,
    setCamEnabled: setCamEnabled,
    renegotiateOffer: renegotiateOffer,
    acceptRemoteSdp: acceptRemoteSdp,
    getLocalStream: getLocalStream,
    getRemoteStream: getRemoteStream,
    getShareStream: getShareStream,
  };
});

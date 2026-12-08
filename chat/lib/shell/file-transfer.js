BP.module(
  "chat/lib/shell/file-transfer",
  ["chat/lib/frames", "chat/lib/messages"],
  function (frames, messagesLib) {
    var createFileMessage = messagesLib.createFileMessage;
    var updateAttachmentPhase = messagesLib.updateAttachmentPhase;
    var newId = messagesLib.newId;

    var MAGIC = [0x44, 0x49, 0x4d, 0x46]; // DIMF
    var VERSION = 1;
    var HEADER_FIXED = 4 + 1 + 1 + 8; // magic + ver + idLen + offset

    var IMAGE_EXT_MIME = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      avif: "image/avif",
      bmp: "image/bmp",
      ico: "image/x-icon",
      heic: "image/heic",
      heif: "image/heif",
    };

    function mimeFromName(name) {
      var n = String(name || "").toLowerCase();
      var dot = n.lastIndexOf(".");
      if (dot < 0) return "";
      return IMAGE_EXT_MIME[n.slice(dot + 1)] || "";
    }

    function resolveFileMime(fileOrMeta, name) {
      var raw =
        (fileOrMeta && (fileOrMeta.type || fileOrMeta.mime)) ||
        "";
      var mime = String(raw || "").trim();
      if (mime && mime !== "application/octet-stream") return mime;
      return mimeFromName(name || (fileOrMeta && fileOrMeta.name)) ||
        mime ||
        "application/octet-stream";
    }

    function writeUint64BE(view, offset, value) {
      var hi = Math.floor(value / 0x100000000);
      var lo = value >>> 0;
      view.setUint32(offset, hi);
      view.setUint32(offset + 4, lo);
    }

    function readUint64BE(view, offset) {
      var hi = view.getUint32(offset);
      var lo = view.getUint32(offset + 4);
      return hi * 0x100000000 + lo;
    }

    function encodePacket(fileId, byteOffset, payload) {
      var idBytes = new TextEncoder().encode(String(fileId));
      if (idBytes.length > 255) {
        throw new Error("file id too long");
      }
      var headerLen = HEADER_FIXED + idBytes.length;
      var out = new Uint8Array(headerLen + payload.byteLength);
      out[0] = MAGIC[0];
      out[1] = MAGIC[1];
      out[2] = MAGIC[2];
      out[3] = MAGIC[3];
      out[4] = VERSION;
      out[5] = idBytes.length;
      out.set(idBytes, 6);
      var view = new DataView(out.buffer, out.byteOffset, out.byteLength);
      writeUint64BE(view, 6 + idBytes.length, byteOffset);
      out.set(
        payload instanceof Uint8Array ? payload : new Uint8Array(payload),
        headerLen,
      );
      return out.buffer;
    }

    function decodePacket(buffer) {
      var bytes =
        buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
      if (bytes.length < HEADER_FIXED) return null;
      if (
        bytes[0] !== MAGIC[0] ||
        bytes[1] !== MAGIC[1] ||
        bytes[2] !== MAGIC[2] ||
        bytes[3] !== MAGIC[3]
      ) {
        return null;
      }
      if (bytes[4] !== VERSION) return null;
      var idLen = bytes[5];
      if (bytes.length < HEADER_FIXED + idLen) return null;
      var id = new TextDecoder().decode(bytes.subarray(6, 6 + idLen));
      var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      var offset = readUint64BE(view, 6 + idLen);
      var payloadStart = HEADER_FIXED + idLen;
      return {
        id: id,
        offset: offset,
        payload: bytes.subarray(payloadStart),
      };
    }

    var SPEED_POLL_MS = 1000;
    var ACK_STALL_MS = 3000;

    function percentOf(done, total) {
      if (!total) return 0;
      return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
    }

    function nextWindowSize(current, rttMs) {
      var min = frames.fileWindowMin();
      var max = frames.fileWindowMax();
      var size = current;
      if (rttMs < frames.fileRttGrowMs()) {
        size = Math.min(max, Math.floor(size * 1.5) || min);
      } else if (rttMs > frames.fileRttShrinkMs()) {
        size = Math.max(min, Math.floor(size / 2) || min);
      }
      return Math.max(min, Math.min(max, size));
    }

    function estimateEtaSecs(bytesDone, bytesTotal, speedBps) {
      var remaining = Math.max(0, (Number(bytesTotal) || 0) - (Number(bytesDone) || 0));
      var speed = Number(speedBps) || 0;
      if (!remaining) return 0;
      if (speed < 1) return null;
      return Math.max(1, Math.ceil(remaining / speed));
    }

    /**
     * Polls ~1/s: measures instantaneous throughput, EMA-smoothes it, and
     * derives ETA from remaining bytes / speed.
     */
    function createSpeedTracker(onTick) {
      var meters = {};

      function publish(id) {
        var m = meters[id];
        if (!m || typeof onTick !== "function") return;
        onTick(
          id,
          Object.assign({}, m.base, {
            bytesDone: m.bytes,
            bytesTotal: m.total,
            progress: percentOf(m.bytes, m.total),
            speedBps: Math.round(m.speedBps),
            etaSecs: m.etaSecs,
          }),
        );
      }

      function tick(id) {
        var m = meters[id];
        if (!m) return;
        var now = Date.now();
        var dt = Math.max(0.001, (now - m.lastMs) / 1000);
        var delta = Math.max(0, m.bytes - m.lastBytes);
        var inst = delta / dt;
        m.speedBps = m.speedBps > 0 ? m.speedBps * 0.6 + inst * 0.4 : inst;
        m.lastBytes = m.bytes;
        m.lastMs = now;
        m.etaSecs = estimateEtaSecs(m.bytes, m.total, m.speedBps);
        publish(id);
      }

      function start(id, base) {
        stop(id);
        var bytes = Number(base && base.bytesDone) || 0;
        var total = Number(base && base.bytesTotal) || 0;
        meters[id] = {
          bytes: bytes,
          total: total,
          lastBytes: bytes,
          lastMs: Date.now(),
          speedBps: 0,
          etaSecs: null,
          base: Object.assign({}, base || {}),
          timer: setInterval(function () {
            tick(id);
          }, SPEED_POLL_MS),
        };
        publish(id);
      }

      function update(id, bytesDone, patch) {
        var m = meters[id];
        if (!m) return;
        m.bytes = Number(bytesDone) || 0;
        if (patch) {
          m.base = Object.assign({}, m.base, patch);
          if (patch.bytesTotal != null) m.total = Number(patch.bytesTotal) || m.total;
        }
        m.etaSecs = estimateEtaSecs(m.bytes, m.total, m.speedBps);
        publish(id);
      }

      function stop(id) {
        var m = meters[id];
        if (!m) return;
        if (m.timer) clearInterval(m.timer);
        delete meters[id];
      }

      function stopAll() {
        Object.keys(meters).forEach(stop);
      }

      return {
        start: start,
        update: update,
        stop: stop,
        stopAll: stopAll,
        SPEED_POLL_MS: SPEED_POLL_MS,
      };
    }

    /**
     * @param {{
     *   canCompose: Function,
     *   patchMessages: Function,
     *   patchMessagesForPeer: Function,
     *   setTransferProgress: Function,
     *   clearTransferProgress: Function,
     *   getBlobUrl: Function,
     *   setBlobUrl: Function,
     *   revokeBlobUrl: Function,
     *   sendProgress: Function,
     *   sendFile: Function,
     *   waitBufferedLow: Function,
     *   maxPacketSize: Function,
     *   resolvePeerId: Function,
     * }} deps
     */
    function createFileTransfer(deps) {
      var outgoing = null;
      var incoming = {};
      var cancelled = {};
      var pendingPackets = {};
      var disposed = false;
      var speed = createSpeedTracker(function (id, patch) {
        if (disposed) return;
        if (typeof deps.setTransferProgress === "function") {
          deps.setTransferProgress(id, patch);
        }
      });

      function peerIdOrActive() {
        return typeof deps.resolvePeerId === "function"
          ? deps.resolvePeerId()
          : null;
      }

      function setProgress(id, patch) {
        if (disposed) return;
        if (typeof deps.setTransferProgress === "function") {
          deps.setTransferProgress(id, patch);
        }
      }

      function clearProgress(id) {
        speed.stop(id);
        if (typeof deps.clearTransferProgress === "function") {
          deps.clearTransferProgress(id);
        }
      }

      function beginLiveProgress(id, patch) {
        if (disposed) return;
        speed.start(id, patch);
      }

      function liveBytes(id, bytesDone, patch) {
        if (disposed) return;
        speed.update(id, bytesDone, patch);
      }

      function clearAckStall() {
        if (outgoing && outgoing.ackTimer) {
          clearTimeout(outgoing.ackTimer);
          outgoing.ackTimer = null;
        }
      }

      function armAckStall(job) {
        clearAckStall();
        if (!job) return;
        job.ackTimer = setTimeout(function () {
          if (!outgoing || outgoing.id !== job.id || !outgoing.waitingAck) {
            return;
          }
          failTransfer(job.peerId, job.id, "ack stall", true);
        }, ACK_STALL_MS);
      }

      function patchPeer(peerId, updater) {
        if (typeof deps.patchMessagesForPeer === "function") {
          deps.patchMessagesForPeer(updater, peerId);
          return;
        }
        deps.patchMessages(updater);
      }

      function markMessage(peerId, id, phase, progress, extra) {
        patchPeer(peerId, function (list) {
          return list.map(function (m) {
            if (m.id !== id) return m;
            var next = updateAttachmentPhase(m, phase, progress);
            if (extra) {
              next.attachment = Object.assign({}, next.attachment, extra);
            }
            return next;
          });
        });
      }

      function failTransfer(peerId, id, message, notifyPeer) {
        if (outgoing && outgoing.id === id) {
          clearAckStall();
          outgoing = null;
        }
        delete incoming[id];
        delete pendingPackets[id];
        markMessage(peerId, id, "failed", 0);
        clearProgress(id);
        if (typeof deps.revokeBlobUrl === "function") {
          deps.revokeBlobUrl(id);
        }
        if (notifyPeer !== false) {
          try {
            deps.sendProgress(frames.fileError(id, message), peerId);
          } catch (e) {}
        }
      }

      function failPeer(peerId) {
        var id = peerId != null ? String(peerId) : "";
        if (outgoing && String(outgoing.peerId) === id) {
          failTransfer(outgoing.peerId, outgoing.id, "disconnected", false);
        }
        Object.keys(incoming).forEach(function (fileId) {
          var entry = incoming[fileId];
          if (entry && String(entry.peerId) === id) {
            failTransfer(entry.peerId, fileId, "disconnected", false);
          }
        });
      }

      function dispose() {
        disposed = true;
        clearAckStall();
        speed.stopAll();
        outgoing = null;
        incoming = {};
        pendingPackets = {};
      }

      function applyPacketToEntry(entry, packet) {
        if (!entry || entry.finalized) return;
        var payload = packet.payload;
        if (!payload || !payload.byteLength) return;
        if (packet.offset < entry.bytesReceived) return;
        if (packet.offset > entry.bytesReceived) return;
        var copy = payload.slice ? payload.slice() : new Uint8Array(payload);
        entry.parts.push(copy);
        entry.bytesReceived += copy.byteLength;
        liveBytes(packet.id, entry.bytesReceived, {
          phase: "receiving",
          name: entry.name,
          mime: entry.mime,
        });
        maybeAck(packet.id);
        // Don't wait on the progress-channel `complete` frame — file + progress
        // are independent streams and complete can race ahead or lag.
        if (entry.bytesReceived >= entry.size) {
          finalizeIncoming(packet.id, entry.peerId);
        }
      }

      function flushPendingPackets(id) {
        var queued = pendingPackets[id];
        delete pendingPackets[id];
        if (!queued || !queued.length) return;
        queued.sort(function (a, b) {
          return a.offset - b.offset;
        });
        var entry = incoming[id];
        if (!entry) return;
        for (var i = 0; i < queued.length; i++) {
          applyPacketToEntry(entry, queued[i]);
        }
      }

      function handleAttach(fileMeta, fileObj) {
        if (
          !(typeof deps.canCompose === "function" ? deps.canCompose() : false)
        ) {
          return;
        }
        if (outgoing) return;

        var file = fileObj || fileMeta;
        var size = Number(file && file.size) || 0;
        var peerId = peerIdOrActive();
        var fileName = (file && file.name) || "file.bin";
        var mime = resolveFileMime(file, fileName);
        var msg = createFileMessage(
          {
            name: fileName,
            size: size,
            mime: mime,
          },
          "out",
        );

        // Native image types: keep a local blob URL so the sender can show a
        // thumbnail while transferring (receiver gets one on finalize).
        if (
          String(mime).indexOf("image/") === 0 &&
          file &&
          typeof URL !== "undefined" &&
          typeof URL.createObjectURL === "function"
        ) {
          try {
            var previewUrl = URL.createObjectURL(file);
            msg.attachment.url = previewUrl;
            if (typeof deps.setBlobUrl === "function") {
              deps.setBlobUrl(msg.id, previewUrl);
            }
          } catch (e) {}
        }

        if (size > frames.fileMaxBytes()) {
          msg.attachment.phase = "failed";
          msg.attachment.progress = 0;
          deps.patchMessages(function (list) {
            return list.concat([msg]);
          });
          if (msg.attachment.url && typeof deps.revokeBlobUrl === "function") {
            deps.revokeBlobUrl(msg.id);
          }
          return;
        }

        if (!file || typeof file.slice !== "function") {
          msg.attachment.phase = "failed";
          deps.patchMessages(function (list) {
            return list.concat([msg]);
          });
          if (msg.attachment.url && typeof deps.revokeBlobUrl === "function") {
            deps.revokeBlobUrl(msg.id);
          }
          return;
        }

        deps.patchMessages(function (list) {
          return list.concat([msg]);
        });

        outgoing = {
          id: msg.id,
          peerId: peerId,
          file: file,
          size: size,
          mime: msg.attachment.mime,
          name: msg.attachment.name,
          offset: 0,
          windowSize: frames.fileWindowStart(),
          waitingAck: false,
          windowStartMs: 0,
          windowEnd: 0,
          cancelled: false,
        };

        markMessage(peerId, msg.id, "sending", 0, { bytesDone: 0 });
        beginLiveProgress(msg.id, {
          phase: "sending",
          bytesDone: 0,
          bytesTotal: size,
          progress: 0,
          direction: "out",
          name: msg.attachment.name,
          mime: msg.attachment.mime,
        });

        try {
          deps.sendProgress(
            frames.fileOffer({
              id: msg.id,
              name: msg.attachment.name,
              mime: msg.attachment.mime,
              size: size,
            }),
            peerId,
          );
        } catch (e) {
          failTransfer(peerId, msg.id, "send failed");
          return;
        }

        pumpOutgoing();
      }

      function packetPayloadBudget(peerId) {
        var maxPacket =
          typeof deps.maxPacketSize === "function"
            ? deps.maxPacketSize(peerId)
            : 64 * 1024;
        var idOverhead = 36;
        return Math.max(1024, maxPacket - (HEADER_FIXED + idOverhead));
      }

      function pumpOutgoing() {
        if (!outgoing || outgoing.waitingAck || outgoing.cancelled) return;
        var job = outgoing;
        var peerId = job.peerId;
        if (job.offset >= job.size) {
          clearAckStall();
          try {
            deps.sendProgress(frames.fileComplete(job.id), peerId);
          } catch (e) {}
          speed.stop(job.id);
          markMessage(peerId, job.id, "complete", 100, {
            bytesDone: job.size,
          });
          setProgress(job.id, {
            phase: "complete",
            bytesDone: job.size,
            bytesTotal: job.size,
            progress: 100,
            direction: "out",
            name: job.name,
            mime: job.mime,
            speedBps: 0,
            etaSecs: 0,
          });
          outgoing = null;
          return;
        }

        var remaining = job.size - job.offset;
        var windowBytes = Math.min(job.windowSize, remaining);
        var endOffset = job.offset + windowBytes;
        job.windowEnd = endOffset;
        job.windowStartMs = Date.now();
        job.waitingAck = true;
        armAckStall(job);

        try {
          deps.sendProgress(frames.fileWindow(job.id, endOffset), peerId);
        } catch (e) {
          failTransfer(peerId, job.id, "window failed");
          return;
        }

        var payloadBudget = packetPayloadBudget(peerId);
        var cursor = job.offset;

        function sendNextPacket() {
          if (!outgoing || outgoing.id !== job.id || outgoing.cancelled) {
            return Promise.resolve();
          }
          if (cursor >= endOffset) {
            return Promise.resolve();
          }
          var sliceLen = Math.min(payloadBudget, endOffset - cursor);
          var blob = job.file.slice(cursor, cursor + sliceLen);
          var offsetForPacket = cursor;
          cursor += sliceLen;

          var wait =
            typeof deps.waitBufferedLow === "function"
              ? deps.waitBufferedLow(peerId, payloadBudget * 2)
              : Promise.resolve();

          return wait
            .then(function () {
              return blob.arrayBuffer();
            })
            .then(function (buf) {
              if (!outgoing || outgoing.id !== job.id || outgoing.cancelled) {
                return;
              }
              var packet = encodePacket(job.id, offsetForPacket, buf);
              try {
                deps.sendFile(packet, peerId);
              } catch (e) {
                failTransfer(peerId, job.id, "send failed", false);
                return;
              }
              return sendNextPacket();
            })
            .catch(function () {
              failTransfer(peerId, job.id, "read failed");
            });
        }

        sendNextPacket();
      }

      function handleProgressFrame(frame, peerId) {
        if (!frame || frame.type !== "file") return;
        var id = String(frame.id || "");

        if (frame.action === "offer") {
          if (incoming[id] || cancelled[id]) return;
          if (Object.keys(incoming).length > 0) {
            try {
              deps.sendProgress(
                frames.fileError(id, "busy"),
                peerId,
              );
            } catch (e) {}
            return;
          }
          var size = Number(frame.size) || 0;
          if (size > frames.fileMaxBytes()) {
            try {
              deps.sendProgress(frames.fileError(id, "too large"), peerId);
            } catch (e) {}
            return;
          }
          var offerName = frame.name || "file.bin";
          incoming[id] = {
            peerId: peerId,
            name: offerName,
            mime: resolveFileMime(
              { mime: frame.mime, name: offerName },
              offerName,
            ),
            size: size,
            bytesReceived: 0,
            parts: [],
            windowEnd: 0,
            ackedThrough: 0,
          };
          var msg = createFileMessage(
            {
              name: incoming[id].name,
              mime: incoming[id].mime,
              size: size,
            },
            "in",
          );
          msg.id = id;
          msg.attachment.phase = "receiving";
          msg.attachment.progress = 0;
          msg.attachment.bytesDone = 0;
          patchPeer(peerId, function (list) {
            return list.concat([msg]);
          });
          beginLiveProgress(id, {
            phase: "receiving",
            bytesDone: 0,
            bytesTotal: size,
            progress: 0,
            direction: "in",
            name: incoming[id].name,
            mime: incoming[id].mime,
          });
          flushPendingPackets(id);
          return;
        }

        if (frame.action === "window") {
          var win = incoming[id];
          if (!win) return;
          win.windowEnd = Number(frame.endOffset) || win.windowEnd;
          maybeAck(id);
          return;
        }

        if (frame.action === "ack") {
          if (!outgoing || outgoing.id !== id) return;
          var bytesReceived = Number(frame.bytesReceived) || 0;
          var rtt = Date.now() - (outgoing.windowStartMs || Date.now());
          clearAckStall();
          outgoing.offset = Math.max(outgoing.offset, bytesReceived);
          outgoing.windowSize = nextWindowSize(outgoing.windowSize, rtt);
          outgoing.waitingAck = false;
          liveBytes(id, outgoing.offset, {
            phase: "sending",
            name: outgoing.name,
            mime: outgoing.mime,
          });
          pumpOutgoing();
          return;
        }

        if (frame.action === "complete") {
          finalizeIncoming(id, peerId);
          return;
        }

        if (frame.action === "cancel") {
          if (outgoing && outgoing.id === id) {
            clearAckStall();
            outgoing.cancelled = true;
            outgoing = null;
          }
          delete incoming[id];
          delete pendingPackets[id];
          cancelled[id] = true;
          markMessage(peerId, id, "cancelled", 0);
          clearProgress(id);
          if (typeof deps.revokeBlobUrl === "function") {
            deps.revokeBlobUrl(id);
          }
          return;
        }

        if (frame.action === "error") {
          if (outgoing && outgoing.id === id) {
            clearAckStall();
            outgoing = null;
          }
          delete incoming[id];
          delete pendingPackets[id];
          markMessage(peerId, id, "failed", 0);
          clearProgress(id);
        }
      }

      function maybeAck(id) {
        var entry = incoming[id];
        if (!entry) return;
        if (!entry.windowEnd) return;
        if (entry.bytesReceived < entry.windowEnd) return;
        if (entry.ackedThrough >= entry.windowEnd) return;
        entry.ackedThrough = entry.bytesReceived;
        try {
          deps.sendProgress(
            frames.fileAck(id, entry.bytesReceived),
            entry.peerId,
          );
        } catch (e) {}
        liveBytes(id, entry.bytesReceived, {
          phase: "receiving",
          name: entry.name,
          mime: entry.mime,
        });
      }

      function handleFilePacket(buffer, peerId) {
        var packet = decodePacket(buffer);
        if (!packet) return;
        if (cancelled[packet.id]) return;
        var entry = incoming[packet.id];
        if (!entry) {
          // Already finalized (blob ready) or unknown — don't queue forever.
          if (
            typeof deps.getBlobUrl === "function" &&
            deps.getBlobUrl(packet.id)
          ) {
            return;
          }
          if (!pendingPackets[packet.id]) pendingPackets[packet.id] = [];
          pendingPackets[packet.id].push(packet);
          return;
        }
        applyPacketToEntry(entry, packet);
      }

      function finalizeIncoming(id, peerId) {
        var entry = incoming[id];
        if (!entry || entry.finalized) return;
        if (entry.bytesReceived !== entry.size) {
          failTransfer(
            peerId || entry.peerId,
            id,
            "incomplete",
            false,
          );
          return;
        }
        entry.finalized = true;
        try {
          var blob = new Blob(entry.parts, { type: entry.mime });
          if (blob.size !== entry.size) {
            failTransfer(
              peerId || entry.peerId,
              id,
              "size mismatch",
              false,
            );
            return;
          }
          var url = URL.createObjectURL(blob);
          // Remove from incoming first so a late `complete` frame is a no-op.
          delete incoming[id];
          delete pendingPackets[id];
          if (typeof deps.setBlobUrl === "function") {
            deps.setBlobUrl(id, url);
          }
          speed.stop(id);
          // Persist url on the message so Download stays available even if the
          // live overlay map is cleared or re-rendered without blobUrlsRef.
          markMessage(peerId || entry.peerId, id, "complete", 100, {
            bytesDone: entry.size,
            url: url,
          });
          setProgress(id, {
            phase: "complete",
            bytesDone: entry.size,
            bytesTotal: entry.size,
            progress: 100,
            direction: "in",
            name: entry.name,
            mime: entry.mime,
            url: url,
            speedBps: 0,
            etaSecs: 0,
          });
        } catch (e) {
          failTransfer(peerId || entry.peerId, id, "assemble failed", false);
        }
      }

      function handleCancelFile(id) {
        id = String(id);
        var peerId = peerIdOrActive();
        if (outgoing && outgoing.id === id) {
          peerId = outgoing.peerId;
          clearAckStall();
          outgoing.cancelled = true;
          outgoing = null;
        }
        if (incoming[id]) {
          peerId = incoming[id].peerId || peerId;
          delete incoming[id];
        }
        delete pendingPackets[id];
        cancelled[id] = true;
        try {
          deps.sendProgress(frames.fileCancel(id), peerId);
        } catch (e) {}
        markMessage(peerId, id, "cancelled", 0);
        clearProgress(id);
        if (typeof deps.revokeBlobUrl === "function") {
          deps.revokeBlobUrl(id);
        }
      }

      function handleDownloadFile(id) {
        id = String(id);
        var progress =
          typeof deps.getTransferProgress === "function"
            ? deps.getTransferProgress(id)
            : null;
        var url =
          typeof deps.getBlobUrl === "function" ? deps.getBlobUrl(id) : null;
        if (!url && progress && progress.url) url = progress.url;
        if (!url && typeof deps.getMessageAttachmentUrl === "function") {
          url = deps.getMessageAttachmentUrl(id);
        }
        if (!url) return;
        var name =
          (progress && progress.name) ||
          (incoming[id] && incoming[id].name) ||
          "download.bin";
        if (
          (!progress || !progress.name) &&
          typeof deps.getMessageAttachmentName === "function"
        ) {
          name = deps.getMessageAttachmentName(id) || name;
        }
        var a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }

      return {
        handleAttach: handleAttach,
        handleCancelFile: handleCancelFile,
        handleDownloadFile: handleDownloadFile,
        handleProgressFrame: handleProgressFrame,
        handleFilePacket: handleFilePacket,
        failPeer: failPeer,
        dispose: dispose,
        /** @deprecated chat-path JSON chunks removed */
        handleInboundFileFrame: function (frame, peerId) {
          handleProgressFrame(frame, peerId);
        },
      };
    }

    return {
      encodePacket: encodePacket,
      decodePacket: decodePacket,
      nextWindowSize: nextWindowSize,
      percentOf: percentOf,
      estimateEtaSecs: estimateEtaSecs,
      createSpeedTracker: createSpeedTracker,
      SPEED_POLL_MS: SPEED_POLL_MS,
      ACK_STALL_MS: ACK_STALL_MS,
      createFileTransfer: createFileTransfer,
      mimeFromName: mimeFromName,
      resolveFileMime: resolveFileMime,
    };
  },
);

BP.module(
  "chat/lib/shell/frame-handler",
  ["chat/lib/frames", "chat/lib/messages", "chat/lib/pairing"],
  function (frames, messagesLib, pairing) {
    var createTextMessage = messagesLib.createTextMessage;
    var finishConnected = pairing.finishConnected;

    /**
     * @param {{
     *   getConnection: Function,
     *   setConnection: Function,
     *   patchMessages: Function,
     *   safeSend: Function,
     *   setPeerTyping: Function,
     *   handleCallFrame: Function,
     *   handleCallSdpFrame: Function,
     *   onHello?: Function,
     *   peerId?: string
     * }} deps
     */
    function createFrameHandler(deps) {
      return function handleFrame(raw, peerId) {
        var frame = frames.decode(raw);
        if (!frame) return;
        var id = peerId != null ? peerId : deps.peerId;

        if (frame.type === "hello") {
          var peerInfo = {
            id: String(frame.handle || "peer"),
            displayName: String(frame.displayName || "Peer"),
            handle: String(frame.handle || ""),
          };
          if (typeof deps.onHello === "function") {
            deps.onHello(peerInfo, id);
            return;
          }
          var cur = deps.getConnection();
          deps.setConnection(finishConnected(cur, peerInfo));
          return;
        }

        if (frame.type === "chat") {
          var msg = createTextMessage(frame.body || "", "in");
          msg.id = String(frame.id || msg.id);
          msg.createdAt = String(frame.createdAt || msg.createdAt);
          msg.status = "delivered";
          deps.patchMessages(function (list) {
            return list.concat([msg]);
          }, id);
          deps.safeSend(frames.receipt(msg.id, "delivered"), id);
          deps.safeSend(frames.receipt(msg.id, "read"), id);
          return;
        }

        if (frame.type === "typing") {
          deps.setPeerTyping(Boolean(frame.on), id);
          return;
        }

        if (frame.type === "receipt") {
          deps.patchMessages(function (list) {
            return list.map(function (m) {
              if (m.id !== frame.id) return m;
              return {
                ...m,
                status: frame.status === "read" ? "read" : "delivered",
              };
            });
          }, id);
          return;
        }

        if (frame.type === "call") {
          deps.handleCallFrame(frame, id);
          return;
        }

        if (frame.type === "callSdp") {
          deps.handleCallSdpFrame(frame, id);
          return;
        }

        // File transfer uses dedicated "file" / "file-progress" data channels.
        // Ignore legacy JSON file frames on the chat channel.
        if (frame.type === "file") {
          return;
        }
      };
    }

    return { createFrameHandler: createFrameHandler };
  },
);

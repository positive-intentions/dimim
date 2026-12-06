BP.module(
  "chat/lib/shell/pairing-actions",
  [
    "chat/lib/pairing",
    "chat/lib/mockData",
    "chat/lib/frames",
    "chat/lib/qr-payload",
  ],
  function (pairing, mock, frames, qrPayload) {
    var PHASES = pairing.PHASES;
    var afterProfileContinue = pairing.afterProfileContinue;
    var withInviteCode = pairing.withInviteCode;
    var withReplyCode = pairing.withReplyCode;
    var beginConnecting = pairing.beginConnecting;
    var disconnect = pairing.disconnect;
    var normalizeProfile = mock.normalizeProfile;

    /**
     * @param {{
     *   peer: object,
     *   safeSend: Function,
     *   getProfile: Function,
     *   getConnection: Function,
     *   setProfile: Function,
     *   setConnection: Function,
     *   setMinting: Function,
     *   setIncomingOpen: Function,
     *   helloSentRef: { current: boolean },
     *   unpairingRef?: { current: boolean },
     *   endCall: Function
     * }} deps
     */
    function createPairingActions(deps) {
      var mintingInFlight = false;

      function getPeerId() {
        return typeof deps.getPeerId === "function"
          ? deps.getPeerId()
          : "default";
      }

      function isHelloSent(id) {
        var cur = deps.helloSentRef.current;
        if (cur && typeof cur === "object" && !Array.isArray(cur)) {
          return Boolean(cur[id]);
        }
        return Boolean(cur);
      }

      function setHelloSent(id, value) {
        var cur = deps.helloSentRef.current;
        if (cur && typeof cur === "object" && !Array.isArray(cur)) {
          cur[id] = Boolean(value);
          return;
        }
        deps.helloSentRef.current = Boolean(value);
      }

      function peerHasSession() {
        try {
          var status = deps.peer.status && deps.peer.status(getPeerId());
          return !!(status && status.hasSession);
        } catch (e) {
          return false;
        }
      }

      function mintInvite(nextProfile) {
        if (mintingInFlight) return;
        mintingInFlight = true;
        deps.setMinting(true);
        var id = getPeerId();
        deps.peer.setIcePreset(nextProfile.icePreset || "public");
        deps.peer
          .createInvite(id)
          .then(function (code) {
            mintingInFlight = false;
            var cur = deps.getConnection();
            deps.setConnection({
              ...withInviteCode(cur, code),
              role: "offerer",
            });
            deps.setMinting(false);
          })
          .catch(function (err) {
            mintingInFlight = false;
            deps.setMinting(false);
            var cur = deps.getConnection();
            deps.setConnection({
              ...cur,
              statusBanner:
                "Failed to mint invite: " +
                (err && err.message ? err.message : String(err)),
            });
          });
      }

      /**
       * Mint a new invite when the pair screen needs a live RTC session.
       * Skips when minting, profile incomplete, or a live PC already exists.
       * Stale connected/connecting without a PC uses full disconnect.
       * @returns {boolean} true if a mint/disconnect was started
       */
      function ensureFreshInvite() {
        var profile = deps.getProfile();
        if (!profile || !profile.completed) return false;
        if (mintingInFlight) return false;
        if (peerHasSession()) return false;
        var cur = deps.getConnection();
        if (
          cur.phase === PHASES.connected ||
          cur.phase === PHASES.connecting
        ) {
          handleDisconnect();
          return true;
        }
        mintInvite(profile);
        return true;
      }

      function handleProfileContinue(fields) {
        var profileValue = deps.getProfile();
        var connectionValue = deps.getConnection();
        var nextProfile = normalizeProfile({
          ...profileValue,
          ...fields,
          completed: true,
        });
        var result = afterProfileContinue(connectionValue, nextProfile);
        if (!result.ok) return result;
        deps.setProfile(nextProfile);
        deps.setConnection({ ...result.connection, role: "offerer" });
        mintInvite(nextProfile);
        return result;
      }

      function applyTrimmed(trimmed) {
        var bundle;
        try {
          bundle = deps.peer.parseBundle(trimmed);
        } catch (e) {
          return {
            ok: false,
            error: e && e.message ? e.message : "Invalid code",
          };
        }

        var cur = deps.getConnection();
        var profileValue = deps.getProfile();

        function failPaste(prefix, err) {
          deps.setConnection({
            ...cur,
            phase: PHASES.shareInvite,
            statusBanner:
              prefix + (err && err.message ? err.message : String(err)),
          });
        }

        var id = getPeerId();
        if (bundle.type === "offer") {
          deps.setConnection(
            beginConnecting(
              { ...cur, role: "answerer" },
              "Accepting invite…",
            ),
          );
          deps.peer.setIcePreset(profileValue.icePreset || "public");
          deps.peer
            .acceptInvite(trimmed, id)
            .then(function (reply) {
              deps.setConnection({
                ...withReplyCode(cur, reply),
                role: "answerer",
              });
            })
            .catch(function (err) {
              failPaste("Accept failed: ", err);
            });
          return { ok: true, error: "" };
        }

        if (bundle.type === "answer") {
          deps.setConnection(beginConnecting(cur, "Finishing handshake…"));
          deps.peer
            .acceptReply(trimmed, id)
            .then(function () {
              deps.setConnection(
                beginConnecting(cur, "Waiting for data channel…"),
              );
            })
            .catch(function (err) {
              failPaste("Reply failed: ", err);
            });
          return { ok: true, error: "" };
        }

        return { ok: false, error: "Unknown signaling type." };
      }

      function handlePasteCode(code) {
        var raw = String(code || "").trim();
        if (!raw) {
          return { ok: false, error: "Paste a peer code." };
        }

        if (raw.indexOf(qrPayload.PREFIX_Z) === 0) {
          qrPayload
            .fromQr(raw)
            .then(function (expanded) {
              var result = applyTrimmed(String(expanded || "").trim());
              if (!result.ok) {
                var cur = deps.getConnection();
                deps.setConnection({
                  ...cur,
                  phase: PHASES.shareInvite,
                  statusBanner: result.error || "Invalid code",
                });
              }
            })
            .catch(function (err) {
              var cur = deps.getConnection();
              deps.setConnection({
                ...cur,
                phase: PHASES.shareInvite,
                statusBanner:
                  "QR expand failed: " +
                  (err && err.message ? err.message : String(err)),
              });
            });
          return { ok: true, error: "" };
        }

        return applyTrimmed(raw);
      }

      function sendHello(peerIdArg) {
        var id = peerIdArg != null ? String(peerIdArg) : getPeerId();
        if (isHelloSent(id)) return;
        setHelloSent(id, true);
        var p = deps.getProfile();
        deps.safeSend(frames.hello(p), id);
        var cur = deps.getConnection();
        if (cur.phase !== PHASES.connected) {
          deps.setConnection(
            beginConnecting(cur, "Connected — waiting for peer hello…"),
          );
        }
      }

      function handleDisconnect(opts) {
        if (deps.unpairingRef && deps.unpairingRef.current) return;
        if (deps.unpairingRef) deps.unpairingRef.current = true;
        var remint = !opts || opts.remint !== false;
        try {
          var id = getPeerId();
          deps.endCall();
          deps.setIncomingOpen(false);
          setHelloSent(id, false);
          if (deps.peer.resetPeer) deps.peer.resetPeer(id);
          else deps.peer.reset();
          var next = disconnect(deps.getConnection(), "");
          deps.setConnection(next);
          if (remint) mintInvite(deps.getProfile());
        } finally {
          if (deps.unpairingRef) deps.unpairingRef.current = false;
        }
      }

      return {
        mintInvite: mintInvite,
        ensureFreshInvite: ensureFreshInvite,
        handleProfileContinue: handleProfileContinue,
        handlePasteCode: handlePasteCode,
        sendHello: sendHello,
        handleDisconnect: handleDisconnect,
      };
    }

    return { createPairingActions: createPairingActions };
  },
);

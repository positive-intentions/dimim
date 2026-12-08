BP.module(
  "chat/components/organisms/chat-shell",
  [
    "chat/lib/tokens",
    "chat/lib/vault",
    "chat/lib/mockData",
    "chat/lib/pairing",
    "chat/lib/messages",
    "chat/lib/frames",
    "chat/lib/peer",
    "chat/lib/directory",
    "chat/lib/shell/frame-handler",
    "chat/lib/shell/pairing-actions",
    "chat/lib/shell/file-transfer",
    "chat/lib/shell/call-session",
    "chat/lib/meet-url",
    "chat/components/templates/meet-layout",
    "dimurl/components/router",
    "dimurl/components/route",
    "dimurl/hooks/use-params",
  ],
  function (
    tokens,
    vault,
    mock,
    pairing,
    messagesLib,
    frames,
    peer,
    directory,
    frameHandlerLib,
    pairingActionsLib,
    fileTransferLib,
    callSessionLib,
    meetUrl,
    layout,
    routerMod,
    routeMod,
    paramsMod,
  ) {
    const { define, css } = Dim;
    const { chatTokens } = tokens;
    const { VAULT_FLAG, VAULT_SENTINEL, resolveVaultLoad } = vault;
    const {
      DEFAULT_PROFILE,
      ICE_PRESETS,
      normalizeProfile,
    } = mock;
    const { PHASES } = pairing;
    const {
      normalizeMessages,
      createTextMessage,
      formatTime,
      updateAttachmentPhase,
    } = messagesLib;
    const { MeetLayout } = layout;
    const { createFrameHandler } = frameHandlerLib;
    const { createPairingActions } = pairingActionsLib;
    const { createFileTransfer } = fileTransferLib;
    const { createCallSession } = callSessionLib;
    const { Router } = routerMod;
    const { Route } = routeMod;
    const { useNavigate, useLocation } = paramsMod;
    const { SCREENS, toLocation, fromLocation } = meetUrl;

    const shellStyles = css`
      ${chatTokens}

      :host {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        flex: 1;
      }

      .frame {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        height: 100%;
        background: var(--chat-bg);
        color: var(--chat-text);
      }

      .frame dimim-meet-layout {
        flex: 1;
        min-height: 0;
        height: 100%;
      }

      .status {
        padding: 2rem;
        text-align: center;
        color: var(--chat-text-muted);
      }
    `;

    const ChatShell = define({
      tag: "dimim-chat-shell",
      component: (
        props,
        {
          html: tpl,
          useState: state,
          useEffect: effect,
          useStore: storeHook,
          useRef: ref,
          useScope: scope,
          useStyle: style,
        },
      ) => {
        style(shellStyles);
        scope({ MeetLayout, Router, Route });

        const password = props.password || "";
        const create = Boolean(props.create);
        const theme = props.theme === "light" ? "light" : "dark";
        const onLock =
          typeof props.onLock === "function" ? props.onLock : () => {};
        const onUnlockFailed =
          typeof props.onUnlockFailed === "function"
            ? props.onUnlockFailed
            : () => {};

        const store = storeHook(
          {
            vault: state(""),
            profile: state(DEFAULT_PROFILE),
            directory: state(directory.emptyDirectory()),
            // Legacy keys kept so older vault payloads still decrypt/load.
            connection: state(null),
            messages: state([]),
          },
          { encryptionKey: password },
        );

        const [vaultValue, setVault, vaultLoading, , vaultSaving] = store.vault;
        const [profile, setProfile, profileLoading, , profileSaving] =
          store.profile;
        const [dirValue, setDirectory, dirLoading, , dirSaving] =
          store.directory;
        const [legacyConnection, setLegacyConnection] = store.connection;
        const [legacyMessages, setLegacyMessages] = store.messages;

        const [ready, setReady] = state(false);
        const [checked, setChecked] = state(false);
        const [peerTyping, setPeerTyping] = state({});
        const [confirmClear, setConfirmClear] = state(false);
        const [minting, setMinting] = state(false);
        const [callOpen, setCallOpen] = state(false);
        const [callKind, setCallKind] = state("voice");
        const [callPhase, setCallPhase] = state("ringing");
        const [callMinimized, setCallMinimized] = state(false);
        const [incomingOpen, setIncomingOpen] = state(false);
        const [incomingKind, setIncomingKind] = state("voice");
        const [sharing, setSharing] = state(false);
        const [mediaTick, setMediaTick] = state(0);
        const [screen, setScreen] = state(SCREENS.chats);
        const [activeId, setActiveId] = state(null);
        const [pairingSlot, setPairingSlot] = state(null);
        const [profileError, setProfileError] = state("");
        const [callPeerId, setCallPeerId] = state(null);
        const hostRef = ref();
        const dirRef = ref(directory.emptyDirectory());
        const profileRef = ref(null);
        const [transferProgress, setTransferProgressMap] = state({});
        const blobUrlsRef = ref({});
        const filesRef = ref(null);
        const filesDepsRef = ref({});
        const transferProgressRef = ref({});
        const helloSentRef = ref({});
        const unpairingRef = ref(false);
        const applyingUrlRef = ref(false);
        const justSavedRef = ref(false);
        const screenRef = ref(SCREENS.chats);
        const activeIdRef = ref(null);
        const pairingSlotRef = ref(null);
        const callPeerIdRef = ref(null);
        const migratedRef = ref(false);

        const navigate = useNavigate({ useRef: ref });
        const loc = useLocation({
          useState: state,
          useEffect: effect,
          useRef: ref,
        });

        const profileValue = normalizeProfile(profile);
        const dir = directory.normalizeDirectory(dirValue);
        dirRef.current = dir;
        screenRef.current = screen;
        activeIdRef.current = activeId;
        pairingSlotRef.current = pairingSlot;
        callPeerIdRef.current = callPeerId;

        effect(() => {
          profileRef.current = normalizeProfile(profile);
        }, [profile]);

        void profileLoading;
        void mediaTick;
        void legacyConnection;
        void legacyMessages;
        const loading = vaultLoading || dirLoading;
        const isSaving = Boolean(vaultSaving || profileSaving || dirSaving);

        effect(() => {
          const host = hostRef.current;
          if (host?.setAttribute) host.setAttribute("data-theme", theme);
        }, [theme]);

        const persistDirectory = (next) => {
          const normalized = directory.normalizeDirectory(next);
          dirRef.current = normalized;
          setDirectory(normalized);
          // Clear legacy keys once directory is canonical.
          setLegacyConnection(null);
          setLegacyMessages([]);
        };

        effect(() => {
          if (loading || checked) return;

          const flagPresent =
            typeof localStorage !== "undefined" &&
            localStorage.getItem(VAULT_FLAG) === "1";
          const decision = resolveVaultLoad({
            vaultValue,
            create,
            flagPresent,
          });

          if (decision.kind === "ready") {
            if (!migratedRef.current) {
              migratedRef.current = true;
              const current = directory.normalizeDirectory(dirValue);
              const hasPeers = current.peers && current.peers.length > 0;
              const hasSessions =
                current.sessions && Object.keys(current.sessions).length > 0;
              if (!hasPeers && !hasSessions && legacyConnection) {
                persistDirectory(
                  directory.migrateLegacy({
                    connection: legacyConnection,
                    messages: legacyMessages,
                  }),
                );
              }
            }
            setReady(true);
            setChecked(true);
            if (typeof localStorage !== "undefined") {
              localStorage.setItem(VAULT_FLAG, "1");
            }
            return;
          }

          if (decision.kind === "wrong-password") {
            setChecked(true);
            onUnlockFailed("Wrong password.");
            return;
          }

          setVault(VAULT_SENTINEL);
          setProfile({ ...DEFAULT_PROFILE });
          persistDirectory(directory.emptyDirectory());
          if (typeof localStorage !== "undefined") {
            localStorage.setItem(VAULT_FLAG, "1");
          }
          setReady(true);
          setChecked(true);
        }, [loading, vaultValue, create, checked]);

        const getDir = () => dirRef.current || dir;
        const getProfile = () => profileRef.current || profileValue;
        const getPairingPeerId = () =>
          pairingSlotRef.current || activeIdRef.current || "pairing";

        const bumpMedia = () => setMediaTick((n) => (n || 0) + 1);

        const safeSend = (payload, peerId) => {
          const id = peerId != null ? peerId : getPairingPeerId();
          try {
            if (peer.isOpen(id)) peer.send(payload, id);
          } catch (e) {}
        };

        const patchThread = (peerId, updater) => {
          const next = directory.patchThread(getDir(), peerId, updater);
          persistDirectory(next);
        };

        const flushOutbox = (peerId) => {
          let current = getDir();
          let guard = 0;
          while (guard < 100) {
            guard += 1;
            const rows = directory.peekOutbox(current, peerId);
            if (!rows.length) break;
            if (!peer.isOpen(peerId)) break;
            const entry = rows[0];
            try {
              peer.send(entry.frame, peerId);
            } catch (e) {
              break;
            }
            const shifted = directory.shiftOutbox(current, peerId);
            current = shifted.dir;
            current = directory.patchThread(current, peerId, function (list) {
              return list.map(function (m) {
                if (m.id !== entry.messageId) return m;
                return Object.assign({}, m, { status: "sent" });
              });
            });
          }
          persistDirectory(current);
        };

        const writeUrl = (nextScreen, id, mode) => {
          const path = toLocation({ screen: nextScreen, id: id || null });
          if (mode === "replace") navigate(path, { replace: true });
          else navigate(path);
        };

        const applyFromPath = (pathname) => {
          const parsed = fromLocation(pathname || "/");
          applyingUrlRef.current = true;
          let nextScreen = parsed.screen;
          let nextId = parsed.id;

          if (!nextScreen) {
            nextScreen = SCREENS.chats;
            nextId = null;
            setScreen(nextScreen);
            setActiveId(null);
            applyingUrlRef.current = false;
            writeUrl(nextScreen, null, "replace");
            return;
          }

          if (nextScreen === SCREENS.pair) {
            setPairingSlot(nextId || "pairing");
            setScreen(SCREENS.pair);
            setActiveId(null);
            applyingUrlRef.current = false;
            return;
          }

          setPairingSlot(null);
          setScreen(nextScreen);
          setActiveId(nextId);
          if (
            (nextScreen === SCREENS.chat || nextScreen === SCREENS.contact) &&
            nextId
          ) {
            persistDirectory(directory.clearUnread(getDir(), nextId));
          }
          applyingUrlRef.current = false;
        };

        const getConnectionForPairing = () => {
          const id = getPairingPeerId();
          const session = directory.getSession(getDir(), id);
          const peerRow = directory.findPeer(getDir(), id);
          return {
            phase: session.phase,
            transport: "webrtc",
            peer: peerRow,
            localCode: session.localCode,
            statusBanner: session.statusBanner,
            role: session.role,
          };
        };

        const setConnectionForPairing = (connection) => {
          const id = getPairingPeerId();
          let next = directory.setSession(getDir(), id, {
            phase: connection.phase,
            role: connection.role,
            localCode: connection.localCode,
            statusBanner: connection.statusBanner,
            slotId: id,
          });
          if (connection.peer) {
            next = directory.upsertPeer(next, connection.peer);
          }
          persistDirectory(next);
        };

        const calls = createCallSession({
          peer,
          safeSend: function (payload) {
            safeSend(payload, callPeerIdRef.current || getPairingPeerId());
          },
          bumpMedia,
          getIncomingKind: () => incomingKind,
          getSharing: () => sharing,
          setCallOpen,
          setCallKind,
          setCallPhase,
          setCallMinimized,
          setIncomingOpen,
          setIncomingKind,
          setSharing,
        });

        const setTransferProgress = (id, patch) => {
          setTransferProgressMap(function (map) {
            const next = Object.assign({}, map);
            if (!patch) {
              delete next[id];
              transferProgressRef.current = next;
              return next;
            }
            next[id] = Object.assign({}, next[id] || {}, patch, { id: id });
            transferProgressRef.current = next;
            return next;
          });
        };

        const clearTransferProgress = (id) => {
          setTransferProgressMap(function (map) {
            if (!map || !map[id]) return map || {};
            const next = Object.assign({}, map);
            delete next[id];
            transferProgressRef.current = next;
            return next;
          });
        };

        // Keep one transfer controller for the shell lifetime so peer handlers
        // and UI actions share the same outgoing/incoming state.
        filesDepsRef.current = {
          canCompose: function () {
            const id = activeIdRef.current;
            if (!id) return false;
            if (!directory.isConnected(getDir(), id)) return false;
            return peer.isOpen(id);
          },
          resolvePeerId: function () {
            return activeIdRef.current || getPairingPeerId();
          },
          patchMessages: function (updater) {
            const id = activeIdRef.current || getPairingPeerId();
            patchThread(id, updater);
          },
          patchMessagesForPeer: function (updater, peerId) {
            const id = peerId || activeIdRef.current || getPairingPeerId();
            const before = getDir();
            let next = directory.patchThread(before, id, updater);
            if (activeIdRef.current !== id) {
              next = directory.bumpUnread(next, id);
            }
            persistDirectory(next);
          },
          setTransferProgress: setTransferProgress,
          clearTransferProgress: clearTransferProgress,
          getTransferProgress: function (id) {
            return (transferProgressRef.current && transferProgressRef.current[id]) || null;
          },
          getBlobUrl: function (id) {
            return blobUrlsRef.current[id] || null;
          },
          getMessageAttachmentUrl: function (id) {
            const peerId = activeIdRef.current || getPairingPeerId();
            const list =
              (peerId && getDir().threads && getDir().threads[peerId]) || [];
            for (let i = 0; i < list.length; i++) {
              const m = list[i];
              if (
                m &&
                m.id === id &&
                m.attachment &&
                m.attachment.url
              ) {
                return m.attachment.url;
              }
            }
            return null;
          },
          getMessageAttachmentName: function (id) {
            const peerId = activeIdRef.current || getPairingPeerId();
            const list =
              (peerId && getDir().threads && getDir().threads[peerId]) || [];
            for (let i = 0; i < list.length; i++) {
              const m = list[i];
              if (m && m.id === id) {
                return (
                  (m.attachment && m.attachment.name) ||
                  m.body ||
                  null
                );
              }
            }
            return null;
          },
          setBlobUrl: function (id, url) {
            const prev = blobUrlsRef.current[id];
            if (prev && prev !== url) {
              try {
                URL.revokeObjectURL(prev);
              } catch (e) {}
            }
            blobUrlsRef.current = Object.assign({}, blobUrlsRef.current, {
              [id]: url,
            });
          },
          revokeBlobUrl: function (id) {
            const prev = blobUrlsRef.current[id];
            if (prev) {
              try {
                URL.revokeObjectURL(prev);
              } catch (e) {}
              const next = Object.assign({}, blobUrlsRef.current);
              delete next[id];
              blobUrlsRef.current = next;
            }
            clearTransferProgress(id);
          },
          sendProgress: function (payload, peerId) {
            const id = peerId != null ? peerId : getPairingPeerId();
            try {
              if (peer.isOpen(id)) peer.sendProgress(payload, id);
            } catch (e) {}
          },
          sendFile: function (buffer, peerId) {
            const id = peerId != null ? peerId : getPairingPeerId();
            if (!peer.isOpen(id)) {
              throw new Error("file data channel is not open");
            }
            peer.sendFile(buffer, id);
          },
          waitBufferedLow: function (peerId, threshold) {
            return peer.waitFileBufferedAmountLow(peerId, threshold);
          },
          maxPacketSize: function (peerId) {
            return peer.maxFilePacketSize(peerId);
          },
        };

        if (!filesRef.current) {
          filesRef.current = createFileTransfer({
            canCompose: function () {
              return filesDepsRef.current.canCompose();
            },
            resolvePeerId: function () {
              return filesDepsRef.current.resolvePeerId();
            },
            patchMessages: function (updater) {
              return filesDepsRef.current.patchMessages(updater);
            },
            patchMessagesForPeer: function (updater, peerId) {
              return filesDepsRef.current.patchMessagesForPeer(updater, peerId);
            },
            setTransferProgress: function (id, patch) {
              return filesDepsRef.current.setTransferProgress(id, patch);
            },
            clearTransferProgress: function (id) {
              return filesDepsRef.current.clearTransferProgress(id);
            },
            getTransferProgress: function (id) {
              return filesDepsRef.current.getTransferProgress(id);
            },
            getBlobUrl: function (id) {
              return filesDepsRef.current.getBlobUrl(id);
            },
            getMessageAttachmentUrl: function (id) {
              return filesDepsRef.current.getMessageAttachmentUrl(id);
            },
            getMessageAttachmentName: function (id) {
              return filesDepsRef.current.getMessageAttachmentName(id);
            },
            setBlobUrl: function (id, url) {
              return filesDepsRef.current.setBlobUrl(id, url);
            },
            revokeBlobUrl: function (id) {
              return filesDepsRef.current.revokeBlobUrl(id);
            },
            sendProgress: function (payload, peerId) {
              return filesDepsRef.current.sendProgress(payload, peerId);
            },
            sendFile: function (buffer, peerId) {
              return filesDepsRef.current.sendFile(buffer, peerId);
            },
            waitBufferedLow: function (peerId, threshold) {
              return filesDepsRef.current.waitBufferedLow(peerId, threshold);
            },
            maxPacketSize: function (peerId) {
              return filesDepsRef.current.maxPacketSize(peerId);
            },
          });
        }
        const files = filesRef.current;
        transferProgressRef.current = transferProgress || {};

        const pairingApi = createPairingActions({
          peer,
          safeSend,
          getProfile,
          getConnection: getConnectionForPairing,
          setProfile,
          setConnection: setConnectionForPairing,
          setMinting,
          setIncomingOpen,
          helloSentRef,
          unpairingRef,
          endCall: calls.endCall,
          getPeerId: getPairingPeerId,
        });

        const onHello = (peerInfo, slotId) => {
          let next = getDir();
          const existing =
            directory.findPeerByHandle(next, peerInfo.handle) ||
            directory.findPeer(next, peerInfo.id);
          const peerRow = existing
            ? Object.assign({}, existing, {
                displayName: peerInfo.displayName || existing.displayName,
                handle: peerInfo.handle || existing.handle,
              })
            : peerInfo;
          next = directory.upsertPeer(next, peerRow);
          const targetId = peerRow.id;
          if (slotId && slotId !== targetId) {
            next = directory.moveSession(next, slotId, targetId);
            try {
              peer.renameSession(slotId, targetId);
            } catch (e) {}
          }
          next = directory.setSession(next, targetId, {
            phase: PHASES.connected,
            role: directory.getSession(next, targetId).role,
            localCode: "",
            statusBanner: "",
          });
          persistDirectory(next);
          flushOutbox(targetId);
          justSavedRef.current = false;
          applyingUrlRef.current = true;
          setPairingSlot(null);
          setActiveId(targetId);
          setScreen(SCREENS.chat);
          writeUrl(SCREENS.chat, targetId, "replace");
          setTimeout(function () {
            applyingUrlRef.current = false;
          }, 0);
        };

        const handleFrame = createFrameHandler({
          getConnection: getConnectionForPairing,
          setConnection: setConnectionForPairing,
          patchMessages: function (updater, peerId) {
            const id = peerId || activeIdRef.current || getPairingPeerId();
            const before = getDir();
            let next = directory.patchThread(before, id, updater);
            const openThread = activeIdRef.current === id;
            if (!openThread) {
              next = directory.bumpUnread(next, id);
            }
            persistDirectory(next);
          },
          safeSend,
          setPeerTyping: function (on, peerId) {
            const id = peerId || getPairingPeerId();
            setPeerTyping(function (map) {
              return Object.assign({}, map, { [id]: Boolean(on) });
            });
          },
          handleCallFrame: function (frame, peerId) {
            if (peerId) {
              setCallPeerId(peerId);
              peer.setMediaPeer(peerId);
            }
            calls.handleCallFrame(frame);
          },
          handleCallSdpFrame: function (frame, peerId) {
            if (peerId) {
              setCallPeerId(peerId);
              peer.setMediaPeer(peerId);
            }
            calls.handleCallSdpFrame(frame);
          },
          onHello,
        });

        const handlePeerClosed = (peerId) => {
          const id = peerId || getPairingPeerId();
          if (filesRef.current && typeof filesRef.current.failPeer === "function") {
            filesRef.current.failPeer(id);
          }
          if (helloSentRef.current && typeof helloSentRef.current === "object") {
            helloSentRef.current[id] = false;
          }
          if (unpairingRef.current) return;
          const session = directory.getSession(getDir(), id);
          if (session.phase !== PHASES.connected) return;
          persistDirectory(
            directory.setSession(getDir(), id, {
              phase: PHASES.shareInvite,
              role: null,
              localCode: "",
              statusBanner: "Disconnected",
            }),
          );
        };

        effect(() => {
          peer.setHandlers({
            onMessage: handleFrame,
            onProgress: function (raw, peerId) {
              const api = filesRef.current;
              if (!api) return;
              const frame = frames.decode(raw);
              if (frame) api.handleProgressFrame(frame, peerId);
            },
            onFile: function (buffer, peerId) {
              const api = filesRef.current;
              if (api) api.handleFilePacket(buffer, peerId);
            },
            onOpen: function (peerId) {
              pairingApi.sendHello(peerId);
              flushOutbox(peerId);
            },
            onClose: handlePeerClosed,
            onTrack: function () {
              bumpMedia();
            },
          });
          return () => {
            peer.reset();
            helloSentRef.current = {};
            if (filesRef.current && typeof filesRef.current.dispose === "function") {
              filesRef.current.dispose();
            }
            filesRef.current = null;
            Object.keys(blobUrlsRef.current || {}).forEach(function (id) {
              try {
                URL.revokeObjectURL(blobUrlsRef.current[id]);
              } catch (e) {}
            });
            blobUrlsRef.current = {};
            transferProgressRef.current = {};
            setTransferProgressMap({});
          };
        }, []);

        effect(() => {
          if (!ready || loading) return undefined;
          if (applyingUrlRef.current) return undefined;
          if (!getProfile().completed) {
            if (screen !== SCREENS.profile) {
              setScreen(SCREENS.profile);
              setActiveId(null);
              writeUrl(SCREENS.profile, null, "replace");
            }
            return undefined;
          }
          const path = loc.pathname || "/";
          if (justSavedRef.current) {
            // Hold only until the post-save replace to /chats commits, then
            // release so later #/pair or #/profile navigations work.
            if (path === "/chats") {
              justSavedRef.current = false;
              setScreen(SCREENS.chats);
              setActiveId(null);
              return undefined;
            }
            setScreen(SCREENS.chats);
            setActiveId(null);
            writeUrl(SCREENS.chats, null, "replace");
            return undefined;
          }
          if (path === "/" || path === "") {
            writeUrl(SCREENS.chats, null, "replace");
            setScreen(SCREENS.chats);
            setActiveId(null);
            return undefined;
          }
          applyFromPath(path);
          return undefined;
        }, [ready, loading, loc.pathname, profileValue.completed]);

        effect(() => {
          if (!ready || loading) return undefined;
          if (screen === SCREENS.pair) {
            pairingApi.ensureFreshInvite();
          }
          return undefined;
        }, [ready, loading, screen, pairingSlot]);


        const handleSend = (text) => {
          const peerId = activeIdRef.current;
          if (!peerId) return;
          const msg = createTextMessage(text, "out");
          if (!msg || !msg.body) return;
          const frame = frames.chat(msg);
          if (peer.isOpen(peerId)) {
            patchThread(peerId, (list) => [...list, msg]);
            safeSend(frame, peerId);
            return;
          }
          msg.status = "queued";
          let next = directory.appendMessage(getDir(), peerId, msg);
          next = directory.enqueueOutbox(next, peerId, {
            messageId: msg.id,
            frame,
          });
          persistDirectory(next);
        };

        const handleTyping = (on) => {
          const peerId = activeIdRef.current;
          if (!peerId || !peer.isOpen(peerId)) return;
          safeSend(frames.typing(on), peerId);
        };

        const clearHistory = () => {
          const peerId = activeIdRef.current;
          if (!peerId) return;
          persistDirectory(directory.setThread(getDir(), peerId, []));
          setConfirmClear(false);
        };

        const openProfile = () => {
          justSavedRef.current = false;
          applyingUrlRef.current = true;
          setActiveId(null);
          setScreen(SCREENS.profile);
          writeUrl(SCREENS.profile);
          setTimeout(function () {
            applyingUrlRef.current = false;
          }, 0);
        };
        const openPair = (slot) => {
          const id = slot || directory.newId("pair");
          let next = getDir();
          if (getProfile().completed) {
            next = directory.setSession(next, id, {
              phase: PHASES.shareInvite,
              role: "offerer",
              localCode: "",
              statusBanner: "Share your invite code with a peer.",
              slotId: id,
            });
            persistDirectory(next);
          }
          justSavedRef.current = false;
          applyingUrlRef.current = true;
          setPairingSlot(id);
          setActiveId(null);
          setScreen(SCREENS.pair);
          writeUrl(SCREENS.pair, id);
          setTimeout(function () {
            applyingUrlRef.current = false;
          }, 0);
        };

        const saveProfile = (fields) => {
          setProfileError("");
          const nextProfile = normalizeProfile({
            ...getProfile(),
            ...fields,
            completed: true,
          });
          if (!nextProfile.displayName || !nextProfile.handle) {
            setProfileError("Enter a display name and handle.");
            return;
          }
          profileRef.current = nextProfile;
          justSavedRef.current = true;
          applyingUrlRef.current = true;
          setProfile(nextProfile);
          setScreen(SCREENS.chats);
          setActiveId(null);
          writeUrl(SCREENS.chats, null, "replace");
          setTimeout(function () {
            applyingUrlRef.current = false;
            // Safety: never leave the post-save guard stuck if the router
            // never reports /chats (hash already there, missed effect, etc.).
            if (justSavedRef.current) {
              justSavedRef.current = false;
            }
          }, 100);
        };

        const startCall = (kind, peerId) => {
          if (!peerId || !peer.isOpen(peerId)) return;
          if (callOpen) calls.endCall();
          setCallPeerId(peerId);
          peer.setMediaPeer(peerId);
          const peerRow = directory.findPeer(getDir(), peerId);
          calls.startOutboundCall(kind);
          // Record history when ending via patched endCall below.
          void peerRow;
        };

        const endCallAndRecord = () => {
          const peerId = callPeerIdRef.current;
          const peerRow = peerId ? directory.findPeer(getDir(), peerId) : null;
          calls.endCall();
          if (peerRow) {
            persistDirectory(
              directory.appendCall(getDir(), {
                peerId: peerRow.id,
                name: peerRow.displayName,
                kind: callKind,
                direction: "outgoing",
                duration: "",
                time: new Date().toISOString(),
              }),
            );
          }
          setCallPeerId(null);
        };

        if (!ready || loading) {
          return tpl`
            <div class="frame" data-theme="${theme}" ref=${hostRef}>
              <div class="status">
                ${loading ? "Decrypting…" : "Opening vault…"}
              </div>
            </div>
          `;
        }

        void isSaving;
        const currentDir = getDir();
        const chatItems = directory.chatListItems(currentDir).map(function (item) {
          return Object.assign({}, item, {
            time: item.time ? formatTime(item.time) : "",
          });
        });
        const contactItems = directory.contactListItems(currentDir);
        const callItems = directory.callListItems(currentDir).map(function (item) {
          return Object.assign({}, item, {
            time: item.time ? formatTime(item.time) : item.time,
          });
        });
        const unreadTotal = chatItems.reduce(function (sum, item) {
          return sum + (item.unread || 0);
        }, 0);

        const shellTabs = [
          {
            id: "chats",
            label: "Chats",
            icon: "💬",
            badge: unreadTotal || null,
          },
          { id: "calls", label: "Calls", icon: "📞" },
          { id: "contacts", label: "Contacts", icon: "👥" },
          { id: "profile", label: "Profile", icon: "👤" },
        ];

        let activeTab = "chats";
        if (screen === SCREENS.call || screen === SCREENS.calls) {
          activeTab = "calls";
        }
        if (screen === SCREENS.contact || screen === SCREENS.contacts) {
          activeTab = "contacts";
        }
        if (screen === SCREENS.profile) {
          activeTab = "profile";
        }
        if (screen === SCREENS.chat || screen === SCREENS.chats) {
          activeTab = "chats";
        }

        const activePeer =
          activeId ? directory.findPeer(currentDir, activeId) : null;
        const activeConnected = activeId
          ? directory.isConnected(currentDir, activeId)
          : false;
        const threadMessages = (activeId
          ? normalizeMessages(currentDir.threads[activeId] || [])
          : []
        ).map(function (msg) {
          if (!msg || msg.kind !== "file") return msg;
          const live = transferProgress && transferProgress[msg.id];
          const blobUrl = blobUrlsRef.current[msg.id];
          const storedPhase = msg.attachment && msg.attachment.phase;
          const terminal =
            storedPhase === "complete" ||
            storedPhase === "failed" ||
            storedPhase === "cancelled";
          const storedUrl =
            (msg.attachment && msg.attachment.url) || blobUrl || null;
          if (!live && !storedUrl) {
            if (
              storedPhase === "encrypting" ||
              storedPhase === "sending" ||
              storedPhase === "receiving"
            ) {
              return updateAttachmentPhase(msg, "cancelled", 0);
            }
            return msg;
          }
          const next = Object.assign({}, msg, {
            attachment: Object.assign({}, msg.attachment || {}),
          });
          // Terminal vault phases win over a stale live overlay (e.g. receiving
          // ticks that land after finalize) so Download stays visible.
          if (live && !terminal) {
            if (live.phase) next.attachment.phase = live.phase;
            if (live.progress != null) next.attachment.progress = live.progress;
            if (live.bytesDone != null) {
              next.attachment.bytesDone = live.bytesDone;
            }
            if (live.bytesTotal != null) {
              next.attachment.size = live.bytesTotal;
            }
            if (live.speedBps != null) {
              next.attachment.speedBps = live.speedBps;
            }
            if (live.etaSecs != null) {
              next.attachment.etaSecs = live.etaSecs;
            }
          } else if (live && terminal && live.phase === storedPhase) {
            if (live.progress != null) next.attachment.progress = live.progress;
            if (live.bytesDone != null) {
              next.attachment.bytesDone = live.bytesDone;
            }
            if (live.speedBps != null) {
              next.attachment.speedBps = live.speedBps;
            }
            if (live.etaSecs != null) {
              next.attachment.etaSecs = live.etaSecs;
            }
          }
          if (live && live.url) next.attachment.url = live.url;
          if (blobUrl) next.attachment.url = blobUrl;
          else if (storedUrl && !next.attachment.url) {
            next.attachment.url = storedUrl;
          }
          if (terminal && storedPhase === "complete" && next.attachment.url) {
            next.attachment.phase = "complete";
            next.attachment.progress = 100;
          }
          return next;
        });
        const pairingConnection = getConnectionForPairing();
        const selectedCall = activeId
          ? callItems.find(function (c) {
              return c.id === activeId;
            })
          : null;

        return tpl`
          <div class="frame" data-theme="${theme}" ref=${hostRef}>
            <dimurl-router>
              <dimurl-route path="/chats"></dimurl-route>
              <dimurl-route path="/chats/:id"></dimurl-route>
              <dimurl-route path="/calls"></dimurl-route>
              <dimurl-route path="/calls/:id"></dimurl-route>
              <dimurl-route path="/contacts"></dimurl-route>
              <dimurl-route path="/contacts/:id"></dimurl-route>
              <dimurl-route path="/profile"></dimurl-route>
              <dimurl-route path="/pair"></dimurl-route>
              <dimurl-route path="/pair/:id"></dimurl-route>
              <dimim-meet-layout
                .props="${{
                  theme,
                  activeScreen: screen,
                  activeId,
                  activeTab,
                  shellTabs,
                  onTabChange: function (tabId) {
                    if (tabId === "profile") {
                      openProfile();
                      return;
                    }
                    justSavedRef.current = false;
                    applyingUrlRef.current = true;
                    setActiveId(null);
                    if (tabId === "calls") {
                      setScreen(SCREENS.calls);
                      writeUrl(SCREENS.calls);
                      setTimeout(function () {
                        applyingUrlRef.current = false;
                      }, 0);
                      return;
                    }
                    if (tabId === "contacts") {
                      setScreen(SCREENS.contacts);
                      writeUrl(SCREENS.contacts);
                      setTimeout(function () {
                        applyingUrlRef.current = false;
                      }, 0);
                      return;
                    }
                    setScreen(SCREENS.chats);
                    writeUrl(SCREENS.chats);
                    setTimeout(function () {
                      applyingUrlRef.current = false;
                    }, 0);
                  },
                  chatListProps: {
                    items: chatItems,
                    selectedId: activeId,
                    onSelect: function (id) {
                      writeUrl(SCREENS.chat, id);
                    },
                    onNewChat: function () {
                      openPair();
                    },
                  },
                  contactListProps: {
                    items: contactItems,
                    selectedId: activeId,
                    onSelect: function (id) {
                      writeUrl(SCREENS.contact, id);
                    },
                    onAdd: function () {
                      openPair();
                    },
                  },
                  callListProps: {
                    items: callItems,
                    selectedId: activeId,
                    onSelect: function (id) {
                      writeUrl(SCREENS.call, id);
                    },
                  },
                  callDetailsProps: {
                    call: selectedCall,
                    onBack: function () {
                      writeUrl(SCREENS.calls);
                    },
                    onMessage: function (call) {
                      if (call && call.peerId) writeUrl(SCREENS.chat, call.peerId);
                    },
                    onCallBack: function (call) {
                      if (call && call.peerId) startCall(call.kind || "voice", call.peerId);
                    },
                  },
                  pairingProps: {
                    theme,
                    phase: pairingConnection.phase,
                    profile: profileValue,
                    localCode: pairingConnection.localCode,
                    statusBanner: pairingConnection.statusBanner,
                    minting,
                    onProfileContinue: pairingApi.handleProfileContinue,
                    onPasteCode: pairingApi.handlePasteCode,
                    onRemint: () => pairingApi.mintInvite(getProfile()),
                    onEditProfile: profileValue.completed ? openProfile : null,
                    onBack: function () {
                      writeUrl(SCREENS.chats);
                    },
                  },
                  threadProps: {
                    theme,
                    peer: activePeer || {},
                    connected: true,
                    online: activeConnected,
                    typing: Boolean(peerTyping[activeId]),
                    messages: threadMessages,
                    incomingOpen,
                    incomingKind,
                    onSend: handleSend,
                    onAttach: files.handleAttach,
                    onTyping: handleTyping,
                    onVoice: () => startCall("voice", activeId),
                    onVideo: () => startCall("video", activeId),
                    onLock,
                    onPeerClick: function () {
                      if (activeId) writeUrl(SCREENS.contact, activeId);
                    },
                    onCancelFile: files.handleCancelFile,
                    onDownloadFile: files.handleDownloadFile,
                    onAcceptIncoming: calls.acceptIncoming,
                    onDeclineIncoming: calls.declineIncoming,
                    menuItems: [
                      {
                        label: "My profile",
                        onClick: openProfile,
                      },
                      {
                        label: "Contact info",
                        onClick: function () {
                          if (activeId) writeUrl(SCREENS.contact, activeId);
                        },
                      },
                      !activeConnected
                        ? {
                            label: "Connect",
                            onClick: function () {
                              openPair(activeId || undefined);
                            },
                          }
                        : {
                            label: "Disconnect",
                            danger: true,
                            onClick: function () {
                              setPairingSlot(activeId);
                              pairingApi.handleDisconnect({ remint: false });
                            },
                          },
                      {
                        label: "Clear history",
                        danger: true,
                        onClick: () => setConfirmClear(true),
                      },
                    ].filter(Boolean),
                  },
                  profileProps: {
                    theme,
                    profile: profileValue,
                    icePresets: ICE_PRESETS,
                    error: profileError,
                    onBack: function () {
                      writeUrl(SCREENS.chats);
                    },
                    onSave: saveProfile,
                  },
                  contactProps: {
                    theme,
                    contact: activePeer,
                    online: activeConnected,
                    onBack: function () {
                      writeUrl(SCREENS.contacts);
                    },
                    onMessage: function () {
                      if (activeId) writeUrl(SCREENS.chat, activeId);
                    },
                  },
                  callProps: {
                    open: callOpen,
                    peer:
                      (callPeerId &&
                        directory.findPeer(currentDir, callPeerId)) ||
                      activePeer ||
                      {},
                    kind: callKind,
                    phase: callPhase,
                    minimized: callMinimized,
                    sharing,
                    localStream: peer.getLocalStream(),
                    remoteStream: peer.getRemoteStream(),
                    onEnd: endCallAndRecord,
                    onToggleMinimize: () => setCallMinimized(!callMinimized),
                    onToggleMute: (enabled) => peer.setMicEnabled(enabled),
                    onToggleCamera: (enabled) => peer.setCamEnabled(enabled),
                    onToggleShare: calls.toggleShare,
                  },
                  confirmProps: {
                    open: confirmClear,
                    title: "Clear history?",
                    body: "This wipes messages in this browser vault only. The link stays up.",
                    confirmLabel: "Clear",
                    onConfirm: clearHistory,
                    onCancel: () => setConfirmClear(false),
                  },
                }}"
              />
            </dimurl-router>
          </div>
        `;
      },
    });

    return { ChatShell };
  },
);

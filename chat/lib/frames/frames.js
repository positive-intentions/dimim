BP.module("chat/lib/frames", ["chat/lib/messages"], function (messages) {
  var newId = messages.newId;

  function encode(frame) {
    return JSON.stringify(frame);
  }

  function decode(raw) {
    if (raw == null || String(raw).trim() === "") return null;
    try {
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== "object" || !obj.type) return null;
      return obj;
    } catch (e) {
      return null;
    }
  }

  function hello(profile) {
    return encode({
      type: "hello",
      displayName: String((profile && profile.displayName) || ""),
      handle: String((profile && profile.handle) || ""),
    });
  }

  function chat(msg) {
    return encode({
      type: "chat",
      id: msg.id,
      body: msg.body,
      createdAt: msg.createdAt,
    });
  }

  function typing(on) {
    return encode({ type: "typing", on: Boolean(on) });
  }

  function receipt(id, status) {
    return encode({
      type: "receipt",
      id: String(id),
      status: status === "read" ? "read" : "delivered",
    });
  }

  function callInvite(kind) {
    return encode({
      type: "call",
      action: "invite",
      kind: kind === "video" ? "video" : "voice",
    });
  }

  function callAccept(kind) {
    return encode({
      type: "call",
      action: "accept",
      kind: kind === "video" ? "video" : "voice",
    });
  }

  function callReject() {
    return encode({ type: "call", action: "reject" });
  }

  function callHangup() {
    return encode({ type: "call", action: "hangup" });
  }

  function callSdp(bundle) {
    return encode({
      type: "callSdp",
      bundle: typeof bundle === "string" ? bundle : JSON.stringify(bundle),
    });
  }

  /** Progress-channel control frames (type: "file"). */
  function fileOffer(meta) {
    return encode({
      type: "file",
      action: "offer",
      id: meta.id || newId(),
      name: meta.name || "file.bin",
      mime: meta.mime || "application/octet-stream",
      size: Number(meta.size) || 0,
    });
  }

  function fileWindow(id, endOffset) {
    return encode({
      type: "file",
      action: "window",
      id: String(id),
      endOffset: Number(endOffset) || 0,
    });
  }

  function fileAck(id, bytesReceived) {
    return encode({
      type: "file",
      action: "ack",
      id: String(id),
      bytesReceived: Number(bytesReceived) || 0,
    });
  }

  function fileComplete(id) {
    return encode({ type: "file", action: "complete", id: String(id) });
  }

  function fileCancel(id) {
    return encode({ type: "file", action: "cancel", id: String(id) });
  }

  function fileError(id, message) {
    return encode({
      type: "file",
      action: "error",
      id: String(id),
      message: String(message || "transfer failed"),
    });
  }

  var FILE_MAX = 5 * 1024 * 1024 * 1024;
  var WINDOW_MIN = 16 * 1024;
  var WINDOW_START = 256 * 1024;
  var WINDOW_MAX = 8 * 1024 * 1024;
  var RTT_TARGET_MS = 1000;
  var RTT_GROW_MS = 800;
  var RTT_SHRINK_MS = 1200;

  function fileMaxBytes() {
    return FILE_MAX;
  }

  function fileWindowMin() {
    return WINDOW_MIN;
  }

  function fileWindowStart() {
    return WINDOW_START;
  }

  function fileWindowMax() {
    return WINDOW_MAX;
  }

  function fileRttTargetMs() {
    return RTT_TARGET_MS;
  }

  function fileRttGrowMs() {
    return RTT_GROW_MS;
  }

  function fileRttShrinkMs() {
    return RTT_SHRINK_MS;
  }

  return {
    encode: encode,
    decode: decode,
    hello: hello,
    chat: chat,
    typing: typing,
    receipt: receipt,
    callInvite: callInvite,
    callAccept: callAccept,
    callReject: callReject,
    callHangup: callHangup,
    callSdp: callSdp,
    fileOffer: fileOffer,
    fileWindow: fileWindow,
    fileAck: fileAck,
    fileComplete: fileComplete,
    fileCancel: fileCancel,
    fileError: fileError,
    fileMaxBytes: fileMaxBytes,
    fileWindowMin: fileWindowMin,
    fileWindowStart: fileWindowStart,
    fileWindowMax: fileWindowMax,
    fileRttTargetMs: fileRttTargetMs,
    fileRttGrowMs: fileRttGrowMs,
    fileRttShrinkMs: fileRttShrinkMs,
  };
});

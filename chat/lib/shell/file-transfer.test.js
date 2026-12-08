(function () {
  var test = DimTest.test;
  var expect = DimTest.expect;

  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  function mockFile(bytes, name) {
    var data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var sliceCalls = [];
    return {
      name: name || "a.bin",
      size: data.length,
      type: "application/octet-stream",
      slice: function (start, end) {
        sliceCalls.push([start, end]);
        var part = data.subarray(start, end);
        return {
          arrayBuffer: function () {
            return Promise.resolve(
              part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength),
            );
          },
        };
      },
      _sliceCalls: sliceCalls,
      _data: data,
    };
  }

  test("file-transfer encode decode packet", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    var payload = new Uint8Array([1, 2, 3, 4]);
    var buf = ft.encodePacket("f1", 10, payload);
    var decoded = ft.decodePacket(buf);
    expect(decoded.id).toBe("f1");
    expect(decoded.offset).toBe(10);
    expect(decoded.payload.length).toBe(4);
    expect(decoded.payload[0]).toBe(1);
    expect(ft.decodePacket(new Uint8Array([0, 1, 2]))).toBe(null);
  });

  test("file-transfer nextWindowSize adapts to rtt", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    var frames = await BP.require("chat/lib/frames");
    var start = frames.fileWindowStart();
    var grown = ft.nextWindowSize(start, 100);
    expect(grown > start).toBe(true);
    var shrunk = ft.nextWindowSize(start, 5000);
    expect(shrunk < start).toBe(true);
    expect(ft.percentOf(50, 100)).toBe(50);
  });

  test("file-transfer speed tracker polls eta", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    expect(ft.estimateEtaSecs(50, 100, 10)).toBe(5);
    expect(ft.estimateEtaSecs(100, 100, 10)).toBe(0);
    expect(ft.estimateEtaSecs(0, 100, 0)).toBe(null);

    var ticks = [];
    var tracker = ft.createSpeedTracker(function (id, patch) {
      ticks.push({ id: id, patch: patch });
    });
    tracker.start("t1", {
      phase: "sending",
      bytesDone: 0,
      bytesTotal: 1000,
      name: "a.bin",
    });
    expect(ticks.length).toBe(1);
    expect(ticks[0].patch.speedBps).toBe(0);

    tracker.update("t1", 400);
    await sleep(ft.SPEED_POLL_MS + 50);
    expect(ticks.length > 1).toBe(true);
    var last = ticks[ticks.length - 1].patch;
    expect(last.bytesDone).toBe(400);
    expect(last.speedBps > 0).toBe(true);
    expect(last.etaSecs != null).toBe(true);
    tracker.stop("t1");
  });

  test("file-transfer inbound offer packet window ack complete", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    var frames = await BP.require("chat/lib/frames");
    var messages = [];
    var progressMap = {};
    var blobs = {};
    var sentProgress = [];
    var sentFile = [];

    var api = ft.createFileTransfer({
      canCompose: function () {
        return true;
      },
      resolvePeerId: function () {
        return "peer-a";
      },
      patchMessages: function (updater) {
        messages = updater(messages);
      },
      patchMessagesForPeer: function (updater) {
        messages = updater(messages);
      },
      setTransferProgress: function (id, patch) {
        progressMap[id] = Object.assign({}, progressMap[id] || {}, patch);
      },
      clearTransferProgress: function (id) {
        delete progressMap[id];
      },
      getTransferProgress: function (id) {
        return progressMap[id] || null;
      },
      getBlobUrl: function (id) {
        return blobs[id] || null;
      },
      setBlobUrl: function (id, url) {
        blobs[id] = url;
      },
      revokeBlobUrl: function (id) {
        delete blobs[id];
      },
      sendProgress: function (payload) {
        sentProgress.push(payload);
      },
      sendFile: function (buffer) {
        sentFile.push(buffer);
      },
      waitBufferedLow: function () {
        return Promise.resolve(0);
      },
      maxPacketSize: function () {
        return 64 * 1024;
      },
    });

    var offer = frames.decode(
      frames.fileOffer({
        id: "f1",
        name: "a.txt",
        mime: "text/plain",
        size: 4,
      }),
    );
    api.handleProgressFrame(offer, "peer-a");
    expect(messages.length).toBe(1);
    expect(messages[0].attachment.phase).toBe("receiving");

    api.handleProgressFrame(
      frames.decode(frames.fileWindow("f1", 4)),
      "peer-a",
    );

    var packet = ft.encodePacket("f1", 0, new Uint8Array([65, 66, 67, 68]));
    api.handleFilePacket(packet, "peer-a");
    await sleep(10);

    var ack = sentProgress
      .map(function (p) {
        return frames.decode(p);
      })
      .find(function (f) {
        return f && f.action === "ack";
      });
    expect(Boolean(ack)).toBe(true);
    expect(ack.bytesReceived).toBe(4);
    // Full receive finalizes immediately (no need to wait for complete frame).
    expect(messages[0].attachment.phase).toBe("complete");
    expect(Boolean(blobs.f1)).toBe(true);
    expect(Boolean(messages[0].attachment.url)).toBe(true);
    expect(progressMap.f1.url).toBe(blobs.f1);
  });

  test("file-transfer outbound uses slice and respects max size", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    var frames = await BP.require("chat/lib/frames");
    var messages = [];
    var progressMap = {};
    var sentProgress = [];
    var sentFile = [];
    var file = mockFile(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "x.bin");

    var api = ft.createFileTransfer({
      canCompose: function () {
        return true;
      },
      resolvePeerId: function () {
        return "peer-b";
      },
      patchMessages: function (updater) {
        messages = updater(messages);
      },
      patchMessagesForPeer: function (updater) {
        messages = updater(messages);
      },
      setTransferProgress: function (id, patch) {
        progressMap[id] = Object.assign({}, progressMap[id] || {}, patch);
      },
      clearTransferProgress: function (id) {
        delete progressMap[id];
      },
      getTransferProgress: function () {
        return null;
      },
      getBlobUrl: function () {
        return null;
      },
      setBlobUrl: function () {},
      revokeBlobUrl: function () {},
      sendProgress: function (payload) {
        sentProgress.push(payload);
      },
      sendFile: function (buffer) {
        sentFile.push(buffer);
      },
      waitBufferedLow: function () {
        return Promise.resolve(0);
      },
      maxPacketSize: function () {
        return 64 * 1024;
      },
    });

    api.handleAttach(file);
    await sleep(30);
    expect(messages.length).toBe(1);
    expect(file._sliceCalls.length).toBeGreaterThan(0);
    expect(typeof file.arrayBuffer).toBe("undefined");

    var framesSent = sentProgress.map(function (p) {
      return frames.decode(p);
    });
    expect(framesSent[0].action).toBe("offer");
    expect(
      framesSent.some(function (f) {
        return f.action === "window";
      }),
    ).toBe(true);
    expect(sentFile.length).toBeGreaterThan(0);

    var id = messages[0].id;
    api.handleProgressFrame(
      frames.decode(frames.fileAck(id, 8)),
      "peer-b",
    );
    await sleep(30);
    expect(
      framesSent.concat(sentProgress.map(frames.decode)).some(function (f) {
        return f && f.action === "complete";
      }) ||
        sentProgress
          .map(frames.decode)
          .some(function (f) {
            return f && f.action === "complete";
          }),
    ).toBe(true);

    var huge = mockFile(new Uint8Array(0), "huge.bin");
    huge.size = frames.fileMaxBytes() + 1;
    huge.slice = function () {
      throw new Error("should not slice oversize");
    };
    var before = messages.length;
    api.handleAttach(huge);
    expect(messages.length).toBe(before + 1);
    expect(messages[messages.length - 1].attachment.phase).toBe("failed");
  });

  test("file-transfer cancel", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    var frames = await BP.require("chat/lib/frames");
    var messages = [];
    var sentProgress = [];
    var api = ft.createFileTransfer({
      canCompose: function () {
        return true;
      },
      resolvePeerId: function () {
        return "peer-c";
      },
      patchMessages: function (updater) {
        messages = updater(messages);
      },
      patchMessagesForPeer: function (updater) {
        messages = updater(messages);
      },
      setTransferProgress: function () {},
      clearTransferProgress: function () {},
      getTransferProgress: function () {
        return null;
      },
      getBlobUrl: function () {
        return null;
      },
      setBlobUrl: function () {},
      revokeBlobUrl: function () {},
      sendProgress: function (payload) {
        sentProgress.push(payload);
      },
      sendFile: function () {},
      waitBufferedLow: function () {
        return Promise.resolve(0);
      },
      maxPacketSize: function () {
        return 64 * 1024;
      },
    });

    var offer = frames.decode(
      frames.fileOffer({ id: "c1", name: "c.bin", size: 10 }),
    );
    api.handleProgressFrame(offer, "peer-c");
    api.handleCancelFile("c1");
    expect(messages[0].attachment.phase).toBe("cancelled");
    expect(frames.decode(sentProgress[sentProgress.length - 1]).action).toBe(
      "cancel",
    );
  });

  test("file-transfer queues packets before offer and rejects incomplete", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    var frames = await BP.require("chat/lib/frames");
    var messages = [];
    var progressMap = {};
    var blobs = {};
    var sentProgress = [];

    function makeApi() {
      return ft.createFileTransfer({
        canCompose: function () {
          return true;
        },
        resolvePeerId: function () {
          return "peer-q";
        },
        patchMessages: function (updater) {
          messages = updater(messages);
        },
        patchMessagesForPeer: function (updater) {
          messages = updater(messages);
        },
        setTransferProgress: function (id, patch) {
          progressMap[id] = Object.assign({}, progressMap[id] || {}, patch);
        },
        clearTransferProgress: function (id) {
          delete progressMap[id];
        },
        getTransferProgress: function (id) {
          return progressMap[id] || null;
        },
        getBlobUrl: function (id) {
          return blobs[id] || null;
        },
        setBlobUrl: function (id, url) {
          blobs[id] = url;
        },
        revokeBlobUrl: function (id) {
          delete blobs[id];
        },
        sendProgress: function (payload) {
          sentProgress.push(payload);
        },
        sendFile: function () {},
        waitBufferedLow: function () {
          return Promise.resolve(0);
        },
        maxPacketSize: function () {
          return 64 * 1024;
        },
      });
    }

    var api = makeApi();
    // Packets arrive before offer (out of order); offer should flush sorted.
    api.handleFilePacket(
      ft.encodePacket("q1", 2, new Uint8Array([67, 68])),
      "peer-q",
    );
    api.handleFilePacket(
      ft.encodePacket("q1", 0, new Uint8Array([65, 66])),
      "peer-q",
    );
    expect(messages.length).toBe(0);

    api.handleProgressFrame(
      frames.decode(
        frames.fileOffer({
          id: "q1",
          name: "q.bin",
          mime: "text/plain",
          size: 4,
        }),
      ),
      "peer-q",
    );
    expect(messages.length).toBe(1);
    expect(progressMap.q1.bytesDone).toBe(4);

    api.handleProgressFrame(
      frames.decode(frames.fileComplete("q1")),
      "peer-q",
    );
    expect(messages[0].attachment.phase).toBe("complete");
    expect(Boolean(blobs.q1)).toBe(true);

    // Short receive must fail, not complete with a partial blob.
    messages = [];
    progressMap = {};
    blobs = {};
    sentProgress = [];
    api = makeApi();
    api.handleProgressFrame(
      frames.decode(
        frames.fileOffer({
          id: "q2",
          name: "short.bin",
          size: 8,
        }),
      ),
      "peer-q",
    );
    api.handleFilePacket(
      ft.encodePacket("q2", 0, new Uint8Array([1, 2, 3, 4])),
      "peer-q",
    );
    api.handleProgressFrame(
      frames.decode(frames.fileComplete("q2")),
      "peer-q",
    );
    expect(messages[0].attachment.phase).toBe("failed");
    expect(Boolean(blobs.q2)).toBe(false);

    // Second inbound offer while busy is rejected.
    messages = [];
    progressMap = {};
    blobs = {};
    sentProgress = [];
    api = makeApi();
    api.handleProgressFrame(
      frames.decode(
        frames.fileOffer({ id: "busy1", name: "a.bin", size: 100 }),
      ),
      "peer-q",
    );
    api.handleProgressFrame(
      frames.decode(
        frames.fileOffer({ id: "busy2", name: "b.bin", size: 100 }),
      ),
      "peer-q",
    );
    expect(messages.length).toBe(1);
    expect(messages[0].id).toBe("busy1");
    var err = sentProgress
      .map(function (p) {
        return frames.decode(p);
      })
      .find(function (f) {
        return f && f.action === "error" && f.id === "busy2";
      });
    expect(Boolean(err)).toBe(true);
  });

  test("file-transfer resolveFileMime uses name when type missing", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    expect(ft.mimeFromName("20250428_184731.jpg")).toBe("image/jpeg");
    expect(ft.resolveFileMime({ type: "" }, "shot.png")).toBe("image/png");
    expect(
      ft.resolveFileMime({ type: "application/octet-stream" }, "a.webp"),
    ).toBe("image/webp");
    expect(ft.resolveFileMime({ type: "image/jpeg" }, "a.bin")).toBe(
      "image/jpeg",
    );
  });

  test("file-transfer outbound image sets preview blob url", async function () {
    var ft = await BP.require("chat/lib/shell/file-transfer");
    var messages = [];
    var blobs = {};
    var sentProgress = [];
    var pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    var file =
      typeof File !== "undefined"
        ? new File([pngBytes], "photo.png", { type: "image/png" })
        : null;
    if (!file || typeof URL === "undefined" || !URL.createObjectURL) {
      expect(true).toBe(true);
      return;
    }

    var api = ft.createFileTransfer({
      canCompose: function () {
        return true;
      },
      resolvePeerId: function () {
        return "peer-img";
      },
      patchMessages: function (updater) {
        messages = updater(messages);
      },
      patchMessagesForPeer: function (updater) {
        messages = updater(messages);
      },
      setTransferProgress: function () {},
      clearTransferProgress: function () {},
      getTransferProgress: function () {
        return null;
      },
      getBlobUrl: function (id) {
        return blobs[id] || null;
      },
      setBlobUrl: function (id, url) {
        blobs[id] = url;
      },
      revokeBlobUrl: function (id) {
        delete blobs[id];
      },
      sendProgress: function (payload) {
        sentProgress.push(payload);
      },
      sendFile: function () {},
      waitBufferedLow: function () {
        return Promise.resolve(0);
      },
      maxPacketSize: function () {
        return 64 * 1024;
      },
    });

    api.handleAttach(file);
    expect(messages.length).toBe(1);
    expect(messages[0].attachment.mime).toBe("image/png");
    expect(Boolean(messages[0].attachment.url)).toBe(true);
    expect(blobs[messages[0].id]).toBe(messages[0].attachment.url);
    expect(String(messages[0].attachment.url).indexOf("blob:") === 0).toBe(
      true,
    );
  });
})();

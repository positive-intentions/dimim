(function () {
  var test = DimTest.test;
  var expect = DimTest.expect;

  test("directory migrate legacy and outbox", async function () {
    var d = await BP.require("chat/lib/directory");
    var empty = d.emptyDirectory();
    expect(empty.peers.length).toBe(0);

    var migrated = d.migrateLegacy({
      connection: {
        phase: "connected",
        peer: { id: "alex", displayName: "Alex", handle: "alex" },
        role: "offerer",
        localCode: "wu1:x",
      },
      messages: [
        {
          id: "1",
          direction: "out",
          kind: "text",
          body: "hi",
          status: "sent",
          createdAt: "2020-01-01T00:00:00.000Z",
        },
      ],
    });
    expect(migrated.peers.length).toBe(1);
    expect(migrated.peers[0].handle).toBe("alex");
    expect(migrated.threads.alex.length).toBe(1);
    expect(migrated.sessions.alex.phase).toBe("connected");

    var withPeer = d.upsertPeer(empty, {
      displayName: "Bo",
      handle: "bo",
    });
    expect(withPeer.peers[0].handle).toBe("bo");
    var peerId = withPeer.peers[0].id;

    var queued = d.appendMessage(withPeer, peerId, {
      id: "m1",
      direction: "out",
      kind: "text",
      body: "later",
      status: "queued",
    });
    queued = d.enqueueOutbox(queued, peerId, {
      messageId: "m1",
      frame: '{"type":"chat"}',
    });
    expect(d.peekOutbox(queued, peerId).length).toBe(1);
    var shifted = d.shiftOutbox(queued, peerId);
    expect(shifted.entry.messageId).toBe("m1");
    expect(d.peekOutbox(shifted.dir, peerId).length).toBe(0);

    var unread = d.bumpUnread(shifted.dir, peerId);
    expect(unread.unread[peerId]).toBe(1);
    unread = d.clearUnread(unread, peerId);
    expect(unread.unread[peerId]).toBe(0);

    var withCall = d.appendCall(unread, {
      peerId: peerId,
      name: "Bo",
      kind: "voice",
      direction: "outgoing",
      duration: "0:12",
    });
    expect(d.callListItems(withCall).length).toBe(1);
    expect(d.chatListItems(withCall)[0].name).toBe("Bo");
    expect(d.contactListItems(withCall)[0].handle).toBe("bo");

    var moved = d.setSession(withCall, "slot-1", {
      phase: "shareInvite",
      localCode: "abc",
      slotId: "slot-1",
    });
    moved = d.moveSession(moved, "slot-1", peerId);
    expect(moved.sessions[peerId].localCode).toBe("abc");
    expect(moved.sessions["slot-1"]).toBe(undefined);

    expect(d.findPeerByHandle(moved, "bo").id).toBe(peerId);
    expect(d.isConnected(moved, peerId)).toBe(false);

    // Connected-without-peer migrates a placeholder peer.
    var connectedNoPeer = d.migrateLegacy({
      connection: { phase: "connected", role: "answerer" },
      messages: [],
    });
    expect(connectedNoPeer.peers.length).toBe(1);
    expect(connectedNoPeer.peers[0].handle).toBe("peer");

    // Invite-only legacy keeps a pairing session.
    var inviteOnly = d.migrateLegacy({
      connection: {
        phase: "shareInvite",
        localCode: "wu1:invite",
        role: "offerer",
        statusBanner: "Share",
      },
    });
    expect(inviteOnly.peers.length).toBe(0);
    expect(inviteOnly.sessions.pairing.localCode).toBe("wu1:invite");

    // clearOutbox + multi-peer sort by last message time.
    var cleared = d.clearOutbox(queued, peerId);
    expect(d.peekOutbox(cleared, peerId).length).toBe(0);
    var second = d.upsertPeer(cleared, {
      displayName: "Cy",
      handle: "cy",
    });
    var cyId = second.peers[1] ? second.peers[1].id : second.peers[0].id;
    if (cyId === peerId) {
      cyId = second.peers[0].id === peerId ? second.peers[1].id : second.peers[0].id;
    }
    second = d.appendMessage(second, cyId, {
      id: "m2",
      direction: "in",
      kind: "text",
      body: "newer",
      status: "delivered",
      createdAt: "2099-01-01T00:00:00.000Z",
    });
    second = d.appendMessage(second, peerId, {
      id: "m0",
      direction: "out",
      kind: "text",
      body: "older",
      status: "sent",
      createdAt: "2000-01-01T00:00:00.000Z",
    });
    var items = d.chatListItems(second);
    expect(items[0].id).toBe(cyId);

    expect(d.newId("x").indexOf("x-")).toBe(0);

    var origUUID = crypto.randomUUID;
    try {
      delete crypto.randomUUID;
      expect(d.newId("y").indexOf("y-")).toBe(0);
    } finally {
      if (origUUID) crypto.randomUUID = origUUID;
    }
  });
})();

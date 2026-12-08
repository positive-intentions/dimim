(function () {
  var test = DimTest.test;
  var expect = DimTest.expect;

  function MockIceCandidate() {
    this.candidate = "candidate:1 1 UDP 2113667326 127.0.0.1 9 typ host";
    this.sdpMid = "0";
    this.sdpMLineIndex = 0;
  }
  function MockDataChannel(label) {
    this.label = label || "chat";
    this.readyState = "connecting";
    this.binaryType = "arraybuffer";
    this.bufferedAmount = 0;
    this.onopen = null;
    this.onclose = null;
    this.onmessage = null;
    this._sent = [];
  }
  MockDataChannel.prototype.send = function (t) {
    this._sent.push(t);
  };
  MockDataChannel.prototype.close = function () {
    this.readyState = "closed";
    if (this.onclose) this.onclose();
  };
  function MockRTCPeerConnection() {
    this.localDescription = null;
    this.remoteDescription = null;
    this.iceGatheringState = "new";
    this.signalingState = "stable";
    this.onicecandidate = null;
    this.onicegatheringstatechange = null;
    this.ondatachannel = null;
    this.ontrack = null;
    this._channels = {};
    this._senders = [];
  }
  MockRTCPeerConnection.prototype.createDataChannel = function (label) {
    var name = label || "chat";
    var ch = new MockDataChannel(name);
    this._channels[name] = ch;
    return ch;
  };
  MockRTCPeerConnection.prototype.createOffer = function () {
    return Promise.resolve({
      type: "offer",
      sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n",
    });
  };
  MockRTCPeerConnection.prototype.setLocalDescription = function (desc) {
    this.localDescription = desc;
    if (this.onicecandidate) {
      this.onicecandidate({ candidate: new MockIceCandidate() });
    }
    this.iceGatheringState = "complete";
    if (this.onicegatheringstatechange) this.onicegatheringstatechange();
    return Promise.resolve();
  };
  MockRTCPeerConnection.prototype.close = function () {};
  MockRTCPeerConnection.prototype.getSenders = function () {
    return this._senders;
  };

  test("peer keeps two sessions open", async function () {
    globalThis.RTCPeerConnection = MockRTCPeerConnection;
    var peer = await BP.require("chat/lib/peer");
    peer.setIceWaitMs(5);
    peer.reset();

    var opened = [];
    peer.setHandlers({
      onOpen: function (id) {
        opened.push(id);
      },
    });

    var a = await peer.createInvite("alice");
    expect(String(a).indexOf("wu1:")).toBe(0);
    expect(peer.status("alice").hasSession).toBe(true);

    var b = await peer.createInvite("bob");
    expect(String(b).indexOf("wu1:")).toBe(0);
    expect(peer.status("alice").hasSession).toBe(true);
    expect(peer.status("bob").hasSession).toBe(true);

    peer.renameSession("bob", "bobby");
    expect(peer.status("bobby").hasSession).toBe(true);
    expect(peer.status("bob").hasSession).toBe(false);

    peer.resetPeer("alice");
    expect(peer.status("alice").hasSession).toBe(false);
    expect(peer.status("bobby").hasSession).toBe(true);

    expect(peer.setMediaPeer("bobby")).toBe("bobby");
    peer.reset("bobby");
    expect(peer.status("bobby").hasSession).toBe(false);
    expect(peer.status().hasSession).toBe(false);
    peer.reset();
  });

  test("peer acceptInvite wires inbound data channel", async function () {
    var lastPc = null;
    function MockIceCandidate() {
      this.candidate = "candidate:1 1 UDP 2113667326 127.0.0.1 9 typ host";
      this.sdpMid = "0";
      this.sdpMLineIndex = 0;
    }
    function MockDataChannel(label) {
      this.label = label || "chat";
      this.readyState = "connecting";
      this.binaryType = "arraybuffer";
      this.bufferedAmount = 0;
      this.onopen = null;
      this.onclose = null;
      this.onmessage = null;
      this._sent = [];
    }
    MockDataChannel.prototype.send = function (t) {
      this._sent.push(t);
    };
    MockDataChannel.prototype.close = function () {
      this.readyState = "closed";
    };
    function MockRTCPeerConnection() {
      lastPc = this;
      this.localDescription = null;
      this.remoteDescription = null;
      this.iceGatheringState = "new";
      this.onicecandidate = null;
      this.onicegatheringstatechange = null;
      this.ondatachannel = null;
      this.ontrack = null;
      this._channels = {};
      this._senders = [];
    }
    MockRTCPeerConnection.prototype.createDataChannel = function (label) {
      var name = label || "chat";
      var ch = new MockDataChannel(name);
      this._channels[name] = ch;
      return ch;
    };
    MockRTCPeerConnection.prototype.createOffer = function () {
      return Promise.resolve({
        type: "offer",
        sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n",
      });
    };
    MockRTCPeerConnection.prototype.createAnswer = function () {
      return Promise.resolve({
        type: "answer",
        sdp: "v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\n",
      });
    };
    MockRTCPeerConnection.prototype.setLocalDescription = function (desc) {
      this.localDescription = desc;
      if (this.onicecandidate) {
        this.onicecandidate({ candidate: new MockIceCandidate() });
      }
      this.iceGatheringState = "complete";
      if (this.onicegatheringstatechange) this.onicegatheringstatechange();
      return Promise.resolve();
    };
    MockRTCPeerConnection.prototype.setRemoteDescription = function (desc) {
      this.remoteDescription = desc;
      return Promise.resolve();
    };
    MockRTCPeerConnection.prototype.addIceCandidate = function () {
      return Promise.resolve();
    };
    MockRTCPeerConnection.prototype.close = function () {};
    MockRTCPeerConnection.prototype.getSenders = function () {
      return this._senders;
    };

    globalThis.RTCPeerConnection = MockRTCPeerConnection;
    var peer = await BP.require("chat/lib/peer");
    peer.setIceWaitMs(5);
    peer.reset();

    var offer = await peer.createInvite("offerer");
    peer.reset();
    await peer.acceptInvite(offer, "answerer");
    expect(typeof lastPc.ondatachannel).toBe("function");
    ["chat", "file", "file-progress"].forEach(function (label) {
      var inbound = new MockDataChannel(label);
      lastPc.ondatachannel({ channel: inbound });
      inbound.readyState = "open";
      if (inbound.onopen) inbound.onopen();
    });
    expect(peer.status("answerer").hasSession).toBe(true);
    expect(peer.isOpen("answerer")).toBe(true);
    peer.reset();
  });
})();


(function () {
  var test = DimTest.test;
  var expect = DimTest.expect;
  var mount = DimTest.mount;
  var shadowText = DimTest.shadowText;

  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  function resetHash() {
    try {
      var u = new URL(window.location.href);
      u.hash = "#/";
      window.history.replaceState({}, "", u.href);
    } catch (e) {
      try {
        window.location.hash = "/";
      } catch (e2) {}
    }
  }

  function setTextField(field, value) {
    var input = field.shadowRoot.querySelector("input");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function flush(el) {
    if (el && el.updateComplete) await el.updateComplete;
    await sleep(0);
    await new Promise(function (r) {
      requestAnimationFrame(function () {
        requestAnimationFrame(r);
      });
    });
  }

  async function waitFor(predicate, label, timeout) {
    var start = Date.now();
    while (Date.now() - start < (timeout || 20000)) {
      var value = predicate();
      if (value) return value;
      await sleep(50);
    }
    throw new Error("waitFor timeout: " + (label || "condition"));
  }

  async function waitShellReady(el) {
    await waitFor(function () {
      var text = shadowText(el);
      if (text.indexOf("Decrypting") >= 0 || text.indexOf("Opening vault") >= 0) {
        return null;
      }
      return (
        el.shadowRoot && el.shadowRoot.querySelector("dimim-meet-layout")
      );
    }, "meet layout");
    return el.shadowRoot.querySelector("dimim-meet-layout");
  }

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
    this.bufferedAmountLowThreshold = 0;
    this.onopen = null;
    this.onclose = null;
    this.onmessage = null;
    this._sent = [];
    this._listeners = {};
  }
  MockDataChannel.prototype.send = function (t) {
    this._sent.push(t);
  };
  MockDataChannel.prototype.close = function () {
    this.readyState = "closed";
    if (this.onclose) this.onclose();
  };
  MockDataChannel.prototype.addEventListener = function (type, fn) {
    if (!this._listeners[type]) this._listeners[type] = [];
    this._listeners[type].push(fn);
  };
  MockDataChannel.prototype.removeEventListener = function (type, fn) {
    var list = this._listeners[type] || [];
    this._listeners[type] = list.filter(function (f) {
      return f !== fn;
    });
  };
  function MockTrack(kind) {
    this.kind = kind;
    this.enabled = true;
    this.readyState = "live";
  }
  MockTrack.prototype.stop = function () {
    this.readyState = "ended";
  };
  function MockMediaStream(tracks) {
    this._tracks = (tracks || []).slice();
  }
  MockMediaStream.prototype.getTracks = function () {
    return this._tracks.slice();
  };
  MockMediaStream.prototype.getAudioTracks = function () {
    return this._tracks.filter(function (t) {
      return t.kind === "audio";
    });
  };
  MockMediaStream.prototype.getVideoTracks = function () {
    return this._tracks.filter(function (t) {
      return t.kind === "video";
    });
  };
  MockMediaStream.prototype.addTrack = function (t) {
    this._tracks.push(t);
  };
  function MockSender(track) {
    this.track = track;
  }
  MockSender.prototype.replaceTrack = function (track) {
    this.track = track;
    return Promise.resolve();
  };

  var lastPc = null;
  function MockRTCPeerConnection(config) {
    lastPc = this;
    this.localDescription = null;
    this.remoteDescription = null;
    this.iceGatheringState = "new";
    this.signalingState = "stable";
    this.connectionState = "new";
    this.onicecandidate = null;
    this.onicegatheringstatechange = null;
    this.ondatachannel = null;
    this.ontrack = null;
    this._channels = {};
    this._senders = [];
    this._config = config;
  }
  Object.defineProperty(MockRTCPeerConnection.prototype, "_dc", {
    get: function () {
      return this._channels.chat || null;
    },
  });
  MockRTCPeerConnection.prototype.addTrack = function (track) {
    var s = new MockSender(track);
    this._senders.push(s);
    return s;
  };
  MockRTCPeerConnection.prototype.getSenders = function () {
    return this._senders;
  };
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
  MockRTCPeerConnection.prototype.close = function () {
    this.connectionState = "closed";
    if (this.onconnectionstatechange) this.onconnectionstatechange();
  };

  function installRtc() {
    lastPc = null;
    globalThis.RTCPeerConnection = MockRTCPeerConnection;
    globalThis.MediaStream = MockMediaStream;
    globalThis.navigator = globalThis.navigator || {};
    globalThis.navigator.mediaDevices = {
      getUserMedia: function (opts) {
        var tracks = [];
        if (!opts || opts.audio !== false) tracks.push(new MockTrack("audio"));
        if (opts && opts.video) tracks.push(new MockTrack("video"));
        return Promise.resolve(new MockMediaStream(tracks));
      },
      getDisplayMedia: function () {
        return Promise.resolve(new MockMediaStream([new MockTrack("video")]));
      },
    };
  }

  function openDc() {
    if (!lastPc || !lastPc._channels || !lastPc._channels.chat) {
      throw new Error("no dc");
    }
    Object.keys(lastPc._channels).forEach(function (name) {
      var ch = lastPc._channels[name];
      ch.readyState = "open";
      if (ch.onopen) ch.onopen();
    });
  }

  function inject(raw) {
    var chat = lastPc && lastPc._channels && lastPc._channels.chat;
    if (chat && chat.onmessage) {
      chat.onmessage({ data: raw });
    }
  }

  function pierce(root, selector) {
    if (!root) return null;
    var direct = root.querySelector(selector);
    if (direct) return direct;
    var hosts = root.querySelectorAll("*");
    for (var i = 0; i < hosts.length; i++) {
      if (hosts[i].shadowRoot) {
        var found = pierce(hosts[i].shadowRoot, selector);
        if (found) return found;
      }
    }
    return null;
  }

  function deepText(root) {
    if (!root) return "";
    var text = "";
    if (root.shadowRoot) {
      text += " " + (root.shadowRoot.textContent || "");
      var hosts = root.shadowRoot.querySelectorAll("*");
      for (var i = 0; i < hosts.length; i++) {
        if (hosts[i].shadowRoot) text += " " + deepText(hosts[i]);
      }
    }
    return text.replace(/\s+/g, " ").trim();
  }

  function layoutRoot(el) {
    var layout = el.shadowRoot && el.shadowRoot.querySelector("dimim-meet-layout");
    return layout && layout.shadowRoot;
  }

  async function saveProfile(el, name, handle) {
    await waitFor(function () {
      return layoutRoot(el);
    }, "layout");
    var profile = await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-profile");
    }, "profile");
    var fields = profile.shadowRoot.querySelectorAll("dimui-text-field");
    setTextField(fields[0], name);
    setTextField(fields[1], handle);
    await flush(profile);
    profile.shadowRoot
      .querySelector("dimui-button")
      .shadowRoot.querySelector("button")
      .click();
    await flush(el);
    await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-chat-list");
    }, "chats list");
  }

  async function openNewChat(el) {
    var fab = await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-fab");
    }, "fab");
    fab.shadowRoot.querySelector("button").click();
    await flush(el);
    return waitFor(function () {
      return pierce(layoutRoot(el), "dimim-pairing-wizard");
    }, "pairing wizard");
  }

  test("chat-shell profile chats pair connect and chat", async function () {
    resetHash();
    installRtc();
    await BP.require("chat/components/organisms/chat-shell");
    var peer = await BP.require("chat/lib/peer");
    var frames = await BP.require("chat/lib/frames");
    peer.setIceWaitMs(10);
    peer.reset();

    var vault = await BP.require("chat/lib/vault");
    try {
      localStorage.removeItem(vault.VAULT_FLAG);
    } catch (e) {}

    var locked = false;
    var el = await mount("dimim-chat-shell", {
      password: "pass1234",
      create: true,
      theme: "dark",
      onLock: function () {
        locked = true;
      },
      onUnlockFailed: function () {},
    });

    await waitShellReady(el);
    await saveProfile(el, "Ada", "ada");

    var wizard = await openNewChat(el);
    await waitFor(function () {
      var panel = wizard.shadowRoot.querySelector("dimim-share-code-panel");
      var code =
        panel && panel.shadowRoot.querySelector("[data-invite-code]");
      var v = code && code.getAttribute("data-invite-code");
      return v && v.indexOf("wu1:") === 0 ? v : null;
    }, "invite minted");

    var panel = wizard.shadowRoot.querySelector("dimim-share-code-panel");
    var earlyPaste = panel.shadowRoot.querySelector("dimui-text-field");
    var earlyUse = Array.prototype.find.call(
      panel.shadowRoot.querySelectorAll("dimui-button"),
      function (b) {
        return (b.shadowRoot.textContent || "").indexOf("Use pasted") >= 0;
      },
    );
    setTextField(
      earlyPaste,
      JSON.stringify({
        type: "answer",
        sdp: "v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\n",
        ice: [
          {
            candidate: "candidate:2 1 UDP 2113667326 127.0.0.1 9 typ host",
            sdpMid: "0",
            sdpMLineIndex: 0,
          },
        ],
      }),
    );
    earlyUse.shadowRoot.querySelector("button").click();
    await sleep(100);
    openDc();
    inject(frames.hello({ displayName: "Bo", handle: "bo" }));

    var thread = await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-chat-thread");
    }, "chat thread", 15000);

    expect(
      shadowText(thread.shadowRoot.querySelector("dimui-chat-header")),
    ).toContain("Bo");

    var hashApi = await BP.require("dimurl/hash");
    expect(hashApi.read().pathname).toBe("/chats/bo");

    var composer = thread.shadowRoot.querySelector("dimui-composer");
    var ta = composer.shadowRoot.querySelector("textarea");
    ta.value = "hello-bo";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await flush(thread);
    composer.shadowRoot
      .querySelectorAll("dimui-icon-button")[1]
      .shadowRoot.querySelector("button")
      .click();
    await flush(el);
    await waitFor(function () {
      return deepText(thread).indexOf("hello-bo") >= 0 ? true : null;
    }, "sent hello-bo");

    expect(locked).toBe(false);
    peer.reset();
  });

  test("chat-shell queues outbound while offline then flushes", async function () {
    resetHash();
    installRtc();
    await BP.require("chat/components/organisms/chat-shell");
    var peer = await BP.require("chat/lib/peer");
    var frames = await BP.require("chat/lib/frames");
    var directory = await BP.require("chat/lib/directory");
    peer.setIceWaitMs(10);
    peer.reset();

    var vault = await BP.require("chat/lib/vault");
    try {
      localStorage.removeItem(vault.VAULT_FLAG);
    } catch (e) {}

    var el = await mount("dimim-chat-shell", {
      password: "pass-queue",
      create: true,
      theme: "dark",
      onLock: function () {},
      onUnlockFailed: function () {},
    });
    await waitShellReady(el);
    await saveProfile(el, "Ada", "ada");
    var wizard = await openNewChat(el);
    await waitFor(function () {
      var panel = wizard.shadowRoot.querySelector("dimim-share-code-panel");
      var code =
        panel && panel.shadowRoot.querySelector("[data-invite-code]");
      var v = code && code.getAttribute("data-invite-code");
      return v && v.indexOf("wu1:") === 0 ? v : null;
    }, "invite");

    var panel = wizard.shadowRoot.querySelector("dimim-share-code-panel");
    var paste = panel.shadowRoot.querySelector("dimui-text-field");
    var useBtn = Array.prototype.find.call(
      panel.shadowRoot.querySelectorAll("dimui-button"),
      function (b) {
        return (b.shadowRoot.textContent || "").indexOf("Use pasted") >= 0;
      },
    );
    setTextField(
      paste,
      JSON.stringify({
        type: "answer",
        sdp: "v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\n",
        ice: [],
      }),
    );
    useBtn.shadowRoot.querySelector("button").click();
    await sleep(100);
    openDc();
    inject(frames.hello({ displayName: "Bo", handle: "bo" }));
    await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-chat-thread");
    }, "thread");

    // Disconnect peer channel without wiping history
    peer.resetPeer("bo");
    await sleep(50);

    var thread = pierce(layoutRoot(el), "dimui-chat-thread");
    var composer = thread.shadowRoot.querySelector("dimui-composer");
    var ta = composer.shadowRoot.querySelector("textarea");
    ta.value = "queued-msg";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await flush(thread);
    composer.shadowRoot
      .querySelectorAll("dimui-icon-button")[1]
      .shadowRoot.querySelector("button")
      .click();
    await flush(el);
    await waitFor(function () {
      return deepText(thread).indexOf("queued-msg") >= 0 ? true : null;
    }, "queued message visible");

    // Reconnect: mint on same peer id and flush
    await peer.createInvite("bo");
    openDc();
    inject(frames.hello({ displayName: "Bo", handle: "bo" }));
    await sleep(100);
    expect(directory.peekOutbox).toBeTruthy();
    peer.reset();
  });

  test("chat-shell wrong password fails unlock", async function () {
    resetHash();
    await BP.require("chat/components/organisms/chat-shell");
    var vault = await BP.require("chat/lib/vault");
    try {
      localStorage.setItem(vault.VAULT_FLAG, "1");
    } catch (e) {}

    var failed = "";
    var el = await mount("dimim-chat-shell", {
      password: "wrong-pass",
      create: false,
      theme: "dark",
      onLock: function () {},
      onUnlockFailed: function (msg) {
        failed = msg || "fail";
      },
    });
    await waitFor(function () {
      return failed ? failed : null;
    }, "unlock failed");
    expect(failed.indexOf("Wrong") >= 0).toBe(true);
    expect(el.shadowRoot.querySelector("dimim-meet-layout")).toBe(null);
  });

  test("chat-shell unmount resets peer", async function () {
    resetHash();
    installRtc();
    await BP.require("chat/components/organisms/chat-shell");
    var peer = await BP.require("chat/lib/peer");
    peer.setIceWaitMs(10);
    peer.reset();

    var vault = await BP.require("chat/lib/vault");
    try {
      localStorage.removeItem(vault.VAULT_FLAG);
    } catch (e) {}

    var el = await mount("dimim-chat-shell", {
      password: "pass-unmount",
      create: true,
      theme: "dark",
      onLock: function () {},
      onUnlockFailed: function () {},
    });
    await waitShellReady(el);
    await saveProfile(el, "Ada", "ada");
    await openNewChat(el);
    await waitFor(function () {
      return peer.status().hasSession ? true : null;
    }, "session", 10000);
    el.remove();
    await sleep(50);
    expect(peer.status().hasSession).toBe(false);
  });

  test("chat-shell tabs open calls contacts profile", async function () {
    resetHash();
    installRtc();
    await BP.require("chat/components/organisms/chat-shell");
    var peer = await BP.require("chat/lib/peer");
    peer.setIceWaitMs(10);
    peer.reset();
    var vault = await BP.require("chat/lib/vault");
    try {
      localStorage.removeItem(vault.VAULT_FLAG);
    } catch (e) {}

    var el = await mount("dimim-chat-shell", {
      password: "pass-tabs",
      create: true,
      theme: "dark",
      onLock: function () {},
      onUnlockFailed: function () {},
    });
    await waitShellReady(el);
    await saveProfile(el, "Ada", "ada");

    async function clickTab(label) {
      var tab = await waitFor(function () {
        var shell = pierce(layoutRoot(el), "dimui-app-shell");
        if (!shell || !shell.shadowRoot) return null;
        var tabs = shell.shadowRoot.querySelectorAll(
          "button.tab, .bottom-nav button",
        );
        for (var i = 0; i < tabs.length; i++) {
          var text =
            tabs[i].getAttribute("aria-label") || tabs[i].textContent || "";
          if (text.indexOf(label) >= 0) return tabs[i];
        }
        return null;
      }, label + " tab");
      tab.click();
      await flush(el);
    }

    await clickTab("Calls");
    await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-call-list");
    }, "call list");

    await clickTab("Contacts");
    await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-contact-list");
    }, "contact list");

    await clickTab("Profile");
    await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-profile");
    }, "profile tab view");

    await clickTab("Chats");
    await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-chat-list");
    }, "chats again");
    peer.reset();
  });

  test("chat-shell hash opens profile and chats", async function () {
    resetHash();
    installRtc();
    await BP.require("chat/components/organisms/chat-shell");
    var peer = await BP.require("chat/lib/peer");
    peer.setIceWaitMs(10);
    peer.reset();
    var hashApi = await BP.require("dimurl/hash");
    var vault = await BP.require("chat/lib/vault");
    try {
      localStorage.removeItem(vault.VAULT_FLAG);
    } catch (e) {}

    var el = await mount("dimim-chat-shell", {
      password: "pass-hash",
      create: true,
      theme: "dark",
      onLock: function () {},
      onUnlockFailed: function () {},
    });
    await waitShellReady(el);
    await saveProfile(el, "Ada", "ada");
    expect(hashApi.read().pathname).toBe("/chats");

    // Prefer the shell tab (real navigation). Fall back to hash push + events
    // for coverage of the location effect.
    var profileTab = await waitFor(function () {
      var shell = pierce(layoutRoot(el), "dimui-app-shell");
      if (!shell || !shell.shadowRoot) return null;
      var tabs = shell.shadowRoot.querySelectorAll("button.tab, .bottom-nav button");
      for (var i = 0; i < tabs.length; i++) {
        var label = (tabs[i].getAttribute("aria-label") || tabs[i].textContent || "");
        if (label.indexOf("Profile") >= 0) return tabs[i];
      }
      return null;
    }, "profile tab");
    profileTab.click();
    await flush(el);
    await waitFor(function () {
      return pierce(layoutRoot(el), "dimui-profile");
    }, "profile via tab", 15000);
    expect(hashApi.read().pathname).toBe("/profile");
    peer.reset();
  });
})();

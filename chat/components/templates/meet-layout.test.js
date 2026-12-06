(function () {
  var test = DimTest.test;
  var expect = DimTest.expect;
  var mount = DimTest.mount;

  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  async function waitPierce(root, selector, label) {
    var start = Date.now();
    while (Date.now() - start < 10000) {
      var found = pierce(root, selector);
      if (found) return found;
      await sleep(50);
    }
    throw new Error("waitPierce timeout: " + (label || selector));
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

  test("meet-layout screens: pair chat profile contact", async function () {
    await BP.require("chat/components/templates/meet-layout");

    var pairing = await mount("dimim-meet-layout", {
      theme: "dark",
      activeScreen: "pair",
      pairingProps: {
        theme: "dark",
        phase: "profile",
        profile: {},
        localCode: "wu1:x",
        onProfileContinue: function () {
          return { ok: false, error: "x" };
        },
      },
      threadProps: {},
      profileProps: {},
      contactProps: {},
      callProps: { open: false },
      confirmProps: { open: false },
    });
    expect(pairing.shadowRoot.querySelector("dimim-pairing-wizard")).toBeTruthy();

    var chats = await mount("dimim-meet-layout", {
      theme: "light",
      activeScreen: "chats",
      activeId: null,
      shellTabs: [{ id: "chats", label: "Chats", icon: "💬" }],
      activeTab: "chats",
      chatListProps: {
        items: [{ id: "alex", name: "Alex", preview: "hi", time: "1:00" }],
        selectedId: null,
        onSelect: function () {},
        onNewChat: function () {},
      },
      pairingProps: {},
      threadProps: {},
      profileProps: {},
      contactProps: {},
      callProps: { open: false },
      confirmProps: { open: false },
    });
    expect(chats.shadowRoot.querySelector("dimui-app-shell")).toBeTruthy();
    await waitPierce(chats.shadowRoot, "dimui-chat-list", "chat-list");

    var threadView = await mount("dimim-meet-layout", {
      theme: "light",
      activeScreen: "chats",
      activeId: "alex",
      shellTabs: [{ id: "chats", label: "Chats", icon: "💬" }],
      activeTab: "chats",
      chatListProps: {
        items: [{ id: "alex", name: "Alex", preview: "hi", time: "1:00" }],
        selectedId: "alex",
        onSelect: function () {},
        onNewChat: function () {},
      },
      pairingProps: {},
      threadProps: {
        theme: "light",
        peer: { displayName: "Alex", handle: "alex" },
        connected: true,
        messages: [],
      },
      profileProps: {},
      contactProps: {},
      callProps: { open: false },
      confirmProps: { open: false },
    });
    await waitPierce(threadView.shadowRoot, "dimui-chat-thread", "thread");

    var profile = await mount("dimim-meet-layout", {
      theme: "dark",
      activeScreen: "profile",
      shellTabs: [{ id: "profile", label: "Profile", icon: "👤" }],
      activeTab: "profile",
      pairingProps: {},
      threadProps: {},
      profileProps: {
        theme: "dark",
        profile: { displayName: "Ada", handle: "ada" },
        icePresets: [],
        onBack: function () {},
        onSave: function () {},
      },
      contactProps: {},
      callProps: { open: false },
      confirmProps: { open: false },
    });
    await waitPierce(profile.shadowRoot, "dimui-profile", "profile");

    var contact = await mount("dimim-meet-layout", {
      theme: "dark",
      activeScreen: "contacts",
      activeId: null,
      shellTabs: [{ id: "contacts", label: "Contacts", icon: "👥" }],
      activeTab: "contacts",
      contactListProps: {
        items: [{ id: "alex", name: "Alex", handle: "alex" }],
        selectedId: null,
        onSelect: function () {},
        onAdd: function () {},
      },
      pairingProps: {},
      threadProps: {},
      profileProps: {},
      contactProps: {},
      callProps: { open: false },
      confirmProps: { open: false },
    });
    await waitPierce(contact.shadowRoot, "dimui-contact-list", "contact-list");
  });
})();

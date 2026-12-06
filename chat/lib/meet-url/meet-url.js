BP.module("chat/lib/meet-url", ["dimurl/hash"], function (hashApi) {
  var normalizePath = hashApi.normalizePath;

  var SCREENS = {
    chats: "chats",
    chat: "chat",
    calls: "calls",
    call: "call",
    contacts: "contacts",
    contact: "contact",
    profile: "profile",
    pair: "pair",
  };

  /**
   * Serialize Meet UI location to a hash pathname.
   * @param {{ screen?: string, id?: string }} loc
   * @returns {string}
   */
  function toLocation(loc) {
    loc = loc || {};
    var screen = loc.screen != null ? String(loc.screen) : "";
    var id = loc.id != null && loc.id !== "" ? encodeURIComponent(String(loc.id)) : "";

    if (screen === SCREENS.chat || screen === SCREENS.chats) {
      return id ? "/chats/" + id : "/chats";
    }
    if (screen === SCREENS.call || screen === SCREENS.calls) {
      return id ? "/calls/" + id : "/calls";
    }
    if (screen === SCREENS.contact || screen === SCREENS.contacts) {
      return id ? "/contacts/" + id : "/contacts";
    }
    if (screen === SCREENS.profile) return "/profile";
    if (screen === SCREENS.pair) {
      return id ? "/pair/" + id : "/pair";
    }
    return "/chats";
  }

  /**
   * Parse a hash pathname into Meet UI location.
   * @param {string} path
   * @returns {{ screen: string|null, id: string|null }}
   */
  function fromLocation(path) {
    var p = normalizePath(path);
    var parts = p.split("/").filter(Boolean);

    if (parts.length === 0) {
      return { screen: SCREENS.chats, id: null };
    }

    if (parts[0] === "chats" || parts[0] === "chat") {
      return {
        screen: parts[1] ? SCREENS.chat : SCREENS.chats,
        id: parts[1] ? decodeURIComponent(parts[1]) : null,
      };
    }
    if (parts[0] === "calls" || parts[0] === "call") {
      return {
        screen: parts[1] ? SCREENS.call : SCREENS.calls,
        id: parts[1] ? decodeURIComponent(parts[1]) : null,
      };
    }
    if (parts[0] === "contacts" || parts[0] === "contact") {
      return {
        screen: parts[1] ? SCREENS.contact : SCREENS.contacts,
        id: parts[1] ? decodeURIComponent(parts[1]) : null,
      };
    }
    if (parts[0] === "profile") {
      return { screen: SCREENS.profile, id: null };
    }
    if (parts[0] === "pair") {
      return {
        screen: SCREENS.pair,
        id: parts[1] ? decodeURIComponent(parts[1]) : null,
      };
    }

    return { screen: null, id: null };
  }

  return {
    SCREENS: SCREENS,
    toLocation: toLocation,
    fromLocation: fromLocation,
  };
});

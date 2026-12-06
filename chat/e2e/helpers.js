/**
 * Two-iframe e2e helpers. Peers use DimTest.open so they share the live
 * side-by-side preview and the same srcdoc isolation as meet-app e2e.
 */
(function (global) {
  var openPeers = [];

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function seedWithImpl(seed) {
    seed = seed || {};
    try {
      var impl =
        (document.documentElement &&
          document.documentElement.dataset &&
          document.documentElement.dataset.dimRuntime) ||
        "";
      if (impl === "js" || impl === "wasm") {
        if (seed["dimim-impl"] == null) seed["dimim-impl"] = impl;
      }
    } catch (e) {}
    return seed;
  }

  function openPeer(label, opts) {
    opts = opts || {};
    if (typeof DimTest === "undefined" || typeof DimTest.open !== "function") {
      return Promise.reject(new Error("DimimE2E.openPeer: DimTest.open missing"));
    }
    var openOpts = {
      ready: opts.ready || "dimui-unlock",
      timeout: opts.timeout || 60000,
      seed: seedWithImpl(opts.seed),
    };
    if (opts.cover != null) openOpts.cover = opts.cover;
    if (opts.visible != null) openOpts.visible = opts.visible;
    if (opts.mode) openOpts.mode = opts.mode;

    return DimTest.open(opts.url || "./index.html", openOpts)
      .then(function (page) {
        openPeers.push(page);
        try {
          var w = page.window;
          if (w && w.BP && w.BP.require) {
            return w.BP.require("chat/lib/peer").then(function (peer) {
              if (peer && peer.setIceWaitMs) peer.setIceWaitMs(1500);
              if (peer && peer.setIcePreset) peer.setIcePreset("cloudflare");
              return page;
            });
          }
        } catch (e) {}
        return page;
      })
      .catch(function (err) {
        var hint = "";
        try {
          var frame = document.getElementById("dim-test-e2e-preview-frame");
          var iframes = frame && frame.querySelectorAll("iframe");
          var iframe = iframes && iframes[iframes.length - 1];
          var doc =
            iframe &&
            (iframe.contentDocument ||
              (iframe.contentWindow && iframe.contentWindow.document));
          if (doc && doc.body) {
            hint = String(doc.body.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 180);
          }
        } catch (e2) {}
        var msg = err && err.message ? err.message : String(err);
        if (hint) {
          throw new Error(
            msg + " (peer " + (label || "?") + " body: " + hint + ")",
          );
        }
        throw err;
      });
  }

  function closeAllPeers() {
    while (openPeers.length) {
      var page = openPeers.pop();
      try {
        if (page && typeof page.close === "function") page.close();
      } catch (e) {}
    }
  }

  function readCode(page) {
    return page.wait(function () {
      var el = page.query("[data-invite-code]");
      if (!el) return null;
      var code = el.getAttribute("data-invite-code") || "";
      return code && code.indexOf("wu1:") === 0 ? code : null;
    }, 60000);
  }

  function pasteField(panel) {
    return (
      (panel.shadowRoot &&
        panel.shadowRoot.querySelector(".paste-row dimui-text-field")) ||
      null
    );
  }

  function pasteCode(page, code) {
    return page
      .wait("dimim-share-code-panel", 30000)
      .then(function () {
        var panel = page.query("dimim-share-code-panel");
        var field = pasteField(panel);
        if (!field) {
          var toggle = Array.prototype.find.call(
            panel.shadowRoot.querySelectorAll("dimui-button"),
            function (b) {
              var t = (b.shadowRoot && b.shadowRoot.textContent) || "";
              return (
                t.indexOf("Paste peer code") >= 0 ||
                t.indexOf("Hide paste") >= 0
              );
            },
          );
          if (
            toggle &&
            (toggle.shadowRoot.textContent || "").indexOf("Paste") >= 0
          ) {
            return page.click(toggle).then(function () {
              return page.wait(function () {
                return pasteField(panel);
              }, 5000);
            });
          }
        }
        return field;
      })
      .then(function () {
        var panel = page.query("dimim-share-code-panel");
        var field = pasteField(panel);
        if (!field) throw new Error("pasteCode: paste field missing");
        return page
          .fill(field, code)
          .then(function () {
            return sleep(50);
          })
          .then(function () {
            // Ensure controlled value stuck (some Dim renders reset before click)
            var input =
              field.shadowRoot &&
              field.shadowRoot.querySelector("input, textarea");
            if (input && input.value !== code) {
              input.value = code;
              input.dispatchEvent(new Event("input", { bubbles: true }));
            }
            var usePaste = Array.prototype.find.call(
              panel.shadowRoot.querySelectorAll("dimui-button"),
              function (b) {
                return (
                  ((b.shadowRoot && b.shadowRoot.textContent) || "").indexOf(
                    "Use pasted",
                  ) >= 0
                );
              },
            );
            if (!usePaste) throw new Error("pasteCode: Use pasted missing");
            return page.click(usePaste);
          });
      });
  }

  function createVault(page, password) {
    return page.wait("dimui-unlock", 30000).then(function () {
      var fields = page.queryAll("dimui-text-field");
      return page
        .fill(fields[0], password)
        .then(function () {
          if (fields[1]) return page.fill(fields[1], password);
        })
        .then(function () {
          return page.click("dimui-button");
        })
        .then(function () {
          return page.wait("dimim-chat-shell", 30000);
        });
    });
  }

  function completeProfile(page, displayName, handle) {
    return page
      .wait("dimui-profile", 30000)
      .then(function () {
        var profile = page.query("dimui-profile");
        var fields =
          (profile &&
            profile.shadowRoot &&
            profile.shadowRoot.querySelectorAll("dimui-text-field")) ||
          [];
        return page.fill(fields[0], displayName).then(function () {
          return page.fill(fields[1], handle);
        });
      })
      .then(function () {
        var profile = page.query("dimui-profile");
        var btn =
          profile &&
          profile.shadowRoot &&
          profile.shadowRoot.querySelector("dimui-button");
        return page.click(btn);
      })
      .then(function () {
        return page.wait("dimui-chat-list", 30000);
      })
      .then(function () {
        return openPair(page);
      });
  }

  function openPair(page) {
    return page
      .wait(function () {
        var fab = page.query("dimui-fab");
        return fab || null;
      }, 15000)
      .then(function (fab) {
        return page.click(fab);
      })
      .then(function () {
        return page.wait(function () {
          var text = page.text("dimim-pairing-wizard") || "";
          return text.indexOf("Share your invite") >= 0 ||
            text.indexOf("Share your reply") >= 0 ||
            text.indexOf("Set up your profile") >= 0
            ? true
            : null;
        }, 30000);
      });
  }

  function sendChat(page, body) {
    return page.wait("dimui-composer", 30000).then(function () {
      var composer = page.query("dimui-composer");
      var ta = composer.shadowRoot.querySelector("textarea");
      ta.value = body;
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      var send = composer.shadowRoot.querySelectorAll("dimui-icon-button")[1];
      return page.click(send);
    });
  }

  function locationHash(page) {
    var w = page.window;
    if (!w || !w.location) return "";
    return String(w.location.hash || "");
  }

  function hashPathname(page) {
    var h = locationHash(page);
    if (!h || h === "#") return "/";
    var s = h.charAt(0) === "#" ? h.slice(1) : h;
    if (!s) return "/";
    if (s.charAt(0) !== "/") s = "/" + s;
    if (s.length > 1 && s.charAt(s.length - 1) === "/") {
      s = s.slice(0, -1);
    }
    return s;
  }

  function setHash(page, path) {
    var w = page.window;
    if (!w || !w.history) {
      return Promise.reject(new Error("DimimE2E.setHash: window missing"));
    }
    var p = String(path || "/");
    if (p.charAt(0) !== "/") p = "/" + p;
    var hash = "#" + p;
    try {
      var u = new w.URL(w.location.href);
      u.hash = hash;
      w.history.replaceState({}, "", u.href);
    } catch (e) {
      try {
        w.location.hash = p;
      } catch (e2) {
        return Promise.reject(e2);
      }
    }
    try {
      w.dispatchEvent(new w.HashChangeEvent("hashchange"));
    } catch (e3) {
      w.dispatchEvent(new w.Event("hashchange"));
    }
    return sleep(50);
  }

  function waitShellReady(page) {
    return page.wait("dimim-chat-shell", 30000).then(function () {
      return page.wait(function () {
        var text = page.text("dimim-chat-shell") || "";
        if (text.indexOf("Decrypting") >= 0 || text.indexOf("Opening vault") >= 0) {
          return null;
        }
        return page.query("dimim-meet-layout") || page.query("dimim-pairing-wizard");
      }, 30000);
    });
  }

  function lockVault(page) {
    return page.wait("dimui-chat-header", 30000).then(function () {
      var header = page.query("dimui-chat-header");
      var buttons = header.shadowRoot.querySelectorAll("dimui-icon-button");
      var lock = buttons[buttons.length - 1];
      return page.click(lock).then(function () {
        return page.wait("dimui-unlock", 30000);
      });
    });
  }

  function unlockVault(page, password) {
    return page.wait("dimui-unlock", 30000).then(function () {
      var fields = page.queryAll("dimui-text-field");
      return page
        .fill(fields[0], password)
        .then(function () {
          return page.click("dimui-button");
        })
        .then(function () {
          return waitShellReady(page);
        });
    });
  }

  /**
   * Open the live app via iframe.src so location.hash is real (deep links).
   * Forwards dimuiSrc / dimurlSrc / dimLib from the parent test page.
   */
  function openAppWithHash(hashPath, opts) {
    opts = opts || {};
    var params = new URLSearchParams();
    try {
      var parentDimim = globalThis.__DIMIM__ || {};
      if (parentDimim.dimuiSrc) params.set("dimuiSrc", parentDimim.dimuiSrc);
      if (parentDimim.dimurlSrc) params.set("dimurlSrc", parentDimim.dimurlSrc);
      if (parentDimim.dimLib) params.set("dimLib", parentDimim.dimLib);
      var impl =
        (document.documentElement &&
          document.documentElement.dataset &&
          document.documentElement.dataset.dimRuntime) ||
        "";
      if (impl === "js" || impl === "wasm") params.set("impl", impl);
    } catch (e) {}
    var qs = params.toString();
    var path = String(hashPath || "/");
    if (path.charAt(0) !== "/") path = "/" + path;
    var url = "./index.html" + (qs ? "?" + qs : "") + "#" + path;
    return DimTest.open(url, {
      ready: opts.ready || "dimui-unlock",
      timeout: opts.timeout || 60000,
      cover: opts.cover,
      visible: opts.visible,
      mode: "src",
      seed: seedWithImpl(opts.seed),
    });
  }

  global.DimimE2E = {
    openPeer: openPeer,
    closeAllPeers: closeAllPeers,
    readCode: readCode,
    pasteCode: pasteCode,
    createVault: createVault,
    completeProfile: completeProfile,
    openPair: openPair,
    sendChat: sendChat,
    sleep: sleep,
    hashPathname: hashPathname,
    setHash: setHash,
    waitShellReady: waitShellReady,
    lockVault: lockVault,
    unlockVault: unlockVault,
    openAppWithHash: openAppWithHash,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);

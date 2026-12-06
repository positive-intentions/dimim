(function () {
  var e2e = DimTest.e2e || DimTest.test;
  var expect = DimTest.expect;

  e2e("e2e: create vault, profile, mint invite, lock via unlock path", async function () {
    expect(typeof DimTest.open).toBe("function");

    var page = await DimTest.open("./index.html", {
      ready: "dimim-app",
      timeout: 60000,
    });

    await page.wait("dimui-unlock", 30000);
    expect(page.text("dimui-unlock")).toContain("Meet");

    var fields = page.queryAll("dimui-text-field");
    expect(fields.length).toBeGreaterThan(1);
    await page.fill(fields[0], "pass1234");
    await page.fill(fields[1], "pass1234");
    await page.click("dimui-button");

    await page.wait("dimim-chat-shell", 30000);
    await page.wait(function () {
      var shell = page.query("dimim-chat-shell");
      if (!shell) return null;
      var t = page.text(shell);
      if (t.indexOf("Decrypting") >= 0 || t.indexOf("Opening vault") >= 0) {
        return null;
      }
      return page.query("dimui-profile") || page.query("dimim-meet-layout");
    }, 30000);

    await page.wait("dimui-profile", 30000);
    var profile = page.query("dimui-profile");
    var profileFields = profile.shadowRoot.querySelectorAll("dimui-text-field");
    expect(profileFields.length).toBeGreaterThan(1);
    await page.fill(profileFields[0], "Ada");
    await page.fill(profileFields[1], "ada");
    await page.click(profile.shadowRoot.querySelector("dimui-button"));

    await page.wait("dimui-chat-list", 30000);
    var fab = await page.wait("dimui-fab", 15000);
    await page.click(fab);

    await page.wait(function () {
      var text = page.text("dimim-pairing-wizard") || "";
      return text.indexOf("Share your invite") >= 0 ? true : null;
    }, 30000);

    await page.wait(function () {
      var el = page.query("[data-invite-code]");
      if (!el) return null;
      var code = el.getAttribute("data-invite-code") || "";
      return code.indexOf("wu1:") === 0 ? code : null;
    }, 60000);

    expect(page.query("dimim-share-code-panel")).toBeTruthy();
    expect(page.query("dimui-chat-thread")).toBe(null);
  });
})();

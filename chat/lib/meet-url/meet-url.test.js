(function () {
  var test = DimTest.test;
  var expect = DimTest.expect;

  test("meet-url toLocation / fromLocation round-trip", async function () {
    var meetUrl = await BP.require("chat/lib/meet-url");

    expect(meetUrl.toLocation({})).toBe("/chats");
    expect(meetUrl.toLocation({ screen: "chats" })).toBe("/chats");
    expect(meetUrl.toLocation({ screen: "chat", id: "alex" })).toBe(
      "/chats/alex",
    );
    expect(meetUrl.toLocation({ screen: "calls" })).toBe("/calls");
    expect(meetUrl.toLocation({ screen: "call", id: "c1" })).toBe("/calls/c1");
    expect(meetUrl.toLocation({ screen: "contacts" })).toBe("/contacts");
    expect(meetUrl.toLocation({ screen: "contact", id: "bo" })).toBe(
      "/contacts/bo",
    );
    expect(meetUrl.toLocation({ screen: "profile" })).toBe("/profile");
    expect(meetUrl.toLocation({ screen: "pair" })).toBe("/pair");
    expect(meetUrl.toLocation({ screen: "pair", id: "slot-1" })).toBe(
      "/pair/slot-1",
    );

    expect(meetUrl.fromLocation("/").screen).toBe("chats");
    expect(meetUrl.fromLocation("/chats").screen).toBe("chats");
    expect(meetUrl.fromLocation("/chats/alex").id).toBe("alex");
    expect(meetUrl.fromLocation("/calls/c1").screen).toBe("call");
    expect(meetUrl.fromLocation("/contacts/bo").screen).toBe("contact");
    expect(meetUrl.fromLocation("/profile").screen).toBe("profile");
    expect(meetUrl.fromLocation("/pair").screen).toBe("pair");
    expect(meetUrl.fromLocation("/pair/slot-1").id).toBe("slot-1");
    expect(meetUrl.fromLocation("/unknown/shape").screen).toBe(null);
    expect(meetUrl.fromLocation("#/chats/alex").id).toBe("alex");

    var loc = meetUrl.fromLocation(
      meetUrl.toLocation({ screen: "profile" }),
    );
    expect(loc.screen).toBe("profile");
  });
})();

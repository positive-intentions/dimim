BP.module(
  "chat/components/templates/meet-layout",
  [
    "chat/lib/tokens",
    "chat/components/organisms/pairing-wizard",
    "chat/components/organisms/chat-thread",
    "chat/components/organisms/profile-page",
    "chat/components/organisms/contact-page",
    "chat/components/organisms/call-screen",
    "chat/components/molecules/confirm-dialog",
    "dimui/components/molecules/app-shell",
    "dimui/components/messaging/organisms/chat-list",
    "dimui/components/messaging/organisms/contact-list",
    "dimui/components/messaging/organisms/call-list",
    "dimui/components/messaging/organisms/call-details",
    "dimui/components/atoms/empty-state",
  ],
  function (
    tokens,
    pairing,
    thread,
    profilePage,
    contactPage,
    callScreen,
    confirm,
    appShell,
    chatList,
    contactList,
    callList,
    callDetails,
    empty,
  ) {
    const { define, css } = Dim;
    const { chatTokens } = tokens;
    const { PairingWizard } = pairing;
    const { ChatThread } = thread;
    const { Profile } = profilePage;
    const { ContactDetails } = contactPage;
    const { CallScreen } = callScreen;
    const { ConfirmDialog } = confirm;
    const { AppShell } = appShell;
    const { ChatList } = chatList;
    const { ContactList } = contactList;
    const { CallList } = callList;
    const { CallDetails } = callDetails;
    const { EmptyState } = empty;

    const styles = css`
      ${chatTokens}

      :host {
        display: block;
        height: 100%;
        min-height: 0;
      }

      .layout {
        position: relative;
        height: 100%;
        min-height: 0;
        background: var(--chat-bg);
        color: var(--chat-text);
      }

      .layout dimui-app-shell {
        display: block;
        height: 100%;
      }

      .pane-host {
        position: absolute;
        inset: 0;
        left: 72px;
        z-index: 1;
        display: flex;
        min-height: 0;
        pointer-events: none;
      }

      .pane-host > * {
        pointer-events: auto;
      }

      @media (max-width: 768px) {
        .pane-host {
          left: 0;
          bottom: calc(52px + env(safe-area-inset-bottom, 0px));
        }

        .pane-host.hide-bottom {
          bottom: 0;
        }
      }

      .splash {
        color: var(--chat-text-muted);
        font-size: 0.95rem;
        padding: 2rem;
        text-align: center;
      }

      .split {
        display: flex;
        width: 100%;
        height: 100%;
        min-height: 0;
        background: var(--chat-bg);
      }

      .split .list {
        width: 100%;
        min-width: 0;
        min-height: 0;
        display: flex;
        flex-direction: column;
        border-right: 1px solid var(--chat-border, rgba(148, 163, 184, 0.25));
      }

      .split .detail {
        display: none;
        flex: 1;
        min-width: 0;
        min-height: 0;
        flex-direction: column;
      }

      .split.on-detail .list {
        display: none;
      }

      .split.on-detail .detail {
        display: flex;
      }

      @media (min-width: 769px) {
        .split .list {
          width: 38%;
          max-width: 420px;
          flex-shrink: 0;
          display: flex;
        }

        .split.on-detail .list {
          display: flex;
        }

        .split .detail {
          display: flex;
        }

        .split:not(.on-detail) .detail {
          align-items: center;
          justify-content: center;
        }
      }
    `;

    function isChats(screen) {
      return screen === "chats" || screen === "chat";
    }
    function isContacts(screen) {
      return screen === "contacts" || screen === "contact";
    }
    function isCalls(screen) {
      return screen === "calls" || screen === "call";
    }

    const MeetLayout = define({
      tag: "dimim-meet-layout",
      component: (props, { html: tpl, useStyle: style, useScope: scope }) => {
        style(styles);
        scope({
          PairingWizard,
          ChatThread,
          Profile,
          ContactDetails,
          CallScreen,
          ConfirmDialog,
          AppShell,
          ChatList,
          ContactList,
          CallList,
          CallDetails,
          EmptyState,
        });

        const theme = props.theme === "light" ? "light" : "dark";
        const activeScreen = String(props.activeScreen || "chats");
        const activeId = props.activeId || null;
        const shellTabs = Array.isArray(props.shellTabs) ? props.shellTabs : [];
        const activeTab = props.activeTab || "chats";
        const onTabChange =
          typeof props.onTabChange === "function" ? props.onTabChange : () => {};
        const chatListProps = props.chatListProps || {};
        const contactListProps = props.contactListProps || {};
        const callListProps = props.callListProps || {};
        const callDetailsProps = props.callDetailsProps || {};
        const pairingProps = props.pairingProps || {};
        const threadProps = props.threadProps || {};
        const profileProps = props.profileProps || {};
        const contactProps = props.contactProps || {};
        const callProps = props.callProps || {};
        const confirmProps = props.confirmProps || {};

        const overlays = tpl`
          <dimim-call-screen .props="${callProps}"></dimim-call-screen>
          <dimui-confirm-dialog .props="${confirmProps}"></dimui-confirm-dialog>
        `;

        if (activeScreen === "pair") {
          return tpl`
            <div class="layout frame" data-theme="${theme}" data-screen="pair">
              <dimim-pairing-wizard .props="${pairingProps}"></dimim-pairing-wizard>
              ${overlays}
            </div>
          `;
        }

        const onDetail = Boolean(activeId);
        let shellTab = "chats";
        if (activeScreen === "profile") shellTab = "profile";
        if (isContacts(activeScreen)) shellTab = "contacts";
        if (isCalls(activeScreen)) shellTab = "calls";
        if (isChats(activeScreen) && activeTab) shellTab = activeTab;

        // Prefer early returns / separate ifs — coverage instrumentation
        // rewrites else-if chains and can collapse branches (see dim qr-png).
        let pane = tpl`
          <div class="split${onDetail ? " on-detail" : ""}">
            <div class="list">
              <dimui-call-list .props="${callListProps}"></dimui-call-list>
            </div>
            <div class="detail">
              ${
                activeId
                  ? tpl`<dimui-call-details .props="${callDetailsProps}"></dimui-call-details>`
                  : tpl`<div class="splash">Select a call</div>`
              }
            </div>
          </div>
        `;

        if (activeScreen === "profile") {
          pane = tpl`<dimui-profile .props="${profileProps}"></dimui-profile>`;
        }
        if (isChats(activeScreen)) {
          pane = tpl`
            <div class="split${onDetail ? " on-detail" : ""}">
              <div class="list">
                <dimui-chat-list .props="${chatListProps}"></dimui-chat-list>
              </div>
              <div class="detail">
                ${
                  activeId
                    ? tpl`<dimui-chat-thread .props="${threadProps}"></dimui-chat-thread>`
                    : tpl`<div class="splash">Select a chat</div>`
                }
              </div>
            </div>
          `;
        }
        if (isContacts(activeScreen)) {
          pane = tpl`
            <div class="split${onDetail ? " on-detail" : ""}">
              <div class="list">
                <dimui-contact-list .props="${contactListProps}"></dimui-contact-list>
              </div>
              <div class="detail">
                ${
                  activeId
                    ? tpl`<dimui-messaging-contact .props="${contactProps}"></dimui-messaging-contact>`
                    : tpl`<div class="splash">Select a contact</div>`
                }
              </div>
            </div>
          `;
        }

        return tpl`
          <div class="layout frame" data-theme="${theme}" data-screen="${activeScreen}">
            <dimui-app-shell
              .props="${{
                logo: "💬",
                title: "",
                hideHeader: true,
                hideBottomNav: activeScreen !== "profile" && onDetail,
                activeTab: shellTab,
                tabs: shellTabs,
                onTabChange,
              }}"
            ></dimui-app-shell>
            <div class="pane-host${onDetail ? " hide-bottom" : ""}">${pane}</div>
            ${overlays}
          </div>
        `;
      },
    });
    return { MeetLayout };
  },
);

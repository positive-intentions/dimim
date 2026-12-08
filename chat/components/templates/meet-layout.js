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
    "dimui/components/messaging/templates/list-split",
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
    listSplit,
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
    const { ListSplit } = listSplit;
    const { ChatList } = chatList;
    const { ContactList } = contactList;
    const { CallList } = callList;
    const { CallDetails } = callDetails;
    const { EmptyState } = empty;

    const styles = css`
      ${chatTokens}

      :host {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        flex: 1;
      }

      .layout {
        position: relative;
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        height: 100%;
        background: var(--chat-bg);
        color: var(--chat-text);
      }

      .layout dimui-app-shell {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        height: 100%;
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
          ListSplit,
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
        // Use dimui-list-split so list/detail CSS lives in its own shadow
        // (app-shell content prop renders outside meet-layout styles).
        let pane = tpl`
          <dimui-list-split
            .props="${{
              onDetail,
              list: tpl`<dimui-call-list .props="${callListProps}"></dimui-call-list>`,
              detail: activeId
                ? tpl`<dimui-call-details .props="${callDetailsProps}"></dimui-call-details>`
                : null,
              empty: tpl`<dimui-empty-state .props="${{
                title: "Select a call",
                hint: "",
              }}"></dimui-empty-state>`,
            }}"
          ></dimui-list-split>
        `;

        if (activeScreen === "profile") {
          pane = tpl`<dimui-profile .props="${profileProps}"></dimui-profile>`;
        }
        if (isChats(activeScreen)) {
          pane = tpl`
            <dimui-list-split
              .props="${{
                onDetail,
                list: tpl`<dimui-chat-list .props="${chatListProps}"></dimui-chat-list>`,
                detail: activeId
                  ? tpl`<dimui-chat-thread .props="${threadProps}"></dimui-chat-thread>`
                  : null,
                empty: tpl`<dimui-empty-state .props="${{
                  title: "Select a chat",
                  hint: "",
                }}"></dimui-empty-state>`,
              }}"
            ></dimui-list-split>
          `;
        }
        if (isContacts(activeScreen)) {
          pane = tpl`
            <dimui-list-split
              .props="${{
                onDetail,
                list: tpl`<dimui-contact-list .props="${contactListProps}"></dimui-contact-list>`,
                detail: activeId
                  ? tpl`<dimui-messaging-contact .props="${contactProps}"></dimui-messaging-contact>`
                  : null,
                empty: tpl`<dimui-empty-state .props="${{
                  title: "Select a contact",
                  hint: "",
                }}"></dimui-empty-state>`,
              }}"
            ></dimui-list-split>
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
                content: pane,
              }}"
            ></dimui-app-shell>
            ${overlays}
          </div>
        `;
      },
    });
    return { MeetLayout };
  },
);

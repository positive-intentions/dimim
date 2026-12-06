BP.module(
  "chat/components/molecules/share-code-panel",
  [
    "chat/components/atoms/button",
    "chat/components/atoms/text-field",
    "chat/components/atoms/qr-code",
    "chat/lib/qr-payload",
    "chat/lib/qr-png",
    "chat/lib/share-code",
    "dimui/lib/qr-decode",
  ],
  function (button, textField, qrCode, qrPayload, qrPng, shareCode, qrDecode) {
    const { define, css } = Dim;
    const { Button } = button;
    const { TextField } = textField;
    const { QrCode } = qrCode;
    const FILENAME = "connection-code.png";
    const qrExport = shareCode.createQrExport({
      qrPng: qrPng,
      filename: FILENAME,
    });

    const styles = css`
      :host {
        display: block;
      }

      .panel {
        display: flex;
        flex-direction: column;
        gap: 0.85rem;
        min-width: 0;
        max-width: 100%;
      }

      .qr-col {
        min-width: 0;
      }

      .details-col {
        display: flex;
        flex-direction: column;
        gap: 0.85rem;
        min-width: 0;
        max-width: 100%;
      }

      .qr {
        width: min(236px, 70vw);
        margin: 0 auto;
        display: grid;
        place-items: center;
      }

      @media (min-width: 720px) {
        .panel {
          display: grid;
          grid-template-columns: auto minmax(0, 1fr);
          gap: 1.25rem;
          align-items: start;
        }

        .qr-col {
          display: flex;
          justify-content: center;
          align-items: flex-start;
        }

        .qr {
          margin: 0;
        }
      }

      .qr-placeholder {
        width: min(220px, 70vw);
        aspect-ratio: 1;
        border-radius: 16px;
        border: 1px dashed var(--chat-border, #334155);
        background: var(--chat-surface-2, #1e293b);
        display: grid;
        place-items: center;
        color: var(--chat-text-muted, #94a3b8);
        font-size: 0.85rem;
        text-align: center;
        padding: 1rem;
      }

      .invite-code {
        margin: 0;
        min-width: 0;
        max-width: 100%;
      }

      .invite-code dimui-text-field {
        font-family: ui-monospace, Menlo, monospace;
      }

      .row {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
      }

      .paste-row {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        min-width: 0;
        max-width: 100%;
      }

      .busy {
        color: var(--chat-text-muted, #94a3b8);
        font-size: 0.85rem;
      }

      .hint {
        color: var(--chat-text-muted, #94a3b8);
        font-size: 0.85rem;
        margin: 0;
      }

      .file-input {
        position: fixed;
        left: 0;
        top: 0;
        width: 1px;
        height: 1px;
        opacity: 0;
        overflow: hidden;
        pointer-events: none;
      }
    `;

    const ShareCodePanel = define({
      tag: "dimim-share-code-panel",
      component: (
        props,
        {
          html: tpl,
          useState: state,
          useRef: ref,
          useStyle: style,
          useScope: scope,
          useEffect: effect,
        },
      ) => {
        style(styles);
        scope({ Button, TextField, QrCode });

        const localCode = props.localCode || "";
        const minting = Boolean(props.minting);
        const pasteLabel = props.pasteLabel || "Paste peer code";
        const [paste, setPaste] = state("");
        const [copied, setCopied] = state(false);
        const [showMore, setShowMore] = state(true);
        const [qrValue, setQrValue] = state("");
        const [qrBusy, setQrBusy] = state(false);
        const [canShare, setCanShare] = state(false);
        const [hint, setHint] = state("");
        const pasteRowRef = ref();
        const panelRef = ref();
        const fileRef = ref();

        const onCopy =
          typeof props.onCopy === "function" ? props.onCopy : () => {};
        const onPasteCode =
          typeof props.onPasteCode === "function"
            ? props.onPasteCode
            : () => {};
        const onScan =
          typeof props.onScan === "function" ? props.onScan : () => {};
        const onRemint =
          typeof props.onRemint === "function" ? props.onRemint : null;

        const qrReady = Boolean(localCode && qrValue && !minting);

        effect(() => {
          setCanShare(Boolean(qrPng.canSharePng && qrPng.canSharePng()));
        }, []);

        effect(() => {
          if (!localCode) {
            setQrValue("");
            setQrBusy(false);
            return undefined;
          }
          var cancelled = false;
          setQrBusy(true);
          qrPayload
            .forQr(localCode)
            .then(function (fitted) {
              if (!cancelled) {
                setQrValue(fitted);
                setQrBusy(false);
              }
            })
            .catch(function () {
              if (!cancelled) {
                setQrValue("");
                setQrBusy(false);
              }
            });
          return function () {
            cancelled = true;
          };
        }, [localCode]);

        const copy = async () => {
          if (!localCode) return;
          setHint("");
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(localCode);
            }
          } catch (e) {}
          setCopied(true);
          onCopy(localCode);
        };

        const applyPaste = () => {
          var live = shareCode.readLivePaste(pasteRowRef.current, paste);
          setHint("");
          onPasteCode(live);
        };

        const saveQr = async () => {
          var result = await qrExport.save(
            panelRef.current,
            qrReady,
            canShare,
          );
          setHint(result.hint || "");
        };

        const shareQr = async () => {
          var result = await qrExport.share(panelRef.current, qrReady);
          setHint(result.hint || "");
        };

        const pickUpload = () => {
          setHint("");
          var input = fileRef.current;
          if (input) input.click();
        };

        const onFileChange = async (ev) => {
          var file = ev.target && ev.target.files && ev.target.files[0];
          if (ev.target) ev.target.value = "";
          if (!file) return;
          setHint("");
          var result = await shareCode.decodeUploadedQr(file, qrDecode);
          if (result.text) {
            onPasteCode(result.text);
            return;
          }
          setHint(result.hint || "");
        };

        return tpl`
          <div class="panel" ref=${panelRef}>
            <div class="qr-col">
              <div class="qr">
                ${
                  localCode && qrValue
                    ? tpl`<dimui-qr-code
                        .props="${{
                          value: qrValue,
                          size: 220,
                          level: "L",
                          alt: "Invite QR code",
                        }}"
                      />`
                    : tpl`<div class="qr-placeholder" aria-hidden="true">
                        ${
                          minting
                            ? "Minting…"
                            : localCode
                              ? qrBusy
                                ? "Preparing QR…"
                                : "QR unavailable — copy the code"
                              : "Waiting for invite…"
                        }
                      </div>`
                }
              </div>
            </div>
            <div class="details-col">
              <div class="invite-code" data-invite-code="${localCode}">
                <dimui-text-field
                  .props="${{
                    id: "invite-code",
                    label: "Connection string",
                    value: minting ? "" : localCode,
                    placeholder: minting ? "Minting invite…" : "—",
                    readOnly: true,
                    endAdornment: {
                      name: "copy",
                      label: copied ? "Copied" : "Copy code",
                      disabled: !localCode || minting,
                      onClick: copy,
                    },
                  }}"
                />
              </div>
              ${minting ? tpl`<div class="busy">Gathering ICE candidates…</div>` : null}
              <div class="row">
                <dimui-button
                  .props="${{
                    label: copied ? "Copied" : "Copy code",
                    disabled: !localCode || minting,
                    onClick: copy,
                  }}"
                />
                <dimui-button
                  .props="${{
                    label: "Scan their code",
                    variant: "outlined",
                    onClick: onScan,
                  }}"
                />
                ${
                  onRemint
                    ? tpl`<dimui-button
                        .props="${{
                          label: "New QR code",
                          variant: "outlined",
                          disabled: minting,
                          onClick: onRemint,
                        }}"
                      />`
                    : null
                }
                <dimui-button
                  .props="${{
                    label: "Save QR Code",
                    variant: "outlined",
                    disabled: !qrReady,
                    onClick: saveQr,
                  }}"
                />
                ${
                  canShare
                    ? tpl`<dimui-button
                        .props="${{
                          label: "Share QR Code",
                          variant: "outlined",
                          disabled: !qrReady,
                          onClick: shareQr,
                        }}"
                      />`
                    : null
                }
                <input
                  class="file-input"
                  type="file"
                  accept="image/*"
                  tabindex="-1"
                  ref=${fileRef}
                  @change=${onFileChange}
                />
                <dimui-button
                  .props="${{
                    label: "Upload QR Code",
                    variant: "outlined",
                    onClick: pickUpload,
                  }}"
                />
              </div>
              ${hint ? tpl`<p class="hint" role="status">${hint}</p>` : null}
              <dimui-button
                .props="${{
                  label: showMore ? "Hide paste" : "Paste peer code",
                  variant: "text",
                  size: "sm",
                  onClick: () => setShowMore(!showMore),
                }}"
              />
              ${
                showMore
                  ? tpl`
                      <div class="paste-row" ref=${pasteRowRef}>
                        <dimui-text-field
                          .props="${{
                            id: "paste-code",
                            label: pasteLabel,
                            value: paste,
                            onInput: setPaste,
                          }}"
                        />
                        <div class="row">
                          <dimui-button
                            .props="${{
                              label: "Use pasted code",
                              size: "sm",
                              onClick: applyPaste,
                            }}"
                          />
                        </div>
                      </div>
                    `
                  : null
              }
            </div>
          </div>
        `;
      },
    });

    return { ShareCodePanel };
  },
);

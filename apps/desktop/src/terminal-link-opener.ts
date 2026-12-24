import { invoke } from "@tauri-apps/api/core";
import type { IBufferRange, Terminal } from "@xterm/xterm";
import { usesMacShortcuts } from "./keyboard-shortcuts";
import { IS_TAURI } from "./runtime";
import { createTerminalHttpLinkProvider, linkLabel, misleadingHost, webAddress } from "./terminal-links";
import { confirmAction, promptText } from "./text-prompt";
import { t } from "./i18n.ts";

const MAX_SHOWN_ADDRESS = 300;

async function openLink(address: string): Promise<void> {
  if (!IS_TAURI) { window.open(address, "_blank", "noopener,noreferrer"); return; }
  try {
    await invoke("open_link", { url: address });
  } catch (error) {
    await promptText(t("{error} You can copy the address.", { error: String(error) }), address, { readOnly: true });
  }
}

/** Opens addresses in the text and links printed by programs, and shows where they really go. */
export function addLinks(terminal: Terminal): () => void {
  const root = terminal.element!;
  const mac = usesMacShortcuts();
  const tip = document.createElement("div");
  tip.className = "xterm-hover terminal-link-tip";
  tip.hidden = true;
  root.append(tip);

  const handler = {
    allowNonHttpProtocols: true, // They are never opened, but the user sees why.
    // Links of programs have a range. Addresses in the text have none: what they say is where they go.
    async activate(event: MouseEvent, uri: string, range?: IBufferRange) {
      const direct = mac ? event.metaKey : event.ctrlKey;
      const address = webAddress(uri);
      if (!address || event.button !== 0 || terminal.hasSelection() || (range && !direct)) return;
      handler.leave();
      const named = range && misleadingHost(linkLabel(terminal.buffer.active, range), address);
      if (named && !await confirmAction(t("The text says {named}, but this link opens {hostname}:\n\n{href}", { named, hostname: address.hostname, href: address.href }), t("This link goes somewhere else"), t("Open link"))) return;
      if (!direct && !await confirmAction(t("Open this address in your browser?\n\n{href}", { href: address.href }), t("Open link"), t("Open link"))) return;
      await openLink(address.href);
    },
    hover(event: MouseEvent, uri: string) {
      const address = webAddress(uri);
      const [start, rest] = (address?.href ?? uri).slice(0, MAX_SHOWN_ADDRESS).split(address?.host || "\0", 2);
      const target = document.createElement("span");
      target.append(start);
      if (address) target.append(Object.assign(document.createElement("strong"), { textContent: address.host }), rest ?? "");
      if ((address?.href ?? uri).length > MAX_SHOWN_ADDRESS) target.append("\u2026");
      const hint = document.createElement("small");
      hint.textContent = address ? t("{what}+click to open", { what: mac ? "Cmd" : "Ctrl" }) : t("Not opened: MobaRust only opens plain web links");
      tip.replaceChildren(target, hint);
      tip.hidden = false;
      const box = root.getBoundingClientRect();
      const [x, y] = [event.clientX - box.left, event.clientY - box.top];
      const above = y + 20 + tip.offsetHeight > box.height;
      tip.style.left = `${Math.max(0, Math.min(x, box.width - tip.offsetWidth))}px`;
      tip.style.top = `${above ? y - 14 - tip.offsetHeight : y + 20}px`;
    },
    leave() { tip.hidden = true; },
  };
  terminal.options.linkHandler = handler;
  const addresses = terminal.registerLinkProvider(createTerminalHttpLinkProvider((line) => terminal.buffer.active.getLine(line), handler));
  return () => { addresses.dispose(); tip.remove(); };
}

import { hiddenCharacters, pasteLines, pasteParts, removeHiddenCharacters } from "./terminal-paste.ts";
import { openDialog } from "./text-prompt.ts";
import { t } from "./i18n.ts";

const MAX_SHOWN_LINES = 500;

function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, text = ""): HTMLElementTagNameMap[Tag] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(className: string, text: string, onClick?: () => void): HTMLButtonElement {
  const node = element("button", className, text);
  node.type = onClick ? "button" : "submit";
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

/**
 * Shows text before it is pasted, one numbered line below the other, with signs
 * for what cannot be seen. Answers the text to send, or null when cancelled.
 */
export function reviewPaste(data: string, destinations: string[]): Promise<string | null> {
  return openDialog<string>(t("Check the text before pasting"), (dialog, finish) => {
    dialog.classList.add("paste-review");
    const { endsWithBreak, ...pasted } = pasteLines(data);
    let { lines } = pasted;
    let editing = false;
    const form = document.createElement("form");
    const heading = element("div", "quick-connect-heading");
    const title = document.createElement("h2");
    const destination = element("p", "paste-destination", destinations.length > 1
      ? t("Into {count} terminals: {destinations}", { count: destinations.length, destinations: destinations.join(", ") })
      : t("Into {value}", { value: destinations[0] ?? t("this terminal") }));
    const warning = element("div", "paste-hidden");
    warning.setAttribute("role", "status");
    const list = element("ol", "paste-lines");
    list.setAttribute("aria-label", t("Text to paste"));
    const more = element("p", "paste-more");
    const footer = element("div", "quick-connect-footer");
    const actions = document.createElement("div");
    const cancel = button("outline-button", t("Cancel"), () => finish(null));
    const edit = button("outline-button", t("Edit first"), () => { editing = true; edit.remove(); render(0); });
    const accept = button("primary-button", t("Paste"));

    const change = (index: number, removed: number, ...added: string[]) => {
      lines.splice(index, removed, ...added);
      render(Math.max(0, Math.min(added.length ? index : index - 1, lines.length - 1)));
    };
    const editRow = (line: string, index: number) => {
      const row = document.createElement("li");
      const input = document.createElement("input");
      input.value = line;
      input.spellcheck = false;
      input.setAttribute("autocapitalize", "off");
      input.setAttribute("aria-label", t("Line {index}", { index: index + 1 }));
      input.addEventListener("input", () => { lines[index] = input.value; describe(); });
      input.addEventListener("keydown", (event) => {
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (event.key === "Enter") change(index + 1, 0, "");
        else if (event.key === "Backspace" && !input.value && lines.length > 1) change(index, 1);
        else if (step) list.querySelectorAll("input")[index + step]?.focus();
        else return;
        event.preventDefault();
      });
      const remove = button("icon-button", "\u00d7", () => change(index, 1));
      remove.setAttribute("aria-label", t("Remove line {index}", { index: index + 1 }));
      remove.title = t("Remove this line");
      row.append(input, remove);
      return row;
    };
    const showRow = (line: string, index: number) => {
      const row = document.createElement("li");
      const code = document.createElement("code");
      for (const part of pasteParts(line)) {
        if ("text" in part) { code.append(part.text); continue; }
        const sign = element("mark", part.name === "tab" ? "paste-tab" : "paste-sign", part.short);
        sign.title = part.name;
        code.append(sign);
      }
      if (index < lines.length - 1 || endsWithBreak) {
        const lineBreak = element("span", "paste-break", "\u21b5");
        lineBreak.title = t("line break");
        code.append(lineBreak);
      }
      row.append(code);
      return row;
    };
    const describe = () => {
      title.textContent = lines.length === 1 ? t("Paste this text?") : t("Paste {count} lines?", { count: lines.length });
      accept.disabled = lines.length === 0;
      const hidden = [...hiddenCharacters(lines.join("\n"))].map(([name, count]) => `${count} \u00d7 ${name}`);
      warning.hidden = hidden.length === 0;
      warning.replaceChildren(element("span", "", t("Hidden characters: {hidden}.", { hidden: hidden.join(", ") })), button("outline-button", t("Remove them"), () => {
        lines = lines.map(removeHiddenCharacters);
        render();
        (editing ? list.querySelector("input") : cancel)?.focus();
      }));
    };
    const render = (focused?: number) => {
      describe();
      list.tabIndex = editing ? -1 : 0;
      list.replaceChildren(...lines.slice(0, MAX_SHOWN_LINES).map(editing ? editRow : showRow));
      if (editing && focused !== undefined) (list.querySelectorAll("input")[focused] ?? cancel).focus();
    };
    if (lines.length > MAX_SHOWN_LINES) {
      more.textContent = t("{count} more lines are not shown.", { count: lines.length - MAX_SHOWN_LINES });
      edit.disabled = true;
      edit.title = t("Only pastes of up to {limit} lines can be edited here.", { limit: MAX_SHOWN_LINES });
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (lines.length) finish(lines.join("\n") + (endsWithBreak ? "\n" : ""));
    });
    heading.append(title);
    actions.append(cancel, edit, accept);
    footer.append(element("span", "", `\u21b5 ${t("can run a line at once. Escape to cancel")}`), actions);
    form.append(heading, destination, warning, list, ...(more.textContent ? [more] : []), footer);
    dialog.append(form);
    render();
    return { focus: () => cancel.focus() };
  });
}

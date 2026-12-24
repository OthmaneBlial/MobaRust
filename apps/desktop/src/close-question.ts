import { openDialog } from "./text-prompt";

/** Asks before live sessions end. `null` keeps them; `always` stops asking from now on. */
export function askToClose(names: string[], { guarded, quitting }: { /** The environment that always asks. */ guarded?: string; quitting?: boolean }): Promise<{ always: boolean } | null> {
  const title = quitting ? "Quit MobaRust?" : names.length === 1 ? `Close “${names[0]}”?` : `Close ${names.length} sessions?`;
  return openDialog<{ always: boolean }>(title, (dialog, finish) => {
    // Fixed markup only; names are set as text below.
    dialog.innerHTML = '<form><div class="quick-connect-heading"><h2></h2></div><p class="text-prompt-label conflict-names"></p><label class="close-question-always"><input type="checkbox"> Do not ask again</label><div class="quick-connect-footer"><span></span><div><button type="button" class="outline-button">Cancel</button><button type="submit" class="primary-button"></button></div></div></form>';
    dialog.querySelector("h2")!.textContent = title;
    const list = names.length === 1 ? "" : `${names.slice(0, 8).map((name) => `• ${name}`).join("\n")}${names.length > 8 ? `\n… and ${names.length - 8} more` : ""}\n\n`;
    dialog.querySelector("p")!.textContent = `${list}${names.length === 1 && !quitting ? "It is connected." : quitting ? "These sessions are connected." : "They are connected."} Programs that run in ${names.length === 1 ? "it" : "them"} may stop.${quitting && names.length === 1 ? `\n\n• ${names[0]}` : ""}`;
    const always = dialog.querySelector("input")!;
    dialog.querySelector(".quick-connect-footer span")!.textContent = guarded ? `${guarded} sessions always ask` : "Escape to cancel";
    if (guarded) dialog.querySelector(".close-question-always")!.remove();
    const accept = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    accept.textContent = quitting ? "Quit" : "Close";
    dialog.querySelector("form")!.addEventListener("submit", (event) => {
      event.preventDefault();
      finish({ always: always.checked });
    });
    const cancel = dialog.querySelector<HTMLButtonElement>('button[type="button"]')!;
    cancel.addEventListener("click", () => finish(null));
    return { focus: () => (guarded ? cancel : accept).focus() };
  });
}

import { openDialog } from "./text-prompt";
import { t, tn } from "./i18n.ts";

/** Asks before live sessions end. `null` keeps them; `always` stops asking from now on. */
export function askToClose(names: string[], { guarded, quitting }: { /** The environment that always asks. */ guarded?: string; quitting?: boolean }): Promise<{ always: boolean } | null> {
  const title = quitting ? t("Quit MobaRust?") : names.length === 1 ? t("Close “{value}”?", { value: names[0] }) : t("Close {count} sessions?", { count: names.length });
  return openDialog<{ always: boolean }>(title, (dialog, finish) => {
    // Fixed markup only; names are set as text below.
    dialog.innerHTML = '<form><div class="quick-connect-heading"><h2></h2></div><p class="text-prompt-label conflict-names"></p><label class="close-question-always"><input type="checkbox"> ' + t("Do not ask again") + '</label><div class="quick-connect-footer"><span></span><div><button type="button" class="outline-button">' + t("Cancel") + '</button><button type="submit" class="primary-button"></button></div></div></form>';
    dialog.querySelector("h2")!.textContent = title;
    const list = names.length === 1 ? "" : `${names.slice(0, 8).map((name) => `• ${name}`).join("\n")}${names.length > 8 ? `\n${t("… and {n} more", { n: names.length - 8 })}` : ""}\n\n`;
    dialog.querySelector("p")!.textContent = tn(names.length, "{list}{what} Programs that run in it may stop.{what2}", "{list}{what} Programs that run in them may stop.{what2}", { list, what: names.length === 1 && !quitting ? t("It is connected.") : quitting ? t("These sessions are connected.") : t("They are connected."), what2: quitting && names.length === 1 ? `\n\n• ${names[0]}` : "" });
    const always = dialog.querySelector("input")!;
    dialog.querySelector(".quick-connect-footer span")!.textContent = guarded ? t("{guarded} sessions always ask", { guarded }) : t("Escape to cancel");
    if (guarded) dialog.querySelector(".close-question-always")!.remove();
    const accept = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    accept.textContent = quitting ? t("Quit") : t("Close");
    dialog.querySelector("form")!.addEventListener("submit", (event) => {
      event.preventDefault();
      finish({ always: always.checked });
    });
    const cancel = dialog.querySelector<HTMLButtonElement>('button[type="button"]')!;
    cancel.addEventListener("click", () => finish(null));
    return { focus: () => (guarded ? cancel : accept).focus() };
  });
}

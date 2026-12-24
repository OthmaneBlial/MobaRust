import { t } from "./i18n.ts";

/** Says under a password field that Caps Lock is on and which keyboard layout is used. */
export function addPasswordHints(layout: () => Promise<string | null>): void {
  const hint = document.createElement("div");
  hint.className = "password-hint";
  hint.setAttribute("role", "status");
  let field: HTMLInputElement | null = null;
  let layoutName: string | null = null;
  let capsLock = false;

  const draw = () => {
    const text = [capsLock && t("Caps Lock is on"), field && layoutName && t("Keyboard: {layoutName}", { layoutName })].filter(Boolean).join(" · ");
    if (!field?.isConnected || !text) return hint.remove();
    hint.textContent = text;
    hint.classList.toggle("warning", capsLock);
    // A modal dialog hides everything outside of it.
    const parent = field.closest("dialog") ?? document.querySelector(".app-shell") ?? document.body;
    if (hint.parentElement !== parent) parent.append(hint);
    const box = field.getBoundingClientRect();
    hint.style.left = `${box.left}px`;
    hint.style.top = `${box.bottom + 3}px`;
  };
  const isPassword = (target: EventTarget | null): target is HTMLInputElement => target instanceof HTMLInputElement && target.type === "password";
  const onKey = (event: KeyboardEvent | MouseEvent) => {
    // Key presses from autofill have no modifier state.
    if (typeof event.getModifierState !== "function") return;
    const next = event.getModifierState("CapsLock");
    // Some systems report the old state while the key itself goes down.
    if (event.type === "keydown" && (event as KeyboardEvent).key === "CapsLock") return;
    if (next === capsLock) return;
    capsLock = next;
    draw();
  };
  for (const type of ["keydown", "keyup", "mousedown"] as const) document.addEventListener(type, onKey, true);
  document.addEventListener("focusin", ({ target }) => {
    field = isPassword(target) ? target : null;
    layoutName = null;
    draw();
    if (field) void layout().then((name) => { layoutName = name; draw(); }, () => undefined);
  });
  document.addEventListener("focusout", () => { field = null; draw(); });
  document.addEventListener("scroll", draw, true);
  window.addEventListener("resize", draw);
}

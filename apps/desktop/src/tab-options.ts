import { readUiPref, writeUiPref } from "./workspace-layout.ts";
import { t } from "./i18n.ts";

export const TAB_WIDTHS = { compact: t("Compact"), normal: t("Normal"), wide: t("Wide") };
export const NEW_TAB_CHOICES = { shell: t("A new local terminal"), connection: t("The New connection window"), same: t("The same as the current tab") };
export type TabOptions = { width: keyof typeof TAB_WIDTHS; plus: keyof typeof NEW_TAB_CHOICES };

export function readTabOptions(): TabOptions {
  const [width, plus] = [readUiPref("tabWidth"), readUiPref("plusOpens")];
  return { width: width && width in TAB_WIDTHS ? width as TabOptions["width"] : "normal", plus: plus && plus in NEW_TAB_CHOICES ? plus as TabOptions["plus"] : "shell" };
}

export function writeTabOptions({ width, plus }: TabOptions) {
  writeUiPref("tabWidth", width);
  writeUiPref("plusOpens", plus);
}

/** Moves a tab next to another one. Pinned tabs stay together at the left. */
export function placeTab<T extends { id: string; pinned?: boolean }>(tabs: T[], id: string, beside: string, after: boolean): T[] {
  const moving = tabs.find((tab) => tab.id === id);
  const target = tabs.find((tab) => tab.id === beside);
  if (!moving || !target || moving === target || Boolean(moving.pinned) !== Boolean(target.pinned)) return tabs;
  const rest = tabs.filter((tab) => tab !== moving);
  rest.splice(rest.indexOf(target) + Number(after), 0, moving);
  return rest;
}

/** A tab that gets pinned goes behind the pinned ones, and to the front of the others when it is released. */
export function pinTab<T extends { id: string; pinned?: boolean }>(tabs: T[], id: string, pinned: boolean): T[] {
  const moving = tabs.find((tab) => tab.id === id);
  if (!moving) return tabs;
  const rest = tabs.filter((tab) => tab !== moving);
  return [...rest.filter((tab) => tab.pinned), { ...moving, pinned: pinned || undefined }, ...rest.filter((tab) => !tab.pinned)];
}

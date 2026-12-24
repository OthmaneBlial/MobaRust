import type { AppSettings, TerminalPreferences } from "./settings-model.ts";

/** One setting: its part and its name. `look` holds what is kept beside the settings file. */
export type SettingPath = { [Part in "general" | "appearance" | "terminal" | "keyboard" | "ssh" | "network" | "logging" | "files" | "highlight" | "updates"]: `${Part}.${keyof NonNullable<AppSettings[Part]> & string}` }["general" | "appearance" | "terminal" | "keyboard" | "ssh" | "network" | "logging" | "files" | "highlight" | "updates"] | `look.${keyof TerminalPreferences & string}`;

export type Draft = { settings: AppSettings; look: TerminalPreferences };
type Parts = Record<string, Record<string, unknown> | undefined>;

const split = (path: SettingPath) => path.split(".") as [string, string];
const partOf = (draft: Draft, part: string) => part === "look" ? draft.look as Record<string, unknown> : (draft.settings as unknown as Parts)[part];

const known = (value: unknown) => value === "" ? null : value ?? null;

/** `usual` answers for settings that are left out of the file. */
export function isChanged(draft: Draft, defaults: Draft, path: SettingPath, usual?: unknown): boolean {
  const [part, name] = split(path);
  const now = partOf(draft, part)?.[name];
  return now !== undefined && known(now) !== known(partOf(defaults, part)?.[name] ?? usual);
}

export function withUsual(draft: Draft, defaults: Draft, path: SettingPath): Draft {
  const [part, name] = split(path);
  const next = { ...partOf(draft, part) };
  const before = partOf(defaults, part)?.[name];
  if (before === undefined) delete next[name];
  else next[name] = before;
  return part === "look" ? { ...draft, look: next as TerminalPreferences } : { ...draft, settings: { ...draft.settings, [part]: next } };
}

import type { SavedSession } from "./saved-session";
import { confirmAction } from "./text-prompt.ts";
import { sessionAccentOptions } from "./session-accents.ts";
import { inFolder, normalizeFolder } from "./workspace-layout.ts";
import { t } from "./i18n.ts";

export type EnvironmentColor = "red" | "amber" | "green" | "blue" | "violet";

/** Where a session belongs. An empty label means that it does not follow its folder. */
export type Environment = { label: string; color: EnvironmentColor; guarded?: boolean; tint?: boolean };

export const ENVIRONMENTS: Environment[] = [
  { label: t("Production"), color: "red", guarded: true },
  { label: t("Staging"), color: "amber" },
  { label: t("Lab"), color: "green" },
];

export const ENVIRONMENT_COLORS = (["red", "amber", "green", "blue", "violet"] as const).map((id) => ({ id, ...sessionAccentOptions[id] }));

export const hueOf = (environment: Environment | undefined) => environment && sessionAccentOptions[environment.color]?.hue;

export type FolderMark = { environment?: Environment; icon?: string };
/** Marks of folders by path. Sessions and folders inside have them too. */
export type FolderMarks = Record<string, FolderMark>;
const NO_MARKS: FolderMarks = {};

const folderOf = (session: Pick<SavedSession, "folder">) => normalizeFolder(session.folder, "Unfiled");

/** The value of the folder itself or of the closest folder around it. */
export function folderValue<K extends keyof FolderMark>(marks: FolderMarks | undefined, folder: string, key: K): FolderMark[K] {
  const parts = folder.split("/");
  for (let depth = parts.length; depth > 0; depth -= 1) {
    const value = (marks ?? NO_MARKS)[parts.slice(0, depth).join("/")]?.[key];
    if (value) return value;
  }
  return undefined;
}

type Marked = Pick<SavedSession, "folder" | "options" | "protocol">;

// Local shells are listed outside the folders.
const around = <K extends keyof FolderMark>(session: Marked, marks: FolderMarks | undefined, key: K) => session.protocol === "LOCAL" ? undefined : folderValue(marks, folderOf(session), key);

export function environmentOf(session: Marked | undefined, marks: FolderMarks | undefined): Environment | undefined {
  const environment = session && (session.options?.environment ?? around(session, marks, "environment"));
  return environment?.label ? environment : undefined;
}

export function iconOf(session: Marked | undefined, marks: FolderMarks | undefined): string | undefined {
  return session && (session.options?.icon ?? around(session, marks, "icon"));
}

/** The marks after the folder `from` moved; `place` gives the new path, or nothing to drop them. */
export function movedMarks(marks: FolderMarks, from: string, place: (folder: string) => string): FolderMarks {
  const moved: FolderMarks = {};
  const kept: FolderMarks = {};
  for (const [path, mark] of Object.entries(marks)) {
    if (!inFolder(path, from)) kept[path] = mark;
    else if (place(path)) moved[place(path)] = mark;
  }
  // A folder that has marks at the new place keeps its own.
  return { ...moved, ...kept };
}

const TINTS: Record<EnvironmentColor, string> = { red: "#c4362b", amber: "#b87a10", green: "#2f8f4e", blue: "#2f6fc4", violet: "#7a4fc4" };

/** The background of a terminal with a little of the color of its environment. */
export function tinted(background: string | undefined, environment: Environment | undefined): string | undefined {
  const parts = (color: string) => /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)?.slice(1).map((part) => parseInt(part, 16));
  const [base, tint] = [parts(background ?? ""), environment?.tint && parts(TINTS[environment.color])];
  if (!base || !tint) return background;
  return `#${base.map((part, index) => Math.round(part * 0.86 + tint[index] * 0.14).toString(16).padStart(2, "0")).join("")}`;
}

/** The second question before something that is hard to take back. */
export function confirmGuarded(environment: Environment | undefined, what: string, accept: string): Promise<boolean> {
  if (!environment?.guarded) return Promise.resolve(true);
  return confirmAction(t("{what}\n\nThis session is marked “{label}”.", { what, label: environment.label }), t("{label}: are you sure?", { label: environment.label }), accept);
}

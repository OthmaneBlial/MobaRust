import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { IS_TAURI } from "./runtime";
import { terminalFonts } from "./theme";
import { t } from "./i18n.ts";

export type FontFile = { file: string; family: string; weight: string; style: string };
export type FontList = { installed: string[]; folder: FontFile[]; problems: string[] };

const quoted = (name: string) => `"${name.replace(/["\\]/g, "\\$&")}"`;
const split = (font: string): [string, string] => [font.slice(0, font.indexOf(":")), font.slice(font.indexOf(":") + 1)];
/** A font of the folder has its own name, so an installed font with the same name does not take its place. */
const folderName = (family: string) => t("MobaRust folder {family}", { family });

export function fontLabel(font: string): string {
  return terminalFonts[font]?.label ?? split(font)[1];
}

/** For a style sheet. Characters the font does not have come from the default one. */
export function fontFamily(font: string): string {
  if (Object.hasOwn(terminalFonts, font)) return terminalFonts[font].family;
  const [kind, name] = split(font);
  return `${quoted(kind === "folder" ? folderName(name) : name)}, ${terminalFonts.default.family}`;
}

const loading = new Map<string, Promise<void>>();
/** Fonts of the folder must be loaded before a terminal measures them. The others are there already. */
export function loadFont(font: string): Promise<void> {
  const [kind, name] = split(font);
  if (kind !== "folder" || !IS_TAURI) return Promise.resolve();
  let loaded = loading.get(font);
  if (!loaded) {
    loaded = invoke<FontFile[]>("terminal_font_faces", { family: name }).then(async (files) => {
      if (!files.length) throw new Error(t("The font {name} is not in the fonts folder.", { name }));
      await Promise.all(files.map(async ({ file, weight, style }) => {
        const face = new FontFace(folderName(name), await invoke<ArrayBuffer>("terminal_font_data", { file }), { weight, style });
        document.fonts.add(await face.load());
      }));
    });
    loading.set(font, loaded);
    // The file may come back, or be repaired.
    loaded.catch(() => loading.delete(font));
  }
  return loaded;
}

/** The style sheet name of a font, once it can be used. The default font fills in until then. */
export function useFontFamily(font: string): string {
  const [ready, setReady] = useState("");
  useEffect(() => {
    let current = true;
    void loadFont(font).then(() => { if (current) setReady(font); }, () => undefined);
    return () => { current = false; };
  }, [font]);
  return font.startsWith("folder:") && ready !== font ? terminalFonts.default.family : fontFamily(font);
}

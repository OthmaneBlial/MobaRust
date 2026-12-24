import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen, Import, Palette, Trash2 } from "lucide-react";
import type { ITheme } from "@xterm/xterm";
import { builtInSchemes, colorNames, contrast, freeName, importSchemes, isDark, ownSchemeId, schemeById, schemeTheme, type ColorScheme, type OwnColorScheme } from "./color-schemes";
import { NumberInput } from "./DialogSections";
import { IS_TAURI } from "./runtime";
import type { AppSettings, TerminalPreferences } from "./settings-model";
import { fontFamily, fontLabel, loadFont, type FontList } from "./terminal-fonts";
import { terminalFonts, terminalTheme, type Look } from "./theme";
import { Usual } from "./UsualSetting";
import { t, tn } from "./i18n.ts";

function SchemeOptions({ own }: { own: OwnColorScheme[] }) {
  const group = (label: string, wanted: boolean) => <optgroup label={label}>
    {Object.entries(builtInSchemes).filter(([, scheme]) => isDark(scheme.background) === wanted).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
  </optgroup>;
  return <>
    {own.length > 0 && <optgroup label={t("Yours")}>{own.map((scheme) => <option key={scheme.id} value={ownSchemeId(scheme)}>{scheme.name}</option>)}</optgroup>}
    {group(t("Dark"), true)}
    {group(t("Light"), false)}
  </>;
}

/** The fonts and colors of terminals. */
export function AppearanceSettingsFields({ settings, look, appearance, onSettings, onAppearance }: {
  settings: AppSettings;
  look: Look;
  appearance: TerminalPreferences;
  onSettings: (change: Partial<AppSettings>) => void;
  onAppearance: (change: Partial<TerminalPreferences>) => void;
}) {
  const [fonts, setFonts] = useState<FontList | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const own = settings.colorSchemes ?? [];
  const scheme = schemeById(appearance.palette, own);
  const edited = own.find((item) => ownSchemeId(item) === appearance.palette);
  const theme = terminalTheme([appearance.palette], look, own);
  const report = (error: unknown) => setMessage(error instanceof Error ? error.message : String(error));

  useEffect(() => {
    if (!IS_TAURI) return;
    let current = true;
    const refresh = () => void invoke<FontList>("terminal_fonts").then((list) => { if (current) setFonts(list); }, () => undefined);
    refresh();
    // The user may have put files into the folder in the meantime.
    window.addEventListener("focus", refresh);
    return () => { current = false; window.removeEventListener("focus", refresh); };
  }, []);

  const folder = [...new Set(fonts?.folder.map(({ family }) => family))];
  const known = Object.hasOwn(terminalFonts, appearance.font) || folder.some((name) => `folder:${name}` === appearance.font) || !!fonts?.installed.some((name) => `installed:${name}` === appearance.font);
  const addSchemes = (added: ColorScheme[]) => {
    const all = [...own];
    for (const item of added) all.push({ ...item, id: crypto.randomUUID(), name: freeName(item.name, [...Object.values(builtInSchemes), ...all]) });
    onSettings({ colorSchemes: all });
    onAppearance({ palette: ownSchemeId(all[own.length]) });
  };
  const importFile = async () => {
    setMessage(null);
    try {
      const file = await invoke<[string, string] | null>("color_scheme_open");
      if (!file) return;
      const found = importSchemes(file[1], file[0]);
      addSchemes(found);
      setMessage(tn(found.length, "Imported {name}.", "Imported {n} color schemes.", { name: found[0].name }));
    } catch (error) { report(error); }
  };

  return <div className="settings-section">
    <div className="settings-grid">
      <label>{t("Terminal font")}<select value={appearance.font} onChange={(event) => onAppearance({ font: event.target.value })}>
        {!known && <option value={appearance.font}>{fontLabel(appearance.font)}{fonts ? t(" (not found)") : ""}</option>}
        <optgroup label={t("Standard")}>{Object.entries(terminalFonts).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}</optgroup>
        {folder.length > 0 && <optgroup label={t("Fonts folder")}>{folder.map((name) => <option key={name} value={`folder:${name}`}>{name}</option>)}</optgroup>}
        {!!fonts?.installed.length && <optgroup label={t("Installed")}>{fonts.installed.map((name) => <option key={name} value={`installed:${name}`}>{name}</option>)}</optgroup>}
      </select><Usual of="look.font" /></label>
      <label>{t("Font size")}<NumberInput min={8} max={32} value={settings.appearance.fontSize} onChange={(fontSize) => onSettings({ appearance: { ...settings.appearance, fontSize } })} /><Usual of="appearance.fontSize" /></label>
      {IS_TAURI && <div className="settings-wide appearance-row">
        <button type="button" className="outline-button" onClick={() => void invoke("terminal_fonts_open_folder").catch(report)}><FolderOpen size={14} /> {t("Open the fonts folder")}</button>
        <small>{t("Put .ttf or .otf files there to use a font without installing it.")}</small>
      </div>}
      {!!fonts?.problems.length && <ul className="appearance-problems settings-wide">{fonts.problems.slice(0, 5).map((problem) => <li key={problem}>{problem}</li>)}</ul>}
      <label className="settings-wide">{t("Terminal colors")}<select value={scheme ? appearance.palette : "follow"} onChange={(event) => { setMessage(null); onAppearance({ palette: event.target.value }); }}>
        <option value="follow">{t("Same as the theme")}</option>
        <SchemeOptions own={own} />
      </select><Usual of="look.palette" /></label>
      <div className="settings-wide appearance-row">
        <button type="button" className="outline-button" onClick={() => { setMessage(null); addSchemes([copyOf(theme, scheme?.name ?? t("My colors"))]); }}><Palette size={14} /> {edited ? t("Duplicate") : t("Change these colors")}</button>
        {IS_TAURI && <button type="button" className="outline-button" title={t("From iTerm2 or Windows Terminal")} onClick={() => void importFile()}><Import size={14} /> {t("Import…")}</button>}
        {edited && <button type="button" className="outline-button danger-button" onClick={() => { onSettings({ colorSchemes: own.filter((item) => item !== edited) }); onAppearance({ palette: "follow" }); }}><Trash2 size={14} /> Delete</button>}
        {message && <small role="status">{message}</small>}
      </div>
      <TerminalPreview theme={theme} font={appearance.font} fontSize={settings.appearance.fontSize} />
      {edited && <SchemeEditor key={edited.id} scheme={edited} onChange={(change) => onSettings({ colorSchemes: own.map((item) => item === edited ? { ...edited, ...change } : item) })} />}
    </div>
  </div>;
}

function copyOf(theme: ITheme, name: string): ColorScheme {
  const { background, foreground, cursor, selectionBackground, black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite } = theme as Required<ITheme>;
  return { name, background, foreground, cursor, selection: selectionBackground, colors: [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] };
}

function TerminalPreview({ theme, font, fontSize }: { theme: ITheme; font: string; fontSize: number }) {
  const [, setLoaded] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void loadFont(font).then(() => { if (current) { setLoaded(font); setProblem(null); } }, (error) => { if (current) setProblem(error instanceof Error ? error.message : String(error)); });
    return () => { current = false; };
  }, [font]);
  const text = (color: string | undefined, value: string) => <span style={{ color }}>{value}</span>;
  return <>
    {problem && <p className="appearance-problems settings-wide" role="alert">{problem}</p>}
    <pre className="scheme-preview settings-wide" aria-label={t("Example")} style={{ background: theme.background, color: theme.foreground, fontFamily: fontFamily(font), fontSize }}>
      {text(theme.green, "deploy@web-01")}:{text(theme.blue, "~/shop")}$ ls -l{"\n"}
      drwxr-xr-x  {text(theme.blue, "assets")}    -rwxr-xr-x  {text(theme.brightGreen, "deploy.sh")}{"\n"}
      {text(theme.red, "error:")} 2 tests failed   {text(theme.yellow, "warning:")} disk 91% full{"\n"}
      0O 1lI| {"{}[]() => != <="} {text(theme.magenta, "\"text\"")} {text(theme.cyan, "42")} {text(theme.brightBlack, "# note")} <span style={{ background: theme.selectionBackground }}>selected</span><span style={{ background: theme.cursor }}> </span>
    </pre>
  </>;
}

type Part = "background" | "foreground" | "cursor" | "selection" | number;
const parts: Array<[Part, string]> = [["background", t("Background")], ["foreground", t("Text")], ["cursor", t("Cursor")], ["selection", t("Selection")], ...colorNames.map((name, index): [Part, string] => [index, name])];

function SchemeEditor({ scheme, onChange }: { scheme: OwnColorScheme; onChange: (change: Partial<ColorScheme>) => void }) {
  const [part, setPart] = useState<Part>("background");
  const valueOf = (item: Part) => typeof item === "number" ? scheme.colors[item] : item === "selection" ? schemeTheme(scheme).selectionBackground! : scheme[item];
  const change = (value: string) => onChange(typeof part === "number" ? { colors: scheme.colors.map((color, index) => index === part ? value : color) } : { [part]: value });
  const label = parts.find(([item]) => item === part)![1];
  return <fieldset className="scheme-editor settings-wide">
    <legend>{t("Edit these colors")}</legend>
    <label>{t("Name")}<input required maxLength={80} value={scheme.name} onChange={(event) => onChange({ name: event.target.value })} onBlur={(event) => onChange({ name: event.target.value.trim() })} /></label>
    <div className="scheme-swatches">
      {parts.map(([item, name]) => <label key={item} title={name} className={typeof item === "number" ? undefined : "scheme-base"}>
        <input type="radio" name="scheme-part" checked={item === part} onChange={() => setPart(item)} />
        <span aria-hidden="true" style={{ background: valueOf(item) }} />
        <span className={typeof item === "number" ? "visually-hidden" : undefined}>{name}</span>
      </label>)}
    </div>
    <div className="scheme-value">
      <label>{label}<ColorText key={String(part)} value={valueOf(part)} onChange={change} /></label>
      <input type="color" aria-label={t("Pick {value}", { value: label.toLowerCase() })} value={valueOf(part)} onChange={(event) => change(event.target.value)} />
      <small>{contrastNote(scheme, part, valueOf(part))}</small>
    </div>
  </fieldset>;
}

function contrastNote(scheme: ColorScheme, part: Part, value: string): string {
  if (part === "background" || part === "selection") return t("Contrast with the text {value} : 1", { value: contrast(value, scheme.foreground).toFixed(1) });
  return t("Contrast with the background {value} : 1", { value: contrast(value, scheme.background).toFixed(1) });
}

/** Holds what the user types and passes on complete colors only. */
function ColorText({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const [known, setKnown] = useState(value);
  if (value !== known) {
    setKnown(value);
    if (text.toLowerCase() !== value) setText(value);
  }
  return <input required pattern="#[0-9a-fA-F]{6}" title={t("Six hexadecimal digits, for example #1a2b3c")} spellCheck={false} maxLength={7} value={text} onChange={(event) => {
    setText(event.target.value);
    if (/^#[0-9a-f]{6}$/i.test(event.target.value)) onChange(event.target.value.toLowerCase());
  }} />;
}

/** The colors one saved session uses. */
export function SessionSchemeField({ value, own, onChange }: { value: string | null | undefined; own: OwnColorScheme[] | undefined; onChange: (value: string | undefined) => void }) {
  return <label>{t("Terminal colors")}<select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
    <option value="">{t("As in Settings")}</option>
    {value && !schemeById(value, own) && <option value={value}>{t("Deleted colors")}</option>}
    <SchemeOptions own={own ?? []} />
  </select></label>;
}

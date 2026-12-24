import type { DesktopProtocol } from "./connection-requests";
import { remoteDesktopKeyCode } from "./remote-desktop-input.ts";
import { t } from "./i18n.ts";

type KeyPress = Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "altKey" | "metaKey" | "isComposing" | "getModifierState">;
type Send = { key: (code: number, pressed: boolean) => void; text: (text: string) => void };

/** The places of the letters that are not where a US keyboard has them. */
const AZERTY: Record<string, string> = { a: "KeyQ", q: "KeyA", z: "KeyW", w: "KeyZ", m: "Semicolon" };
const QWERTZ: Record<string, string> = { y: "KeyZ", z: "KeyY" };
const LETTERS: Record<number, Record<string, string>> = { 0x40c: AZERTY, 0x80c: AZERTY, 0x407: QWERTZ, 0x807: QWERTZ, 0x100c: QWERTZ, 0x405: QWERTZ, 0x41b: QWERTZ, 0x40e: QWERTZ, 0x418: QWERTZ };
const LOCKS = ["CapsLock", "NumLock", "ScrollLock"];

/** The key that makes a shortcut on the remote layout. The letter counts, not its place on the local keyboard. */
function shortcutKey({ code, key }: KeyPress, layout: number): string {
  const letter = key.toLowerCase();
  if (/^[a-z]$/.test(letter)) return LETTERS[layout]?.[letter] ?? `Key${letter.toUpperCase()}`;
  return /^[0-9]$/.test(key) ? `Digit${key}` : code;
}

/**
 * Turns the keys of this computer into what the remote one expects.
 *
 * Characters are sent as they come out of the local keyboard layout, so accents
 * and AltGr work whatever the remote layout is. Shortcuts and special keys are
 * sent as keys. With `physical`, every key goes as its place on the keyboard.
 */
export class DesktopKeyboard {
  /** The remote keys that are down, by the local key that holds them. */
  private readonly down = new Map<string, number>();
  /** Option on a Mac: it makes characters, so it only goes along with keys that make none. */
  private option = false;
  private readonly protocol: DesktopProtocol;
  private readonly mac: boolean;
  /** Also when the server takes no characters. */
  physical: boolean;
  private readonly layout: number;
  private readonly send: Send;

  constructor(protocol: DesktopProtocol, { mac, physical, layout = 0x409 }: { mac: boolean; physical: boolean; layout?: number }, send: Send) {
    this.protocol = protocol;
    this.mac = mac;
    this.physical = physical && protocol === "rdp";
    this.layout = protocol === "rdp" ? layout : 0x409;
    this.send = send;
  }

  /** False: the text field has to make the character first. */
  press(event: KeyPress): boolean {
    const { code, key } = event;
    if (this.physical) {
      this.hold(code, remoteDesktopKeyCode(this.protocol, code, key));
      return true;
    }
    if (event.isComposing || key === "Process" || key === "Dead" || key === "Unidentified") return false;
    if (LOCKS.includes(key)) return true;
    if (key === "AltGraph") {
      // Windows sends a Ctrl key with it that nobody pressed.
      this.release("ControlLeft");
      return true;
    }
    if (this.mac && key === "Meta") return true;
    if (this.mac && key === "Alt") {
      this.option = true;
      return true;
    }
    const printable = [...key].length === 1;
    const makesCharacter = event.getModifierState("AltGraph") || (this.mac && event.altKey && !event.metaKey && !event.ctrlKey);
    if (printable && makesCharacter) {
      this.option = false;
      this.letGoOfModifiers();
      this.send.text(key);
      return true;
    }
    if (this.mac && event.metaKey) {
      // The release of a key is not reported while Command is down.
      this.combine(["ControlLeft", shortcutKey(event, this.layout)]);
      return true;
    }
    if (this.option) {
      this.option = false;
      this.hold("AltLeft", this.codeOf("AltLeft"));
    }
    if (this.protocol === "rdp") {
      if (!printable) {
        // Without Num Lock the number keys are arrows; their own code would type a digit.
        this.hold(code, this.codeOf(code.startsWith("Numpad") && key !== "Enter" ? key : code));
      } else if (event.ctrlKey || event.altKey || event.metaKey) this.hold(code, this.codeOf(shortcutKey(event, this.layout)));
      else if (key === " ") this.hold(code, this.codeOf("Space"));
      else this.send.text(key);
      return true;
    }
    this.hold(code, remoteDesktopKeyCode("vnc", printable || !code.startsWith("Numpad") || key === "Enter" ? code : "", key));
    return true;
  }

  lift({ code, key }: Pick<KeyPress, "code" | "key">): void {
    if (this.mac && !this.physical && key === "Alt" && this.option) {
      this.option = false;
      this.combine(["AltLeft"]);
    }
    this.release(this.mac && !this.physical && key === "Alt" ? "AltLeft" : code);
  }

  /** Text that is not one key: composed, dictated or pasted. */
  type(text: string): void {
    text.split(/\r\n|\r|\n/).forEach((line, index) => {
      if (index) this.combine(["Enter"]);
      const characters = [...line];
      // One message holds 4096 bytes.
      for (let start = 0; start < characters.length; start += 1000) this.send.text(characters.slice(start, start + 1000).join(""));
    });
  }

  /** Presses keys together, and leaves those down that the user holds. */
  combine(keys: string[]): void {
    const held = new Set(this.down.values());
    const codes = keys.map((key) => this.codeOf(key)).filter((code) => code !== null && !held.has(code)) as number[];
    for (const code of codes) this.send.key(code, true);
    for (const code of codes.reverse()) this.send.key(code, false);
  }

  releaseAll(): void {
    this.option = false;
    for (const code of [...this.down.keys()]) this.release(code);
  }

  private codeOf(key: string): number | null {
    const letter = /^(?:Key|Digit)(.)$/.exec(key);
    return remoteDesktopKeyCode(this.protocol, key, letter ? letter[1]!.toLowerCase() : key);
  }

  private hold(local: string, code: number | null): void {
    if (code === null) return;
    if (this.down.has(local) && this.down.get(local) !== code) this.release(local);
    this.down.set(local, code);
    this.send.key(code, true);
  }

  private release(local: string): void {
    const code = this.down.get(local);
    if (code === undefined) return;
    this.down.delete(local);
    this.send.key(code, false);
  }

  private letGoOfModifiers(): void {
    for (const key of ["ControlLeft", "ControlRight", "AltLeft", "AltRight"]) this.release(key);
  }
}

/** Sends one thing after the other, so letters and clicks keep their order. */
export class DesktopInput {
  private waiting: { command: string; args: Record<string, unknown>; move?: number }[] = [];
  private busy = false;
  private readonly send: (command: string, args: Record<string, unknown>) => Promise<unknown>;
  private readonly fail: (error: unknown) => void;

  constructor(send: (command: string, args: Record<string, unknown>) => Promise<unknown>, fail: (error: unknown) => void) {
    this.send = send;
    this.fail = fail;
  }

  /** `move`: the buttons of a pointer that only moved. A newer move replaces a waiting one. */
  push(command: string, args: Record<string, unknown>, move?: number): void {
    const last = this.waiting.at(-1);
    if (move !== undefined && last?.move === move) this.waiting.pop();
    this.waiting.push({ command, args, move });
    if (!this.busy) void this.flush();
  }

  clear(): void { this.waiting = []; }

  private async flush() {
    this.busy = true;
    for (let next = this.waiting.shift(); next; next = this.waiting.shift()) {
      try {
        await this.send(next.command, next.args);
      } catch (error) {
        this.waiting = [];
        this.fail(error);
      }
    }
    this.busy = false;
  }
}

/** The wheel of a mouse turns in steps; a touchpad sends many small ones. */
export function wheelSteps(rest: number, delta: number, mode: number): { steps: number; rest: number } {
  const pixels = delta * (mode === 1 ? 33 : mode === 2 ? 400 : 1);
  if (Math.abs(pixels) >= 60) return { steps: Math.sign(pixels) * Math.min(5, Math.max(1, Math.round(Math.abs(pixels) / 100))), rest: 0 };
  const sum = Math.sign(rest) === -Math.sign(pixels) ? pixels : rest + pixels;
  return Math.abs(sum) >= 60 ? { steps: Math.sign(sum), rest: 0 } : { steps: 0, rest: sum };
}

/** The keyboard layouts of Windows, and the languages that usually go with them. */
export const KEYBOARD_LAYOUTS: [layout: number, name: string, language: string][] = [
  [0x409, t("English (US)"), "en"], [0x809, t("English (UK)"), "en-GB"], [0x40c, t("French"), "fr"], [0x80c, t("French (Belgium)"), "fr-BE"], [0x100c, t("French (Switzerland)"), "fr-CH"], [0x1009, t("French (Canada)"), "fr-CA"],
  [0x407, t("German"), "de"], [0x807, t("German (Switzerland)"), "de-CH"], [0x40a, t("Spanish"), "es-ES"], [0x80a, t("Spanish (Latin America)"), "es"], [0x410, t("Italian"), "it"], [0x816, t("Portuguese"), "pt"], [0x416, t("Portuguese (Brazil)"), "pt-BR"],
  [0x413, t("Dutch"), "nl"], [0x406, t("Danish"), "da"], [0x41d, t("Swedish"), "sv"], [0x414, t("Norwegian"), "nb"], [0x40b, t("Finnish"), "fi"], [0x415, t("Polish"), "pl"], [0x405, t("Czech"), "cs"], [0x41b, t("Slovak"), "sk"], [0x40e, t("Hungarian"), "hu"], [0x418, t("Romanian"), "ro"], [0x41f, t("Turkish"), "tr"],
  [0x419, t("Russian"), ""], [0x422, t("Ukrainian"), ""], [0x408, t("Greek"), ""], [0x401, t("Arabic"), ""], [0x40d, t("Hebrew"), ""], [0x411, t("Japanese"), ""], [0x412, t("Korean"), ""], [0x804, t("Chinese (simplified)"), ""], [0x404, t("Chinese (traditional)"), ""],
];

/**
 * The layout to announce while characters are typed. Windows takes any
 * character; older Linux servers only those that the layout has. Languages with
 * other letters stay with the US layout, which can write commands.
 */
export function guessLayout(language: string): number {
  const [primary = ""] = language.split("-");
  const of = (tag: string) => tag && KEYBOARD_LAYOUTS.find(([, , known]) => known.toLowerCase() === tag.toLowerCase())?.[0];
  return of(language) || of(primary) || 0x409;
}

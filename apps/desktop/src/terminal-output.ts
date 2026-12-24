import type { IBuffer } from "@xterm/xterm";
import { t } from "./i18n.ts";

const MAX_EXPORT_CHARACTERS = 16 * 1024 * 1024;

/** Export the text of an xterm buffer, or a part of it, with its logical line breaks. */
export function terminalBufferText(buffer: IBuffer, from = { line: 0, column: 0 }, to = { line: buffer.length, column: 0 }): string {
  const lines: string[] = [];
  let length = 0;
  for (let index = from.line; index <= to.line; index += 1) {
    const line = buffer.getLine(index);
    if (!line) continue;
    const text = line.translateToString(true, index === from.line ? from.column : 0, index === to.line ? to.column : undefined);
    const continues = line.isWrapped && lines.length > 0;
    length += text.length + (continues ? 0 : 1);
    if (length > MAX_EXPORT_CHARACTERS) throw new Error(t("The terminal buffer is too large to save. Save a smaller amount of text."));
    if (continues) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.at(-1) === "") lines.pop();
  return lines.length ? lines.join("\n") + "\n" : "";
}

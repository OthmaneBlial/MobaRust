import { SerializeAddon } from "@xterm/addon-serialize";
import type { Terminal } from "@xterm/xterm";

/** The whole terminal buffer as a web page, with its colors. */
export function terminalBufferHtml(terminal: Terminal): string {
  const serializer = new SerializeAddon();
  terminal.loadAddon(serializer);
  try {
    return `<!doctype html>\n<meta charset="utf-8">\n${serializer.serializeAsHTML({ includeGlobalBackground: true })}\n`;
  } finally {
    serializer.dispose();
  }
}

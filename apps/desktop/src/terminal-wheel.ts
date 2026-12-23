import type { IBuffer, Terminal } from "@xterm/xterm";

/** Whole lines to scroll for wheel events, keeping what is left for the next one. */
export function wheelLines(rowHeight: () => number, rows: () => number) {
  let rest = 0;
  return ({ deltaY, deltaMode }: Pick<WheelEvent, "deltaY" | "deltaMode">): number => {
    const lines = deltaMode === 0 ? deltaY / rowHeight() : deltaMode === 1 ? deltaY : deltaY * rows();
    if (Math.sign(lines) !== Math.sign(rest)) rest = 0;
    rest += lines;
    const whole = Math.trunc(rest);
    rest -= whole;
    return whole;
  };
}

const canScroll = ({ type, baseY }: IBuffer) => type === "normal" && baseY > 0;

/**
 * Scrolls by lines instead of moving the scroll area. New output puts that area
 * back before the browser reports the move, so the wheel lost against a program
 * that prints all the time.
 */
export function scrollWithWheel(terminal: Terminal): () => void {
  const lines = wheelLines(() => (terminal.element?.querySelector(".xterm-screen")?.clientHeight ?? 0) / terminal.rows || 16, () => terminal.rows);
  terminal.attachCustomWheelEventHandler((event) => {
    if (!event.deltaY || !canScroll(terminal.buffer.active)) return true;
    event.preventDefault();
    const amount = lines(event) * (event.altKey ? 5 : 1);
    if (amount) terminal.scrollLines(amount);
    return false;
  });
  return () => terminal.attachCustomWheelEventHandler(() => true);
}

import type { KeyboardEvent } from "react";

/** Enter in a field that sits inside another form must not submit that form. */
export const onEnter = (action?: () => void) => (event: KeyboardEvent) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  action?.();
};

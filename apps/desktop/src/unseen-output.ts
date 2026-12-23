/** Which tabs printed something while they were not on screen. Each change is reported once. */
export function createUnseenOutput(onChange: (tabs: ReadonlySet<string>) => void) {
  let shown: ReadonlySet<string> = new Set();
  let unseen: ReadonlySet<string> = new Set();
  return {
    show(tabs: string[]): void {
      shown = new Set(tabs);
      const rest = [...unseen].filter((tab) => !shown.has(tab));
      if (rest.length < unseen.size) onChange(unseen = new Set(rest));
    },
    printed(tab: string): void {
      if (!shown.has(tab) && !unseen.has(tab)) onChange(unseen = new Set([...unseen, tab]));
    },
  };
}

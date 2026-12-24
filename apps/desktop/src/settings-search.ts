/** One thing a search in a dialog can find: its text and the element to show. */
export type Found = { page: string; text: string; element: HTMLElement };

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Every word must be there. Accents and letter case do not matter. */
export function matches(text: string, query: string): boolean {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const all = plain(text);
  return words.length > 0 && words.every((word) => all.includes(word));
}

// The name of a field is the text beside it, without its choices and its explanation.
function nameOf(element: HTMLElement): string {
  const own = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join(" ");
  return (own.trim() || element.querySelector("legend, strong, span")?.textContent || element.textContent || "").replace(/\s+/g, " ").trim();
}

/** Looks at the pages as they are written, so a new setting is found without a list of its own. */
export function findInPages(pages: HTMLElement, query: string): Found[] {
  const found: Found[] = [];
  for (const page of pages.querySelectorAll<HTMLElement>("[data-section]")) {
    const title = document.getElementById(page.getAttribute("aria-labelledby") ?? "")?.textContent ?? "";
    if (matches(title, query)) found.push({ page: page.dataset.section!, text: title, element: page });
    for (const element of page.querySelectorAll<HTMLElement>("label, .settings-section > button, .appearance-row > button, .update-look > button, .settings-vault-status")) {
      const text = nameOf(element);
      const near = element.closest(".settings-section")?.querySelector(".settings-section-label")?.textContent ?? "";
      if (text && matches(`${text} ${element.textContent} ${near}`, query)) found.push({ page: page.dataset.section!, text, element });
    }
  }
  // Names come before explanations.
  return [...found.filter(({ text }) => matches(text, query)), ...found.filter(({ text }) => !matches(text, query))];
}

export function showFound(element: HTMLElement) {
  element.scrollIntoView({ block: "center" });
  (element.matches("button") ? element : element.querySelector<HTMLElement>("input, select, textarea, button"))?.focus();
}

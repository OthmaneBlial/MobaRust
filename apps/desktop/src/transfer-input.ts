export const MAX_DROPPED_UPLOADS = 16;

export function dropHitsPanel(
  position: { x: number; y: number },
  panel: Pick<DOMRectReadOnly, "left" | "right" | "top" | "bottom">,
  devicePixelRatio: number,
): boolean {
  const { x, y } = position;
  return x >= panel.left * devicePixelRatio && x < panel.right * devicePixelRatio
    && y >= panel.top * devicePixelRatio && y < panel.bottom * devicePixelRatio;
}

/**
 * Keep native file-drop input bounded and deterministic before it crosses the
 * UI/native transfer boundary. The native transfer layer still validates the
 * path and owns all file I/O.
 */
export function normalizeDroppedUploadPaths(paths: string[]): string[] {
  const unique = new Set<string>();
  for (const path of paths) {
    if (path.trim()) unique.add(path);
    if (unique.size >= MAX_DROPPED_UPLOADS) break;
  }
  return [...unique];
}

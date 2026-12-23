import { useEffect, useState } from "react";

/** Shows a folder and goes to the one typed in. */
export function PathField({ label, path, onGo }: { label: string; path: string; onGo: (path: string) => void }) {
  const [text, setText] = useState(path);
  useEffect(() => setText(path), [path]);
  return <form className="path-field" onSubmit={(event) => { event.preventDefault(); if (text.trim()) onGo(text.trim()); }}>
    <input aria-label={label} title={path} spellCheck={false} autoComplete="off" value={text} onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => { if (event.key === "Escape" && text !== path) { event.stopPropagation(); setText(path); } }} onBlur={() => setText(path)} />
  </form>;
}

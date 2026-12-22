import { useState } from "react";
import { X } from "lucide-react";
import { Modal } from "./Modal";
import { formatShortcut } from "./keyboard-shortcuts";
import { readUiPref, writeUiPref } from "./workspace-layout";

export function TipsDialog({ onClose, onBroadcast }: { onClose: () => void; onBroadcast: () => void }) {
  const [index, setIndex] = useState(0);
  const [everyStart, setEveryStart] = useState(() => readUiPref("tipsEveryStart") === "1");
  const tips = [
    { title: "Type in several terminals at once", text: "Broadcast shows the terminals you choose side by side. What you type goes to all of them, for example to run the same update on ten servers.", action: { label: "Open Broadcast", run: onBroadcast } },
    { title: "Give a terminal its own window", text: "Right-click a tab and choose “Move to its own window” to watch a log on another screen. Close that window to bring the terminal back." },
    { title: "Arrange your servers", text: "Right-click the server list to add a session or a folder. Drag a session to move it, or right-click it for more." },
    { title: "Connect in one line", text: `Type user@host in the box at the top and press Enter. Press ${formatShortcut("Mod+K")} when you need more options.` },
    { title: "Watch every server together", text: "Once you are connected over SSH, the Monitor view compares CPU, memory and disk for every open server. Click one to go to its terminal." },
    { title: "Change the text size", text: "Hold Ctrl and scroll over a terminal to make its text larger or smaller." },
  ];
  const tip = tips[index];
  return <Modal labelledBy="tips-title" onClose={onClose}>
    <section className="tips-dialog">
      <header><span>Tip {index + 1} of {tips.length}</span><button type="button" className="icon-button" aria-label="Close tips" onClick={onClose}><X size={16} /></button></header>
      <h2 id="tips-title">{tip.title}</h2>
      <p>{tip.text}</p>
      {tip.action && <button type="button" className="primary-button" onClick={tip.action.run}>{tip.action.label}</button>}
      <footer>
        <label><input type="checkbox" checked={everyStart} onChange={(event) => { setEveryStart(event.target.checked); writeUiPref("tipsEveryStart", event.target.checked ? "1" : "0"); }} /> Show tips at every start</label>
        <div><button type="button" className="outline-button" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</button><button type="button" className="outline-button" data-initial-focus disabled={index === tips.length - 1} onClick={() => setIndex(index + 1)}>Next</button></div>
      </footer>
    </section>
  </Modal>;
}

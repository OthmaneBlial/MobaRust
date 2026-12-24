import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SERIAL_PRESETS, matchesPreset, type SerialSettings } from "./serial";
import { IS_TAURI } from "./runtime";
import { t } from "./i18n.ts";

/** The device and line settings, for a new connection and a saved session. */
export function SerialFields({ serial, onChange, focus }: { serial: SerialSettings; onChange: (serial: SerialSettings) => void; focus?: boolean }) {
  const [devices, setDevices] = useState<Array<{ device: string; kind: string }>>([]);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [chosen, setChosen] = useState("");
  const set = (change: Partial<SerialSettings>) => onChange({ ...serial, ...change });
  const preset = matchesPreset(serial, chosen) ? chosen : SERIAL_PRESETS.find(({ name }) => matchesPreset(serial, name))?.name ?? "";
  const look = async () => {
    setLooking(true);
    setProblem(undefined);
    try {
      if (!IS_TAURI) throw new Error(t("Looking for devices needs the desktop app."));
      const found = await invoke<Array<{ device: string; kind: string }>>("serial_list_devices");
      setDevices(found);
      if (found.length === 0) setProblem(t("No serial device was found."));
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); } finally { setLooking(false); }
  };
  return <>
    <label className="quick-connect-wide">
      {t("Device path")}
      <div className="serial-device-input"><input autoFocus={focus} required list="serial-device-options" value={serial.device} onChange={(event) => set({ device: event.target.value })} placeholder={t("/dev/tty.usbserial-… or COM3")} autoCapitalize="off" spellCheck={false} /><button type="button" className="outline-button" onClick={() => void look()} disabled={looking}>{looking ? t("Refreshing") : t("Refresh")}</button></div>
      <datalist id="serial-device-options">{devices.map((item) => <option key={item.device} value={item.device}>{item.kind}</option>)}</datalist>
      <small role="status">{devices.length ? t("Found: {devices}", { devices: devices.map(({ device }) => device).join(", ") }) : t("Refresh lists the devices without opening one.")}</small>
      {problem && <small className="connect-error-inline" role="alert">{problem}</small>}
    </label>
    <label className="quick-connect-wide">
      {t("Preset")}
      <select value={preset} onChange={(event) => {
        setChosen(event.target.value);
        const settings = SERIAL_PRESETS.find(({ name }) => name === event.target.value)?.settings;
        if (settings) set(settings);
      }}>
        <option value="">{t("Own settings")}</option>
        {SERIAL_PRESETS.map(({ name, settings }) => <option key={name} value={name}>{`${name} · ${settings.baudRate} 8N1`}</option>)}
      </select>
    </label>
    <label>
      {t("Baud rate")}
      <input required type="number" min="1" max="4000000" step="1" value={serial.baudRate || ""} onChange={(event) => set({ baudRate: Number(event.target.value) })} />
    </label>
    <label>
      {t("Data bits")}
      <select value={serial.dataBits} onChange={(event) => set({ dataBits: event.target.value as SerialSettings["dataBits"] })}>
        <option value="five">5</option>
        <option value="six">6</option>
        <option value="seven">7</option>
        <option value="eight">8</option>
      </select>
    </label>
    <label>
      {t("Stop bits")}
      <select value={serial.stopBits} onChange={(event) => set({ stopBits: event.target.value as SerialSettings["stopBits"] })}>
        <option value="one">1</option>
        <option value="two">2</option>
      </select>
    </label>
    <label>
      {t("Parity")}
      <select value={serial.parity} onChange={(event) => set({ parity: event.target.value as SerialSettings["parity"] })}>
        <option value="none">{t("None")}</option>
        <option value="odd">{t("Odd")}</option>
        <option value="even">{t("Even")}</option>
      </select>
    </label>
    <label>
      {t("Flow control")}
      <select value={serial.flowControl} onChange={(event) => set({ flowControl: event.target.value as SerialSettings["flowControl"] })}>
        <option value="none">{t("None")}</option>
        <option value="software">{t("Software")}</option>
        <option value="hardware">{t("Hardware")}</option>
      </select>
    </label>
    <label className="quick-connect-wide">
      {t("Line ending")}
      <select value={serial.lineEnding} onChange={(event) => set({ lineEnding: event.target.value as SerialSettings["lineEnding"] })}>
        <option value="cr">{t("CR, what most consoles want")}</option>
        <option value="cr-lf">{t("CR and LF")}</option>
        <option value="lf">LF</option>
        <option value="none">{t("None")}</option>
      </select>
      <small>{t("What Enter sends. Two prompts for one Enter mean that CR alone is right.")}</small>
    </label>
    <label className="quick-connect-wide quick-connect-check-row">
      <input type="checkbox" checked={serial.localEcho ?? false} onChange={(event) => set({ localEcho: event.target.checked || undefined })} />
      <span>{t("Local echo")} <small>{serial.localEcho ? t("Shows everything you type, passwords too.") : t("Only for a device that does not show what you type")}</small></span>
    </label>
  </>;
}

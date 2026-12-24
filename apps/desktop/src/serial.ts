import type { SerialConnectRequest } from "./connection-requests";
import type { SavedSession } from "./saved-session";
import { t } from "./i18n.ts";

export type SerialSettings = Omit<SerialConnectRequest, "signIn">;

const plain = { dataBits: "eight", stopBits: "one", parity: "none", flowControl: "none", lineEnding: "cr" } as const;

/** What the makers ship. A console that was set to another speed keeps that. */
export const SERIAL_PRESETS: Array<{ name: string; settings: Omit<SerialSettings, "device" | "localEcho"> }> = [
  ...["Cisco", "Juniper", "Arista", "FortiGate"].map((name) => ({ name: t("{name} console", { name }), settings: { ...plain, baudRate: 9600 } })),
  { name: t("Linux board"), settings: { ...plain, baudRate: 115200 } },
];

export const newSerial: SerialSettings = { device: "", baudRate: 115200, dataBits: "eight", stopBits: "one", parity: "none", flowControl: "none", lineEnding: "cr-lf" };

export const matchesPreset = (serial: SerialSettings, name: string) =>
  Object.entries(SERIAL_PRESETS.find((preset) => preset.name === name)?.settings ?? { device: null }).every(([key, value]) => serial[key as keyof SerialSettings] === value);

export function serialFrom(profile: NonNullable<SavedSession["serial_profile"]>): SerialSettings {
  return {
    device: profile.device,
    baudRate: profile.baud_rate,
    dataBits: profile.data_bits,
    stopBits: profile.stop_bits,
    parity: profile.parity,
    flowControl: profile.flow_control,
    lineEnding: profile.line_ending,
    localEcho: profile.local_echo,
  };
}

export function serialProfile(serial: SerialSettings): NonNullable<SavedSession["serial_profile"]> {
  return {
    device: serial.device.trim(),
    baud_rate: serial.baudRate,
    data_bits: serial.dataBits,
    stop_bits: serial.stopBits,
    parity: serial.parity,
    flow_control: serial.flowControl,
    line_ending: serial.lineEnding,
    local_echo: serial.localEcho || undefined,
  };
}

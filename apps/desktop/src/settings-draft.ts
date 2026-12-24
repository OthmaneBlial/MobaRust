import { createContext } from "react";
import type { Draft, SettingPath } from "./usual-settings";

export const SettingsDraft = createContext<{ draft: Draft; defaults: Draft; onUsual: (path: SettingPath) => void } | null>(null);

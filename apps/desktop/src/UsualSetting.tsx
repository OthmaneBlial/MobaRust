import { useContext } from "react";
import { RotateCcw } from "lucide-react";
import { SettingsDraft } from "./settings-draft";
import { isChanged, type SettingPath } from "./usual-settings";
import { t } from "./i18n.ts";

/** Stands in the label of a setting. It shows only while the setting differs from its usual value. */
export function Usual({ of, value }: { of: SettingPath; /** The usual value of a setting that the file leaves out. */ value?: unknown }) {
  const settings = useContext(SettingsDraft);
  if (!settings || !isChanged(settings.draft, settings.defaults, of, value)) return null;
  return <button type="button" className="setting-usual" aria-label={t("Back to the usual value")} title={t("Back to the usual value")} onClick={(event) => {
    // Without this, WebKit also clicks the field of the label.
    event.preventDefault();
    settings.onUsual(of);
  }}><RotateCcw size={12} /></button>;
}

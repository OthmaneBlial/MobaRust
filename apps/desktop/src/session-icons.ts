import { t } from "./i18n.ts";

/** Every picture a session or folder can have, by the name it is saved with. */
export const SESSION_ICONS: Record<string, string> = {
  server: t("Server"),
  router: t("Router"),
  switch: t("Switch"),
  firewall: t("Firewall"),
  wireless: t("Access point"),
  database: t("Database"),
  storage: t("Storage"),
  web: t("Web"),
  cloud: t("Cloud"),
  container: t("Container"),
  desktop: t("Desktop"),
  laptop: t("Laptop"),
  phone: t("Phone"),
  camera: t("Camera"),
  printer: t("Printer"),
  lock: t("Bastion"),
  code: t("Development"),
  terminal: t("Terminal"),
};

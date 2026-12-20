"use strict";

const menuButton = document.querySelector(".menu-toggle");
const siteNav = document.querySelector("#site-nav");

if (menuButton && siteNav) {
  const setMenu = (open) => {
    menuButton.setAttribute("aria-expanded", String(open));
    siteNav.classList.toggle("is-open", open);
  };
  menuButton.addEventListener("click", () => setMenu(menuButton.getAttribute("aria-expanded") !== "true"));
  siteNav.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) setMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menuButton.getAttribute("aria-expanded") === "true" && menuButton.getClientRects().length) {
      setMenu(false);
      menuButton.focus();
    }
  });
  menuButton.hidden = false;
}

// Put the visitor's system first in the button and highlight its downloads.
const agent = navigator.userAgent;
const system = /iPhone|iPad|Android/.test(agent) ? "" : /Mac/.test(agent) ? "mac" : /Windows/.test(agent) ? "windows" : /Linux/.test(agent) ? "linux" : "";
const downloadButton = document.querySelector("[data-download]");
if (system && downloadButton) {
  const systemNames = { mac: "Mac", windows: "Windows", linux: "Linux" };
  downloadButton.textContent = "Download for " + systemNames[system];
  document.querySelectorAll(`[data-os="${system}"]`).forEach((link) => link.classList.add("yours"));
}

document.querySelector("[data-play]")?.addEventListener("click", () => {
  document.querySelector("#film video").play().catch(() => {});
});

document.querySelectorAll("[data-copy-target]").forEach((button) => {
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copyTarget);
    const status = button.closest(".codebox")?.nextElementSibling;
    const say = (text) => { if (status) status.textContent = text; };
    if (!target || !navigator.clipboard) {
      say("Clipboard access is unavailable here. Select the commands to copy them.");
      return;
    }
    try {
      await navigator.clipboard.writeText(target.textContent.trim());
      button.textContent = "Copied";
      say("Commands copied.");
      window.setTimeout(() => { button.textContent = "Copy"; }, 1600);
    } catch {
      say("Clipboard access was denied. Select the commands to copy them.");
    }
  });
});

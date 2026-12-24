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

// Highlight the downloads for the visitor's system.
const agent = navigator.userAgent;
const system = /iPhone|iPad|Android/.test(agent) ? "" : /Mac/.test(agent) ? "mac" : /Windows/.test(agent) ? "windows" : /Linux/.test(agent) ? "linux" : "";
if (system) {
  document.querySelectorAll(`[data-os="${system}"]`).forEach((link) => link.classList.add("yours"));
}

const film = document.querySelector("#film video");
if (film) {
  const cover = document.querySelector(".play");
  cover.hidden = false;
  film.controls = false;
  film.addEventListener("play", () => { cover.hidden = true; film.controls = true; });
  document.querySelectorAll("[data-play]").forEach((button) => button.addEventListener("click", () => { film.play().catch(() => {}); film.focus({ preventScroll: true }); }));
}

// The selector: one knob, five views.
const dial = document.querySelector("[data-dial]");
dial?.addEventListener("change", (event) => {
  dial.style.setProperty("--turn", event.target.dataset.turn);
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("is-on", view.id === `view-${event.target.value}`));
});
const chosen = dial?.querySelector(":checked");
if (chosen) chosen.dispatchEvent(new Event("change", { bubbles: true }));

// The panel: one of 24 servers has the wrong timeout. Ask one by one, or all at once.
const board = document.querySelector("[data-board]");
if (board) {
  const names = [...Array(16).keys()].map((n) => `web-${String(n + 1).padStart(2, "0")}`).concat("api-01", "api-02", "api-03", "api-04", "db-01", "db-02", "cache-01", "cache-02");
  const readout = board.querySelector("[data-readout]"), push = board.querySelector("[data-push]"), clock = board.querySelector("[data-clock]");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const wait = (ms) => new Promise((done) => setTimeout(done, calm.matches ? 0 : ms));
  const lamps = names.map((name) => {
    const item = document.createElement("li"), button = document.createElement("button"), lamp = document.createElement("span");
    button.type = "button"; lamp.className = "lamp"; button.append(lamp, name); item.append(button); board.querySelector("[data-lamps]").append(item);
    return { name, button, lamp };
  });
  let wrong, asked, step, busy;
  const say = (...parts) => readout.replaceChildren(...parts.map((part) => { if (typeof part === "string") return part; const mark = document.createElement(part.bad ? "b" : "i"); mark.textContent = part.bad ?? part.good; return mark; }));
  const light = (i, color, words) => { if (color) lamps[i].lamp.dataset.on = color; else delete lamps[i].lamp.dataset.on; lamps[i].button.setAttribute("aria-label", `${lamps[i].name}, ${words}`); };
  const setStep = (next, label) => { step = next; push.textContent = label; };
  const hold = (on) => { busy = on; push.setAttribute("aria-disabled", String(on)); };
  const found = () => { clock.textContent = "02:49"; setStep("fix", `Fix ${names[wrong]}`); };
  const reset = () => { wrong = Math.floor(Math.random() * 24); asked = new Set(); clock.textContent = "02:47"; lamps.forEach((_, i) => light(i, "", "not asked yet")); setStep("ask", "Ask all 24"); };
  const askOne = async (i) => {
    if (busy || step !== "ask") return;
    hold(true); light(i, "amber", "asking"); say(`${names[i]} $ grep timeout app.conf`); await wait(420);
    asked.add(i); hold(false);
    if (i === wrong) { light(i, "red", "timeout is 3"); say(`${names[i]}  `, { bad: "timeout = 3" }, `\nFound after ${asked.size} ${asked.size === 1 ? "try. Lucky." : "tries."}`); found(); return; }
    light(i, "green", "timeout is 30"); say(`${names[i]}  `, { good: "timeout = 30" }, asked.size < 3 ? "\nNot this one." : `\nNot this one. ${24 - asked.size} to go, or press the button.`);
  };
  const askAll = async () => {
    hold(true); say("24 servers $ grep timeout app.conf");
    for (let i = 0; i < 24; i += 4) { for (let k = i; k < i + 4; k += 1) light(k, "amber", "asking"); await wait(150); for (let k = i; k < i + 4; k += 1) if (k !== wrong) light(k, "green", "timeout is 30"); }
    await wait(380); light(wrong, "red", "timeout is 3"); say("23 servers  ", { good: "timeout = 30" }, `\n${names[wrong].padEnd(10)}  `, { bad: "timeout = 3" }); found(); hold(false);
  };
  const steps = {
    ask: askAll,
    fix: () => { say({ bad: "Production. Are you sure?" }, `\napp.conf is replaced on ${names[wrong]}.`); setStep("save", "Yes, save"); clock.textContent = "02:50"; },
    save: async () => { hold(true); light(wrong, "amber", "saving"); say(`${names[wrong]}  timeout = 3 → 30`); await wait(620); lamps.forEach((_, i) => light(i, "green", "timeout is 30")); clock.textContent = "02:51"; say("24 servers  ", { good: "timeout = 30" }, "\nGo back to sleep."); setStep("again", "Play again"); hold(false); },
    again: () => { reset(); say("A new night, a new server.\nSomewhere a timeout is not 30."); },
  };
  push.addEventListener("click", () => { if (!busy) steps[step](); });
  lamps.forEach((lamp, i) => lamp.button.addEventListener("click", () => askOne(i)));
  reset();
}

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

// Drives the real Windows app through the debugging port of its web view:
//   node tools/windows-ui-check.mjs MOBARUST_EXE [SSH_PORT USER PRIVATE_KEY]
// Every scenario starts the app again with an empty data folder. With the SSH arguments, the
// key also has to be in the Windows OpenSSH agent. For disposable machines, such as CI.
// An administrator has to open the port by policy, as in .github/workflows/quality.yml:
// there the web view ignores the environment.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [program, sshPort, sshUser, sshKey] = process.argv.slice(2);
if (!program) throw Error('Usage: node tools/windows-ui-check.mjs MOBARUST_EXE [SSH_PORT USER PRIVATE_KEY]');
const port = 9222;
let first = true;

async function start(data) {
  const app = spawn(resolve(program), ['-p', data], {
    stdio: 'inherit',
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=*` },
  });
  let page;
  for (let tries = 0; !page && tries < 60; tries += 1) {
    await sleep(500);
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((answer) => answer.json()).catch(() => []);
    page = targets.find((target) => target.type === 'page' && target.url.includes('tauri.localhost'));
  }
  if (!page) throw Error(`The web view did not open its debugging port ${port}.`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, failed) => { socket.onopen = done; socket.onerror = () => failed(Error('No debugging connection.')); });
  const waiting = new Map();
  socket.onmessage = ({ data: text }) => { const answer = JSON.parse(text); waiting.get(answer.id)?.(answer); };
  let id = 0;
  const send = (method, params = {}) => new Promise((done, failed) => {
    const mine = ++id;
    waiting.set(mine, ({ result, error }) => { waiting.delete(mine); if (error) failed(Error(error.message)); else done(result); });
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
  const run = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const crashed = () => existsSync(join(data, 'crash-report.txt')) || run('Boolean(document.querySelector(".crash-screen"))');
  const until = async (what, expression, seconds = 20) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) {
      if (await crashed()) throw Error(`The interface crashed before: ${what}`);
      if (await run(expression)) return;
    }
    throw Error(`Not seen in ${seconds} s: ${what}. The window shows:\n${(await run('document.body.innerText')).slice(0, 1500)}`);
  };
  const button = (name) => `[...document.querySelectorAll('dialog[open] button, button')].find((b) => !b.disabled && (b.textContent.trim().startsWith(${JSON.stringify(name)}) || b.getAttribute('aria-label') === ${JSON.stringify(name)}))`;
  const click = async (name) => { await until(`button “${name}”`, `Boolean(${button(name)})`); await run(`${button(name)}.click()`); };
  const press = async (key, code, windowsVirtualKeyCode, modifiers = 0, text) => {
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode, modifiers, text });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
    await sleep(300);
  };
  const field = (label) => `[...document.querySelectorAll('dialog[open] label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('input, select')`;
  const fill = async (label, text) => {
    await until(`field “${label}”`, `Boolean(${field(label)})`);
    await run(`${field(label)}.focus(); ${field(label)}.select()`);
    await send('Input.insertText', { text });
  };
  const choose = (label, value) => run(`(() => { const s = ${field(label)}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  // The typed command shows the marker in two parts, so only its output matches.
  const command = async (marker) => {
    const screen = `[...document.querySelectorAll('.xterm-rows')].some((rows) => rows.textContent.replaceAll('\\u00a0', ' ').includes(${JSON.stringify(marker)}))`;
    await until('a terminal', 'Boolean(document.querySelector(".xterm-helper-textarea"))');
    await sleep(3000); // The shell prints its prompt.
    await run('[...document.querySelectorAll(".xterm-helper-textarea")].filter((input) => input.closest(".xterm").offsetParent).at(-1).focus()');
    await send('Input.insertText', { text: `node -p "'${marker.slice(0, 5)}'+'${marker.slice(5)}'"` });
    await press('Enter', 'Enter', 13, 0, '\r');
    await until(`the output ${marker}`, screen, 30);
  };
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await until('the main window', 'Boolean(document.querySelector(".topbar-command"))', 40);
  await sleep(1000);
  if (await run('Boolean(document.querySelector(".tips-dialog"))')) await click('Close tips');
  return { run, until, click, press, fill, choose, command, crashed, stop: () => { socket.close(); spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f']); return sleep(3000); } };
}

const signIn = (method, before) => async (ui) => {
  await ui.click('New connection');
  await ui.fill('Host', '127.0.0.1');
  await ui.fill('Port', sshPort);
  await ui.fill('Username', sshUser);
  await ui.choose('Authentication', method);
  if (method === 'privateKey') await ui.fill('Private key path', sshKey);
  if (method === 'agentSocket') await ui.fill('Agent pipe', '\\\\.\\pipe\\openssh-ssh-agent');
  if (before) await before(ui); else await ui.click('Connect SSH');
  await ui.click('Trust and connect');
  if (method === 'agentSocket') {
    // The agent of Windows does not know session binding: MobaRust stops, and goes on only when it is turned off.
    await ui.until('the refused binding', 'document.querySelector("dialog[open]")?.textContent.includes("refused to bind")');
    await ui.run('[...document.querySelectorAll("dialog[open] label")].find((label) => label.textContent.includes("Require session binding")).querySelector("input").click()');
    await ui.click('Connect SSH');
  }
  await ui.until('a second connected tab', '!document.querySelector("dialog[open]") && document.querySelectorAll(".terminal-tab-dot-connected").length === 2');
  await ui.command('ssh-check-ok');
};

const scenarios = {
  'palette opens, moves and closes': async (ui) => {
    await ui.click('Commands');
    await ui.until('the palette', 'Boolean(document.querySelector(".command-palette .palette-item"))');
    await ui.press('ArrowDown', 'ArrowDown', 40);
    await ui.press('ArrowDown', 'ArrowDown', 40);
    await ui.press('Escape', 'Escape', 27);
    await ui.until('no palette', '!document.querySelector(".command-palette")');
  },
  'local terminals open, switch and keep a history': async (ui) => {
    await ui.command('local-check-ok'); // In the terminal that opens with the app.
    await ui.click('New terminal');
    await ui.until('two tabs', 'document.querySelectorAll(".terminal-tab").length === 2');
    await ui.run('document.querySelector(".terminal-tab-select").click()');
    await ui.until('the first tab', 'document.querySelector(".terminal-tab").classList.contains("selected")');
    await ui.press('H', 'KeyH', 72, 10);
    await ui.until('the history', 'Boolean(document.querySelector(".command-history .palette-item"))');
    await ui.press('Escape', 'Escape', 27);
    await ui.until('no history', '!document.querySelector(".command-history")');
    await ui.press('S', 'KeyS', 83, 10);
    await ui.until('the search field', 'document.activeElement?.matches(".search-box input")');
  },
  ...(sshPort ? {
    'SSH signs in with a key file, runs a command and lists files': async (ui) => {
      const name = `mobarust-ui-check-${process.pid}.txt`;
      writeFileSync(join(homedir(), name), 'ok');
      await signIn('privateKey')(ui);
      await ui.until('the file in the SFTP list', `document.querySelector(".remote-files")?.textContent.includes(${JSON.stringify(name)})`, 30);
    },
    'SSH signs in with the Windows OpenSSH agent': signIn('agent'),
    'SSH signs in with the agent of a chosen pipe': signIn('agentSocket'),
    'a saved session moves to another host': signIn('privateKey', async (ui) => {
      await ui.fill('Host', 'old.invalid');
      await ui.fill('Name', 'moved');
      await ui.click('Save only');
      await ui.click('Edit moved');
      await ui.fill('Host', '127.0.0.1');
      await ui.click('Save changes');
      await ui.until('the new host', '!document.querySelector("dialog[open]") && document.querySelector(".session-list").textContent.includes("@127.0.0.1")');
      await ui.run('[...document.querySelectorAll(".session-row-main")].find((row) => row.textContent.includes("moved")).click()');
    }),
  } : {}),
};

let failed = 0;
for (const [name, scenario] of Object.entries(scenarios)) {
  const data = mkdtempSync(join(tmpdir(), 'mobarust-ui-check-'));
  let ui;
  try {
    ui = await start(data);
    if (first) console.log(await ui.run('`${navigator.userAgent}\\nscrollIntoView() returns ${Object.prototype.toString.call(document.body.scrollIntoView({ block: "nearest" }))}`'));
    first = false;
    await scenario(ui);
    await sleep(1000);
    if (await ui.crashed()) throw Error('The interface crashed.');
    console.log(`ok      ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAILED  ${name}\n${error.message}`);
    const report = join(data, 'crash-report.txt');
    if (existsSync(report)) console.log(readFileSync(report, 'utf8'));
  } finally {
    await ui?.stop();
  }
}
process.exit(failed ? 1 : 0);

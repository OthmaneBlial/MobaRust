// node tools/update-info.mjs <folder with the release files> <notes.md>
// Signs the packages that MobaRust can install by itself and writes update.json next to them.
// The key comes from the macOS Keychain and is never printed or written to a file.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [folder, notesFile] = process.argv.slice(2);
if (!folder || !notesFile) throw new Error('Use update-info.mjs <folder with the release files> <notes.md>');
const { version } = JSON.parse(readFileSync('apps/desktop/src-tauri/tauri.conf.json', 'utf8'));
const key = process.env.TAURI_SIGNING_PRIVATE_KEY
  ?? execFileSync('security', ['find-generic-password', '-s', 'mobarust-update-key', '-w'], { encoding: 'utf8' }).trim();

function sign(path) {
  execFileSync('pnpm', ['-s', 'tauri', 'signer', 'sign', '--app-version', version, resolve(path)], {
    cwd: 'apps/desktop',
    env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return readFileSync(`${path}.sig`, 'utf8').trim();
}

const packages = {
  'darwin-aarch64': 'macos-arm64.app.tar.gz',
  'darwin-x86_64': 'macos-x64.app.tar.gz',
  'linux-aarch64': 'linux-arm64.AppImage',
  'linux-x86_64': 'linux-x64.AppImage',
  'windows-x86_64': 'windows-x64.exe',
};
const platforms = {};
for (const [target, ending] of Object.entries(packages)) {
  const name = `MobaRust-${version}-${ending}`;
  const path = join(folder, name);
  if (!existsSync(path)) {
    console.log(`No ${name}: computers of the kind ${target} hear of no new version.`);
    continue;
  }
  platforms[target] = { url: `https://github.com/OthmaneBlial/MobaRust/releases/download/v${version}/${name}`, signature: sign(path) };
}
if (!Object.keys(platforms).length) throw new Error(`No package of version ${version} in ${folder}`);

const said = { version, notes: readFileSync(notesFile, 'utf8').trim(), pub_date: new Date().toISOString(), platforms };
const scratch = mkdtempSync(join(tmpdir(), 'mobarust-update-'));
try {
  const file = join(scratch, 'information.json');
  writeFileSync(file, JSON.stringify(said));
  writeFileSync(join(folder, 'update.json'), `${JSON.stringify({ ...said, information: readFileSync(file, 'utf8'), proof: sign(file) }, null, 2)}\n`);
} finally {
  rmSync(scratch, { recursive: true });
}
console.log(`Wrote ${join(folder, 'update.json')} for ${Object.keys(platforms).join(', ')}.`);

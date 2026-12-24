import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const config = JSON.parse(readFileSync('apps/desktop/src-tauri/tauri.conf.json', 'utf8'));
if (process.argv[2] === 'check-version') {
  const tag = process.env.GITHUB_REF_NAME;
  const frontend = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'));
  const cargo = readFileSync('Cargo.toml', 'utf8').match(/\[workspace.package\]\s+version = "([^"]+)"/)[1];
  if (tag !== `v${config.version}` || frontend.version !== config.version || cargo !== config.version) {
    throw new Error('Tag, Tauri, Cargo, and frontend versions must match');
  }
} else if (process.argv[2] === 'collect') {
  const platform = process.argv[3];
  if (!['windows-x64', 'linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64'].includes(platform)) throw new Error('Unknown platform');
  const helperDir = 'apps/desktop/src-tauri/helpers';
  const helpers = ['rdp', 'vnc'].map(kind => `mobarust-${kind}-helper${platform.startsWith('windows') ? '.exe' : ''}`);
  if (helpers.some(name => !existsSync(join(helperDir, name)))) throw new Error('Invalid helper staging');
  const extensions = platform.startsWith('windows') ? ['.exe'] : platform.startsWith('linux') ? ['.deb', '.AppImage', '.rpm'] : ['.dmg'];
  function walk(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
  }
  const bundle = process.argv[4] ?? 'target/release/bundle';
  const files = walk(bundle).filter(path => extensions.some(ext => path.endsWith(ext)));
  if (extensions.some(ext => files.filter(path => path.endsWith(ext)).length !== 1)) {
    throw new Error(`Expected exactly one installer per format: ${extensions.join(', ')}`);
  }
  const stem = `${config.productName}_${config.version}`;
  const expectedNames = platform === 'windows-x64' ? [`${stem}_x64-setup.exe`]
    : platform === 'linux-x64' ? [`${stem}_amd64.deb`, `${stem}_amd64.AppImage`, `${config.productName}-${config.version}-1.x86_64.rpm`]
    : platform === 'linux-arm64' ? [`${stem}_arm64.deb`, `${stem}_aarch64.AppImage`, `${config.productName}-${config.version}-1.aarch64.rpm`]
      : [`${stem}_${platform === 'macos-arm64' ? 'aarch64' : 'x64'}.dmg`];
  for (const path of files) {
    if (!expectedNames.includes(basename(path))) {
      throw new Error(`Installer name does not match ${platform} product, version or architecture: ${basename(path)}`);
    }
  }
  const out = process.argv[5] ?? 'target/release-assets';
  if (existsSync(out)) {
    const stale = readdirSync(out).find(name => name.startsWith('MobaRust-') && !name.startsWith(`MobaRust-${config.version}-`));
    if (stale) throw new Error(`Release output contains a different version: ${stale}`);
  }
  const release = join(bundle, '..');
  const name = `MobaRust-${config.version}-${platform}`;
  // The same files without an installer. The program itself comes from the build, because the one in
  // a package is marked with the kind of that package.
  const [archive, parts] = platform.startsWith('windows') ? [`${name}.zip`, {
    'mobarust.exe': join(release, 'mobarust.exe'), helpers: helperDir, LICENSE: 'LICENSE', NOTICE: 'NOTICE', 'portable-data': null,
  }] : platform.startsWith('linux') ? [`${name}.tar.gz`, {
    '.': join(bundle, 'deb', basename(files.find(path => path.endsWith('.deb')), '.deb'), 'data/usr'), 'bin/mobarust': join(release, 'mobarust'),
  }] : [`${name}.app.tar.gz`, { [`${config.productName}.app`]: join(bundle, 'macos', `${config.productName}.app`) }];
  const missing = Object.values(parts).find(part => part && !existsSync(part));
  if (missing) throw new Error(`Missing for ${archive}: ${missing}`);
  mkdirSync(out, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), 'mobarust-release-'));
  try {
    const top = platform.startsWith('macos') ? '.' : name;
    for (const [to, from] of Object.entries(parts)) {
      if (from) cpSync(from, join(scratch, top, to), { recursive: true, verbatimSymlinks: true, filter: path => basename(path) !== '.gitkeep' });
      else mkdirSync(join(scratch, top, to), { recursive: true });
    }
    // Windows has a tar that writes ZIP files; another one may come first in the PATH.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32/tar.exe') : 'tar';
    // Unpacked by root, the files belong to root and not to the person who built them.
    const root = process.platform === 'linux' ? ['--owner=0', '--group=0'] : ['--uid', '0', '--gid', '0'];
    const how = archive.endsWith('.zip') ? ['-a', '-cf'] : [...root, '--numeric-owner', '-czf'];
    execFileSync(tar, [...how, resolve(out, archive), '-C', scratch, platform.startsWith('macos') ? `${config.productName}.app` : name], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  } finally {
    rmSync(scratch, { recursive: true });
  }
  const sum = path => `${createHash('sha256').update(readFileSync(path)).digest('hex')}  ${basename(path)}`;
  const checksums = files.map(path => {
    const to = join(out, `${name}${extensions.find(ext => path.endsWith(ext))}`);
    copyFileSync(path, to);
    return sum(to);
  });
  checksums.push(sum(join(out, archive)));
  writeFileSync(join(out, `SHA256SUMS-${platform}.txt`), `${checksums.join('\n')}\n`);
} else {
  throw new Error('Use check-version or collect <platform>');
}

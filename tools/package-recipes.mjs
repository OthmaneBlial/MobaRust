// node tools/package-recipes.mjs <folder with the release files> [output folder]
// Fills the recipes in packaging/ with the version and the checksums of one release. Submits nothing.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [folder, out = 'target/package-recipes'] = process.argv.slice(2);
if (!folder) throw new Error('Use package-recipes.mjs <folder with the release files> [output folder]');
const { version } = JSON.parse(readFileSync('apps/desktop/src-tauri/tauri.conf.json', 'utf8'));
const sha256 = ending => createHash('sha256').update(readFileSync(join(folder, `MobaRust-${version}-${ending}`))).digest('hex');

for (const recipe of ['homebrew', 'scoop', 'winget', 'chocolatey', 'aur']) {
  let written = 0;
  const problems = [];
  for (const entry of readdirSync(join('packaging', recipe), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())) {
    const path = join(entry.parentPath, entry.name);
    try {
      const text = readFileSync(path, 'utf8')
        .replaceAll('{{version}}', version)
        .replace(/\{\{sha256 ([^}]+)\}\}/g, (_, ending) => sha256(ending))
        .replace(/\{\{SHA256 ([^}]+)\}\}/g, (_, ending) => sha256(ending).toUpperCase());
      const to = join(out, path.slice('packaging/'.length));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, text);
      written += 1;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      problems.push(error.path);
    }
  }
  console.log(problems.length ? `${recipe}: not complete, missing ${problems.join(', ')}` : `${recipe}: ${written} file${written === 1 ? '' : 's'}`);
  if (problems.length) process.exitCode = 1;
}

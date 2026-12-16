/** Local release gate. Only pass trusted Garapp commit IDs. No network or personal data. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const revisions = process.argv.slice(2);
if (!revisions.length || revisions.some(id => !/^[0-9a-f]{40}$/.test(id))) {
  throw Error('Pass one or more full trusted release commit IDs.');
}
const fixtures = join(root, 'test', 'fixtures');
const manifest = JSON.parse(readFileSync(join(fixtures, 'backups', 'manifest.json')));
const cases = [join('scenarios', 'garage.json'), ...Object.keys(manifest.files).map(name => join('backups', name))];
async function load(directory) {
  const module = name => import(pathToFileURL(join(directory, 'public', 'assets', 'js', name + '.js')));
  return { ...await module('backups'), ...await module('drive-format') };
}
async function exchange(writer, reader, file) {
  const original = (await writer.readBackupFile(file)).garage;
  const imported = (await reader.readBackupFile(writer.backupBlob(original))).garage;
  const returned = (await writer.readBackupFile(reader.backupBlob(imported))).garage;
  assert.deepEqual(returned, original, 'JSON changed during the round trip');
  const snapshot = await writer.makeSnapshot(original, [], 'synthetic', 'synthetic-folder');
  const node = { size: snapshot.blob.size, wire: await writer.fingerprint(snapshot.blob), hash: snapshot.hash,
    counts: JSON.parse(snapshot.metadata.appProperties.counts) };
  assert.deepEqual(await reader.readSnapshot(snapshot.blob, node), imported, 'Drive and JSON disagree');
}

const current = await load(root);
for (const revision of revisions) {
  const folder = mkdtempDisposableSync(join(tmpdir(), 'garapp-compat-'));
  try {
    const archive = execFileSync('git', ['archive', revision, 'package.json', 'public/assets/js'], { cwd: root, maxBuffer: 16777216 });
    execFileSync('tar', ['-xf', '-'], { cwd: folder.path, input: archive });
    const previous = await load(folder.path);
    for (const name of cases) {
      const file = new File([readFileSync(join(fixtures, name))], name);
      await exchange(previous, current, file);
      await exchange(current, previous, file);
      console.log(`${revision.slice(0, 10)} · ${name} · JSON + Drive OK in both directions`);
    }
  } finally { folder.remove(); }
}

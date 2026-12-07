import { readdir, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const local = path.resolve('.local');
const temporary = path.join(local, 'tmp');
const data = path.join(local, 'data');
await mkdir(temporary, { recursive: true });
const env = { ...process.env, FIREBASE_EMULATORS_PATH: path.join(local, 'emulators') };
const runtimes = await readdir(path.join(local, 'java'), { withFileTypes: true }).catch(() => []);
const bundled = runtimes.find(entry => entry.isDirectory() && entry.name.startsWith('jdk-21'));
if (bundled) env.PATH = path.join(local, 'java', bundled.name, 'bin') + path.delimiter + process.env.PATH;
if (process.platform === 'win32') {
  env.JAVA_TOOL_OPTIONS = [env.JAVA_TOOL_OPTIONS, '"-Djdk.net.unixdomain.tmpdir=' + temporary + '"',
    '"-Djava.io.tmpdir=' + temporary + '"', '-Djava.net.preferIPv4Stack=true'].filter(Boolean).join(' ');
}
const args = ['node_modules/firebase-tools/lib/bin/firebase.js', 'emulators:start', '--only', 'auth,firestore',
  '--project', 'demo-mediahub', '--export-on-exit', data];
if (await access(path.join(data, 'firebase-export-metadata.json')).then(() => true, () => false)) args.push('--import', data);
const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
child.on('error', () => { console.error('Could not start Firebase CLI. Run npm ci first.'); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });

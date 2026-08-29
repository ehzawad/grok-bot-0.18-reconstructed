import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoots = ['src', 'public', 'scripts', 'tests'];

async function collect(directory) {
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collect(full));
    else if (/\.(?:m?js)$/.test(entry.name)) files.push(full);
  }
  return files;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${code ?? signal}`));
    });
  });
}

const files = (await Promise.all(sourceRoots.map((directory) => collect(path.join(root, directory))))).flat().sort();
for (const file of files) await run(process.execPath, ['--check', file]);

const tests = files.filter((file) => file.includes(`${path.sep}tests${path.sep}`) && file.endsWith('.test.mjs'));
await run(process.execPath, ['--test', ...tests], { cwd: root });
console.log(`Checked ${files.length} JavaScript files and ran ${tests.length} test files.`);

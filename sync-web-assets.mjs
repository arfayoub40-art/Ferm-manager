import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'www');
const targets = [
  root,
  path.join(root, 'android', 'app', 'src', 'main', 'assets', 'public')
];
const files = ['index.html', 'sw.js', 'auth-rbac.js', 'app-version.js', 'app-version.json', 'farmer.html', 'farmer.js', 'farmer-admin.js', 'farmer.webmanifest'];

for (const file of files) {
  const source = path.join(sourceDir, file);
  if (!fs.existsSync(source)) {
    throw new Error(`Canonical web asset is missing: www/${file}`);
  }
  const content = fs.readFileSync(source);
  for (const targetDir of targets) {
    fs.mkdirSync(targetDir, { recursive: true });
    const target = path.join(targetDir, file);
    fs.writeFileSync(target, content);
    if (!fs.readFileSync(target).equals(content)) {
      throw new Error(`Could not synchronize ${file} to ${targetDir}`);
    }
  }
}

console.log('Web assets synchronized from www/ to root and Android assets.');

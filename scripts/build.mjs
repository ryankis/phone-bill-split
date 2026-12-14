// Builds web/index.html from src/: puts the splitting engine into the page and loads the Azure storage connector.
// Run: npm run build   (no packages needed)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = readFileSync(join(root, 'src/index.src.html'), 'utf8');
const engine = readFileSync(join(root, 'src/engine.js'), 'utf8').replace(/^export /gm, '');

if (!page.includes('/*ENGINE*/')) throw new Error('src/index.src.html is missing the /*ENGINE*/ marker');
if (!page.includes('</title>\n')) throw new Error('src/index.src.html is missing </title>');

let out = page.split('/*ENGINE*/').join(engine);
out = out.replace('</title>\n', '</title>\n<script src="azure-store.js"></script>\n');

writeFileSync(join(root, 'web/index.html'), out);
console.log(`web/index.html built (${out.length.toLocaleString()} characters)`);

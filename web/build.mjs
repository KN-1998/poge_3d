import { readFileSync, writeFileSync } from 'node:fs';
import { Script } from 'node:vm';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim();
const script = ['engine.js', 'ui.js'].map(read).join('\n\n');
new Script(script, { filename: 'Poge3D.html' });
const html = read('shell.html').replace('/* styles */', () => read('style.css')).replace('/* scripts */', () => `\n'use strict';\n${script}\n`);
writeFileSync(new URL('../Poge3D.html', import.meta.url), html + '\n');
console.log(`Poge3D.html: ${Buffer.byteLength(html + '\n')} bytes`);
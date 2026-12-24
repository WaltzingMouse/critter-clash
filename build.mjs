// Packs everything into one file that works offline: critter-clash.html
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
const out = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, write: false, format: 'iife', target: 'es2020' });
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const font = readFileSync('node_modules/@fontsource/lilita-one/files/lilita-one-latin-400-normal.woff2').toString('base64');
const html = readFileSync('src/index.html', 'utf8').replace('/*FONT*/', () => font).replace('/*JS*/', () => js);
writeFileSync('critter-clash.html', html);
writeFileSync('index.html', html); // same game; GitHub Pages opens this one
console.log('critter-clash.html', Math.round(html.length / 1024) + ' KB');

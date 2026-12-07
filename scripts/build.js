import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

await Promise.all(['public/assets/icons/css', 'public/assets/icons/webfonts'].map(path => mkdir(path, { recursive: true })));
await Promise.all([
  build({ entryPoints: ['scripts/firebase-client.js'], outfile: 'public/assets/firebase.js',
    bundle: true, format: 'esm', platform: 'browser', minify: true, logLevel: 'warning' }),
  copyFile('node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'public/assets/dm-sans.woff2'),
  copyFile('node_modules/@fortawesome/fontawesome-free/css/all.min.css', 'public/assets/icons/css/all.min.css'),
  ...['fa-brands-400', 'fa-solid-900', 'fa-regular-400'].map(name =>
    copyFile('node_modules/@fortawesome/fontawesome-free/webfonts/' + name + '.woff2', 'public/assets/icons/webfonts/' + name + '.woff2'))
]);

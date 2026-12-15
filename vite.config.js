import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Keep file:// play possible while serving map snapshots separately over HTTP.
const license = readFileSync(new URL('./node_modules/three/LICENSE', import.meta.url), 'utf8');
export default defineConfig({
  plugins: [
    viteSingleFile(),
    {
      name: 'three-license',
      apply: 'build',
      transformIndexHtml(html) {
        return html.replace('</head>', () => `<!-- Three.js\n${license}-->\n</head>`);
      },
    },
  ],
});

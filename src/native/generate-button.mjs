import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['button-model.ts'],
  alias: { vireglass: fileURLToPath(import.meta.resolve('vireglass')) },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(outputFiles[0].contents).toString('base64');
const { metrics, buttonLens, iconLens } = await import('data:text/javascript;base64,' + source);
const fields = Object.entries(metrics).map(([name, value]) =>
  '    static final float ' + name + ' = ' + value + 'f;').join('\n');

const output = join(process.argv[2], 'dev', 'vireuikit', 'controls');
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'TouchButtonModel.java'),
  'package dev.vireuikit.controls;\n\nfinal class TouchButtonModel {\n' + fields + '\n}\n');
const assets = process.argv[3];
mkdirSync(assets, { recursive: true });
writeFileSync(join(assets, 'button-lens.json'), JSON.stringify(buttonLens));
writeFileSync(join(assets, 'icon-lens.json'), JSON.stringify(iconLens));

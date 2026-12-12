import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['button-model.ts'],
  alias: {
    vireglass: fileURLToPath(import.meta.resolve('vireglass')),
    'vireglass/law': fileURLToPath(import.meta.resolve('vireglass/law')),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(outputFiles[0].contents).toString('base64');
const { metrics, buttonLens, iconLens, menuLens, fingerContactLaw, WIDTH_BREAKPOINTS, DEFAULT_GROWTH_TIMING } =
  await import('data:text/javascript;base64,' + source);
const entries = Object.entries(metrics);
function writeModel(packageName, className, values) {
  const fields = values.map(([name, value]) =>
    '    static final float ' + name + ' = ' + value + 'f;').join('\n');
  const output = join(process.argv[2], ...packageName.split('.'));
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, className + '.java'),
    'package ' + packageName + ';\n\nfinal class ' + className + ' {\n' + fields + '\n}\n');
}
writeModel('dev.vireuikit.controls', 'TouchButtonModel', entries.filter(([name]) => !name.startsWith('MENU_')));
writeModel('dev.vireuikit.androidlab', 'TrackMenuModel', entries.filter(([name]) => name.startsWith('MENU_')));
writeModel('dev.vireuikit.androidlab', 'WindowWidthBreakpoints',
  Object.entries(WIDTH_BREAKPOINTS).map(([name, value]) => [name.toUpperCase(), value]));
writeModel('dev.vireuikit.androidlab', 'FingerContactModel',
  Object.entries(fingerContactLaw).map(([name, value]) => [
    name.replace(/[A-Z]/g, letter => '_' + letter).toUpperCase(), value,
  ]));
writeModel('dev.vireuikit.androidlab', 'MenuMotionModel',
  Object.entries(DEFAULT_GROWTH_TIMING).map(([name, value]) => [
    name.replace(/[A-Z]/g, letter => '_' + letter).toUpperCase(), value,
  ]));
const assets = process.argv[3];
mkdirSync(assets, { recursive: true });
writeFileSync(join(assets, 'button-lens.json'), JSON.stringify(buttonLens));
writeFileSync(join(assets, 'icon-lens.json'), JSON.stringify(iconLens));
writeFileSync(join(assets, 'menu-lens.json'), JSON.stringify(menuLens));

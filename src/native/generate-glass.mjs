import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { debugIndex, resolveOptics, toLensProps, VIREGLASS_CLEAR_MATERIAL } from 'vireglass';

const output = process.argv[2];
const geometry = { width: 360, height: 216, cornerRadius: 68 };
const optics = resolveOptics({
  ...VIREGLASS_CLEAR_MATERIAL,
  ior: 1.65,
  bevel: 36,
  thickness: 32,
  roughness: 0,
  dimming: 0,
});
const { shaderSource, uniformNames, uniformSizes, uniformValues } =
  toLensProps(optics, geometry, 1);

let offset = 0;
const uniforms = Object.fromEntries(uniformNames.map((name, index) => {
  const values = uniformValues.slice(offset, offset + uniformSizes[index]);
  offset += values.length;
  return [name, values];
}));

mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'lens.agsl'), shaderSource);
writeFileSync(join(output, 'uniforms.json'), JSON.stringify({
  uniforms,
  backdropMode: debugIndex('backdrop'),
}));

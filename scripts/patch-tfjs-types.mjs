import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * Build service: correct pinned upstream declarations without changing runtime JS.
 * Keep full strict declaration checking enabled. Re-evaluate these patches when
 * dependencies change; a different version or unexpected file fails installation.
 */
const patches = [
  {
    package: '@tensorflow/tfjs-core', version: '3.21.0', file: 'dist/model_types.d.ts',
    // LayersModel symbolic input dimensions genuinely can be null (unknown batch).
    before: '    shape?: number[];',
    after: '    shape?: Array<number | null>;',
  },
  {
    package: '@tensorflow/tfjs-layers', version: '3.21.0', file: 'dist/keras_format/types.d.ts',
    // LayerConfig extends this dictionary with optional properties; omitted keys
    // have undefined values in JS even though serialized JSON omits those keys.
    before: '    [key: string]: PyJsonValue;',
    after: '    [key: string]: PyJsonValue | undefined;',
  },
  {
    package: '@webgpu/types', version: '0.1.16', file: 'dist/index.d.ts',
    // The older union collides with DOM's current GPUError interface. Both old
    // error variants carry this field; interface merging preserves that contract.
    before: 'type GPUError =\n\n    | GPUOutOfMemoryError\n    | GPUValidationError;',
    after: 'interface GPUError {\n  readonly message: string;\n}',
  },
];

const changes = [];
for (const patch of patches) {
  const directory = new URL(`../node_modules/${patch.package}/`, import.meta.url);
  const metadata = JSON.parse(await readFile(new URL('package.json', directory), 'utf8'));
  if (metadata.version !== patch.version) throw new Error(`Re-review type patch for ${patch.package}@${metadata.version}`);
  const path = fileURLToPath(new URL(patch.file, directory));
  const text = await readFile(path, 'utf8');
  if (text.includes(patch.after) && !text.includes(patch.before)) continue;
  if (text.split(patch.before).length !== 2) throw new Error(`Unexpected declaration content: ${path}`);
  changes.push({ path, text: text.replace(patch.before, patch.after) });
}
for (const change of changes) await writeFile(change.path, change.text);

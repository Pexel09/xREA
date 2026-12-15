import path from 'node:path';

const SOURCE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
]);

export function isSupportedSource(moduleId: string): boolean {
  return SOURCE_EXTENSIONS.has(path.extname(moduleId).toLowerCase());
}

import path from 'node:path';

const EXCLUDED_SEGMENTS = new Set(['node_modules', '.git', '.xrea', 'dist']);

function escapesRoot(relative: string): boolean {
  return (
    relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
  );
}

export function toPosixPath(value: string): string {
  return value.replaceAll('\\', '/');
}

export function isWithinRoot(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));

  return relative === '' || !escapesRoot(relative);
}

/**
 * Normalises a Vite module ID to a project-relative POSIX path, or returns null
 * when the module is virtual, outside the project, or in an excluded build
 * directory. Query strings and fragments are dropped before matching.
 */
export function normalizeModuleId(id: string, root: string): string | null {
  if (id.includes('\0') || id.startsWith('virtual:')) {
    return null;
  }

  const queryIndex = id.search(/[?#]/);
  const cleanId = (queryIndex === -1 ? id : id.slice(0, queryIndex)).trim();

  if (cleanId.length === 0) {
    return null;
  }

  const withoutFsPrefix = !cleanId.startsWith('/@fs/')
    ? cleanId
    : /^[A-Za-z]:[\\/]/.test(cleanId.slice('/@fs/'.length))
      ? cleanId.slice('/@fs/'.length)
      : `/${cleanId.slice('/@fs/'.length).replace(/^\/+/, '')}`;
  const absolute = path.isAbsolute(withoutFsPrefix)
    ? path.resolve(withoutFsPrefix)
    : path.resolve(root, withoutFsPrefix);
  const relative = path.relative(path.resolve(root), absolute);

  if (relative.length === 0 || escapesRoot(relative)) {
    return null;
  }

  const posix = toPosixPath(relative);
  const segments = posix.split('/');

  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) {
    return null;
  }

  return posix;
}

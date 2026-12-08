import path from 'node:path';
import { CliError } from './errors.js';

const HEAD_ANCHOR = /<\/head\s*>/i;
const BODY_ANCHOR = /<\/body\s*>/i;
const SCRIPT_CLOSE = /<\/script\s*>/i;
const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '"': '&quot;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
};

function escapeAttribute(value: string): string {
  return value.replace(/[&"'<>]/g, (character) => ATTRIBUTE_ESCAPES[character] ?? character);
}

export function resolveRuntimeAssetUrl(base: string, fileName: string): string {
  const trimmedBase = base.trim();
  const normalizedBase =
    trimmedBase === '' ? './' : trimmedBase.endsWith('/') ? trimmedBase : `${trimmedBase}/`;

  return `${normalizedBase}${fileName.replace(/^\/+/, '')}`;
}

export function buildExternalScriptTag(src: string): string {
  return `<script src="${escapeAttribute(src)}" defer></script>`;
}

export function buildInlineScriptTag(source: string): string {
  if (SCRIPT_CLOSE.test(source)) {
    throw new CliError('INJECT', 'Inline runtime source contains a closing script tag.');
  }

  return `<script>${source}</script>`;
}

const ABSOLUTE_OR_ROOT_BASE = /^([a-z][a-z0-9+.-]*:)?\/\//i;

/**
 * Resolves the runtime asset URL for one HTML entry. Absolute and root-relative
 * bases are used unchanged; relative bases are resolved from the HTML entry's
 * directory so nested entries still reach the runtime asset.
 */
export function resolveRuntimeAssetUrlForHtml(
  base: string,
  fileName: string,
  htmlFileName: string,
): string {
  const trimmedBase = base.trim();

  if (ABSOLUTE_OR_ROOT_BASE.test(trimmedBase) || trimmedBase.startsWith('/')) {
    return resolveRuntimeAssetUrl(base, fileName);
  }

  const normalizedBase =
    trimmedBase === '' ? './' : trimmedBase.endsWith('/') ? trimmedBase : `${trimmedBase}/`;
  const targetDir = path.posix.normalize(normalizedBase).replace(/\/$/, '');
  const htmlDir = path.posix.dirname(htmlFileName.split('\\').join('/'));
  const relativeDir = path.posix.relative(htmlDir, targetDir);
  const prefix =
    relativeDir === '' || relativeDir.startsWith('.') ? relativeDir : `./${relativeDir}`;

  return `${prefix === '' ? './' : `${prefix}/`}${fileName.replace(/^\/+/, '')}`;
}

function findClosingTag(html: string, anchor: RegExp): RegExpExecArray | null {
  const comments: Array<[number, number]> = [];
  let commentSearchFrom = 0;

  for (;;) {
    const start = html.indexOf('<!--', commentSearchFrom);

    if (start === -1) {
      break;
    }

    const end = html.indexOf('-->', start + 4);
    comments.push([start, end === -1 ? html.length : end + 3]);
    commentSearchFrom = end === -1 ? html.length : end + 3;
  }

  const pattern = new RegExp(anchor.source, 'gi');
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(html)) !== null) {
    const matchIndex = match.index;
    const insideComment = comments.some(
      ([start, end]) => matchIndex >= start && matchIndex < end,
    );

    if (!insideComment) {
      return match;
    }
  }

  return null;
}

/**
 * Inserts a snippet before the first real closing head tag (ignoring matches
 * inside HTML comments), falling back to the closing body tag. Failing loudly
 * is safer than shipping HTML without the runtime when the config expects it.
 */
export function injectIntoHtml(html: string, snippet: string): string {
  const head = findClosingTag(html, HEAD_ANCHOR);

  if (head !== null) {
    return `${html.slice(0, head.index)}${snippet}${html.slice(head.index)}`;
  }

  const body = findClosingTag(html, BODY_ANCHOR);

  if (body !== null) {
    return `${html.slice(0, body.index)}${snippet}${html.slice(body.index)}`;
  }

  throw new CliError(
    'INJECT',
    'Unable to inject the xREA runtime: no closing head or body tag found.',
    ['The generated HTML needs a closing </head> or </body> tag.'],
  );
}

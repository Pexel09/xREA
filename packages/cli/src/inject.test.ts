import { describe, expect, it } from 'vitest';
import {
  buildExternalScriptTag,
  buildInlineScriptTag,
  injectIntoHtml,
  resolveRuntimeAssetUrl,
  resolveRuntimeAssetUrlForHtml,
} from './inject.js';

describe('injectIntoHtml', () => {
  it('injects before the first closing head tag', () => {
    const html = '<!doctype html><html><head><title>x</title></head><body></body></html>';

    expect(injectIntoHtml(html, '<script src="/xr.js"></script>')).toBe(
      '<!doctype html><html><head><title>x</title><script src="/xr.js"></script></head><body></body></html>',
    );
  });

  it('is case-insensitive and uses the first head anchor', () => {
    const html = '<HTML><HEAD></HEAD><BODY></BODY></HTML>';

    expect(injectIntoHtml(html, 'X')).toBe('<HTML><HEAD>X</HEAD><BODY></BODY></HTML>');
  });

  it('falls back to the closing body tag', () => {
    expect(injectIntoHtml('<html><body>hi</body></html>', 'X')).toBe(
      '<html><body>hiX</body></html>',
    );
  });

  it('fails when neither anchor exists', () => {
    expect(() => injectIntoHtml('<html></html>', 'X')).toThrowError(/head.*body/i);
  });

  it('ignores closing tags inside HTML comments', () => {
    const html = '<html><head><!-- </head> --><title>t</title></head><body></body></html>';

    expect(injectIntoHtml(html, 'X')).toBe(
      '<html><head><!-- </head> --><title>t</title>X</head><body></body></html>',
    );
    expect(injectIntoHtml('<html><!-- </head> --><body>hi</body></html>', 'X')).toBe(
      '<html><!-- </head> --><body>hiX</body></html>',
    );
  });
});

describe('resolveRuntimeAssetUrl', () => {
  it('joins a root base', () => {
    expect(resolveRuntimeAssetUrl('/', 'xr-a.js')).toBe('/xr-a.js');
    expect(resolveRuntimeAssetUrl('/app/', 'xr-a.js')).toBe('/app/xr-a.js');
    expect(resolveRuntimeAssetUrl('/app', 'xr-a.js')).toBe('/app/xr-a.js');
  });

  it('preserves relative bases', () => {
    expect(resolveRuntimeAssetUrl('./', 'xr-a.js')).toBe('./xr-a.js');
    expect(resolveRuntimeAssetUrl('', 'xr-a.js')).toBe('./xr-a.js');
    expect(resolveRuntimeAssetUrl('../assets', 'xr-a.js')).toBe('../assets/xr-a.js');
  });

  it('preserves absolute and protocol-relative bases', () => {
    expect(resolveRuntimeAssetUrl('https://cdn.example.com/app/', 'xr-a.js')).toBe(
      'https://cdn.example.com/app/xr-a.js',
    );
    expect(resolveRuntimeAssetUrl('https://cdn.example.com/app', 'xr-a.js')).toBe(
      'https://cdn.example.com/app/xr-a.js',
    );
    expect(resolveRuntimeAssetUrl('//cdn.example.com/', 'xr-a.js')).toBe(
      '//cdn.example.com/xr-a.js',
    );
  });
});

describe('resolveRuntimeAssetUrlForHtml', () => {
  it('resolves relative bases against the HTML entry directory', () => {
    expect(resolveRuntimeAssetUrlForHtml('./', 'xr-a.js', 'index.html')).toBe('./xr-a.js');
    expect(resolveRuntimeAssetUrlForHtml('./', 'xr-a.js', 'pages/index.html')).toBe(
      '../xr-a.js',
    );
    expect(resolveRuntimeAssetUrlForHtml('', 'xr-a.js', 'pages/sub/index.html')).toBe(
      '../../xr-a.js',
    );
    expect(resolveRuntimeAssetUrlForHtml('assets/', 'xr-a.js', 'pages/index.html')).toBe(
      '../assets/xr-a.js',
    );
  });

  it('preserves absolute and root-relative bases', () => {
    expect(resolveRuntimeAssetUrlForHtml('/', 'xr-a.js', 'pages/index.html')).toBe('/xr-a.js');
    expect(resolveRuntimeAssetUrlForHtml('/app/', 'xr-a.js', 'pages/index.html')).toBe(
      '/app/xr-a.js',
    );
    expect(
      resolveRuntimeAssetUrlForHtml(
        'https://cdn.example.com/app/',
        'xr-a.js',
        'pages/index.html',
      ),
    ).toBe('https://cdn.example.com/app/xr-a.js');
    expect(resolveRuntimeAssetUrlForHtml('//cdn.example.com/', 'xr-a.js', 'index.html')).toBe(
      '//cdn.example.com/xr-a.js',
    );
  });
});

describe('script tags', () => {
  it('renders a deferred external tag with an escaped URL', () => {
    expect(buildExternalScriptTag('/xr.js?a=1&b="2"')).toBe(
      '<script src="/xr.js?a=1&amp;b=&quot;2&quot;" defer></script>',
    );
  });

  it('renders an inline tag', () => {
    expect(buildInlineScriptTag('(function(){})();')).toBe(
      '<script>(function(){})();</script>',
    );
  });

  it('rejects inline source containing a closing script tag', () => {
    expect(() => buildInlineScriptTag('x</script>y')).toThrowError(/closing script tag/i);
    expect(() => buildInlineScriptTag('x</SCRIPT >y')).toThrowError(/closing script tag/i);
  });
});

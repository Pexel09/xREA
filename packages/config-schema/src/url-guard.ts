function isLocalHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function validateEndpointUrl(value: string): string | null {
  const url = parseUrl(value);

  if (url === null) {
    return 'must be a valid absolute URL';
  }

  if (url.username !== '' || url.password !== '') {
    return 'must not contain credentials';
  }

  if (url.hash !== '') {
    return 'must not contain a fragment';
  }

  if (url.search !== '') {
    return 'must not contain a query string';
  }

  if (url.protocol === 'https:') {
    return null;
  }

  if (url.protocol === 'http:' && isLocalHostname(url.hostname)) {
    return null;
  }

  return 'must use https:// (http:// is allowed only for localhost)';
}

export function validateRedirectUrl(value: string): string | null {
  const url = parseUrl(value);

  if (url === null) {
    return 'must be a valid absolute URL';
  }

  if (url.username !== '' || url.password !== '') {
    return 'must not contain credentials';
  }

  if (url.protocol !== 'https:') {
    return 'redirect URLs must use https://';
  }

  return null;
}

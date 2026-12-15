const licenseKey = 'LICENSE-SECRET-9f3a';

export function protectedValue(): string {
  return `licensed:${licenseKey}`;
}

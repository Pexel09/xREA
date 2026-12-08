// Sample project fixture for xREA desktop analysis tests.
// Every construct below is an intentional, unsafe pattern the semgrep
// ruleset must flag. Nothing here is production-safe code.

export function evaluate(input: string): unknown {
  // eslint-disable-next-line no-eval
  return eval(input);
}

export function renderHtml(element: HTMLElement, html: string): void {
  element.innerHTML = html;
}

export function makeToken(): string {
  return Math.random().toString(36).slice(2);
}

export const buildFunction = new Function('return 42');

// Fixture for desktop protect integration tests. The marker string below
// must not survive into the production bundle after protection runs.

const LICENSE_NOTE = 'do-not-ship-this-string';

export function calculateFinalPrice(base: number, quantity: number): number {
  const subtotal = base * quantity;
  const discount = quantity >= 10 ? 0.2 : quantity >= 5 ? 0.1 : 0;
  return Math.round(subtotal * (1 - discount) * 100) / 100;
}

export function licenseNote(): string {
  return LICENSE_NOTE;
}

export default {
  schemaVersion: 1,
  targets: [
    {
      name: 'licensing',
      files: ['src/features/licensing/**/*.ts'],
      preset: 'balanced',
    },
  ],
  runtime: {
    enabled: true,
    injection: 'external',
    response: {
      mode: 'deferred',
      delay: { minMs: 3000, maxMs: 45_000 },
      actions: [{ type: 'noop', atScore: 0 }],
    },
  },
};

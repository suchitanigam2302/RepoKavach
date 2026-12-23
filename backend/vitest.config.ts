import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './tests/globalSetup.ts',
    env: {
      NODE_ENV: 'test',
      APP_URL: 'http://localhost:5173',
      MONGO_URI: 'mongodb://unused.invalid/osec',
      JWT_ACCESS_SECRET: 'a'.repeat(64),
      ENCRYPTION_KEY: 'b'.repeat(64),
    },
  },
});

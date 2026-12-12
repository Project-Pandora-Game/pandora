import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: './test',
	testMatch: /vision_effects\.test\.ts/,
	forbidOnly: !!process.env.CI,
	workers: 1,
	fullyParallel: false,
	reporter: [
		['list'],
	],
	use: {
		trace: 'on-first-retry',
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] },
		},
	],
});

import '../earlyload.ts'; // Stuff that must happen before ANYTHING else

import { GetLogger, SetConsoleOutput } from 'pandora-common';
import React from 'react';
import { createRoot } from 'react-dom/client';
import 'react-toastify/dist/ReactToastify.css' with { type: 'css' };
import { NODE_ENV, USER_DEBUG } from '../config/Environment.ts';
import { ConfigLogLevel, LoadSearchArgs } from '../config/searchArgs.ts';
import { ConfigurePixiSettings } from '../graphics/pixiSettings.ts';
import '../index.scss';
import '../styles/fonts.scss';
import '../styles/globalUtils.scss';
import { EditorApp } from './editorApp.tsx';

const logger = GetLogger('init');

try {
	Start();
} catch (error) {
	logger.fatal('Init failed:', error);
}

/**
 * Starts the application.
 */
function Start(): void {
	LoadSearchArgs();
	SetupLogging();
	ConfigurePixiSettings();
	logger.info('Starting editor...');
	logger.verbose('Build mode:', (NODE_ENV === 'production' && USER_DEBUG) ? 'userdebug' : NODE_ENV);

	// Inject metadata
	{
		const description = document.createElement('meta');
		description.name = 'description';
		description.content = 'Pandora Asset Editor is a tool for creating and contributing assets for Project Pandora.';
		document.head.appendChild(description);
	}
	{
		const description = document.createElement('meta');
		description.name = 'rating';
		description.content = 'adult';
		document.head.appendChild(description);
	}

	createRoot(document.querySelector('#editor-root') as HTMLElement).render(
		<React.StrictMode>
			<EditorApp />
		</React.StrictMode>,
	);
}

/**
 * Configures logging for the application.
 */
function SetupLogging(): void {
	SetConsoleOutput(ConfigLogLevel.value);
}

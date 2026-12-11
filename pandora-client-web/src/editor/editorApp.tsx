import { once } from 'lodash-es';
import { GetLogger } from 'pandora-common';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { BrowserRouter } from 'react-router';
import { ToastContainer, toast } from 'react-toastify';
import { useEvent } from '../common/useEvent.ts';
import { useHmrState } from '../common/useHmrState.ts';
import { EulaGate } from '../components/Eula/index.tsx';
import { Button } from '../components/common/button/button.tsx';
import { useObservable } from '../observable.ts';
import { TOAST_OPTIONS_ERROR } from '../persistentToast.ts';
import { useGameStateOptional } from '../services/gameLogic/gameStateHooks.ts';
import { LoadAssetsFromAssetDevServer, LoadAssetsFromOfficialLink } from './assetLoader.ts';
import { EditorWardrobeContextProvider } from './components/wardrobe/wardrobe.tsx';
import { Editor } from './editor.tsx';
import { EditorContextProvider } from './editorContextProvider.tsx';
import { EditorView } from './editorUi.tsx';
import { useEditorService } from './services/editorServiceProvider.tsx';
import { GenerateClientEditorServices } from './services/editorServices.ts';

const logger = GetLogger('init');

async function LoadEditorServices() {
	const serviceManager = GenerateClientEditorServices();
	await serviceManager.load();
	serviceManager.services.screenResolution!.forceFullResolution = true;
	return serviceManager;
}

export function EditorApp(): ReactElement | null {
	const [loadServices] = useHmrState(import.meta.webpackHot, 'editor-services', () => once(LoadEditorServices));
	const [serviceManager, setServiceManager] = useState<Awaited<ReturnType<typeof LoadEditorServices>>>();

	useEffect(() => {
		let mounted = true;
		void loadServices().then((services) => {
			if (mounted)
				setServiceManager(services);
		}, (error: unknown) => {
			if (mounted)
				logger.fatal('Init failed:', error);
		});

		return () => {
			mounted = false;
		};
	}, [loadServices]);

	if (serviceManager == null)
		return null;

	return (
		<EulaGate>
			<BrowserRouter basename='/editor'>
				<EditorContextProvider serviceManager={ serviceManager }>
					<ToastContainer
						theme='dark'
						style={ {
							position: 'absolute',
						} }
						toastStyle={ { backgroundColor: '#333' } }
						position='top-left'
					/>
					<AssetLoaderElement />
				</EditorContextProvider>
			</BrowserRouter>
		</EulaGate>
	);
}

const assetLoaders = {
	local: LoadAssetsFromAssetDevServer,
	official: LoadAssetsFromOfficialLink,
};

function AssetLoaderElement() {
	const editorService = useEditorService('editor');
	const editor = useObservable(editorService.editor);
	const editorGameState = useGameStateOptional();
	const loading = useRef(false);
	const [pendingSource, setPendingSource] = useState<keyof typeof assetLoaders>();

	const load = useEvent(async (source: keyof typeof assetLoaders) => {
		if (loading.current || editorService.editor.value != null)
			return;

		loading.current = true;
		setPendingSource(source);

		try {
			const assetManager = await assetLoaders[source]();
			editorService.editor.value = new Editor(assetManager);
		} catch (e) {
			if (e instanceof Error) {
				toast.error(`Failed to load:\n${e.message}`, TOAST_OPTIONS_ERROR);
			} else {
				toast.error(`Failed to load:\n${e as string}`, TOAST_OPTIONS_ERROR);
			}
			logger.error('Failed to load:', e);
		} finally {
			loading.current = false;
			setPendingSource(undefined);
		}
	});

	if (editor != null && editorGameState != null) {
		return (
			<EditorWardrobeContextProvider>
				<EditorView />
			</EditorWardrobeContextProvider>
		);
	}

	return (
		<div style={ { position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', display: 'flex', flexFlow: 'column', gap: '1rem' } }>
			<Button onClick={ () => void load('local') } disabled={ pendingSource != null }>
				{ pendingSource === 'local' ? 'Loading...' : 'Load Assets From Local Development Server' }
			</Button>
			<Button onClick={ () => void load('official') } disabled={ pendingSource != null }>
				{ pendingSource === 'official' ? 'Loading...' : 'Load Assets From Official Link' }
			</Button>
		</div>
	);
}

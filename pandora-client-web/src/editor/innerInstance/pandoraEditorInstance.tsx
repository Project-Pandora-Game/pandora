import { AssertNotNullable } from 'pandora-common';
import { Suspense, useEffect, useMemo, type ReactElement } from 'react';
import { MemoryRouter, Navigate, Route, Routes, UNSAFE_LocationContext, useLocation } from 'react-router';
import * as z from 'zod';
import closeIcon from '../../assets/icons/cross.svg';
import { useBrowserSessionStorage } from '../../browserStorage.ts';
import type { ChildrenProps } from '../../common/reactTypes.ts';
import { CharacterRestrictionOverrideDialogContext } from '../../components/characterRestrictionOverride/characterRestrictionOverride.tsx';
import { Button, IconButton } from '../../components/common/button/button.tsx';
import { Column, Row } from '../../components/common/container/container.tsx';
import { ModalDialog } from '../../components/dialog/dialog.tsx';
import { LocalErrorBoundary } from '../../components/error/localErrorBoundary.tsx';
import { Header } from '../../components/header/Header.tsx';
import { WardrobeRouter } from '../../components/wardrobe/wardrobe.tsx';
import Wiki from '../../components/wiki/wiki.tsx';
import { RoomBlindnessPreviewContext } from '../../graphics/common/visionFilters.tsx';
import { useObservable } from '../../observable.ts';
import { useNavigatePandora } from '../../routing/navigate.ts';
import { useGameStateOptional } from '../../services/gameLogic/gameStateHooks.ts';
import { useGameLogicServiceManager } from '../../services/serviceProvider.tsx';
import { ChatInputContextProvider } from '../../ui/components/chat/chatInput.tsx';
import { RoomScreen } from '../../ui/screens/room/room.tsx';
import { RoomItemDialogsProvider } from '../../ui/screens/room/roomItemDialog.tsx';
import { SettingsScreen } from '../../ui/screens/settings/settings.tsx';
import { useEditor } from '../editorContextProvider.tsx';
import { useEditorTabContext } from '../editorUiContex.tsx';
import './pandoraEditorInstance.scss';

// Accept the earlier open/closed state so a running editor restores its docked instance.
const PandoraOpenModeSchema = z.union([z.enum(['closed', 'docked', 'full-window']), z.boolean()]);

export function PandoraInnerInstanceDriver(): ReactElement {
	const { paneId } = useEditorTabContext();
	AssertNotNullable(paneId);
	const [savedMode, setMode] = useBrowserSessionStorage(`editor-pandora-open.${paneId}`, 'closed', PandoraOpenModeSchema);
	const mode = savedMode === true ? 'docked' :
		savedMode === false ? 'closed' : savedMode;

	if (mode !== 'closed') {
		const instance = <PandoraEditorInstance close={ () => setMode('closed') } />;
		return mode === 'docked' ? instance : (
			<ModalDialog position='max-size' priority={ -1 } contentOverflow='clip'>
				{ instance }
			</ModalDialog>
		);
	}

	return (
		<div className='editor-setupui'>
			<h3>Simulated Pandora instance</h3>
			<div>This tab will create a stripped-down Pandora instance, simulating normal behavior.</div>
			<div className='warning-box'>
				This feature is highly experimental. Do not expect everything to work smoothly.
			</div>
			<Row gap='small' wrap>
				<Button onClick={ () => setMode('docked') }>Open docked</Button>
				<Button onClick={ () => setMode('full-window') }>Open full window</Button>
			</Row>
		</div>
	);
}

/** This component creates a fake Pandora instance within the Editor, attempting to be as close to the real one as possible. */
export function PandoraEditorInstance({ close }: {
	close: () => void;
}): ReactElement {
	return (
		<div className='PandoraEditorInstance'>
			<LocalErrorBoundary>
				{ /* eslint-disable-next-line @stylistic/jsx-pascal-case */ }
				<UNSAFE_LocationContext.Provider value={ null! }>
					<MemoryRouter basename='/'>
						<PandoraEditorInstanceRoot close={ close } />
					</MemoryRouter>
				</UNSAFE_LocationContext.Provider>
			</LocalErrorBoundary>
		</div>
	);
}

function PandoraEditorInstanceRoot({ close }: { close: () => void; }): ReactElement | null {
	const location = useLocation();
	const gameLogic = useGameLogicServiceManager();

	if (gameLogic == null)
		return null;

	return (
		<>
			<div className='PandoraEditorInstanceToolbar'>
				<div className='PandoraEditorInstanceLocation'>{ location.pathname }{ location.search }{ location.hash }</div>
				<IconButton src={ closeIcon } alt='Close simulated Pandora' onClick={ close } slim />
			</div>
			<div className='PandoraEditorInstanceRoot'>
				<PandoraEditorInstanceContextProvider>
					<Header />
					<div className='main-container'>
						<div className='main'>
							<PandoraEditorInstanceRoutes />
						</div>
					</div>
				</PandoraEditorInstanceContextProvider>
			</div>
		</>
	);
}

function PandoraEditorInstanceContextProvider({ children }: ChildrenProps): ReactElement {
	return (
		<ChatInputContextProvider>
			<PandoraEditorInstanceMiscProviders>
				{ children }
			</PandoraEditorInstanceMiscProviders>
		</ChatInputContextProvider>
	);
}

function PandoraEditorInstanceMiscProviders({ children }: ChildrenProps): ReactElement {
	return (
		<CharacterRestrictionOverrideDialogContext>
			<EditorGameStateContextProvider />
			<RoomItemDialogsProvider />
			{ children }
		</CharacterRestrictionOverrideDialogContext>
	);
}

function EditorGameStateContextProvider(): null {
	const navigate = useNavigatePandora();
	const gameState = useGameStateOptional();

	useEffect(() => {
		return gameState?.on('uiNavigate', (target) => {
			navigate(target);
		});
	}, [gameState, navigate]);

	return null;
}

function PandoraEditorInstanceRoutes(): ReactElement {
	const editor = useEditor();
	const { comparison: { mode, level, levels }, keepAvatarVisible, blur, grayWorld } = useObservable(editor.visionEffectSettings);
	const preview = useMemo(() => mode === 'manual' ? null : {
		blindness: mode === 'classic' ? level : 0,
		radial: mode === 'radial' ? levels[level] : undefined,
		keepAvatarVisible,
		blur,
		grayWorld,
	}, [mode, level, levels, keepAvatarVisible, blur, grayWorld]);

	return (
		<Routes>
			<Route path='/settings/*' element={ <SettingsScreen /> } />
			<Route path='/room' element={
				<RoomBlindnessPreviewContext.Provider value={ preview }>
					<RoomScreen />
				</RoomBlindnessPreviewContext.Provider>
			} />
			<Route path='/wardrobe/*' element={ <WardrobeRouter /> } />

			<Route path='/wiki/*' element={
				<Suspense fallback={ <div>Loading...</div> }>
					<Wiki />
				</Suspense>
			} />

			<Route path='/' element={ <Navigate to='/room' /> } />
			<Route path='*' element={ <PandoraEditorInstanceRoutesFallback /> } />
		</Routes>
	);
}

function PandoraEditorInstanceRoutesFallback(): ReactElement {
	const navigate = useNavigatePandora();

	return (
		<Column alignX='center'>
			<div className='warning-box'>
				Whoops! Seems like you opened a page that is not supported in this mode.<br />
				This is intentional - Editor runs extremely striped down version of Pandora without most features.<br />
				Its only purpose is to help with asset development.
			</div>
			<Button
				onClick={ () => {
					navigate('/room');
				} }
			>
				◄ Back to room
			</Button>
		</Column>
	);

}

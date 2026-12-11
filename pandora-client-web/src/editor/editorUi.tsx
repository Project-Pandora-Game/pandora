import { nanoid } from 'nanoid';
import { Assert, ParseArrayNotEmpty } from 'pandora-common';
import { createContext, ReactElement, useContext, useMemo } from 'react';
import * as z from 'zod';
import { useBrowserStorage } from '../browserStorage.ts';
import { useEvent } from '../common/useEvent.ts';
import { Select } from '../common/userInteraction/select/select.tsx';
import { Button } from '../components/common/button/button.tsx';
import { LocalErrorBoundary } from '../components/error/localErrorBoundary.tsx';
import { AssetUI } from './components/asset/asset.tsx';
import { AssetInfoUI } from './components/assetInfo/assetInfo.tsx';
import { AssetsUI } from './components/assets/assets.tsx';
import { BoneUI } from './components/bones/bones.tsx';
import { LayerUI } from './components/layer/layer.tsx';
import { PointsUI } from './components/points/points.tsx';
import { EditorWardrobeUI } from './components/wardrobe/wardrobe.tsx';
import './editor.scss';
import { EditorCurrentTabContext } from './editorUiContex.tsx';
import { EditorResultScene, EditorSetupScene } from './graphics/editorScene.tsx';
import { PandoraInnerInstanceDriver } from './innerInstance/pandoraEditorInstance.tsx';

const TABS = [
	['Wardrobe', 'editor-ui', EditorWardrobeUI],
	['Pose', 'editor-ui', BoneUI],
	['Items', 'editor-ui', AssetsUI],
	['Asset', 'editor-ui', AssetUI],
	['Layer', 'editor-ui', LayerUI],
	['Points', 'editor-ui', PointsUI],
	['Asset Info', 'editor-ui', AssetInfoUI],
	['Setup', 'editor-scene', EditorSetupScene],
	['Preview', 'editor-scene', EditorResultScene],
	['Pandora', 'editor-ui', PandoraInnerInstanceDriver],
] as const;

export type EditorTabName = (typeof TABS)[number][0];

const EditorTabNameSchema = z.enum(ParseArrayNotEmpty(TABS.map(([name]) => name)));
const EditorPaneSchema = z.object({
	id: z.string(),
	tab: EditorTabNameSchema,
});
type EditorPane = z.infer<typeof EditorPaneSchema>;

const EditorPanesSchema = z.array(EditorPaneSchema).min(1).refine((panes) => new Set(panes.map(({ id }) => id)).size === panes.length);

function ReadLegacyEditorTabs(): EditorTabName[] | undefined {
	try {
		const saved = localStorage.getItem('pandora.editor-tabs');
		return saved == null ? undefined : z.array(EditorTabNameSchema).min(1).safeParse(JSON.parse(saved)).data;
	} catch {
		return undefined;
	}
}

const INITIAL_EDITOR_PANES = (ReadLegacyEditorTabs() ?? ['Items', 'Layer', 'Preview'] as const)
	.map((tab, index): EditorPane => ({ id: String(index), tab }));

const EditorActiveTabsContext = createContext({
	panes: [] as readonly EditorPane[],
	activeTabs: [] as readonly EditorTabName[],
	setPanes: (_panes: EditorPane[]) => { /**/ },
});

function Tab({ tab, index }: { tab: EditorTabName; index: number; }): ReactElement {
	const { panes, activeTabs, setPanes } = useContext(EditorActiveTabsContext);
	const paneId = panes[index].id;
	const setTab = useEvent((newSelection: EditorTabName) => {
		const nextPanes = panes.slice();
		nextPanes[index] = { ...panes[index], tab: newSelection };
		setPanes(nextPanes);
	});
	const newTab = useEvent(() => {
		const nextPanes = panes.slice();
		nextPanes.splice(index + 1, 0, { id: nanoid(), tab });
		setPanes(nextPanes);
	});
	const closeTab = useEvent(() => {
		if (panes.length > 1)
			setPanes(panes.filter((_, paneIndex) => paneIndex !== index));
	});
	const moveTab = useEvent((direction: -1 | 1) => {
		const targetIndex = index + direction;
		const nextPanes = panes.slice();
		[nextPanes[index], nextPanes[targetIndex]] = [nextPanes[targetIndex], nextPanes[index]];
		setPanes(nextPanes);
	});

	const currentTab = TABS.find((t) => t[0] === tab) ?? TABS[0];
	const CurrentTabComponent = currentTab[2];

	const context = useMemo((): EditorCurrentTabContext => ({
		paneId,
		activeTabs,
		setTab,
		closeTab,
	}), [paneId, activeTabs, setTab, closeTab]);

	return (
		<div className={ currentTab[1] }>
			<div className='ui-selector'>
				{ index > 0 ? (
					<Button title='Move this tab left' aria-label='Move this tab left' slim className='icon' onClick={ () => moveTab(-1) }>
						←
					</Button>
				) : null }
				<div className='flex-1 center-flex'>
					<Select
						value={ currentTab[0] }
						onChange={ (ev) => {
							Assert(TABS.some((t) => t[0] === ev.target.value));
							setTab(ev.target.value as EditorTabName);
						} }
						scrollChange
					>
						{
							TABS.map((t) => (
								<option value={ t[0] } key={ t[0] }>{ t[0] }</option>
							))
						}
					</Select>
					{
						(activeTabs.length > 1) && (
							<Button
								title='Close this tab'
								className='slim icon'
								theme='default'
								onClick={ closeTab }
							>
								✗
							</Button>
						)
					}
				</div>
				{ index < panes.length - 1 ? (
					<Button title='Move this tab right' aria-label='Move this tab right' slim className='icon' onClick={ () => moveTab(1) }>
						→
					</Button>
				) : null }
				<Button
					title='Create a new tab to the right of this one'
					className='slim icon'
					theme='default'
					onClick={ newTab }
				>
					+
				</Button>
			</div>
			<EditorCurrentTabContext.Provider value={ context }>
				<LocalErrorBoundary>
					<CurrentTabComponent />
				</LocalErrorBoundary>
			</EditorCurrentTabContext.Provider>
		</div>
	);
}

export function EditorView(): ReactElement {
	const [panes, setPanes] = useBrowserStorage<EditorPane[]>('editor-panes', INITIAL_EDITOR_PANES, EditorPanesSchema);
	const context = useMemo(() => ({ panes, activeTabs: panes.map(({ tab }) => tab), setPanes }), [panes, setPanes]);

	return (
		<EditorActiveTabsContext.Provider value={ context }>
			<div className='editor'>
				{ panes.map((pane, index) => <Tab tab={ pane.tab } index={ index } key={ pane.id } />) }
			</div>
		</EditorActiveTabsContext.Provider>
	);
}

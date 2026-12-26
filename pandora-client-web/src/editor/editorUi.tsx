import { nanoid } from 'nanoid';
import { Assert, ParseArrayNotEmpty } from 'pandora-common';
import { createContext, Fragment, ReactElement, useContext, useMemo, useRef, useState } from 'react';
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
import { EffectsUI } from './components/effects/effects.tsx';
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
	['Effects', 'editor-ui', EffectsUI],
	['Asset Info', 'editor-ui', AssetInfoUI],
	['Setup', 'editor-scene', EditorSetupScene],
	['Preview', 'editor-scene', EditorResultScene],
	['Pandora', 'editor-ui editor-pandora', PandoraInnerInstanceDriver],
] as const;

export type EditorTabName = (typeof TABS)[number][0];

const EditorTabNameSchema = z.enum(ParseArrayNotEmpty(TABS.map(([name]) => name)));
const EditorPaneSchema = z.object({
	id: z.string(),
	tab: EditorTabNameSchema,
	width: z.number().positive().optional(),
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

function Tab({ tab, index, width }: { tab: EditorTabName; index: number; width?: number; }): ReactElement {
	const { panes, activeTabs, setPanes } = useContext(EditorActiveTabsContext);
	const paneId = panes[index].id;
	const setTab = useEvent((newSelection: EditorTabName) => {
		const nextPanes = panes.slice();
		nextPanes[index] = { ...panes[index], tab: newSelection };
		setPanes(nextPanes);
	});
	const newTab = useEvent(() => {
		const nextPanes = panes.slice();
		nextPanes.splice(index + 1, 0, { id: nanoid(), tab, width: panes[index].width });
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
		<div className={ `editor-pane ${currentTab[1]}` } style={ width == null ? undefined : { flexGrow: width } }>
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
	const [resizePreview, setResizePreview] = useState<readonly number[]>();
	const context = useMemo(() => ({ panes, activeTabs: panes.map(({ tab }) => tab), setPanes }), [panes, setPanes]);
	const finishResize = useEvent((widths: readonly number[]) => {
		setResizePreview(undefined);
		setPanes(panes.map((pane, index) => ({ ...pane, width: widths[index] })));
	});

	return (
		<EditorActiveTabsContext.Provider value={ context }>
			<div className='editor'>
				{ panes.map((pane, index) => (
					<Fragment key={ pane.id }>
						<Tab tab={ pane.tab } index={ index } width={ resizePreview?.[index] ?? pane.width } />
						{ index < panes.length - 1 ? (
							<PaneDivider
								index={ index }
								label={ `Resize ${pane.tab} and ${panes[index + 1].tab} panes` }
								onPreview={ setResizePreview }
								onResize={ finishResize }
							/>
						) : null }
					</Fragment>
				)) }
			</div>
		</EditorActiveTabsContext.Provider>
	);
}

function PaneDivider({ index, label, onPreview, onResize }: {
	index: number;
	label: string;
	onPreview: (widths: readonly number[] | undefined) => void;
	onResize: (widths: readonly number[]) => void;
}): ReactElement {
	const drag = useRef<{ pointerId: number; startX: number; resize: (offset: number) => number[]; } | null>(null);

	function startResize(divider: HTMLDivElement) {
		const panes = Array.from(divider.parentElement?.children ?? []).filter((element) => element.classList.contains('editor-pane'));
		const widths = panes.map((pane) => pane.getBoundingClientRect().width);
		const leftMinimum = Number.parseFloat(getComputedStyle(panes[index]).minWidth);
		const rightMinimum = Number.parseFloat(getComputedStyle(panes[index + 1]).minWidth);
		return (offset: number) => {
			const delta = Math.min(widths[index + 1] - rightMinimum, Math.max(leftMinimum - widths[index], offset));
			const result = widths.slice();
			result[index] += delta;
			result[index + 1] -= delta;
			return result;
		};
	}

	return (
		<div
			className='editor-pane-divider'
			role='separator'
			aria-orientation='vertical'
			aria-label={ label }
			tabIndex={ 0 }
			onPointerDown={ (event) => {
				if (event.button !== 0 || drag.current != null)
					return;
				drag.current = {
					pointerId: event.pointerId,
					startX: event.clientX,
					resize: startResize(event.currentTarget),
				};
				event.currentTarget.setPointerCapture(event.pointerId);
			} }
			onPointerMove={ (event) => {
				const activeDrag = drag.current;
				if (activeDrag?.pointerId === event.pointerId)
					onPreview(activeDrag.resize(event.clientX - activeDrag.startX));
			} }
			onPointerUp={ (event) => {
				const activeDrag = drag.current;
				if (activeDrag?.pointerId !== event.pointerId)
					return;
				drag.current = null;
				onResize(activeDrag.resize(event.clientX - activeDrag.startX));
			} }
			onLostPointerCapture={ (event) => {
				if (drag.current?.pointerId !== event.pointerId)
					return;
				drag.current = null;
				onPreview(undefined);
			} }
			onKeyDown={ (event) => {
				if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
					return;
				event.preventDefault();
				onResize(startResize(event.currentTarget)(event.key === 'ArrowLeft' ? -24 : 24));
			} }
		/>
	);
}

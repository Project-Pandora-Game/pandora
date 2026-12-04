import classNames from 'classnames';
import { SplitContainerPath } from 'pandora-common';
import { ItemModuleLockSlot } from 'pandora-common/assets/modules/lockSlot';
import { ItemModuleTyped } from 'pandora-common/assets/modules/typed';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import deleteIcon from '../../../assets/icons/delete.svg';
import pinOutlineIcon from '../../../assets/icons/pin-outline.svg';
import pinSolidIcon from '../../../assets/icons/pin-solid.svg';
import shirtIcon from '../../../assets/icons/shirt.svg';
import type { ChildrenProps } from '../../../common/reactTypes.ts';
import { Button, IconButton } from '../../../components/common/button/button.tsx';
import { Column, Row } from '../../../components/common/container/container.tsx';
import { FieldsetToggle } from '../../../components/common/fieldsetToggle/index.tsx';
import { DraggableDialog } from '../../../components/dialog/dialog.tsx';
import { usePlayer } from '../../../components/gameContext/playerContextProvider.tsx';
import { WardrobeModuleConfig } from '../../../components/wardrobe/modules/_wardrobeModules.tsx';
import { WardrobeActionContextProvider } from '../../../components/wardrobe/wardrobeActionContext.tsx';
import { GameLogicActionButton } from '../../../components/wardrobe/wardrobeComponents.tsx';
import { WardrobeExternalContextProvider } from '../../../components/wardrobe/wardrobeContext.tsx';
import { ActionTargetToWardrobeUrl, type WardrobeLocationState } from '../../../components/wardrobe/wardrobeNavigation.tsx';
import { useWardrobeTargetItem } from '../../../components/wardrobe/wardrobeUtils.ts';
import { useObservable } from '../../../observable.ts';
import { useNavigatePandora } from '../../../routing/navigate.ts';
import { useGameStateOptional, useGlobalState, useStateFindItemById, type FindItemResultEntry } from '../../../services/gameLogic/gameStateHooks.ts';
import { Freeze } from '../../components/common/freeze.tsx';
import './roomItemDialog.scss';
import { RoomItemDialogs, RoomItemDialogsShouldShow, type RoomItemDialogDefinition } from './roomItemDialogList.ts';

export function RoomItemDialogsProvider(): ReactElement | null {
	const roomItemDialogs = useObservable(RoomItemDialogs);
	const shouldShow = useObservable(RoomItemDialogsShouldShow) > 0;

	useEffect(() => {
		// Close all non-pinned dialogs when they should get hidden
		if (!shouldShow) {
			RoomItemDialogs.produce((d) => {
				const newDialogs = d.filter((i) => i.pinned);
				return d.length === newDialogs.length ? d : newDialogs;
			});
		}
	}, [shouldShow]);

	return (
		<>
			{ roomItemDialogs.map((d) => <RoomItemDialog { ...d } show={ shouldShow } key={ d.itemId } />) }
		</>
	);
}

export function RoomItemDialogsProviderEnabler(): null {
	useEffect(() => {
		RoomItemDialogsShouldShow.produce((c) => c + 1);
		return () => {
			RoomItemDialogsShouldShow.produce((c) => c - 1);
		};
	}, []);

	return null;
}

function RoomItemDialog({ itemId, pinned, show }: RoomItemDialogDefinition & { show: boolean; }): ReactElement {
	const player = usePlayer();
	const globalState = useGlobalState(useGameStateOptional());

	const matchingItems = useStateFindItemById(globalState, itemId);
	const findResult = matchingItems.length === 1 ? matchingItems[0] : null;

	const close = useCallback(() => {
		const index = RoomItemDialogs.value.findIndex((d) => d.itemId === itemId);
		if (index >= 0) {
			RoomItemDialogs.produceImmer((d) => {
				d.splice(index, 1);
			});
		}
	}, [itemId]);

	const togglePin = useCallback(() => {
		const index = RoomItemDialogs.value.findIndex((d) => d.itemId === itemId);
		if (index >= 0) {
			RoomItemDialogs.produceImmer((d) => {
				d[index].pinned = !d[index].pinned;
			});
		}
	}, [itemId]);

	return (
		<DraggableDialog
			key={ itemId }
			close={ close }
			title={ player == null ? 'Loading...' : ((findResult?.item.name || findResult?.item.asset.definition.name) ?? '[ERROR: Unknown item]') }
			className={ classNames('roomItemDialog', show ? null : 'hidden') }
			initialHeight={ Math.min(400, Math.floor(0.8 * window.innerHeight)) }
			initialWidth={ Math.min(300, Math.floor(0.8 * window.innerWidth)) }
			rawContent
			allowShade
			headerExtraBeforeTitle={ (
				<div className={ classNames('dialog-button', pinned ? 'active' : null) } title='Keep this item dialog open' onClick={ togglePin }>
					<img src={ pinned ? pinSolidIcon : pinOutlineIcon } alt='Keep this item dialog open' crossOrigin='anonymous' />
				</div>
			) }
		>
			<Freeze freeze={ player == null }>
				{ player != null ? (
					<WardrobeActionContextProvider player={ player }>
						{ findResult != null ? (
							<WardrobeExternalContextProvider target={ findResult.target }>
								<RoomItemDialogContent { ...findResult } close={ close } />
							</WardrobeExternalContextProvider>
						) : (
							<div className='dialog-content'>
								<strong>Item not found</strong>
								<span>The item was most likely deleted while this menu was open or the character wearing it left the space.</span>
							</div>
						) }
					</WardrobeActionContextProvider>
				) : null }
			</Freeze>
		</DraggableDialog>
	);
}

type RoomItemDialogContentProps = FindItemResultEntry & {
	close: () => void;
};

type RoomItemDialogContentSectionType = 'info' | 'quickActions' | 'modules';
function RoomItemDialogContent(props: RoomItemDialogContentProps): ReactElement {
	const [openSection, setOpenSection] = useState<RoomItemDialogContentSectionType | null>('info');

	return (
		<Column className='contentContainer' gap='none'>
			<Column gap='none' className='contentContainerInner'>
				<RoomItemDialogContentSection
					open={ openSection === 'info' }
					onHeaderClick={ () => setOpenSection((s) => s !== 'info' ? 'info' : null) }
					name='Info'
				>
					<RoomItemDialogContentInfo { ...props } />
				</RoomItemDialogContentSection>
				<RoomItemDialogContentSection
					open={ openSection === 'quickActions' }
					onHeaderClick={ () => setOpenSection((s) => s !== 'quickActions' ? 'quickActions' : null) }
					name='Actions'
				>
					<RoomItemDialogContentQuickActions { ...props } />
				</RoomItemDialogContentSection>
				<RoomItemDialogContentSection
					open={ openSection === 'modules' }
					onHeaderClick={ () => setOpenSection((s) => s !== 'modules' ? 'modules' : null) }
					name='Modules'
				>
					<RoomItemDialogContentModules { ...props } />
				</RoomItemDialogContentSection>
			</Column>
		</Column>
	);
}

function RoomItemDialogContentSection({ name, open, onHeaderClick, children }: ChildrenProps & {
	open: boolean;
	onHeaderClick: () => void;
	name: string;
}): ReactElement {
	return (
		<>
			<Button
				className='sectionButton'
				onClick={ onHeaderClick }
				slim
			>
				{ open ? '\u25BC' : '\u25B6' } { name }
			</Button>
			<Column
				className={ open ? 'sectionContent open' : 'sectionContent closed' }
			>
				<Column padding='medium'>
					{ children }
				</Column>
			</Column>
		</>
	);
}

function RoomItemDialogContentInfo({ item, path, target }: RoomItemDialogContentProps): ReactElement {
	const navigate = useNavigatePandora();

	return (
		<>
			<Row alignX='space-between'>
				<span>Asset:<br />{ item.asset.definition.name }</span>
				<IconButton
					alt='Open this item in the wardrobe'
					src={ shirtIcon }
					className='wardrobeLinkButton'
					onClick={ () => {
						navigate(
							ActionTargetToWardrobeUrl(target),
							{ state: { initialFocus: path } satisfies WardrobeLocationState },
						);
					} }
				/>
			</Row>
			<span className='display-linebreak'>Description:<br />{ item.description || (<em>None</em>) }</span>
		</>
	);
}

function RoomItemDialogContentQuickActions({ path, target, room, item, close }: RoomItemDialogContentProps): ReactElement {
	const player = usePlayer();
	const isRoomInventory = target.type === 'room' && path.container.length === 0;

	const containerPath = SplitContainerPath(path.container);
	const containerItem = useWardrobeTargetItem(target, containerPath?.itemPath);
	const containerModule = containerPath != null ? containerItem?.getModules().get(containerPath.module) : undefined;
	const singleItemContainer = containerModule != null && containerModule instanceof ItemModuleLockSlot;
	const allowReorder = target.type === 'character' &&
		!singleItemContainer &&
		(containerModule == null || containerModule.contentsPhysicallyEquipped);

	return (
		<>
			{
				allowReorder ? (
					<>
						<GameLogicActionButton action={ {
							type: 'moveItem',
							target,
							item: path,
							shift: 1,
						} }>
							▲ Wear on top
						</GameLogicActionButton>
						<GameLogicActionButton action={ {
							type: 'moveItem',
							target,
							item: path,
							shift: -1,
						} }>
							▼ Wear under
						</GameLogicActionButton>
					</>
				) : null
			}
			{
				!isRoomInventory ? (
					<GameLogicActionButton
						action={ {
							type: 'transfer',
							source: target,
							item: path,
							target: room,
							container: [],
						} }
					>
						<span>
							<u>▽</u> Remove and store in room
						</span>
					</GameLogicActionButton>
				) : (item.isWearable() && player != null) ? (
					<GameLogicActionButton
						action={ {
							type: 'transfer',
							source: target,
							item: path,
							target: { type: 'character', characterId: player.id },
							container: [],
						} }
					>
						<span>
							⇪ Wear item
						</span>
					</GameLogicActionButton>
				) : null
			}
			<GameLogicActionButton
				action={ {
					type: 'delete',
					target,
					item: path,
				} }
				onExecute={ close }
			>
				<img src={ deleteIcon } alt='Delete action' /> Delete item
			</GameLogicActionButton>
		</>
	);
}

function RoomItemDialogContentModules({ target, item, path }: RoomItemDialogContentProps): ReactElement {
	return (
		<>
			{
				Array.from(item.getModules().entries())
					.filter(([, m]) => m instanceof ItemModuleTyped) // Only show typed modules for now
					.map(([moduleName, m]) => (
						<FieldsetToggle legend={ `Module: ${m.config.name}` } key={ moduleName }>
							<WardrobeModuleConfig target={ target } item={ path } moduleName={ moduleName } m={ m } />
						</FieldsetToggle>
					))
			}
		</>
	);
}

import classNames from 'classnames';
import type { Immutable } from 'immer';
import { isEqual } from 'lodash-es';
import {
	AssertNever,
	EvalItemPath,
	IsNotNullable,
	NaturalListJoin,
	SplitContainerPath,
	type ActionTargetSelector,
	type AppearanceAction,
	type AppearanceActionType,
	type AssetFrameworkGlobalState,
	type CharacterId,
	type Item,
	type ItemContainerPath,
	type ItemId,
	type RoomId,
} from 'pandora-common';
import { ReactElement } from 'react';
import { useAssetManager } from '../../../assets/assetManager.tsx';
import { useCharacterDataOptional } from '../../../character/character.ts';
import { InteractiveLink } from '../../../components/common/link/interactiveLink.tsx';
import { ResolveItemDisplayNameType } from '../../../components/wardrobe/itemDetail/wardrobeItemName.tsx';
import { useAccountSettings } from '../../../services/accountLogic/accountManagerHooks.ts';
import { FindItemById, useSpaceCharacters } from '../../../services/gameLogic/gameStateHooks.ts';
import { OpenRoomItemDialog } from '../../screens/room/roomItemDialogList.ts';
import { ActionTextItemLink, DescribeAsset } from './chatMessageAction.tsx';

interface DescribeGameLogicActionProps<TAction extends AppearanceActionType = AppearanceActionType> {
	action: Immutable<AppearanceAction<TAction>>;
	actionOriginator: {
		readonly id: CharacterId;
		readonly name: string;
	};
	globalState: AssetFrameworkGlobalState;
}

export function DescribeGameLogicAction({ action, ...props }: DescribeGameLogicActionProps): ReactElement {
	switch (action.type) {
		case 'create':
			return <DescribeGameLogicActionCreate action={ action } { ...props } />;
		case 'delete':
			return <DescribeGameLogicActionDelete action={ action } { ...props } />;
		case 'transfer':
			return <DescribeGameLogicActionTransfer action={ action } { ...props } />;
		case 'moveCharacter2':
			return <DescribeGameLogicActionMoveCharacter action={ action } { ...props } />;
		case 'body':
			return <DescribeGameLogicActionBody action={ action } { ...props } />;
		case 'moveItem':
			return <DescribeGameLogicActionMove action={ action } { ...props } />;
		case 'color':
			return <DescribeGameLogicActionColor action={ action } { ...props } />;
		case 'customize':
			return <DescribeGameLogicActionCustomize action={ action } { ...props } />;
		case 'moduleAction':
			return <DescribeGameLogicActionModuleAction action={ action } { ...props } />;
		case 'lockAction':
			return <DescribeGameLogicActionLockAction action={ action } { ...props } />;
		case 'point':
			return <DescribeGameLogicActionPoint action={ action } { ...props } />;
		case 'restrictionOverrideChange':
			return <DescribeGameLogicActionRestrictionOverrideChange action={ action } { ...props } />;
		case 'randomize':
			return <DescribeGameLogicActionRandomize action={ action } { ...props } />;
		case 'roomDeviceDeploy':
			return <DescribeGameLogicActionRoomDeviceDeploy action={ action } { ...props } />;
		case 'roomDeviceEnter':
			return <DescribeGameLogicActionRoomDeviceEnter action={ action } { ...props } />;
		case 'roomDeviceLeave':
			return <DescribeGameLogicActionRoomDeviceLeave action={ action } { ...props } />;
		case 'roomConfigure':
			return <DescribeGameLogicActionRoomConfigure action={ action } { ...props } />;
		case 'spaceConfigure':
			return <DescribeGameLogicActionSpaceConfigure action={ action } { ...props } />;
		case 'spaceRoomLayout':
			return <DescribeGameLogicActionSpaceRoomLayout action={ action } { ...props } />;
		case 'actionAttemptInterrupt':
			return <DescribeGameLogicActionInterrupt action={ action } { ...props } />;
	}

	AssertNever(action);
}

function DescribeGameLogicActionCreate({ action, globalState, actionOriginator }: DescribeGameLogicActionProps<'create'>): ReactElement {
	const item = globalState?.assetManager.createItemFromTemplate(action.itemTemplate, actionOriginator) ?? null;

	const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.container);

	return (
		<>
			{ isPhysicallyEquipped ? 'Create and equip' : 'Create and store' } <DescribeItem item={ item } globalState={ globalState } />
			{ isPhysicallyEquipped ? ' onto' : ' into' } <DescribeContainer target={ action.target } container={ action.container } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionDelete({ action, globalState }: DescribeGameLogicActionProps<'delete'>): ReactElement {
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

	const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.item.container);

	return (
		<>
			{ isPhysicallyEquipped ? 'Unequip and delete' : 'Delete' } <DescribeItem item={ item } globalState={ globalState } />
			{ ' from' } <DescribeContainer target={ action.target } container={ action.item.container } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionTransfer({ action, globalState }: DescribeGameLogicActionProps<'transfer'>): ReactElement {
	// If the source and target container are the same, the action is only a reorder
	const isReorder = isEqual(action.source, action.target) && isEqual(action.item.container, action.container);
	const item = EvalItemPath(globalState.getItems(action.source) ?? [], action.item) ?? action.item.itemId;

	const isSourcePhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.source, action.item.container);
	const isTargetPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.container);

	if (isReorder) {
		return <>Reorder items { isSourcePhysicallyEquipped ? 'on' : 'in' } <DescribeContainer target={ action.source } container={ action.item.container } globalState={ globalState } />.</>;
	}

	return (
		<>
			{ isTargetPhysicallyEquipped ? 'Equip' : isSourcePhysicallyEquipped ? 'Unequip' : 'Move' } <DescribeItem item={ item } globalState={ globalState } />
			{ ' from' } <DescribeContainer target={ action.source } container={ action.item.container } globalState={ globalState } />
			{ isTargetPhysicallyEquipped ? ' onto' : ' into' } <DescribeContainer target={ action.target } container={ action.container } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionMoveCharacter({ action, globalState }: DescribeGameLogicActionProps<'moveCharacter2'>): ReactElement {
	if (action.following !== undefined) {
		// Follow changes have highest priority, as they can imply change in anything else
		if (action.following != null) {
			return <>Make <DescribeSpaceCharacter id={ action.target.characterId } form='normal' /> to follow <DescribeSpaceCharacter id={ action.following.target } form='normal' />.</>;
		} else {
			return <>Stop <DescribeSpaceCharacter id={ action.target.characterId } form='possessive' /> following.</>;
		}
	} else if (action.room != null) {
		// Room change has the next priority, as changing room changes what position means in the first place
		return <>Move <DescribeSpaceCharacter id={ action.target.characterId } form='normal' /> to room "<DescribeRoom id={ action.room } globalState={ globalState } />".</>;
	} else if (action.x != null || action.y != null || action.yOffset != null || action.rotation != null) {
		// Rotation is considered movement
		if (action.pose != null) {
			return <>Move and pose <DescribeSpaceCharacter id={ action.target.characterId } form='normal' />.</>;
		} else {
			return <>Move <DescribeSpaceCharacter id={ action.target.characterId } form='normal' />.</>;
		}
	} else if (action.pose != null) {
		return <>Change <DescribeSpaceCharacter id={ action.target.characterId } form='possessive' /> pose.</>;
	}
	// Technically valid, but should not happen
	return <>Move or pose <DescribeSpaceCharacter id={ action.target.characterId } form='normal' />.</>;
}

function DescribeGameLogicActionBody({ action }: DescribeGameLogicActionProps<'body'>): ReactElement {
	return <>Modify <DescribeSpaceCharacter id={ action.target } form='possessive' /> body sizes.</>;
}

function DescribeGameLogicActionMove({ action, globalState }: DescribeGameLogicActionProps<'moveItem'>): ReactElement {
	const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.item.container);
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

	if ((action.shift ?? 0) === 0 && action.personalItemDeployment != null) {
		if (action.personalItemDeployment.deployed != null) {
			if (action.personalItemDeployment.deployed) {
				return <>Deploy the <DescribeItem item={ item } globalState={ globalState } /> from the room inventory.</>;
			} else {
				return <>Store the <DescribeItem item={ item } globalState={ globalState } /> into the room inventory.</>;
			}
		}

		return <>Reposition the <DescribeItem item={ item } globalState={ globalState } />.</>;
	}

	return <>Reorder items { isPhysicallyEquipped ? 'on' : 'in' } <DescribeContainer target={ action.target } container={ action.item.container } globalState={ globalState } />.</>;
}

function DescribeGameLogicActionColor({ action, globalState }: DescribeGameLogicActionProps<'color'>): ReactElement {
	const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.item.container);
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

	return (
		<>
			Change the color of <DescribeItem item={ item } globalState={ globalState } />
			{ isPhysicallyEquipped ? ' on' : ' in' } <DescribeContainer target={ action.target } container={ action.item.container } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionCustomize({ action, globalState }: DescribeGameLogicActionProps<'customize'>): ReactElement {
	const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.item.container);
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

	const changes = NaturalListJoin([
		(action.name != null) ? 'name' : null,
		(action.description != null) ? 'description' : null,
		(action.requireFreeHandsToUse != null) ? 'bound usage' : null,
		(action.personalItemAutoDeploy != null) ? 'room visibility settings' : null,
	].filter(IsNotNullable));

	return (
		<>
			Change the { changes } of <DescribeItem item={ item } globalState={ globalState } />
			{ isPhysicallyEquipped ? ' on' : ' in' } <DescribeContainer target={ action.target } container={ action.item.container } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionModuleAction({ action, globalState }: DescribeGameLogicActionProps<'moduleAction'>): ReactElement {
	const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.item.container);
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

	const moduleName = (item && typeof item !== 'string' ? item : null)?.getModules().get(action.module)?.config.name ?? null;

	let actionDescription: ReactElement;
	switch (action.action.moduleType) {
		case 'typed':
			actionDescription = <>Change the selected variant of the "{ moduleName ?? <code>{ action.module }</code> }" module</>;
			break;
		case 'storage':
			// Nothing possible here
			actionDescription = <>[ERROR]</>;
			break;
		case 'lockSlot':
			// Nothing possible here
			actionDescription = <>[ERROR]</>;
			break;
		case 'text':
			actionDescription = <>Change text of the "{ moduleName ?? <code>{ action.module }</code> }" module</>;
			break;
		default:
			AssertNever(action.action);
	}

	return (
		<>
			{ actionDescription } of <DescribeItem item={ item } globalState={ globalState } />
			{ isPhysicallyEquipped ? ' on' : ' in' } <DescribeContainer target={ action.target } container={ action.item.container } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionLockAction({ action, globalState }: DescribeGameLogicActionProps<'lockAction'>): ReactElement {
	let actionDescription: ReactElement;
	let locationDescription: ReactElement;
	switch (action.lockAction.action) {
		case 'lock':
			actionDescription = <>Lock</>;
			break;
		case 'unlock':
			actionDescription = <>Unlock</>;
			break;
		case 'showPassword':
			actionDescription = <>Remember the password of</>;
			break;
		case 'updateFingerprint':
			actionDescription = <>Update the registered fingerprints of</>;
			break;
		default:
			AssertNever(action.lockAction);
	}

	const container = SplitContainerPath(action.item.container);
	if (container != null) {
		const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, container.itemPath.container);
		const slotItem = EvalItemPath(globalState.getItems(action.target) ?? [], container.itemPath) ?? container.itemPath.itemId;
		const lock = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

		const moduleName = (slotItem && typeof slotItem !== 'string' ? slotItem : null)?.getModules().get(container.module)?.config.name ?? null;

		locationDescription = (
			<>
				<DescribeItem item={ lock } globalState={ globalState } /> in the "{ moduleName?.replace(/lock slot\s*(:\s*)?/i, '') ?? <code>{ container.module }</code> }" lock slot of <DescribeItem item={ slotItem } globalState={ globalState } />
				{ isPhysicallyEquipped ? ' on' : ' in' } <DescribeContainer target={ action.target } container={ container.itemPath.container } globalState={ globalState } />
			</>
		);
	} else {
		const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.item.container);
		const lock = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

		locationDescription = (
			<>
				<DescribeItem item={ lock } globalState={ globalState } />
				{ isPhysicallyEquipped ? ' on' : ' in' } <DescribeContainer target={ action.target } container={ action.item.container } globalState={ globalState } />
			</>
		);
	}

	return (<>{ actionDescription } { locationDescription }.</>);
}

function DescribeGameLogicActionPoint({ action, globalState }: DescribeGameLogicActionProps<'point'>): ReactElement {
	const isPhysicallyEquipped = ContainerPhysicallyEquips(globalState, action.target, action.item.container);
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

	return (
		<>
			Point at <DescribeItem item={ item } globalState={ globalState } />
			{ isPhysicallyEquipped ? ' on' : ' in' } <DescribeContainer target={ action.target } container={ action.item.container } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionRestrictionOverrideChange({ action }: DescribeGameLogicActionProps<'restrictionOverrideChange'>): ReactElement {
	switch (action.mode) {
		case 'normal':
			return <>Leave the safemode.</>;
		case 'safemode':
			return <>Enter safemode.</>;
		case 'timeout':
			return <>Enter timeout.</>;
	}

	AssertNever(action.mode);
}

function DescribeGameLogicActionRandomize({ action }: DescribeGameLogicActionProps<'randomize'>): ReactElement {
	switch (action.kind) {
		case 'items':
			return <>Randomize their clothing.</>;
		case 'full':
			return <>Randomize their appearance.</>;
	}

	AssertNever(action.kind);
}

function DescribeGameLogicActionRoomDeviceDeploy({ action, globalState }: DescribeGameLogicActionProps<'roomDeviceDeploy'>): ReactElement {
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;

	if (typeof item === 'string') {
		return <>Change the deployment or position of the room device <DescribeItem item={ item } globalState={ globalState } />.</>;
	}

	if (!action.deployment.deployed) {
		return <>Store the <DescribeItem item={ item } globalState={ globalState } /> into the room inventory.</>;
	}

	// FIXME: This will make past messages change if the deployment state changes
	// Fixing this will likely need making "deployed" in the action optional and treat any action with that flag as change
	if (item?.isType('roomDevice') && item.isDeployed()) {
		return <>Reposition the <DescribeItem item={ item } globalState={ globalState } />.</>;
	}

	return <>Deploy the <DescribeItem item={ item } globalState={ globalState } /> from the room inventory.</>;
}

function DescribeGameLogicActionRoomDeviceEnter({ action, actionOriginator, globalState }: DescribeGameLogicActionProps<'roomDeviceEnter'>): ReactElement {
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;
	const slot = (item != null && typeof item !== 'string' && item.isType('roomDevice')) ? (item.asset.definition.slots[action.slot]) : undefined;

	const slotName = slot?.name ?? null;

	return (
		<>
			{ action.character.characterId === actionOriginator.id ? 'Enter' : (<>Put <DescribeSpaceCharacter id={ action.character.characterId } /></>) }
			{ ' into' } the "{ slotName ?? <code>{ action.slot }</code> }" slot of the <DescribeItem item={ item } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionRoomDeviceLeave({ action, actionOriginator, globalState }: DescribeGameLogicActionProps<'roomDeviceLeave'>): ReactElement {
	const item = EvalItemPath(globalState.getItems(action.target) ?? [], action.item) ?? action.item.itemId;
	const slot = (item != null && typeof item !== 'string' && item.isType('roomDevice')) ? (item.asset.definition.slots[action.slot]) : undefined;
	const slotName = slot?.name ?? null;

	const currentCharacter = (item != null && typeof item !== 'string' && item.isType('roomDevice')) ? (item.slotOccupancy.get(action.slot)) : undefined;
	const characterPresent = currentCharacter != null && globalState.getCharacterState(currentCharacter) != null;

	if (!characterPresent) {
		return (
			<>
				Clear the "{ slotName ?? <code>{ action.slot }</code> }" slot of the <DescribeItem item={ item } globalState={ globalState } />.
			</>
		);
	}

	return (
		<>
			{ currentCharacter === actionOriginator.id ? 'Leave' : (<>Remove <DescribeSpaceCharacter id={ currentCharacter ?? null } /></>) }
			{ ' from' } the "{ slotName ?? <code>{ action.slot }</code> }" slot of the <DescribeItem item={ item } globalState={ globalState } />.
		</>
	);
}

function DescribeGameLogicActionRoomConfigure(_props: DescribeGameLogicActionProps<'roomConfigure'>): ReactElement {
	return <>Update the room's configuration.</>;
}

function DescribeGameLogicActionSpaceConfigure(_props: DescribeGameLogicActionProps<'spaceConfigure'>): ReactElement {
	return <>Update the space's configuration.</>;
}

function DescribeGameLogicActionSpaceRoomLayout(_props: DescribeGameLogicActionProps<'spaceRoomLayout'>): ReactElement {
	return <>Update the space's layout.</>;
}

function DescribeGameLogicActionInterrupt({ action }: DescribeGameLogicActionProps<'actionAttemptInterrupt'>): ReactElement {
	return <>Interrupt <DescribeSpaceCharacter id={ action.target.characterId } form='possessive' /> attempted action.</>;
}

//#region Utilities

export function DescribeItem({ item, globalState }: {
	item: Item | ItemId | null;
	globalState: AssetFrameworkGlobalState;
}): ReactElement {
	const assetManager = useAssetManager();
	const { interfaceChatroomItemDisplayNameType } = useAccountSettings();

	if (item == null)
		return <>[UNKNOWN]</>;

	const relocatedItem = FindItemById(globalState, typeof item === 'string' ? item : item.id);
	if (typeof item === 'string') {
		if (relocatedItem.length === 1) {
			return (
				<ActionTextItemLink
					item={ relocatedItem[0].item.getChatDescriptor() }
					itemDisplayNameType={ interfaceChatroomItemDisplayNameType }
				/>
			);
		} else {
			return <>[Item <code>{ item }</code>]</>;
		}
	}

	const text = <>{ ResolveItemDisplayNameType(DescribeAsset(assetManager, item.asset.id), item.name, interfaceChatroomItemDisplayNameType) }</>;

	if (relocatedItem.length === 1) {
		const hasCustomName = (!!item.name && item.name !== item.asset.definition.name) && interfaceChatroomItemDisplayNameType !== 'original';
		const hasDescription = !!item.description;

		return (
			<InteractiveLink
				className={ classNames(
					'itemLink',
					hasCustomName ? 'hasCustomName' : null,
					hasDescription ? 'hasDescription' : null,
				) }
				onClick={ () => {
					OpenRoomItemDialog(item.id);
				} }
			>
				{ text }
			</InteractiveLink>
		);
	}

	return text;
}

export function DescribeContainer({ target, container, globalState }: {
	target: ActionTargetSelector;
	container: ItemContainerPath;
	globalState: AssetFrameworkGlobalState;
}): ReactElement {
	if (container.length === 0) {
		if (target.type === 'room') {
			// TODO: Should this now include name of the room?
			return <>the room inventory</>;
		} else {
			return <DescribeSpaceCharacter id={ target.characterId } />;
		}
	} else if (container.length === 1) {
		const item = <DescribeItem item={ EvalItemPath(globalState.getItems(target) ?? [], { container: [], itemId: container[0].item }) ?? container[0].item } globalState={ globalState } />;

		if (target.type === 'room') {
			// TODO: Should this now include name of the room?
			return <>{ item } in the room inventory</>;
		} else {
			return <><DescribeSpaceCharacter id={ target.characterId } form='possessive' /> { item }</>;
		}
	} else {
		const itemFirst = <DescribeItem item={ EvalItemPath(globalState.getItems(target) ?? [], { container: [], itemId: container[0].item }) ?? container[0].item } globalState={ globalState } />;
		const itemLast = (
			<DescribeItem item={ EvalItemPath(globalState.getItems(target) ?? [], {
				container: container.slice(0, -1),
				itemId: container[container.length - 1].item,
			}) ?? container[container.length - 1].item } globalState={ globalState } />
		);

		if (target.type === 'room') {
			// TODO: Should this now include name of the room?
			return <>the { itemLast } in { itemFirst } in the room inventory</>;
		} else {
			return <>the { itemLast } in <DescribeSpaceCharacter id={ target.characterId } form='possessive' /> { itemFirst }</>;
		}
	}

	return <>[TODO]</>;
}

export function DescribeRoom({ id, globalState, form = 'normal' }: {
	id: RoomId;
	globalState: AssetFrameworkGlobalState;
	form?: 'normal' | 'possessive';
}): ReactElement {
	const room = globalState.space.getRoom(id);

	const name = room?.displayName ?? id;

	switch (form) {
		case 'normal':
			return <span title={ id }>{ name }</span>;
		case 'possessive':
			return <span title={ id }>{ name }'s</span>;
	}

	AssertNever(form);
}

export function DescribeSpaceCharacter({ id, form = 'normal' }: {
	id: CharacterId;
	form?: 'normal' | 'possessive';
}): ReactElement {
	const characters = useSpaceCharacters();
	const character = characters.find((c) => c.id === id) ?? null;
	const name = useCharacterDataOptional(character)?.name ?? '???';

	switch (form) {
		case 'normal':
			return <>{ name } ({ id })</>;
		case 'possessive':
			return <>{ name }'s ({ id })</>;
	}

	AssertNever(form);
}

function ContainerPhysicallyEquips(globalState: AssetFrameworkGlobalState, target: ActionTargetSelector, container: ItemContainerPath): boolean {
	let isPhysicallyEquipped = target.type === 'character';
	const upperPath = SplitContainerPath(container);
	if (upperPath) {
		const containingModule = EvalItemPath(globalState.getItems(target) ?? [], upperPath.itemPath)?.getModules().get(upperPath.module);
		if (containingModule) {
			isPhysicallyEquipped = containingModule.contentsPhysicallyEquipped;
		}
	}
	return isPhysicallyEquipped;
}

//#endregion

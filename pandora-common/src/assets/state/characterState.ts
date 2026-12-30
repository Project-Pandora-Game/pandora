import { Immutable, freeze, produce } from 'immer';
import { clamp, cloneDeep, isEqual } from 'lodash-es';
import type { CharacterId } from '../../character/index.ts';
import { RedactSensitiveActionData } from '../../gameLogic/actionLogic/actionUtils.ts';
import type { Logger } from '../../logging/logger.ts';
import type { SpaceId } from '../../space/index.ts';
import { Assert, AssertNever, CloneDeepMutable, MemoizeNoArg, MemoizeSingleObjectArg, type Writable } from '../../utility/misc.ts';
import { AppearanceItemProperties, AppearanceValidationResult, CharacterAppearanceLoadAndValidate, ValidateAppearanceItems } from '../appearanceValidation.ts';
import type { AssetManager } from '../assetManager.ts';
import { WearableAssetType } from '../definitions.ts';
import { BoneType } from '../graphics/index.ts';
import type { RoomId, RoomPosition } from '../index.ts';
import { ApplyAppearanceItemsDeltaBundle, CalculateAppearanceItemsDeltaBundle, Item, type AppearanceItems, type ItemRoomDeviceWearablePart } from '../item/index.ts';
import type { IExportOptions } from '../modules/common.ts';
import { AppearancePose, BONE_MAX, BONE_MIN, CalculateAppearancePosesDelta, PartialAppearancePose, ProduceAppearancePose } from './characterStatePose.ts';
import { AppearanceBundleSchema, GetDefaultAppearanceBundle, GetRestrictionOverrideConfig, type AppearanceBundle, type AppearanceClientBundle, type AppearanceClientDeltaBundle, type CharacterActionAttempt, type RestrictionOverride } from './characterStateTypes.ts';
import { CenteredDegreesSchema, GenerateInitialRoomPosition, IsValidRoomPosition, NormalizeCenteredDegrees, type CharacterSpacePosition } from './roomGeometry.ts';
import type { AssetFrameworkRoomState } from './roomState.ts';
import type { AssetFrameworkSpaceState } from './spaceState.ts';

type AssetFrameworkCharacterStateProps = {
	readonly assetManager: AssetManager;
	readonly id: CharacterId;
	readonly items: AppearanceItems<WearableAssetType>;
	readonly requestedPose: AppearancePose;
	readonly restrictionOverride?: RestrictionOverride;
	readonly attemptingAction: Immutable<CharacterActionAttempt> | null;
	/** Character's position within a space */
	readonly position: Immutable<CharacterSpacePosition>;
	/** Character's current space - mainly used for detecting space change (as shard has no control over that) and resetting relevant data when needed. */
	readonly space: SpaceId | null;
};

/**
 * State of an character. Immutable.
 */
export class AssetFrameworkCharacterState implements AssetFrameworkCharacterStateProps {
	public readonly assetManager: AssetManager;

	public readonly id: CharacterId;
	public readonly items: AppearanceItems<WearableAssetType>;
	public readonly requestedPose: Immutable<AppearancePose>;
	public readonly restrictionOverride?: RestrictionOverride;

	public readonly attemptingAction: Immutable<CharacterActionAttempt> | null;

	public readonly position: Immutable<CharacterSpacePosition>;
	public readonly space: SpaceId | null;

	public get actualPose(): Immutable<AppearancePose> {
		return this._generateActualPose();
	}

	public get currentRoom(): RoomId {
		return this.position.room;
	}

	private constructor(props: AssetFrameworkCharacterStateProps);
	private constructor(old: AssetFrameworkCharacterState, override: Partial<AssetFrameworkCharacterStateProps>);
	private constructor(props: AssetFrameworkCharacterStateProps, override: Partial<AssetFrameworkCharacterStateProps> = {}) {
		this.assetManager = override.assetManager ?? props.assetManager;
		this.id = override.id ?? props.id;
		this.items = override.items ?? props.items;
		this.requestedPose = override.requestedPose ?? props.requestedPose;
		// allow override restrictionOverride with undefined (override: { restrictionOverride: undefined })
		this.restrictionOverride = 'restrictionOverride' in override ? override.restrictionOverride : props.restrictionOverride;
		this.attemptingAction = override.attemptingAction !== undefined ? override.attemptingAction : props.attemptingAction;
		this.position = override.position ?? props.position;
		this.space = override.space !== undefined ? override.space : props.space;
	}

	public isValid(spaceState: AssetFrameworkSpaceState): boolean {
		return this.validate(spaceState).success;
	}

	@MemoizeSingleObjectArg
	public validate(spaceState: AssetFrameworkSpaceState): AppearanceValidationResult {
		// We expect that character is always in a specific state and updated to match it
		if (spaceState.spaceId !== this.space) {
			return {
				success: false,
				error: {
					problem: 'invalid',
				},
			};
		}

		// Character must be in an existing room
		const roomState = spaceState.getRoom(this.currentRoom);
		if (roomState == null) {
			return {
				success: false,
				error: {
					problem: 'invalid',
				},
			};
		}

		{
			const r = ValidateAppearanceItems(this.assetManager, this.items, roomState);
			if (!r.success)
				return r;
		}

		return {
			success: true,
		};
	}

	public exportToBundle(): AppearanceBundle {
		return {
			items: this.items.map((item) => item.exportToBundle({})),
			requestedPose: cloneDeep(this.requestedPose),
			restrictionOverride: this.restrictionOverride,
			attemptingAction: CloneDeepMutable(this.attemptingAction) ?? undefined,
			position: cloneDeep(this.position),
			space: this.space,
		};
	}

	public exportToClientBundle(options: IExportOptions = {}): AppearanceClientBundle {
		options.clientOnly = true;
		return {
			items: this.items.map((item) => item.exportToBundle(options)),
			requestedPose: cloneDeep(this.requestedPose),
			restrictionOverride: this.restrictionOverride,
			attemptingAction: this.attemptingAction != null ? ({
				action: RedactSensitiveActionData(this.attemptingAction.action),
				start: this.attemptingAction.start,
				finishAfter: this.attemptingAction.finishAfter,
			}) : undefined,
			position: cloneDeep(this.position),
			space: this.space,
			clientOnly: true,
		};
	}

	public exportToClientDeltaBundle(originalState: AssetFrameworkCharacterState, options: IExportOptions = {}): AppearanceClientDeltaBundle {
		Assert(this.assetManager === originalState.assetManager);
		Assert(this.id === originalState.id);
		options.clientOnly = true;

		const result: AppearanceClientDeltaBundle = {};

		if (this.items !== originalState.items) {
			result.items = CalculateAppearanceItemsDeltaBundle(originalState.items, this.items, options);
		}
		if (this.requestedPose !== originalState.requestedPose) {
			result.requestedPose = cloneDeep(CalculateAppearancePosesDelta(this.assetManager, originalState.requestedPose, this.requestedPose));
		}
		if (this.restrictionOverride !== originalState.restrictionOverride) {
			result.restrictionOverride = this.restrictionOverride ?? null;
		}
		if (this.attemptingAction !== originalState.attemptingAction) {
			result.attemptingAction = this.attemptingAction != null ? ({
				action: RedactSensitiveActionData(this.attemptingAction.action),
				start: this.attemptingAction.start,
				finishAfter: this.attemptingAction.finishAfter,
			}) : null;
		}
		if (this.position !== originalState.position) {
			result.position = cloneDeep(this.position);
		}
		if (this.space !== originalState.space) {
			result.space = this.space;
		}

		return result;
	}

	public applyClientDeltaBundle(bundle: AppearanceClientDeltaBundle, spaceState: AssetFrameworkSpaceState, logger: Logger | undefined): AssetFrameworkCharacterState {
		const update: Writable<Partial<AssetFrameworkCharacterStateProps>> = {};

		const roomState = spaceState.getRoom((bundle.position ?? this.position).room);
		Assert(roomState != null, 'DESYNC: Character is in unknown room');

		if (bundle.items !== undefined) {
			const newItems = ApplyAppearanceItemsDeltaBundle(this.assetManager, this.items, bundle.items, logger)
				.map((item) => {
					// Properly link room device wearable parts
					if (item.isType('roomDeviceWearablePart')) {
						const link = item.roomDeviceLink;
						const device = roomState?.items.find((roomItem) => roomItem.id === link?.device);
						if (device?.isType('roomDevice')) {
							item = item.updateRoomStateLink(device);
						}
					}

					return item;
				});

			Assert(newItems.every((it) => it.isWearable()), 'DESYNC: Received non-wearable item on character');
			update.items = newItems;
		}

		if (bundle.requestedPose !== undefined) {
			update.requestedPose = ProduceAppearancePose(
				this.requestedPose,
				{ assetManager: this.assetManager },
				bundle.requestedPose,
			);
		}

		if (bundle.restrictionOverride !== undefined) {
			update.restrictionOverride = bundle.restrictionOverride != null ? bundle.restrictionOverride : undefined;
		}

		if (bundle.attemptingAction !== undefined) {
			update.attemptingAction = bundle.attemptingAction;
		}

		if (bundle.position !== undefined) {
			update.position = freeze(bundle.position, true);
		}
		if (bundle.space !== undefined) {
			update.space = bundle.space;
		}

		// Create the final state
		const resultState = freeze(
			new AssetFrameworkCharacterState(this, update).updateRoomStateLink(roomState, false),
			true,
		);

		Assert(resultState.isValid(spaceState), 'State is invalid after delta update');
		return resultState;
	}

	@MemoizeNoArg
	private _generateActualPose(): Immutable<AppearancePose> {
		const limits = AppearanceItemProperties(this.items).poseLimits;
		if (!limits || limits.hasNoLimits())
			return this.requestedPose;

		const { changed, pose } = limits.force(this.requestedPose);
		if (!changed)
			return this.requestedPose;

		return freeze(pose, true);
	}

	public getRequestedPoseBoneValue(bone: string): number {
		// Asserts existence of bone
		void this.assetManager.getBoneByName(bone);

		return this.requestedPose.bones[bone] || 0;
	}

	public getActualPoseBoneValue(bone: string): number {
		// Asserts existence of bone
		void this.assetManager.getBoneByName(bone);

		return this.actualPose.bones[bone] || 0;
	}

	@MemoizeNoArg
	public getActualCharacterRotation(): number {
		const requestedRotation = this.position.rotation;
		const limits = AppearanceItemProperties(this.items).rotationLimits;

		if (limits.length === 0)
			return requestedRotation; // Invalid state - just pass through requested rotation

		let minDiff = Infinity;
		let minDiffValue = requestedRotation;
		for (const [min, max] of limits) {
			if (requestedRotation >= min && requestedRotation <= max)
				return requestedRotation;

			// Use angular distance so the nearest bound can be found across the ±180 seam.
			// This also covers a request of 180 against a bound of -180: distance 0, returned normalized as 180.
			for (const bound of [min, max]) {
				const diff = Math.abs(NormalizeCenteredDegrees(bound - requestedRotation));
				if (diff < minDiff) {
					minDiff = diff;
					minDiffValue = NormalizeCenteredDegrees(bound);
				}
			}
		}

		return minDiffValue;
	}

	/**
	 * Looks for a room device wearable part on the character and returns it if it exists, otherwise returns `null`.
	 */
	public getRoomDeviceWearablePart(): ItemRoomDeviceWearablePart | null {
		const roomDeviceWearable = this.items.find((i) => i.isType('roomDeviceWearablePart'));
		return roomDeviceWearable != null ? roomDeviceWearable : null;
	}

	public produceWithItems(newItems: AppearanceItems<WearableAssetType>): AssetFrameworkCharacterState {
		return new AssetFrameworkCharacterState(this, { items: newItems });
	}

	public produceWithRequestedPose(requestedPose: AppearancePose): AssetFrameworkCharacterState {
		if (requestedPose === this.requestedPose)
			return this;

		return new AssetFrameworkCharacterState(this, { requestedPose });
	}

	public produceWithPose(pose: PartialAppearancePose, type: BoneType | true, missingAsZero: boolean = false): AssetFrameworkCharacterState {
		const resultPose = ProduceAppearancePose(
			this.requestedPose,
			{
				assetManager: this.assetManager,
				boneTypeFilter: type === true ? undefined : type,
				missingBonesAsZero: missingAsZero,
			},
			pose,
		);

		return this.produceWithRequestedPose(resultPose);
	}

	public produceWithRestrictionOverride(type: RestrictionOverride['type'] | 'normal', removeAllowLeaveAt?: boolean): AssetFrameworkCharacterState;
	public produceWithRestrictionOverride(value: RestrictionOverride): AssetFrameworkCharacterState;
	public produceWithRestrictionOverride(value?: RestrictionOverride['type'] | RestrictionOverride | 'normal', removeAllowLeaveAt: boolean = false): AssetFrameworkCharacterState {
		if (value === 'normal') {
			value = undefined;
		} else if (typeof value === 'string') {
			const type = value;

			let { allowLeaveAt } = GetRestrictionOverrideConfig(type);

			if (removeAllowLeaveAt)
				allowLeaveAt = 0;
			else if (allowLeaveAt > 0)
				allowLeaveAt += Date.now();

			value = {
				type,
				allowLeaveAt,
			};
		}

		if (isEqual(this.restrictionOverride, value))
			return this;

		return new AssetFrameworkCharacterState(this, { restrictionOverride: freeze(value, true) });
	}

	public produceWithAttemptedAction(action: Immutable<CharacterActionAttempt> | null): AssetFrameworkCharacterState {
		return new AssetFrameworkCharacterState(this, { attemptingAction: freeze(action, true) });
	}

	public produceWithSpacePosition(position: CharacterSpacePosition): AssetFrameworkCharacterState {
		if (isEqual(position, this.position))
			return this;

		return new AssetFrameworkCharacterState(this, { position: freeze(position, true) });
	}

	public updateRoomStateLink(roomInventory: AssetFrameworkRoomState, revalidate: boolean): AssetFrameworkCharacterState {
		let updatedItems: AppearanceItems<WearableAssetType> = this.items.map((item) => {
			if (item.isType('roomDeviceWearablePart')) {
				const link = item.roomDeviceLink;
				if (!link)
					return item.updateRoomStateLink(null);

				// Target device must exist
				const device = roomInventory.items.find((roomItem) => roomItem.id === link.device);
				if (!device || !device.isType('roomDevice') || device.slotOccupancy.get(item.roomDeviceLink.slot) !== this.id)
					return item.updateRoomStateLink(null);

				return item.updateRoomStateLink(device);
			}
			return item;
		});

		if (
			updatedItems.length === this.items.length &&
			updatedItems.every((item, i) => this.items[i] === item)
		) {
			return this;
		}

		if (revalidate) {
			// Re-validate items as forceful removal might have broken dependencies
			updatedItems = CharacterAppearanceLoadAndValidate(this.assetManager, updatedItems, this, roomInventory);
			Assert(ValidateAppearanceItems(this.assetManager, updatedItems, roomInventory).success);
		}

		return new AssetFrameworkCharacterState(this, {
			items: updatedItems,
		});
	}

	public static createDefault(assetManager: AssetManager, characterId: CharacterId, spaceState: AssetFrameworkSpaceState): AssetFrameworkCharacterState {
		return AssetFrameworkCharacterState.loadFromBundle(assetManager, characterId, undefined, spaceState, null, undefined, undefined);
	}

	/**
	 * Load a character state from saved character bundle, potentially fixing it to work correctly if it is outdated.
	 * @param assetManager - Asset manager for loading assets
	 * @param characterId - Id of the character that is being loaded
	 * @param bundle - Bundle to load
	 * @param globalState - Reference global state for load steps that need access to the space's state. This state is not modified during the load.
	 * @param logger - Logger to log potential errors or warnings during load
	 * @returns The loaded state. If the bundle is server one, this always succeeds.
	 */
	public static loadFromBundle(
		assetManager: AssetManager,
		characterId: CharacterId,
		bundle: AppearanceBundle | undefined,
		spaceState: AssetFrameworkSpaceState,
		getAvoidedRoomPositions: ((room: AssetFrameworkRoomState, forCharacter: CharacterId) => RoomPosition[]) | null,
		preferredInitialRoom: RoomId | undefined,
		logger: Logger | undefined,
	): AssetFrameworkCharacterState {
		const fixup = bundle?.clientOnly !== true;

		bundle = AppearanceBundleSchema.parse(bundle ?? GetDefaultAppearanceBundle());

		// Load space position
		let position = freeze(bundle.position, true);
		let roomState: AssetFrameworkRoomState | null = spaceState.getRoom(position.room);
		if (spaceState.spaceId !== bundle.space || roomState == null) {
			Assert(fixup, 'DESYNC: Character is in different space or unknown room');
			Assert(spaceState.rooms.length > 0);
			// Find preferred initial room, or use the first room as the join room
			roomState = (preferredInitialRoom != null ? spaceState.rooms.find((room) => room.id === preferredInitialRoom) : undefined) ?? spaceState.rooms[0];
			position = {
				type: 'normal',
				room: roomState.id,
				position: GenerateInitialRoomPosition(
					roomState,
					undefined,
					getAvoidedRoomPositions?.(roomState, characterId),
				),
				rotation: position.rotation,
			};
		} else if (fixup) {
			// Put the character into correct place if needed
			// We intentionally don't do this on the client to allow server to put character outside of marked room
			// This is mainly useful in development when calibrating a background
			const positionValid = position.type === 'normal' ? IsValidRoomPosition(roomState.roomBackground, position.position) :
				AssertNever(position.type);
			if (!positionValid) {
				position = {
					type: 'normal',
					room: roomState.id,
					position: GenerateInitialRoomPosition(roomState),
					rotation: position.rotation,
				};
			} else {
				// Migrate old fake "character_rotation" bone (12/2026)
				if (Object.hasOwn(bundle.requestedPose.bones, 'character_rotation') && typeof bundle.requestedPose.bones.character_rotation === 'number') {
					const rotation = CenteredDegreesSchema.safeParse(NormalizeCenteredDegrees(bundle.requestedPose.bones.character_rotation));
					if (rotation.success) {
						position = produce(position, (d) => {
							d.rotation = rotation.data;
						});
					} else {
						logger?.warning('Failed to migrate rotation', rotation.error);
					}
				}
			}
		}

		// Load all items
		const loadedItems: Item[] = [];
		for (const itemBundle of bundle.items) {
			// Load asset and skip if unknown
			const asset = assetManager.getAssetById(itemBundle.asset);
			if (asset === undefined) {
				Assert(fixup, `DESYNC: Unknown asset ${itemBundle.asset}`);
				logger?.warning(`Skipping unknown asset ${itemBundle.asset}`);
				continue;
			}

			let item = assetManager.loadItemFromBundle(asset, itemBundle, logger);

			// Properly link room device wearable parts
			if (item.isType('roomDeviceWearablePart')) {
				const link = item.roomDeviceLink;
				const device = roomState?.items.find((roomItem) => roomItem.id === link?.device);
				if (device?.isType('roomDevice')) {
					item = item.updateRoomStateLink(device);
				}
			}

			loadedItems.push(item);
		}

		// Validate and add all items
		let newItems: AppearanceItems<WearableAssetType>;
		if (fixup) {
			newItems = CharacterAppearanceLoadAndValidate(assetManager, loadedItems, { id: characterId }, roomState, logger);
		} else {
			Assert(loadedItems.every((it) => it.isWearable()), 'DESYNC: Received non-wearable item on character');
			newItems = loadedItems;
		}

		// Load pose
		const requestedPose = cloneDeep(bundle.requestedPose);
		// Load the bones manually, as they might change and are not validated by Zod; instead depend on assetManager
		requestedPose.bones = {};
		for (const bone of assetManager.getAllBones()) {
			const value = bundle.requestedPose.bones[bone.name];
			requestedPose.bones[bone.name] = (value != null && Number.isInteger(value)) ? clamp(value, BONE_MIN, BONE_MAX) : 0;
		}
		if (logger) {
			for (const k of Object.keys(bundle.requestedPose.bones)) {
				if (requestedPose.bones[k] == null) {
					logger.warning(`Skipping unknown pose bone ${k}`);
				}
			}
		}

		// Create the final state
		const resultState = freeze(
			new AssetFrameworkCharacterState({
				assetManager,
				id: characterId,
				items: newItems,
				requestedPose,
				restrictionOverride: bundle.restrictionOverride,
				attemptingAction: bundle.attemptingAction ?? null,
				position,
				space: spaceState.spaceId,
			}).updateRoomStateLink(roomState, true),
			true,
		);

		Assert(resultState.isValid(spaceState), 'State is invalid after load');

		return resultState;
	}
}

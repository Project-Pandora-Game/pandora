import { uniq } from 'lodash-es';
import * as z from 'zod';
import { CharacterSelectorSchema, RoomIdSchema } from '../../../assets/appearanceTypes.ts';
import { CARDINAL_DIRECTION_INVERSE, type CardinalDirection } from '../../../assets/graphics/common.ts';
import { PartialAppearancePoseSchema } from '../../../assets/state/characterStatePose.ts';
import { CenteredDegreesSchema, CharacterCanBeFollowed, CharacterCanFollow, CharacterRoomPositionFollowSchema, GenerateInitialRoomPosition, IsValidRoomPosition, type CharacterSpacePosition } from '../../../assets/state/roomGeometry.ts';
import { Assert, CloneDeepMutable } from '../../../utility/misc.ts';
import type { AppearanceActionProcessingResult } from '../appearanceActionProcessingContext.ts';
import type { AppearanceActionHandlerArg } from './_common.ts';

/**
 * Allows moving normally positioned character by changing the following properties (applied in this order):
 * - Follow state
 * - Current room within the space
 * - Position within the room, including rotation
 * - Pose
 *
 * Note, that action that is present is checked even if it doesn't change anything.
 */
export const AppearanceActionMoveCharacter2 = z.object({
	type: z.literal('moveCharacter2'),
	/** Target with the item to move */
	target: CharacterSelectorSchema,

	// Follow state
	/** Set character's follow state (`null` for stopping follow). */
	following: CharacterRoomPositionFollowSchema.nullable().optional(),

	// Current room within the space
	/** Move to a different room within the space */
	room: RoomIdSchema.optional(),

	// Position within the room, including rotation
	/** Move within the room, `x` axis */
	x: z.number().int().optional(),
	/** Move within the room, `y` (depth) axis */
	y: z.number().int().optional(),
	/** Move within the room, `yOffset` (floating) axis */
	yOffset: z.number().int().optional(),
	/** Move within the room, rotation around character pivot */
	rotation: CenteredDegreesSchema.optional(),

	// Pose

	/** Pose change to apply to the character. */
	pose: PartialAppearancePoseSchema.optional(),
});

/**
 * Allows moving normally positioned character by changing the following properties (applied in this order):
 * - Follow state
 * - Current room within the space
 * - Position within the room, including rotation
 * - Pose
 *
 * Note, that action that is present is checked even if it doesn't change anything.
 */
export function ActionMoveCharacter2({
	action,
	processingContext,
}: AppearanceActionHandlerArg<z.infer<typeof AppearanceActionMoveCharacter2>>): AppearanceActionProcessingResult {
	const player = processingContext.getPlayerRestrictionManager();
	const playerRoom = player.appearance.getCurrentRoom();
	const target = processingContext.getCharacter(action.target.characterId);
	const originalRoom = target?.appearance.getCurrentRoom();
	if (playerRoom == null || target == null || originalRoom == null)
		return processingContext.invalid();

	// Handle anything that affects character's position
	if (action.following != null ||
		action.room != null ||
		action.x != null ||
		action.y != null ||
		action.yOffset != null ||
		action.rotation != null
	) {
		const originalPosition = target.appearance.characterState.position;
		const newPosition: CharacterSpacePosition = CloneDeepMutable(originalPosition);

		// All of the actions (except rotation) require permissions to move the character (or bypass through being space admin)
		if (action.following != null ||
			action.room != null ||
			action.x != null ||
			action.y != null ||
			action.yOffset != null
		) {
			if (target.character.id === player.character.id) {
				// If moving self, must not be restricted by items
				if (player.getEffects().blockRoomMovement) {
					processingContext.addRestriction({
						type: 'blockedMove',
					});
				}
			} else {
				// Admins can move others freely, non-admins need to be able to interact with target and a permission
				// TODO: Maybe consider setting for this?
				if (!player.hasSpaceRole('admin')) {
					processingContext.checkInteractWithTarget(target.appearance);
					processingContext.addInteraction(target.character, 'moveCharacter');
				}
			}
		}
		if (action.rotation != null) {
			// Rotation-only is softer - just generic interaction permission needed
			// Admins can still do it freely
			if (target.character.id !== player.character.id && !player.hasSpaceRole('admin')) {
				processingContext.checkInteractWithTarget(target.appearance);
			}
		}

		// Process room change
		let finalRoom = originalRoom;
		if (action.room != null) {
			// Target room must exist
			const targetRoom = processingContext.manipulator.currentState.space.getRoom(action.room);
			if (targetRoom == null)
				return processingContext.invalid();

			// Moving between rooms has additional checks and can auto-adjust position or pose
			let entryDirection: CardinalDirection | undefined;
			if (originalRoom.id !== targetRoom.id) {
				const link = originalRoom.getLinkToRoom(targetRoom);
				// And be reachable from both starting point and for current player (ignored for admins)
				// TODO: Maybe consider setting for this?
				if (!player.hasSpaceRole('admin') && !player.canUseRoomLink(originalRoom.getLinkToRoom(targetRoom))) {
					processingContext.addRestriction({ type: 'tooFar', subtype: 'roomTarget' });
				}
				// If changing room, character can be turned around
				if (link != null) {
					entryDirection = CARDINAL_DIRECTION_INVERSE[link.direction];
				}
				if (link != null && link.targetView !== 'keep') {
					if (!processingContext.manipulator.produceCharacterState(target.character.id, (character) => {
						Assert(link.targetView !== 'keep');
						return character.produceWithPose({
							view: link.targetView === 'turn-around' ? (character.actualPose.view === 'front' ? 'back' : 'front') :
								link.targetView,
						}, 'pose');
					})) {
						return processingContext.invalid();
					}
				}

				// Find characters currently in the target room, to calculate new position that avoids them
				const avoid = Array.from(processingContext.manipulator.currentState.characters.values())
					.filter((c) => c.id !== target.appearance.id && c.currentRoom === targetRoom.id)
					.map((c) => c.position.position);

				// Generate a new position for the character in the new room (this can be overridden by supplied position, processed later)
				newPosition.room = targetRoom.id;
				finalRoom = targetRoom;
				newPosition.position = GenerateInitialRoomPosition(targetRoom, entryDirection, avoid);
			}

		}

		// Apply position change
		newPosition.position = [
			action.x ?? newPosition.position[0],
			action.y ?? newPosition.position[1],
			action.yOffset ?? newPosition.position[2],
		];

		// Apply rotation
		if (action.rotation != null) {
			newPosition.rotation = action.rotation;
		}

		// Development rooms don't have position enforcement to allow fine-tuning positioning arguments
		if (!processingContext.getSpaceContext().features.includes('development')) {
			if (!IsValidRoomPosition(finalRoom.roomBackground, newPosition.position)) {
				return processingContext.invalid();
			}
		}

		// Apply follow/leash changes
		if (action.following !== undefined) {
			// Additional checks if follow/leash is in use
			if (action.following != null) {
				// Cannot follow oneself
				if (action.following.target === target.character.id)
					return processingContext.invalid();
				// Check this character can follow
				if (!CharacterCanFollow(target.appearance.characterState, target.appearance.gameState)) {
					return processingContext.invalid('characterMoveCannotFollow');
				}

				// All follow modes need move permission (even if admin)
				player.checkInteractWithTarget(processingContext, target.appearance);
				processingContext.addInteraction(target.character, 'moveCharacter');
				// ... and generic access permission to the follow target (to prevent people annoying people)
				const followTarget = processingContext.getCharacter(action.following.target);
				const followTargetRoom = followTarget?.appearance.getCurrentRoom();
				if (followTarget == null || followTargetRoom == null)
					return processingContext.invalid();
				player.checkInteractWithTarget(processingContext, followTarget.appearance);
				// And check that the target can actually be followed
				if (!CharacterCanBeFollowed(followTarget.appearance.characterState)) {
					return processingContext.invalid('characterMoveCannotFollowTarget');
				}
				// And check the follow target is reachable from the current player (not the player following)
				if (playerRoom.id !== followTargetRoom.id && !player.canUseRoomLink(playerRoom.getLinkToRoom(followTargetRoom))) {
					processingContext.addRestriction({ type: 'tooFar', subtype: 'followTarget' });
				}
				// And the following player must be in the same room at the start of follow (or have moved to it in this very action already)
				if (newPosition.room !== followTargetRoom.id) {
					processingContext.addRestriction({ type: 'tooFar', subtype: 'followTarget' });
				}
				// Apply the follow
				newPosition.following = CloneDeepMutable(action.following);
				// Messages if follow starts
				if (originalPosition.following?.target !== action.following.target) {
					if (action.target.characterId === player.appearance.id) {
						processingContext.queueMessage({
							id: 'characterPositionFollowStartFollow',
							rooms: uniq([originalRoom.id, followTargetRoom.id]),
							target: {
								type: 'character',
								id: followTarget.appearance.id,
							},
						});
					} else {
						processingContext.queueMessage({
							id: 'characterPositionFollowStartLead',
							rooms: uniq([originalRoom.id, followTargetRoom.id]),
							target: {
								type: 'character',
								id: target.appearance.id,
							},
						});
					}
				}
			} else {
				// Stop the follow
				delete newPosition.following;
				// Message if follow stops
				if (originalPosition.following != null) {
					if (action.target.characterId === player.appearance.id) {
						processingContext.queueMessage({
							id: 'characterPositionFollowStopFollow',
							rooms: [originalRoom.id],
							target: {
								type: 'character',
								id: originalPosition.following.target,
							},
						});
					} else {
						processingContext.queueMessage({
							id: 'characterPositionFollowStopLead',
							rooms: [originalRoom.id],
							target: {
								type: 'character',
								id: target.appearance.id,
							},
						});
					}
				}
			}
		}

		// Actually apply the position
		if (!processingContext.manipulator.produceCharacterState(target.character.id, (character) => {
			return character.produceWithSpacePosition(newPosition);
		})) {
			return processingContext.invalid();
		}
	}

	if (action.pose != null) {
		const pose = action.pose;

		processingContext.checkInteractWithTarget(target.appearance);

		if (!processingContext.manipulator.produceCharacterState(target.character.id, (character) => {
			return character.produceWithPose(pose, 'pose');
		})) {
			return processingContext.invalid();
		}
	}

	return processingContext.finalize();
}
